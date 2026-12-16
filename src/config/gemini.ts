import { GoogleGenAI } from '@google/genai';
import { env } from './env';
import { ServiceUnavailableError } from '../utils/errors';

export const GEMINI_REVIEW_MODEL = 'gemini-3.5-flash-lite';

let geminiClient: GoogleGenAI | null = null;

/**
 * Returns a shared GoogleGenAI client or throws 503 if GEMINI_API_KEY is unconfigured.
 */
export function getGeminiClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) {
    throw new ServiceUnavailableError(
      'AI code review service is not configured (missing GEMINI_API_KEY)',
    );
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }

  return geminiClient;
}

/**
 * Verifies Gemini configuration before initiating an SSE stream.
 */
export function assertGeminiConfigured(): void {
  void getGeminiClient();
}
