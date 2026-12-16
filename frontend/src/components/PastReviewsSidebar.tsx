import { FileCode2, GitPullRequest, Loader2, Plus, RefreshCw, X } from 'lucide-react';
import type { Pagination, ReviewItem } from '../types/api';

interface PastReviewsSidebarProps {
  reviews: ReviewItem[];
  pagination: Pagination | null;
  selectedReviewId: string | null;
  isLoading: boolean;
  isLoadingMore: boolean;
  error: string | null;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectReview: (review: ReviewItem) => void;
  onNewReview: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
}

function formatTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function PastReviewsSidebar({
  reviews,
  pagination,
  selectedReviewId,
  isLoading,
  isLoadingMore,
  error,
  isOpenMobile,
  onCloseMobile,
  onSelectReview,
  onNewReview,
  onRefresh,
  onLoadMore,
}: PastReviewsSidebarProps) {
  const hasMore = pagination ? pagination.page < pagination.totalPages : false;

  const sidebarBody = (
    <div className="flex h-full flex-col border-r border-slate-800 bg-slate-900/60">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Past Reviews</h2>
          {pagination && (
            <p className="text-xs text-slate-500">
              {pagination.total} {pagination.total === 1 ? 'review' : 'reviews'} saved
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            title="Refresh reviews"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            title="Close sidebar"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-slate-800 p-3">
        <button
          type="button"
          onClick={() => {
            onNewReview();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-blue-500/30 bg-blue-600/15 px-3 py-2 text-xs font-medium text-blue-300 transition hover:bg-blue-600/25"
        >
          <Plus className="h-4 w-4" />
          New Code Review
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5">
        {isLoading && reviews.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-slate-500">
            <Loader2 className="mb-2 h-5 w-5 animate-spin" />
            <span className="text-xs">Loading review history...</span>
          </div>
        ) : error ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            <p className="mb-2">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="font-medium text-rose-200 underline hover:text-white"
            >
              Try again
            </button>
          </div>
        ) : reviews.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-slate-500">
            <FileCode2 className="mx-auto mb-2 h-7 w-7 text-slate-600" />
            <p>No reviews yet.</p>
            <p className="mt-1">Analyze your first snippet to save it here.</p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {reviews.map((review) => {
              const isSelected = selectedReviewId === review.id;
              return (
                <li key={review.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectReview(review);
                      onCloseMobile();
                    }}
                    className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
                      isSelected
                        ? 'border-blue-500/50 bg-blue-600/15 text-slate-100'
                        : 'border-transparent bg-slate-900/40 text-slate-300 hover:border-slate-800 hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="truncate text-xs font-medium text-slate-100">
                      {review.title}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      {review.prNumber !== null ? (
                        <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                          <GitPullRequest className="h-3 w-3" />
                          PR #{review.prNumber}
                        </span>
                      ) : (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          {review.language || 'Code'}
                        </span>
                      )}
                      <span className="truncate">{formatTimestamp(review.createdAt)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="mt-3 px-1 pb-2">
            <button
              type="button"
              onClick={onLoadMore}
              disabled={isLoadingMore}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 py-2 text-xs text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
            >
              {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Load older reviews
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden h-full w-72 shrink-0 lg:block xl:w-80">{sidebarBody}</aside>

      {/* Mobile slide-over drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] bg-slate-950 shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
