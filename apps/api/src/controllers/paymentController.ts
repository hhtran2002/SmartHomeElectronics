import type { NextFunction, Request, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import { applyVnpayResult, buildVnpayPaymentUrl, getPayableVnpayOrder, verifyVnpayCallback } from '../services/vnpayService.js'

export function getClientIp(request: Request) {
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
  const raw = forwarded || request.socket.remoteAddress || '127.0.0.1'
  return raw === '::1' ? '127.0.0.1' : raw.replace('::ffff:', '')
}

const webOrigin = () => process.env.WEB_ORIGIN ?? 'http://localhost:5173'

// Browser is redirected here by VNPay after payment. Also applies the result (idempotent)
// so the flow works locally without a public IPN URL.
export async function vnpayReturn(request: Request, response: Response, next: NextFunction) {
  try {
    const result = verifyVnpayCallback(request.query)
    let status = 'invalid'
    if (result.valid) {
      const outcome = await applyVnpayResult(result)
      status = outcome === 'paid' || outcome === 'already-paid' ? 'success' : outcome
      if (outcome === 'failed' && result.responseCode === '24') status = 'cancelled'
    }
    const target = new URL(webOrigin())
    target.hash = `#/payment/result?status=${status}&orderCode=${encodeURIComponent(result.orderCode)}`
    response.redirect(target.toString())
  } catch (error) {
    next(error)
  }
}

// Server-to-server notification. Must answer with VNPay's RspCode/Message format.
export async function vnpayIpn(request: Request, response: Response) {
  try {
    const result = verifyVnpayCallback(request.query)
    if (!result.valid) {
      response.json({ RspCode: '97', Message: 'Invalid signature' })
      return
    }
    const outcome = await applyVnpayResult(result)
    if (outcome === 'order-not-found') response.json({ RspCode: '01', Message: 'Order not found' })
    else if (outcome === 'amount-mismatch') response.json({ RspCode: '04', Message: 'Invalid amount' })
    else if (outcome === 'already-paid') response.json({ RspCode: '02', Message: 'Order already confirmed' })
    else response.json({ RspCode: '00', Message: 'Confirm Success' })
  } catch {
    response.json({ RspCode: '99', Message: 'Unknown error' })
  }
}

// Customer pays again for an order still waiting for VNPay payment.
export async function createVnpayRetryUrl(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const orderCode = String(request.params.orderCode ?? '').trim()
    const order = await getPayableVnpayOrder(orderCode, request.user!.userId)
    if (!order) {
      response.status(404).json({ message: 'Đơn hàng không tồn tại hoặc không còn chờ thanh toán VNPay.' })
      return
    }
    const paymentUrl = buildVnpayPaymentUrl({ orderCode: order.orderCode, amount: order.amount, ipAddress: getClientIp(request) })
    response.json({ data: { paymentUrl } })
  } catch (error) {
    if (error instanceof Error) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}
