export type UserRole = 'USER' | 'ADMIN';

export type ReviewStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export type SupportedLanguage =
  | 'TypeScript'
  | 'JavaScript'
  | 'Python'
  | 'C++'
  | 'Java';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = [
  'TypeScript',
  'JavaScript',
  'Python',
  'C++',
  'Java',
] as const;

export interface User {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export interface ReviewItem {
  id: string;
  title: string;
  language: string | null;
  code: string | null;
  prUrl: string | null;
  prNumber: number | null;
  summary: string | null;
  status: ReviewStatus;
  repositoryId: string | null;
  branch: string | null;
  commitSha: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedReviewsResponse {
  reviews: ReviewItem[];
  pagination: Pagination;
}

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface AnalyzeReviewRequest {
  code: string;
  language: string;
  title?: string;
}

export interface AnalyzePrRequest {
  prUrl: string;
}

export interface SseStartPayload {
  model: string;
  title: string;
  language: string;
  prUrl?: string;
  prNumber?: number;
}

export interface SseStatusPayload {
  message: string;
}

export interface SseChunkPayload {
  text: string;
}

export interface SseDonePayload {
  reviewId: string;
  title: string;
  language: string | null;
  prUrl?: string | null;
  prNumber?: number | null;
  status: ReviewStatus;
  createdAt: string;
}

export interface SseErrorPayload {
  code: string;
  message: string;
}
