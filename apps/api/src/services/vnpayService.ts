import crypto from 'node:crypto'
import sql from 'mssql/msnodesqlv8.js'
import { getPool } from '../config/database.js'

// VNPay sandbox integration (HMAC-SHA512, API version 2.1.0).
// TxnRef format: <orderCode>T<timestamp> so each payment attempt is unique.

type VnpParams = Record<string, string>

function getConfig() {
  const tmnCode = process.env.VNPAY_TMN_CODE?.trim()
  const hashSecret = process.env.VNPAY_HASH_SECRET?.trim()
  const payUrl = process.env.VNPAY_URL?.trim() || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
  const returnUrl = process.env.VNPAY_RETURN_URL?.trim() || 'http://localhost:3000/api/payments/vnpay/return'
  if (!tmnCode || !hashSecret) return null
  return { tmnCode, hashSecret, payUrl, returnUrl }
}

export function isVnpayConfigured() {
  return getConfig() !== null
}

function encode(value: string) {
  return encodeURIComponent(value).replace(/%20/g, '+')
}

function sortAndStringify(params: VnpParams) {
  return Object.keys(params)
    .sort()
    .map((key) => `${encode(key)}=${encode(params[key])}`)
    .join('&')
}

function sign(data: string, secret: string) {
  return crypto.createHmac('sha512', secret).update(Buffer.from(data, 'utf-8')).digest('hex')
}

// VNPay expects yyyyMMddHHmmss in GMT+7.
function formatVnpDate(date: Date) {
  const local = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  return local.toISOString().replace(/[-:T]/g, '').slice(0, 14)
}

export function buildVnpayPaymentUrl(input: { orderCode: string; amount: number; ipAddress: string }) {
  const config = getConfig()
  if (!config) throw new Error('Chưa cấu hình VNPay. Cần VNPAY_TMN_CODE và VNPAY_HASH_SECRET trong file .env.')

  const now = new Date()
  const params: VnpParams = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: config.tmnCode,
    vnp_Amount: String(Math.round(input.amount) * 100),
    vnp_CurrCode: 'VND',
    vnp_TxnRef: `${input.orderCode}T${now.getTime()}`,
    vnp_OrderInfo: `Thanh toan don hang ${input.orderCode}`,
    vnp_OrderType: 'other',
    vnp_Locale: 'vn',
    vnp_ReturnUrl: config.returnUrl,
    vnp_IpAddr: input.ipAddress,
    vnp_CreateDate: formatVnpDate(now),
    vnp_ExpireDate: formatVnpDate(new Date(now.getTime() + 15 * 60 * 1000)),
  }

  const query = sortAndStringify(params)
  return `${config.payUrl}?${query}&vnp_SecureHash=${sign(query, config.hashSecret)}`
}

export type VnpayVerifyResult = {
  valid: boolean
  orderCode: string
  amount: number
  success: boolean
  responseCode: string
  transactionNo: string
}

export function verifyVnpayCallback(rawQuery: Record<string, unknown>): VnpayVerifyResult {
  const config = getConfig()
  const params: VnpParams = {}
  for (const [key, value] of Object.entries(rawQuery)) {
    if (key.startsWith('vnp_') && typeof value === 'string') params[key] = value
  }

  const receivedHash = params.vnp_SecureHash ?? ''
  delete params.vnp_SecureHash
  delete params.vnp_SecureHashType

  const txnRef = params.vnp_TxnRef ?? ''
  const result: VnpayVerifyResult = {
    valid: false,
    orderCode: txnRef.split('T')[0],
    amount: Number(params.vnp_Amount ?? 0) / 100,
    success: false,
    responseCode: params.vnp_ResponseCode ?? '',
    transactionNo: params.vnp_TransactionNo ?? '',
  }
  if (!config || !receivedHash) return result

  const expected = sign(sortAndStringify(params), config.hashSecret)
  result.valid = expected.toLowerCase() === receivedHash.toLowerCase()
  result.success = result.valid && params.vnp_ResponseCode === '00' && params.vnp_TransactionStatus === '00'
  return result
}

export type ApplyPaymentOutcome = 'paid' | 'already-paid' | 'order-not-found' | 'amount-mismatch' | 'failed'

/**
 * Idempotent: safe to call from both the browser return URL and the IPN.
 * On success moves the order PendingPayment -> Confirmed and the payment to Success.
 */
