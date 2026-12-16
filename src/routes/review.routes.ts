import { Router } from 'express';
import { analyzeCode, analyzePr, listReviews } from '../controllers/review.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { validate } from '../middlewares/validate.middleware';
import {
  analyzePrSchema,
  analyzeReviewSchema,
  listReviewsQuerySchema,
} from '../utils/schemas';

const reviewRouter = Router();

reviewRouter.use(authenticate);

reviewRouter.post('/analyze', validate({ body: analyzeReviewSchema }), analyzeCode);
reviewRouter.post('/analyze-pr', validate({ body: analyzePrSchema }), analyzePr);
reviewRouter.get('/', validate({ query: listReviewsQuerySchema }), listReviews);

export { reviewRouter };
