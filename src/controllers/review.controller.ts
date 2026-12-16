import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { assertGeminiConfigured, GEMINI_REVIEW_MODEL } from '../config/gemini';
import { parseGitHubPrUrl } from '../services/github.service';
import {
  assertReviewUserExists,
  type CompletedReviewSummary,
  getUserReviews,
  resolveReviewTitle,
  streamCodeReview,
  streamPrReview,
} from '../services/review.service';
import { asyncHandler } from '../utils/asyncHandler';
import { AppError, UnauthorizedError } from '../utils/errors';
import type {
  AnalyzePrInput,
  AnalyzeReviewInput,
  ListReviewsQuery,
} from '../utils/schemas';

function writeSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function mapStreamError(error: unknown): { code: string; message: string } {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2003') {
      return {
        code: 'USER_NOT_FOUND',
        message: 'Authenticated user record was not found when saving review',
      };
    }
    return {
      code: `DATABASE_${error.code}`,
      message: 'Failed to save code review to the database',
    };
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    return {
      code: 'DATABASE_CLIENT_MISMATCH',
      message: 'Database client is out of sync with schema; run prisma generate and restart server',
    };
  }

  return {
    code: 'REVIEW_STREAM_ERROR',
    message: 'Failed to generate code review',
  };
}

/**
 * Shared SSE execution wrapper for code and GitHub PR review streams.
 */
async function executeSseReview(
  req: Request,
  res: Response,
  startPayload: Record<string, unknown>,
  runner: (ctx: {
    userId: string;
    signal: AbortSignal;
    emitStatus: (message: string) => void;
    emitChunk: (text: string) => void;
  }) => Promise<CompletedReviewSummary | null>,
): Promise<void> {
  if (!req.user) {
    throw new UnauthorizedError('Authentication required');
  }

  assertGeminiConfigured();
  await assertReviewUserExists(req.user.userId);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();

  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  writeSseEvent(res, 'start', startPayload);

  try {
    const savedReview = await runner({
      userId: req.user.userId,
      signal: abortController.signal,
      emitStatus: (message) => {
        writeSseEvent(res, 'status', { message });
      },
      emitChunk: (text) => {
        writeSseEvent(res, 'chunk', { text });
      },
    });

    if (savedReview && !abortController.signal.aborted) {
      writeSseEvent(res, 'done', {
        reviewId: savedReview.id,
        title: savedReview.title,
        language: savedReview.language,
        prUrl: savedReview.prUrl,
        prNumber: savedReview.prNumber,
        status: savedReview.status,
        createdAt: savedReview.createdAt,
      });
    }
  } catch (error) {
    if (!abortController.signal.aborted) {
      console.error('[ReviewStream Error]', error);
      writeSseEvent(res, 'error', mapStreamError(error));
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
}

/**
 * Streams a real-time AI code review over Server-Sent Events (SSE)
 * and persists the completed review session to PostgreSQL.
 */
export const analyzeCode = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const input = req.body as AnalyzeReviewInput;
  const title = resolveReviewTitle(input);

  await executeSseReview(
    req,
    res,
    {
      model: GEMINI_REVIEW_MODEL,
      title,
      language: input.language,
    },
    ({ userId, signal, emitChunk }) =>
      streamCodeReview({
        userId,
        input,
        signal,
        onChunk: emitChunk,
      }),
  );
});

/**
 * Streams an AI review of a public GitHub Pull Request using Gemini function calling
 * and persists the completed review session to PostgreSQL.
 */
export const analyzePr = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const input = req.body as AnalyzePrInput;
  const parsed = parseGitHubPrUrl(input.prUrl);

  await executeSseReview(
    req,
    res,
    {
      model: GEMINI_REVIEW_MODEL,
      title: `PR #${parsed.pullNumber}: ${parsed.owner}/${parsed.repo}`,
      language: 'GitHub PR',
      prUrl: parsed.canonicalUrl,
      prNumber: parsed.pullNumber,
    },
    ({ userId, signal, emitStatus, emitChunk }) =>
      streamPrReview({
        userId,
        input,
        signal,
        onStatus: emitStatus,
        onChunk: emitChunk,
      }),
  );
});

/**
 * Returns the authenticated user's paginated code review history.
 */
export const listReviews = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    throw new UnauthorizedError('Authentication required');
  }

  const query = req.query as unknown as ListReviewsQuery;
  const result = await getUserReviews({
    userId: req.user.userId,
    page: query.page,
    limit: query.limit,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
