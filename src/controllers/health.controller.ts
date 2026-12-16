import type { Request, Response } from 'express';
import { checkHealth } from '../services/health.service';
import { asyncHandler } from '../utils/asyncHandler';

export const getHealth = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const health = await checkHealth();

  res.status(200).json({
    success: true,
    data: health,
  });
});

