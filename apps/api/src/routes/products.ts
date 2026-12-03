import { Router } from 'express'
import { optionalAuth, requireAuth } from '../auth.js'
import {
  getProductDetail,
  listCartRecommendations,
  listPersonalizedRecommendations,
  listProducts,
  listSimilarProducts,
} from '../controllers/productController.js'
import {
  getReviewEligibility,
  submitProductQuestion,
  submitProductReview,
} from '../controllers/reviewController.js'

export const productsRouter = Router()

productsRouter.get('/', listProducts)
productsRouter.get('/recommendations/personalized', optionalAuth, listPersonalizedRecommendations)
productsRouter.post('/recommendations/cart', listCartRecommendations)
productsRouter.get('/:slug/similar', listSimilarProducts)
productsRouter.get('/:slug', getProductDetail)
productsRouter.get('/:slug/review-eligibility', requireAuth, getReviewEligibility)
productsRouter.post('/:slug/reviews', requireAuth, submitProductReview)
productsRouter.post('/:slug/questions', requireAuth, submitProductQuestion)
