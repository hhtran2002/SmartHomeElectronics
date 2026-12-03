import { useState } from 'react'
import { retryVnpayPayment } from '../api'

const messages: Record<string, { title: string; text: string; ok: boolean }> = {
  success: { title: 'Thanh toán thành công', text: 'Đơn hàng đã được xác nhận và đang được xử lý.', ok: true },
  cancelled: { title: 'Bạn đã hủy thanh toán', text: 'Đơn hàng vẫn được giữ, bạn có thể thanh toán lại.', ok: false },
  failed: { title: 'Thanh toán chưa thành công', text: 'Giao dịch thất bại hoặc hết hạn. Bạn có thể thử thanh toán lại.', ok: false },
  'amount-mismatch': { title: 'Số tiền không khớp', text: 'Hệ thống từ chối giao dịch do số tiền không khớp với đơn hàng.', ok: false },
  'order-not-found': { title: 'Không tìm thấy đơn hàng', text: 'Mã đơn hàng không tồn tại hoặc không dùng VNPay.', ok: false },
  invalid: { title: 'Chữ ký không hợp lệ', text: 'Không thể xác thực phản hồi từ VNPay.', ok: false },
}

export function PaymentResultPage({ hash, token }: { hash: string; token: string }) {
  const params = new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '')
  const status = params.get('status') ?? 'invalid'
  const orderCode = params.get('orderCode') ?? ''
  const info = messages[status] ?? messages.invalid
  const [retrying, setRetrying] = useState(false)
  const [error, setError] = useState('')

  async function retry() {
    setRetrying(true)
    setError('')
    try {
      const result = await retryVnpayPayment(orderCode, token)
      window.location.href = result.data.paymentUrl
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được liên kết thanh toán.')
      setRetrying(false)
    }
  }

  return (
    <main className="checkout-page commerce-flow-page">
      <div className={`status-card ${info.ok ? 'success-card' : ''}`}>
        <h3>{info.title}</h3>
        {orderCode && <p>Mã đơn: {orderCode}</p>}
        <p>{info.text}</p>
        {error && <p className="form-error">{error}</p>}
        {!info.ok && orderCode && status !== 'order-not-found' && status !== 'invalid' && token && (
          <button disabled={retrying} onClick={retry}>{retrying ? 'Đang chuyển...' : 'Thanh toán lại'}</button>
        )}
        <button onClick={() => { window.location.hash = '#/products' }}>Tiếp tục mua sắm</button>
      </div>
    </main>
  )
}
