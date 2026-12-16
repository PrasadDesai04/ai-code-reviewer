import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
  name: z.string().trim().min(1, 'Name cannot be empty').max(100).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

export const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid resource ID format'),
});

export const analyzeReviewSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Code is required')
    .max(50_000, 'Code must be at most 50,000 characters'),
  language: z
    .string()
    .trim()
    .min(1, 'Language is required')
    .max(50, 'Language must be at most 50 characters'),
  title: z
    .string()
    .trim()
    .min(1, 'Title cannot be empty')
    .max(150, 'Title must be at most 150 characters')
    .optional(),
});

const githubPrUrlPattern = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9]\d*)(?:\/.*)?$/;

export const analyzePrSchema = z.object({
  prUrl: z
    .string()
    .trim()
    .url('Please provide a valid GitHub Pull Request URL')
    .refine((value) => {
      try {
        const parsed = new URL(value);
        const hostOk =
          parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com';
        return parsed.protocol === 'https:' && hostOk && githubPrUrlPattern.test(parsed.pathname);
      } catch {
        return false;
      }
    }, 'URL must be a public GitHub Pull Request (https://github.com/owner/repo/pull/123)'),
});

export const listReviewsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type AnalyzeReviewInput = z.infer<typeof analyzeReviewSchema>;
export type AnalyzePrInput = z.infer<typeof analyzePrSchema>;
export type ListReviewsQuery = z.infer<typeof listReviewsQuerySchema>;

