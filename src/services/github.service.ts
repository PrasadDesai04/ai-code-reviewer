import { z } from 'zod';
import { env } from '../config/env';
import { getCachedJson, setCachedJson } from '../utils/cache';
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from '../utils/errors';

const PR_CACHE_TTL_SECONDS = 10 * 60;
const GITHUB_FETCH_TIMEOUT_MS = 10_000;
const MAX_DIFF_CHARS = 80_000;

const GITHUB_PR_PATH_REGEX =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9]\d*)(?:\/.*)?$/;

const githubPrApiSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  html_url: z.string().url(),
  merged: z.boolean().optional().default(false),
  changed_files: z.number().int().nonnegative().optional().default(0),
  additions: z.number().int().nonnegative().optional().default(0),
  deletions: z.number().int().nonnegative().optional().default(0),
  user: z
    .object({
      login: z.string(),
    })
    .nullable()
    .optional(),
  head: z.object({
    ref: z.string(),
    sha: z.string(),
  }),
  base: z.object({
    ref: z.string(),
  }),
});

const prMetadataSchema = z.object({
  owner: z.string(),
  repo: z.string(),
  pullNumber: z.number().int().positive(),
  canonicalUrl: z.string().url(),
  title: z.string(),
  description: z.string(),
  state: z.string(),
  merged: z.boolean(),
  author: z.string(),
  headBranch: z.string(),
  headSha: z.string(),
  baseBranch: z.string(),
  changedFiles: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});

const cachedPrDetailsSchema = z.object({
  metadata: prMetadataSchema,
  diff: z.string(),
  diffTruncated: z.boolean(),
  originalDiffLength: z.number().int().nonnegative(),
});

export interface ParsedGitHubPrUrl {
  owner: string;
  repo: string;
  pullNumber: number;
  canonicalUrl: string;
}

export type GitHubPrMetadata = z.infer<typeof prMetadataSchema>;

export interface GitHubPrDetails extends z.infer<typeof cachedPrDetailsSchema> {
  cached: boolean;
}

/**
 * Strictly parses and validates a public GitHub Pull Request URL (prevents SSRF).
 */
export function parseGitHubPrUrl(rawUrl: string): ParsedGitHubPrUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestError('Invalid GitHub Pull Request URL');
  }

  const isGitHubHost =
    parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com';

  if (parsed.protocol !== 'https:' || !isGitHubHost) {
    throw new BadRequestError('URL must target https://github.com');
  }

  const match = GITHUB_PR_PATH_REGEX.exec(parsed.pathname);
  if (!match || !match[1] || !match[2] || !match[3]) {
    throw new BadRequestError(
      'URL must point to a GitHub Pull Request (https://github.com/owner/repo/pull/123)',
    );
  }

  const owner = match[1];
  const repo = match[2];
  const pullNumber = Number(match[3]);

  return {
    owner,
    repo,
    pullNumber,
    canonicalUrl: `https://github.com/${owner}/${repo}/pull/${pullNumber}`,
  };
}

function getPrCacheKey(owner: string, repo: string, pullNumber: number): string {
  return `github:pr:${owner.toLowerCase()}:${repo.toLowerCase()}:${pullNumber}`;
}

function buildGitHubHeaders(accept: string): Record<string, string> {
  return {
    Accept: accept,
    'User-Agent': 'ai-code-reviewer-backend',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
  };
}

function handleGitHubHttpError(response: Response): never {
  if (response.status === 404) {
    throw new NotFoundError('GitHub Pull Request not found or repository is private');
  }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get('x-ratelimit-remaining');
    if (remaining === '0' || response.status === 429) {
      throw new TooManyRequestsError(
        'GitHub API rate limit exceeded; please try again later',
      );
    }
    throw new ServiceUnavailableError('GitHub API denied access to this Pull Request');
  }

  throw new ServiceUnavailableError(
    `GitHub API request failed with status ${response.status}`,
  );
}

/**
 * Fetches public GitHub Pull Request metadata and unified code diff,
 * caching the result in Redis for 10 minutes.
 */
export async function fetchPrDetails(
  prUrl: string,
  callerSignal?: AbortSignal,
): Promise<GitHubPrDetails> {
  const { owner, repo, pullNumber, canonicalUrl } = parseGitHubPrUrl(prUrl);
  const cacheKey = getPrCacheKey(owner, repo, pullNumber);

  const cached = await getCachedJson(cacheKey, cachedPrDetailsSchema);
  if (cached) {
    return { ...cached, cached: true };
  }

  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}`;
  const timeoutSignal = AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS);
  const requestSignal = callerSignal
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : timeoutSignal;

  let metadataRes: Response;
  let diffRes: Response;

  try {
    [metadataRes, diffRes] = await Promise.all([
      fetch(apiUrl, {
        method: 'GET',
        headers: buildGitHubHeaders('application/vnd.github+json'),
        signal: requestSignal,
      }),
      fetch(apiUrl, {
        method: 'GET',
        headers: buildGitHubHeaders('application/vnd.github.v3.diff'),
        signal: requestSignal,
      }),
    ]);
  } catch (error) {
    if (callerSignal?.aborted) {
      throw error;
    }
    throw new ServiceUnavailableError('Failed to reach GitHub API before timeout');
  }

  if (!metadataRes.ok) {
    handleGitHubHttpError(metadataRes);
  }
  if (!diffRes.ok) {
    handleGitHubHttpError(diffRes);
  }

  const rawJson: unknown = await metadataRes.json();
  const parsedMeta = githubPrApiSchema.safeParse(rawJson);
  if (!parsedMeta.success) {
    throw new ServiceUnavailableError('Unexpected response shape from GitHub PR API');
  }

  const rawDiff = await diffRes.text();
  const originalDiffLength = rawDiff.length;
  const diffTruncated = originalDiffLength > MAX_DIFF_CHARS;
  const diff = diffTruncated
    ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n... [Diff truncated: showing ${MAX_DIFF_CHARS.toLocaleString()} of ${originalDiffLength.toLocaleString()} characters] ...`
    : rawDiff;

  const pr = parsedMeta.data;
  const payload = {
    metadata: {
      owner,
      repo,
      pullNumber,
      canonicalUrl,
      title: pr.title,
      description: pr.body ?? '',
      state: pr.state,
      merged: pr.merged,
      author: pr.user?.login ?? 'unknown',
      headBranch: pr.head.ref,
      headSha: pr.head.sha,
      baseBranch: pr.base.ref,
      changedFiles: pr.changed_files,
      additions: pr.additions,
      deletions: pr.deletions,
    },
    diff,
    diffTruncated,
    originalDiffLength,
  };

  await setCachedJson(cacheKey, payload, PR_CACHE_TTL_SECONDS);

  return { ...payload, cached: false };
}
