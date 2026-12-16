import type {
  AnalyzePrRequest,
  AnalyzeReviewRequest,
  SseChunkPayload,
  SseDonePayload,
  SseErrorPayload,
  SseStartPayload,
  SseStatusPayload,
} from '../types/api';
import { API_BASE_URL, ApiClientError, parseApiErrorResponse } from './api';
import { getAccessToken } from './storage';

export interface StreamAnalyzeCallbacks {
  onStart?: (payload: SseStartPayload) => void;
  onStatus?: (payload: SseStatusPayload) => void;
  onChunk: (payload: SseChunkPayload) => void;
  onDone?: (payload: SseDonePayload) => void;
  onError?: (payload: SseErrorPayload) => void;
}

export interface StreamAnalyzeParams extends StreamAnalyzeCallbacks {
  input: AnalyzeReviewRequest;
  signal: AbortSignal;
}

export interface StreamAnalyzePrParams extends StreamAnalyzeCallbacks {
  input: AnalyzePrRequest;
  signal: AbortSignal;
}

function dispatchSseFrame(frame: string, callbacks: StreamAnalyzeCallbacks): void {
  const trimmed = frame.trim();
  if (!trimmed) {
    return;
  }

  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of trimmed.split('\n')) {
    if (line.startsWith(':')) {
      continue;
    }
    if (line.startsWith('event:')) {
      eventName = line.slice('event:'.length).trim();
      continue;
    }
    if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return;
  }

  const rawData = dataLines.join('\n');

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return;
  }

  switch (eventName) {
    case 'start':
      callbacks.onStart?.(parsed as SseStartPayload);
      break;
    case 'status':
      callbacks.onStatus?.(parsed as SseStatusPayload);
      break;
    case 'chunk':
      callbacks.onChunk(parsed as SseChunkPayload);
      break;
    case 'done':
      callbacks.onDone?.(parsed as SseDonePayload);
      break;
    case 'error':
      callbacks.onError?.(parsed as SseErrorPayload);
      break;
    default:
      break;
  }
}

async function streamSseEndpoint<TBody>(
  path: string,
  body: TBody,
  signal: AbortSignal,
  callbacks: StreamAnalyzeCallbacks,
): Promise<void> {
  const token = getAccessToken();

  if (!token) {
    throw new ApiClientError(401, 'UNAUTHORIZED', 'Please sign in to analyze code');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  if (!response.body) {
    throw new ApiClientError(500, 'STREAM_UNAVAILABLE', 'Response stream is not available');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (value) {
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

        let boundaryIndex = buffer.indexOf('\n\n');
        while (boundaryIndex !== -1) {
          const frame = buffer.slice(0, boundaryIndex);
          buffer = buffer.slice(boundaryIndex + 2);
          dispatchSseFrame(frame, callbacks);
          boundaryIndex = buffer.indexOf('\n\n');
        }
      }

      if (done) {
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) {
          for (const trailingFrame of buffer.split('\n\n')) {
            dispatchSseFrame(trailingFrame, callbacks);
          }
        }
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Streams an AI code review from POST /api/v1/reviews/analyze using fetch + ReadableStream.
 */
export function streamAnalyzeReview(params: StreamAnalyzeParams): Promise<void> {
  const { input, signal, ...callbacks } = params;
  return streamSseEndpoint('/reviews/analyze', input, signal, callbacks);
}

/**
 * Streams a GitHub Pull Request review from POST /api/v1/reviews/analyze-pr.
 */
export function streamAnalyzePr(params: StreamAnalyzePrParams): Promise<void> {
  const { input, signal, ...callbacks } = params;
  return streamSseEndpoint('/reviews/analyze-pr', input, signal, callbacks);
}
