import { useEffect, useMemo, useState } from 'react'
import {
  confirmAdminBankPayment,
  confirmAdminOrderRefund,
  getAdminOrder,
  getAdminOrders,
  updateAdminOrderStatus,
} from '../api'
import type { AdminOrder, AdminOrderDetail } from '../types'
import { formatPrice } from '../utils'
import './AdminOrdersPage.css'

type Props = {
  roles: string[]
  token: string
}

function canManageOrders(roles: string[]) {
  return roles.includes('OrderAdmin') || roles.includes('SystemAdmin')
}

function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
}

export function AdminOrdersPage({ roles, token }: Props) {
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [updating, setUpdating] = useState(false)
  const [page, setPage] = useState(1)
  const [orderSearch, setOrderSearch] = useState('')
  const [orderStatusFilter, setOrderStatusFilter] = useState('All')
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('All')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const pageSize = 10

  const orderStatusOptions = useMemo(() => [...new Map(
    orders.map((order) => [order.orderStatusCode, order.orderStatusName]),
  ).entries()], [orders])
  const paymentStatusOptions = useMemo(() => [...new Map(
    orders.map((order) => [order.paymentStatusCode, order.paymentStatusName]),
  ).entries()], [orders])

  const filteredOrders = useMemo(() => {
    const query = normalizeSearchText(orderSearch.trim())
    const from = fromDate ? new Date(`${fromDate}T00:00:00`) : null
    const to = toDate ? new Date(`${toDate}T23:59:59.999`) : null
    return orders.filter((order) => {
      const createdAt = new Date(order.createdAt)
      const matchesSearch = !query || normalizeSearchText([
        order.orderCode,
        order.receiverName,
        order.receiverPhone,
        order.receiverEmail ?? '',
      ].join(' ')).includes(query)
      return matchesSearch
        && (orderStatusFilter === 'All' || order.orderStatusCode === orderStatusFilter)
        && (paymentStatusFilter === 'All' || order.paymentStatusCode === paymentStatusFilter)
        && (!from || createdAt >= from)
        && (!to || createdAt <= to)
    })
  }, [fromDate, orderSearch, orderStatusFilter, orders, paymentStatusFilter, toDate])

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize))
  const paginatedOrders = useMemo(() => {
    const start = (page - 1) * pageSize
    return filteredOrders.slice(start, start + pageSize)
  }, [filteredOrders, page])

  useEffect(() => {
    setPage(1)
  }, [fromDate, orderSearch, orderStatusFilter, paymentStatusFilter, toDate])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  useEffect(() => {
    if (!token || !canManageOrders(roles)) return

    setLoading(true)
    setError('')
    void getAdminOrders(token)
      .then((ordersPayload) => {
        setOrders(ordersPayload.data)
      })
      .catch((error) => setError(error instanceof Error ? error.message : 'Không tải được danh sách đơn.'))
      .finally(() => setLoading(false))
  }, [roles, token])

  function loadDetail(orderId: number) {
    setError('')
    void getAdminOrder(orderId, token)
      .then((payload) => setDetail(payload.data))
      .catch((error) => setError(error instanceof Error ? error.message : 'Không tải được chi tiết đơn.'))
  }

  async function changeStatus(orderStatusId: number) {
    if (!detail) return

    setUpdating(true)
    setError('')
    try {
      await updateAdminOrderStatus(detail.order.orderId, orderStatusId, token)
      const [ordersPayload, detailPayload] = await Promise.all([
        getAdminOrders(token),
        getAdminOrder(detail.order.orderId, token),
      ])
      setOrders(ordersPayload.data)
      setDetail(detailPayload.data)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không cập nhật được trạng thái đơn.')
    } finally {
      setUpdating(false)
    }
  }

  async function confirmBankPayment(transactionCode: string) {
    if (!detail || !transactionCode.trim()) return
    setUpdating(true)
    setError('')
    try {
      await confirmAdminBankPayment(detail.order.orderId, transactionCode.trim(), token)
      const [ordersPayload, detailPayload] = await Promise.all([
        getAdminOrders(token), getAdminOrder(detail.order.orderId, token),
      ])
      setOrders(ordersPayload.data)
      setDetail(detailPayload.data)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không xác nhận được thanh toán.')
    } finally { setUpdating(false) }
  }

  async function confirmOrderRefund() {
    if (!detail) return
    if (!window.confirm(`Xác nhận đã hoàn tiền ${formatPrice(detail.order.totalAmount)} cho đơn ${detail.order.orderCode}?`)) return
    setUpdating(true)
    setError('')
    try {
      await confirmAdminOrderRefund(detail.order.orderId, token)
      const [ordersPayload, detailPayload] = await Promise.all([
        getAdminOrders(token), getAdminOrder(detail.order.orderId, token),
      ])
      setOrders(ordersPayload.data)
      setDetail(detailPayload.data)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không xác nhận được hoàn tiền.')
    } finally { setUpdating(false) }
  }

  if (!token) {
    return <div className="status-card error">Bạn cần đăng nhập trước khi vào quản lý đơn hàng.</div>
  }

  if (!canManageOrders(roles)) {
    return <div className="status-card error">Tài khoản hiện tại chưa có quyền OrderAdmin hoặc SystemAdmin.</div>
  }

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Quản lý bán hàng</span>
          <h2>Xử lý đơn hàng</h2>
          <p>Xem danh sách đơn, kiểm tra chi tiết và cập nhật trạng thái xử lý.</p>
        </div>
      </section>

      {error && <div className="status-card error">{error}</div>}

      <section className="admin-product-filters admin-order-filters" aria-label="Tìm kiếm và lọc đơn hàng">
        <label className="admin-product-search">
          <span>Tìm kiếm</span>
          <input
            onChange={(event) => setOrderSearch(event.target.value)}
            placeholder="Mã đơn hàng, tên, số điện thoại hoặc email..."
            type="search"
            value={orderSearch}
          />
        </label>
        <label>
          <span>Trạng thái đơn</span>
          <select onChange={(event) => setOrderStatusFilter(event.target.value)} value={orderStatusFilter}>
            <option value="All">Tất cả trạng thái</option>
            {orderStatusOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label>
          <span>Thanh toán</span>
          <select onChange={(event) => setPaymentStatusFilter(event.target.value)} value={paymentStatusFilter}>
            <option value="All">Tất cả thanh toán</option>
            {paymentStatusOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label>
          <span>Từ ngày</span>
          <input max={toDate || undefined} onChange={(event) => setFromDate(event.target.value)} type="date" value={fromDate} />
        </label>
        <label>
          <span>Đến ngày</span>
          <input min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} type="date" value={toDate} />
        </label>
        <div className="admin-product-filter-result">
          <strong>{filteredOrders.length}</strong>
          <span>/ {orders.length} đơn</span>
          {(orderSearch || orderStatusFilter !== 'All' || paymentStatusFilter !== 'All' || fromDate || toDate) && (
            <button onClick={() => {
              setOrderSearch('')
              setOrderStatusFilter('All')
              setPaymentStatusFilter('All')
              setFromDate('')
              setToDate('')
            }} type="button">Xóa lọc</button>
          )}
        </div>
      </section>

      <section className="admin-orders-layout">
        <div className="admin-orders-list">
          {loading ? (
            <div className="status-card">Đang tải danh sách đơn...</div>
          ) : orders.length === 0 ? (
            <div className="status-card">Chưa có đơn hàng.</div>
          ) : filteredOrders.length === 0 ? (
            <div className="status-card">Không tìm thấy đơn hàng phù hợp với bộ lọc.</div>
          ) : (
            <div className="admin-order-table-scroll">
              <div className="admin-order-table">
                <div className="admin-order-table-header">
                  <span>Mã đơn hàng</span>
                  <span>Khách hàng</span>
                  <span className="admin-order-amount">Tổng tiền</span>
                  <span>Trạng thái</span>
                </div>

                {paginatedOrders.map((order) => (
                  <button
                    className={`admin-order-row ${detail?.order.orderId === order.orderId ? 'active' : ''}`}
                    key={order.orderId}
                    onClick={() => loadDetail(order.orderId)}
                    type="button"
                    aria-pressed={detail?.order.orderId === order.orderId}
                  >
                    <span>
                      <strong>{order.orderCode}</strong>
                    </span>
                    <span>
                      <strong>{order.receiverName}</strong>
                      <small>{order.receiverPhone}</small>
                      {order.receiverEmail && <small>{order.receiverEmail}</small>}
                    </span>
                    <span className="admin-order-amount">
                      <strong>{formatPrice(order.totalAmount)}</strong>
                    </span>
                    <span className="admin-order-status">
                      {order.orderStatusName}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {!loading && filteredOrders.length > 0 && (
            <div className="admin-pagination" style={{ display: 'flex', justifyContent: 'center', gap: '10px', marginTop: '16px', alignItems: 'center' }}>
              <button disabled={page <= 1} onClick={() => setPage((current) => current - 1)} style={{ padding: '6px 12px', borderRadius: '8px', cursor: 'pointer' }}>
                Trang trước
              </button>
              <span style={{ fontSize: '13px', color: '#64748b', fontWeight: '750' }}>Trang {page} / {totalPages} · {filteredOrders.length} đơn</span>
              <button disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)} style={{ padding: '6px 12px', borderRadius: '8px', cursor: 'pointer' }}>
                Trang sau
              </button>
            </div>
          )}
        </div>

        <aside className="admin-order-detail aa-receipt" aria-label="Chi tiết đơn hàng">
          <style>{`
            .admin-shell .admin-order-detail.aa-receipt {
              padding: 0; overflow: hidden; min-width: 0; border: 1px solid #d6e2dd;
              border-radius: 10px; background: #fff; color: #192e29;
              font-size: 13px; line-height: 1.5; overflow-wrap: anywhere;
              font-variant-numeric: tabular-nums;
            }
            .aa-receipt .ar-head { padding: 17px 19px; background: #e7f3ee; }
            .aa-receipt .ar-label { color: #236953; font-weight: 750; font-size: 10px; letter-spacing: .09em; text-transform: uppercase; }
            .aa-receipt .ar-code { font-size: 20px; font-weight: 750; letter-spacing: -.025em; line-height: 1.3; margin: 4px 0; }
            .aa-receipt .ar-muted { color: #556b63; font-size: 12px; }
            .aa-receipt .ar-block { padding: 15px 19px; border-top: 1px solid #e2ebe7; }
            .aa-receipt .ar-line { display: flex; gap: 6px 14px; justify-content: space-between; align-items: baseline; flex-wrap: wrap; }
            .aa-receipt .ar-person { margin: 5px 0 3px; font-size: 14px; }
            .aa-receipt .ar-person a { color: #11674f; font-size: 13px; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
            .aa-receipt .ar-note { background: #f6f8f7; padding: 8px 10px; margin-top: 10px; border-left: 3px solid #9bc6b7; white-space: pre-line; }
            .aa-receipt .ar-pay { display: flex; align-items: center; gap: 8px; justify-content: space-between; flex-wrap: wrap; margin-top: 6px; }
            .aa-receipt .ar-badge { background: #edf1f4; color: #394955; font-size: 11px; border-radius: 5px; font-weight: 700; padding: 4px 8px; }
            .aa-receipt .ar-badge[data-state="Pending"] { background: #fff2d9; color: #8a5404; }
            .aa-receipt .ar-badge[data-state="Success"] { background: #def4e8; color: #116346; }
            .aa-receipt .ar-badge[data-state="Failed"] { background: #fde7e4; color: #a13228; }
            .aa-receipt .ar-badge[data-state="RefundPending"] { background: #fff2d9; color: #9a3412; }
            .aa-receipt .ar-badge[data-state="Refunded"] { background: #e0f2fe; color: #075985; }
            .aa-receipt .ar-refund-btn { margin-top: 10px; width: 100%; padding: 9px 12px; border: 0; border-radius: 6px; background: #11674f; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; }
            .aa-receipt .ar-refund-btn:disabled { opacity: .6; cursor: not-allowed; }
            .admin-shell .aa-receipt .status-select { margin: 13px 0 0; gap: 5px; font-size: 12px; }
            .admin-shell .aa-receipt .status-select select { box-sizing: border-box; width: 100%; min-width: 0; padding: 9px 10px; font-size: 13px; border: 1px solid #c6d8d0; border-radius: 6px; color: #193b30; background: #fafcfb; }
            .aa-receipt .ar-item { padding: 10px 0; border-bottom: 1px dashed #dbe6e1; }
            .aa-receipt .ar-item:last-child { padding-bottom: 0; border: 0; }
            .aa-receipt .ar-item .ar-line { margin-top: 5px; }
            .aa-receipt .ar-costs { display: grid; gap: 6px; }
            .aa-receipt .ar-total { background: #e7f3ee; color: #105c47; padding: 14px 19px; font-size: 14px; font-weight: 700; }
            .aa-receipt .ar-total strong { font-size: 21px; letter-spacing: -.025em; }
          `}</style>
          {!detail ? (
            <div className="status-card">Chọn một đơn để xem chi tiết.</div>
          ) : (
            <>
              <div className="ar-head">
                <div className="ar-label">Chi tiết đơn hàng</div>
                <h3 className="ar-code">{detail.order.orderCode}</h3>
                <div className="ar-muted">Ngày đặt · {new Date(detail.order.createdAt).toLocaleString('vi-VN', {
                  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
                })}</div>
              </div>
              <div className="ar-block">
                <div className="ar-label">Người nhận</div>
                <div className="ar-line ar-person">
                  <strong>{detail.order.receiverName}</strong>
                  <a href={`tel:${detail.order.receiverPhone}`}>{detail.order.receiverPhone}</a>
                </div>
                <div>{detail.order.shippingAddress}</div>
                {detail.order.note?.trim() && <div className="ar-note"><strong>Ghi chú: </strong>{detail.order.note}</div>}
              </div>
              <div className="ar-block">
                <div className="ar-label">Thanh toán</div>
                <div className="ar-pay">
                  <span>{detail.order.paymentMethodName || 'Chưa có phương thức'}</span>
                  <span className="ar-badge" data-state={detail.order.paymentStatusCode}>{detail.order.paymentStatusName}</span>
                </div>
                {detail.order.paymentStatusCode === 'RefundPending' && (
                  <button
                    className="ar-refund-btn"
                    disabled={updating}
                    onClick={() => void confirmOrderRefund()}
                    type="button"
                  >
                    {updating ? 'Đang xử lý...' : 'Xác nhận đã hoàn tiền'}
                  </button>
                )}
                {detail.order.paymentMethodCode === 'BANK_TRANSFER' && detail.order.paymentStatusCode === 'Pending' && (
                  <label className="status-select">
                    Trạng thái thanh toán
                    <select
                      disabled={updating}
                      value={detail.order.paymentStatusCode}
                      onChange={(event) => {
                        if (event.target.value !== 'Success') return
                        const transactionCode = window.prompt('Nhập mã giao dịch sau khi đã kiểm tra tiền về tài khoản ngân hàng:')?.trim()
                        if (transactionCode) void confirmBankPayment(transactionCode)
                      }}
                    >
                      <option value="Pending">{detail.order.paymentStatusName}</option>
                      <option value="Success">Đã nhận chuyển khoản</option>
                    </select>
                  </label>
                )}

                <label className="status-select">
                  Trạng thái đơn
                  <select
                    disabled={updating || detail.availableTransitions.length === 0}
                    value={detail.order.orderStatusId}
                    onChange={(event) => void changeStatus(Number(event.target.value))}
                  >
                    <option disabled value={detail.order.orderStatusId}>{detail.order.orderStatusName}</option>
                    {detail.availableTransitions.map((status) => (
                      <option disabled={status.code === 'Shipping'} key={status.id} value={status.id}>
                        {status.name}{status.code === 'Shipping' ? ' — kho xác nhận' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="ar-block">
                <div className="ar-label">Sản phẩm ({detail.items.length})</div>
                {detail.items.map((item) => (
                  <div className="ar-item" key={item.orderDetailId}>
                    <strong>{item.productName}</strong>
                    <div className="ar-muted">SKU {item.skuCode}</div>
                    <div className="ar-line">
                      <span className="ar-muted">{item.quantity} × {formatPrice(item.unitPrice)}</span>
                      <strong>{formatPrice(item.lineTotal)}</strong>
                    </div>
                    {item.discountAmount > 0 && <div className="ar-muted">Đã giảm {formatPrice(item.discountAmount)} cho dòng này</div>}
                  </div>
                ))}
              </div>
              <div className="ar-block ar-costs">
                <div className="ar-line"><span>Tạm tính</span><strong>{formatPrice(detail.order.subtotalAmount)}</strong></div>
                {detail.order.discountAmount > 0 && (
                  <div className="ar-line"><span>Giảm giá đơn hàng</span><strong>−{formatPrice(detail.order.discountAmount)}</strong></div>
                )}
                <div className="ar-line"><span>Phí giao hàng</span><strong>{formatPrice(detail.order.shippingFee)}</strong></div>
              </div>
              <div className="ar-line ar-total"><span>Tổng tiền</span><strong>{formatPrice(detail.order.totalAmount)}</strong></div>
            </>
          )}
        </aside>
      </section>
    </>
  )
}
