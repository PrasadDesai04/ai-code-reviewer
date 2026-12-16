import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Eraser,
  ExternalLink,
  GitPullRequest,
  LogOut,
  Menu,
  Play,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, fetchPastReviews } from '../lib/api';
import { streamAnalyzePr, streamAnalyzeReview } from '../lib/sse';
import {
  SUPPORTED_LANGUAGES,
  type Pagination,
  type ReviewItem,
  type SupportedLanguage,
} from '../types/api';
import { MarkdownReview } from './MarkdownReview';
import { PastReviewsSidebar } from './PastReviewsSidebar';

type InputMode = 'code' | 'pr';

const MAX_CODE_CHARS = 50_000;
const GITHUB_PR_URL_REGEX =
  /^https:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9]\d*(?:\/.*)?$/;

function normalizeLanguage(rawLanguage: string | null): SupportedLanguage {
  if (!rawLanguage) {
    return 'TypeScript';
  }
  const matched = SUPPORTED_LANGUAGES.find(
    (lang) => lang.toLowerCase() === rawLanguage.trim().toLowerCase(),
  );
  return matched ?? 'TypeScript';
}

export function ReviewWorkspace() {
  const { user, logout } = useAuth();

  // Mode & input state
  const [inputMode, setInputMode] = useState<InputMode>('code');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<SupportedLanguage>('TypeScript');
  const [code, setCode] = useState('');
  const [prUrl, setPrUrl] = useState('');
  const [loadedPrDiff, setLoadedPrDiff] = useState<string | null>(null);

  // Stream & review display state
  const [reviewMarkdown, setReviewMarkdown] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [copiedReview, setCopiedReview] = useState(false);

  // Past reviews sidebar state
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [isLoadingReviews, setIsLoadingReviews] = useState(true);
  const [isLoadingMoreReviews, setIsLoadingMoreReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [isSidebarOpenMobile, setIsSidebarOpenMobile] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const reviewScrollRef = useRef<HTMLDivElement | null>(null);

  const abortActiveStream = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const loadReviews = useCallback(
    async (page = 1, append = false) => {
      if (append) {
        setIsLoadingMoreReviews(true);
      } else {
        setIsLoadingReviews(true);
      }
      setReviewsError(null);

      try {
        const result = await fetchPastReviews(page, 20);
        setReviews((prev) => (append ? [...prev, ...result.reviews] : result.reviews));
        setPagination(result.pagination);
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          logout('Your session expired. Please sign in again.');
          return;
        }
        setReviewsError(
          error instanceof Error ? error.message : 'Failed to load past reviews',
        );
      } finally {
        setIsLoadingReviews(false);
        setIsLoadingMoreReviews(false);
      }
    },
    [logout],
  );

  useEffect(() => {
    void loadReviews(1, false);
  }, [loadReviews]);

  useEffect(() => {
    if (isStreaming && reviewScrollRef.current) {
      reviewScrollRef.current.scrollTop = reviewScrollRef.current.scrollHeight;
    }
  }, [reviewMarkdown, isStreaming]);

  const runStream = async (
    executor: (
      controller: AbortController,
      callbacks: {
        onStart: (model: string) => void;
        onStatus: (message: string) => void;
        onChunk: (text: string) => void;
        onDone: (reviewId: string) => void;
        onError: (code: string, message: string) => void;
      },
    ) => Promise<void>,
  ) => {
    abortActiveStream();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSelectedReviewId(null);
    setReviewMarkdown('');
    setStreamError(null);
    setStreamStatus('Connecting to Gemini...');
    setIsStreaming(true);

    let receivedErrorEvent = false;

    try {
      await executor(controller, {
        onStart: (model) => {
          setStreamStatus(`Streaming via ${model}...`);
        },
        onStatus: (message) => {
          setStreamStatus(message);
        },
        onChunk: (text) => {
          setReviewMarkdown((prev) => prev + text);
        },
        onDone: (reviewId) => {
          setStreamStatus('Completed & saved');
          setSelectedReviewId(reviewId);
          void loadReviews(1, false);
        },
        onError: (code, message) => {
          receivedErrorEvent = true;
          setStreamError(`${code}: ${message}`);
          setStreamStatus(null);
        },
      });

      if (!receivedErrorEvent && !controller.signal.aborted) {
        setStreamStatus((prev) => prev ?? 'Completed');
      }
    } catch (error) {
      if (controller.signal.aborted) {
        setStreamStatus('Stopped');
        return;
      }

      if (error instanceof ApiClientError) {
        if (error.status === 401) {
          logout('Your session expired. Please sign in again.');
          return;
        }
        setStreamError(error.message);
      } else {
        setStreamError(
          error instanceof Error ? error.message : 'Streaming connection failed.',
        );
      }
      setStreamStatus(null);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const handleAnalyzeCode = async () => {
    if (!code.trim()) {
      setStreamError('Please paste or write some code to review.');
      return;
    }
    if (code.length > MAX_CODE_CHARS) {
      setStreamError(`Code exceeds the ${MAX_CODE_CHARS.toLocaleString()} character limit.`);
      return;
    }

    await runStream((controller, callbacks) =>
      streamAnalyzeReview({
        input: {
          code,
          language,
          ...(title.trim() ? { title: title.trim() } : {}),
        },
        signal: controller.signal,
        onStart: (payload) => callbacks.onStart(payload.model),
        onChunk: (payload) => callbacks.onChunk(payload.text),
        onDone: (payload) => callbacks.onDone(payload.reviewId),
        onError: (payload) => callbacks.onError(payload.code, payload.message),
      }),
    );
  };

  const handleAnalyzePr = async () => {
    const trimmedPrUrl = prUrl.trim();
    if (!GITHUB_PR_URL_REGEX.test(trimmedPrUrl)) {
      setStreamError(
        'Enter a valid public GitHub Pull Request URL (e.g. https://github.com/owner/repo/pull/123).',
      );
      return;
    }

    setLoadedPrDiff(null);

    await runStream((controller, callbacks) =>
      streamAnalyzePr({
        input: { prUrl: trimmedPrUrl },
        signal: controller.signal,
        onStart: (payload) => callbacks.onStart(payload.model),
        onStatus: (payload) => callbacks.onStatus(payload.message),
        onChunk: (payload) => callbacks.onChunk(payload.text),
        onDone: (payload) => callbacks.onDone(payload.reviewId),
        onError: (payload) => callbacks.onError(payload.code, payload.message),
      }),
    );
  };

  const handleModeChange = (nextMode: InputMode) => {
    if (nextMode === inputMode) {
      return;
    }
    abortActiveStream();
    setInputMode(nextMode);
    setStreamError(null);
    setStreamStatus(null);
  };

  const handleSelectPastReview = (review: ReviewItem) => {
    abortActiveStream();
    setSelectedReviewId(review.id);
    setReviewMarkdown(review.summary ?? '_No review content recorded._');
    setStreamError(null);
    setStreamStatus('Loaded from history');

    if (review.prUrl || review.prNumber !== null) {
      setInputMode('pr');
      setPrUrl(review.prUrl ?? '');
      setLoadedPrDiff(review.code);
    } else {
      setInputMode('code');
      setTitle(review.title);
      setLanguage(normalizeLanguage(review.language));
      setCode(review.code ?? '');
      setLoadedPrDiff(null);
    }
  };

  const handleNewReview = () => {
    abortActiveStream();
    setSelectedReviewId(null);
    setTitle('');
    setCode('');
    setPrUrl('');
    setLoadedPrDiff(null);
    setReviewMarkdown('');
    setStreamError(null);
    setStreamStatus(null);
  };

  const handleCodeKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${code.slice(0, start)}  ${code.slice(end)}`;
      setCode(updated);

      requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  };

  const handleCopyReview = async () => {
    if (!reviewMarkdown) {
      return;
    }
    try {
      await navigator.clipboard.writeText(reviewMarkdown);
      setCopiedReview(true);
      setTimeout(() => setCopiedReview(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const isCodeTooLong = code.length > MAX_CODE_CHARS;
  const isPrUrlValid = GITHUB_PR_URL_REGEX.test(prUrl.trim());

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/80 px-4 backdrop-blur">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setIsSidebarOpenMobile(true)}
            aria-label="Open past reviews sidebar"
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/15 text-blue-400 ring-1 ring-blue-500/30">
              <Code2 className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-slate-100">
              AI Code Reviewer
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-slate-400 sm:inline">
            {user?.name ? `${user.name} (${user.email})` : user?.email}
          </span>
          <button
            type="button"
            onClick={() => logout()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Content: Past Reviews Sidebar + Split Workspace */}
      <div className="flex min-h-0 flex-1">
        <PastReviewsSidebar
          reviews={reviews}
          pagination={pagination}
          selectedReviewId={selectedReviewId}
          isLoading={isLoadingReviews}
          isLoadingMore={isLoadingMoreReviews}
          error={reviewsError}
          isOpenMobile={isSidebarOpenMobile}
          onCloseMobile={() => setIsSidebarOpenMobile(false)}
          onSelectReview={handleSelectPastReview}
          onNewReview={handleNewReview}
          onRefresh={() => void loadReviews(1, false)}
          onLoadMore={() => {
            if (pagination) {
              void loadReviews(pagination.page + 1, true);
            }
          }}
        />

        {/* Split-Screen Workspace */}
        <main className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800 md:grid-cols-2 md:divide-x md:divide-y-0">
          {/* Left Pane: Paste Code or GitHub PR URL */}
          <section className="flex min-h-0 flex-col bg-slate-950">
            {/* Mode Toggle Header */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/40 px-4 py-2.5">
              <div className="inline-flex rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => handleModeChange('code')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    inputMode === 'code'
                      ? 'bg-slate-800 text-slate-100 shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Paste Code
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange('pr')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    inputMode === 'pr'
                      ? 'bg-slate-800 text-slate-100 shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  GitHub PR URL
                </button>
              </div>
            </div>

            {inputMode === 'code' ? (
              <>
                <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-900/20 px-4 py-2.5">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Review title (optional)"
                    maxLength={150}
                    className="min-w-[180px] flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />

                  <select
                    aria-label="Programming language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                    className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative flex min-h-0 flex-1 flex-col p-4">
                  <textarea
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    onKeyDown={handleCodeKeyDown}
                    spellCheck={false}
                    placeholder={`Paste your ${language} code here for a Principal SDE review...`}
                    className="h-full min-h-[240px] w-full flex-1 resize-none rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono text-xs leading-relaxed text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col p-4">
                <label
                  htmlFor="github-pr-url"
                  className="mb-2 block text-xs font-medium text-slate-300"
                >
                  Public GitHub Pull Request URL
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <GitPullRequest className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      id="github-pr-url"
                      type="url"
                      value={prUrl}
                      onChange={(e) => setPrUrl(e.target.value)}
                      placeholder="https://github.com/owner/repo/pull/123"
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 py-2.5 pr-3.5 pl-9 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                  {isPrUrlValid && (
                    <a
                      href={prUrl.trim()}
                      target="_blank"
                      rel="noreferrer"
                      title="Open Pull Request on GitHub"
                      className="rounded-lg border border-slate-800 bg-slate-900 p-2.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Gemini uses the <code className="text-slate-300">fetch_pr_details</code>{' '}
                  tool to inspect the PR metadata &amp; diff (cached in Redis for 10 minutes).
                </p>

                {loadedPrDiff ? (
                  <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
                    <div className="border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300">
                      Saved PR Diff Snapshot
                    </div>
                    <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-slate-300">
                      <code>{loadedPrDiff}</code>
                    </pre>
                  </div>
                ) : (
                  <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/20 p-6 text-center text-slate-500">
                    <GitPullRequest className="mb-3 h-8 w-8 text-slate-700" />
                    <p className="text-xs font-medium text-slate-300">
                      Paste any public GitHub PR link above
                    </p>
                    <p className="mt-1.5 max-w-sm text-xs text-slate-500">
                      Example: https://github.com/vercel/next.js/pull/12345
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/40 px-4 py-3">
              {inputMode === 'code' ? (
                <span
                  className={`font-mono text-xs ${
                    isCodeTooLong ? 'text-rose-400' : 'text-slate-500'
                  }`}
                >
                  {code.length.toLocaleString()} / {MAX_CODE_CHARS.toLocaleString()} chars
                </span>
              ) : (
                <span className="text-xs text-slate-500">
                  {prUrl.trim() && !isPrUrlValid ? (
                    <span className="text-amber-400">
                      Format: https://github.com/owner/repo/pull/&lt;number&gt;
                    </span>
                  ) : (
                    'Public GitHub PRs supported'
                  )}
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleNewReview}
                  disabled={isStreaming}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  Clear
                </button>

                {isStreaming ? (
                  <button
                    type="button"
                    onClick={abortActiveStream}
                    className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop Stream
                  </button>
                ) : inputMode === 'code' ? (
                  <button
                    type="button"
                    onClick={() => void handleAnalyzeCode()}
                    disabled={!code.trim() || isCodeTooLong}
                    className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Analyze Code
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleAnalyzePr()}
                    disabled={!isPrUrlValid}
                    className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    Analyze PR
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Right Pane: Live Streaming AI Review */}
          <section className="flex min-h-0 flex-col bg-slate-950">
            <div className="flex h-[57px] shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/40 px-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-100">AI Review</h2>
                {streamStatus && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      isStreaming
                        ? 'bg-blue-500/15 text-blue-300 ring-1 ring-blue-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    }`}
                  >
                    {streamStatus}
                  </span>
                )}
              </div>

              {reviewMarkdown && (
                <button
                  type="button"
                  onClick={() => void handleCopyReview()}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                >
                  {copiedReview ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Markdown</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div ref={reviewScrollRef} className="min-h-0 flex-1 overflow-y-auto p-6">
              {streamError && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{streamError}</span>
                </div>
              )}

              {reviewMarkdown ? (
                <MarkdownReview content={reviewMarkdown} isStreaming={isStreaming} />
              ) : isStreaming ? (
                <div className="flex items-center gap-2 text-sm text-slate-400">
                  <span className="h-2 w-2 animate-ping rounded-full bg-blue-400" />
                  <span>{streamStatus || 'Waiting for first tokens from Gemini...'}</span>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center text-slate-500">
                  <Sparkles className="mb-3 h-9 w-9 text-slate-700" />
                  <p className="text-sm font-medium text-slate-300">
                    Ready for a Principal SDE Review
                  </p>
                  <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-500">
                    Submit code or a GitHub PR URL on the left to stream real-time feedback
                    covering <span className="text-slate-300">Bugs &amp; Edge Cases</span>,{' '}
                    <span className="text-slate-300">Security Vulnerabilities</span>,{' '}
                    <span className="text-slate-300">Time &amp; Space Complexity</span>, and{' '}
                    <span className="text-slate-300">Clean Refactored Code</span>.
                  </p>
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
