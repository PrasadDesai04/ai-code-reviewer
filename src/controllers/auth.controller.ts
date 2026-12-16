import type { Request, Response } from 'express';
import { getCurrentUser, loginUser, registerUser } from '../services/auth.service';
import { asyncHandler } from '../utils/asyncHandler';
import { UnauthorizedError } from '../utils/errors';
import type { LoginInput, RegisterInput } from '../utils/schemas';

export const register = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const input = req.body as RegisterInput;
  const result = await registerUser(input);

  res.status(201).json({
    success: true,
    data: result,
  });
});

export const login = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const input = req.body as LoginInput;
  const result = await loginUser(input);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const me = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    throw new UnauthorizedError('Authentication required');
  }

  const user = await getCurrentUser(req.user.userId);

  res.status(200).json({
    success: true,
    data: { user },
  });
});

