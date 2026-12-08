import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import {
  createPurchaseRequestHandler,
  getPurchaseRequestOptionsHandler,
  getPurchaseRequestsHandler,
  reviewPurchaseRequestHandler,
} from '../controllers/adminPurchaseRequestController.js'

export const adminPurchaseRequestsRouter = Router()

adminPurchaseRequestsRouter.use(requireAuth, requireRoles(['SystemAdmin', 'WarehouseStaff', 'OrderAdmin']))

adminPurchaseRequestsRouter.get('/options', getPurchaseRequestOptionsHandler)
adminPurchaseRequestsRouter.get('/', getPurchaseRequestsHandler)
adminPurchaseRequestsRouter.post('/', createPurchaseRequestHandler)
adminPurchaseRequestsRouter.patch(
  '/:requestId/review',
  requireRoles(['SystemAdmin', 'WarehouseStaff']),
  reviewPurchaseRequestHandler,
)
