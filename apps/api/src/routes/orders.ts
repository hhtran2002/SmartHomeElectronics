import { Router } from 'express'
import { requireAuth } from '../auth.js'
import { createOrder } from '../controllers/orderController.js'
import { createVnpayRetryUrl } from '../controllers/paymentController.js'

export const ordersRouter = Router()

ordersRouter.post('/', requireAuth, createOrder)
ordersRouter.post('/:orderCode/vnpay-url', requireAuth, createVnpayRetryUrl)
