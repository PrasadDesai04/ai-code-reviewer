import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  AuthResponse,
  PaginatedReviewsResponse,
  User,
} from '../types/api';
import { getAccessToken } from './storage';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function parseApiErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const body = (await response.json()) as Partial<ApiErrorResponse>;
    if (body.error) {
      return new ApiClientError(
        response.status,
        body.error.code || 'REQUEST_FAILED',
        body.error.message || `Request failed with status ${response.status}`,
        body.error.details,
      );
    }
  } catch {
    // Fallback when response is not JSON
  }

  return new ApiClientError(
    response.status,
    'REQUEST_FAILED',
    response.statusText || `Request failed with status ${response.status}`,
  );
}

async function apiRequest<T>(
  path: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = false, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  if (!headers.has('Content-Type') && rest.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (auth) {
    const token = getAccessToken();
    if (!token) {
      throw new ApiClientError(401, 'UNAUTHORIZED', 'Authentication token is missing');
    }
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers,
  });

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  const payload = (await response.json()) as ApiSuccessResponse<T>;
  return payload.data;
}

export function registerAccount(input: {
  email: string;
  password: string;
  name?: string;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function loginAccount(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchCurrentUser(): Promise<{ user: User }> {
  return apiRequest<{ user: User }>('/auth/me', {
    method: 'GET',
    auth: true,
  });
}

export function fetchPastReviews(page = 1, limit = 20): Promise<PaginatedReviewsResponse> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  return apiRequest<PaginatedReviewsResponse>(`/reviews?${params.toString()}`, {
    method: 'GET',
    auth: true,
  });
}