export async function applyVnpayResult(result: VnpayVerifyResult): Promise<ApplyPaymentOutcome> {
  const pool = await getPool()
  const transaction = new sql.Transaction(pool)

  try {
    await transaction.begin()
    const tx = () => new sql.Request(transaction)

    const found = await tx()
      .input('orderCode', sql.VarChar(50), result.orderCode)
      .query(`
        SELECT TOP (1)
          so.OrderId, so.OrderStatusId, so.TotalAmount, os.StatusCode AS OrderStatusCode,
          ps.StatusCode AS PaymentStatusCode, pm.MethodCode
        FROM dbo.SalesOrder so WITH (UPDLOCK, ROWLOCK)
        INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
        INNER JOIN dbo.Payment p ON p.OrderId = so.OrderId
        INNER JOIN dbo.PaymentStatus ps ON ps.PaymentStatusId = p.PaymentStatusId
        INNER JOIN dbo.PaymentMethod pm ON pm.PaymentMethodId = p.PaymentMethodId
        WHERE so.OrderCode = @orderCode
        ORDER BY p.PaymentId DESC
      `)

    const order = found.recordset[0] as
      | { OrderId: number; OrderStatusId: number; TotalAmount: number; OrderStatusCode: string; PaymentStatusCode: string; MethodCode: string }
      | undefined

    if (!order || order.MethodCode !== 'VNPAY') {
      await transaction.rollback()
      return 'order-not-found'
    }
    if (order.PaymentStatusCode === 'Success') {
      await transaction.rollback()
      return 'already-paid'
    }
    if (!result.success) {
      await transaction.rollback()
      return 'failed'
    }
    if (Math.round(Number(order.TotalAmount)) !== Math.round(result.amount)) {
      await transaction.rollback()
      return 'amount-mismatch'
    }
    if (order.OrderStatusCode !== 'PendingPayment') {
      // e.g. order was cancelled while the customer was paying
      await transaction.rollback()
      return 'failed'
    }

    const statuses = await tx().query(`
      SELECT
        (SELECT PaymentStatusId FROM dbo.PaymentStatus WHERE StatusCode = 'Success') AS PaymentStatusId,
        (SELECT OrderStatusId FROM dbo.OrderStatus WHERE StatusCode = 'Confirmed') AS ConfirmedOrderStatusId
    `)
    const paymentStatusId = Number(statuses.recordset[0]?.PaymentStatusId)
    const confirmedOrderStatusId = Number(statuses.recordset[0]?.ConfirmedOrderStatusId)
    if (!paymentStatusId || !confirmedOrderStatusId) throw new Error('Thiếu cấu hình trạng thái thanh toán.')

    await tx()
      .input('orderId', sql.BigInt, order.OrderId)
      .input('paymentStatusId', sql.TinyInt, paymentStatusId)
      .input('transactionCode', sql.VarChar(255), `VNPAY-${result.transactionNo}`)
      .query(`
        UPDATE dbo.Payment
        SET PaymentStatusId = @paymentStatusId, TransactionCode = @transactionCode, PaidAt = SYSDATETIME()
        WHERE OrderId = @orderId
      `)

    await tx()
      .input('orderId', sql.BigInt, order.OrderId)
      .input('paymentStatusId', sql.TinyInt, paymentStatusId)
      .input('confirmedOrderStatusId', sql.TinyInt, confirmedOrderStatusId)
      .query(`
        UPDATE dbo.SalesOrder
        SET PaymentStatusId = @paymentStatusId, OrderStatusId = @confirmedOrderStatusId, UpdatedAt = SYSDATETIME()
        WHERE OrderId = @orderId
      `)

    await tx()
      .input('orderId', sql.BigInt, order.OrderId)
      .input('fromStatusId', sql.TinyInt, order.OrderStatusId)
      .input('toStatusId', sql.TinyInt, confirmedOrderStatusId)
      .query(`
        INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatusId, ToStatusId, ChangedByUserId, Note, ChangedAt)
        VALUES (@orderId, @fromStatusId, @toStatusId, NULL, N'Thanh toán VNPay thành công (tự động xác nhận)', SYSDATETIME())
      `)

    await transaction.commit()
    return 'paid'
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }
}

/** Used for "pay again": returns amount only if order belongs to user and still awaits VNPay payment. */
export async function getPayableVnpayOrder(orderCode: string, userId: number) {
  const pool = await getPool()
  const result = await pool
    .request()
    .input('orderCode', sql.VarChar(50), orderCode)
    .input('userId', sql.BigInt, userId)
    .query(`
      SELECT TOP (1) so.OrderCode, so.TotalAmount
      FROM dbo.SalesOrder so
      INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
      INNER JOIN dbo.Payment p ON p.OrderId = so.OrderId
      INNER JOIN dbo.PaymentMethod pm ON pm.PaymentMethodId = p.PaymentMethodId
      INNER JOIN dbo.CustomerProfile cp ON cp.CustomerId = so.CustomerId
      WHERE so.OrderCode = @orderCode AND cp.UserId = @userId
        AND os.StatusCode = 'PendingPayment' AND pm.MethodCode = 'VNPAY'
    `)
  const row = result.recordset[0] as { OrderCode: string; TotalAmount: number } | undefined
  return row ? { orderCode: row.OrderCode, amount: Number(row.TotalAmount) } : null
}
