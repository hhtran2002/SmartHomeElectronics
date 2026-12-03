import { Router } from 'express'
import { vnpayIpn, vnpayReturn } from '../controllers/paymentController.js'

export const paymentsRouter = Router()

paymentsRouter.get('/vnpay/return', vnpayReturn)
paymentsRouter.get('/vnpay/ipn', vnpayIpn)
