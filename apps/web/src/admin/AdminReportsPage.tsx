import { useEffect, useMemo, useState } from 'react'
import {
  getAdminReports,
  getCustomerSalesReport,
  getSerialProfitReport,
  searchReportCustomers,
  getAiEvaluationReport,
  runAiEvaluationBenchmark,
} from '../api'
import type { AdminReports, CustomerSalesReport, ReportCustomerSummary } from '../types'
import { formatPrice } from '../utils'

type Props = { roles: string[]; token: string }
type ReportMode = 'time' | 'customer' | 'product' | 'order-status' | 'inventory' | 'profit' | 'ai-eval'

type ProfitReportData = {
  summary: {
    totalUnitsSold: number
    totalRevenue: number
    totalCost: number
    totalGrossProfit: number
    grossMarginPercentage: number
  }
  items: Array<{
    serialId: number
    serialNumber: string
    productId: number
    productName: string
    categoryName: string
    skuId: number
    skuCode: string
    costPrice: number
    soldPrice: number
    profit: number
    marginPercentage: number
    orderId: number | null
    orderCode: string | null
    soldAt: string | null
  }>
}

type AiEvaluationData = {
  executedAt: string
  methodology?: {
    textSearch: string
    imageSearch: string
    recommendation: string
  }
  summary: {
    textSearch: {
      k: number
      precisionAtK: number
      recallAtK: number
      mrr: number
      sampleCount: number
    }
    imageSearch: {
      k: number
      precisionAtK: number
      recallAtK: number
      mrr?: number
      sampleCount: number
    }
    recommendation: {
      k: number
      precisionAtK: number
      recallAtK: number
      hitRateAtK: number
      ndcgAtK: number
      sampleCount: number
    }
    overallScore: number
  }
  cases: Array<{
    id: string
    name: string
    type: 'text' | 'image' | 'recommendation'
    query: string
    targetId?: number
    queryImageId?: number
    expectedProductIds: number[]
    retrievedProductIds: number[]
    precision: number
    recall: number
    reciprocalRank: number
    hit: boolean
    ndcg?: number
  }>
}

function canViewReports(roles: string[]) {
  return roles.includes('OrderAdmin') || roles.includes('SystemAdmin')
}

function defaultRange() {
  const now = new Date()
  const from = new Date(now)
  from.setDate(from.getDate() - 29)
  return { fromDate: from.toISOString().slice(0, 10), toDate: now.toISOString().slice(0, 10) }
}

function formatReportDate(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('vi-VN', {
    weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
  })
}

export function AdminReportsPage({ roles, token }: Props) {
  const [mode, setMode] = useState<ReportMode>('time')
  const [filters, setFilters] = useState(defaultRange)
  const [reports, setReports] = useState<AdminReports | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [productSearch, setProductSearch] = useState('')
  const [customerSearch, setCustomerSearch] = useState('')
  const [customers, setCustomers] = useState<ReportCustomerSummary[]>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState(0)
  const [customerReport, setCustomerReport] = useState<CustomerSalesReport | null>(null)
  const [expandedOrderId, setExpandedOrderId] = useState<number | null>(null)

  // Profit / Loss report state
  const [profitReport, setProfitReport] = useState<ProfitReportData | null>(null)
  const [profitSearch, setProfitSearch] = useState('')

  // AI Evaluation benchmark state
  const [aiReport, setAiReport] = useState<AiEvaluationData | null>(null)
  const [evalRunning, setEvalRunning] = useState(false)
  const [evalFilterType, setEvalFilterType] = useState<'all' | 'text' | 'image' | 'recommendation'>('all')
  const [inventoryStatusFilter, setInventoryStatusFilter] = useState<'all' | 'OutOfStock' | 'LowStock' | 'Healthy'>('all')

  const products = useMemo(() => {
    const query = productSearch.trim().toLocaleLowerCase('vi-VN')
    return (reports?.topProducts ?? []).filter((item) => !query
      || item.productName.toLocaleLowerCase('vi-VN').includes(query)
      || item.skuCode.toLocaleLowerCase('vi-VN').includes(query))
  }, [productSearch, reports])

  const filteredProfitItems = useMemo(() => {
    if (!profitReport?.items) return []
    const q = profitSearch.trim().toLowerCase()
    if (!q) return profitReport.items
    return profitReport.items.filter((item) =>
      item.serialNumber.toLowerCase().includes(q)
      || item.productName.toLowerCase().includes(q)
      || item.skuCode.toLowerCase().includes(q)
      || (item.orderCode && item.orderCode.toLowerCase().includes(q))
    )
  }, [profitReport, profitSearch])

  const filteredCases = useMemo(() => {
    if (!aiReport?.cases) return []
    if (evalFilterType === 'all') return aiReport.cases
    return aiReport.cases.filter((c) => c.type === evalFilterType)
  }, [aiReport, evalFilterType])

  async function loadReports() {
    setLoading(true)
    setError('')
    try {
      if (mode === 'profit') {
        const profitPayload = await getSerialProfitReport(token, {
          fromDate: filters.fromDate,
          toDate: filters.toDate,
          search: profitSearch.trim() || undefined,
        })
        setProfitReport(profitPayload.data)
      } else if (mode === 'ai-eval') {
        const evalPayload = await getAiEvaluationReport(token)
        setAiReport(evalPayload.data)
      } else {
        const payload = await getAdminReports(token, filters)
        setReports(payload.data)
        if (selectedCustomerId) await loadCustomerDetail(selectedCustomerId)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không tải được báo cáo.')
    } finally { setLoading(false) }
  }

  async function handleRunBenchmark() {
    setEvalRunning(true)
    setError('')
    try {
      const res = await runAiEvaluationBenchmark(token)
      setAiReport(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không chạy được benchmark kiểm thử AI.')
    } finally {
      setEvalRunning(false)
    }
  }

  async function findCustomers() {
    setLoading(true)
    setError('')
    try {
      const payload = await searchReportCustomers(token, filters, customerSearch)
      setCustomers(payload.data)
      const nextId = payload.data.some((item) => item.customerId === selectedCustomerId)
        ? selectedCustomerId : (payload.data[0]?.customerId ?? 0)
      setSelectedCustomerId(nextId)
      if (nextId) await loadCustomerDetail(nextId)
      else setCustomerReport(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không tìm được khách hàng.')
    } finally { setLoading(false) }
  }

  async function loadCustomerDetail(customerId: number) {
    if (!customerId) { setCustomerReport(null); return }
    setExpandedOrderId(null)
    const payload = await getCustomerSalesReport(token, customerId, filters)
    setCustomerReport(payload.data)
  }

  useEffect(() => {
    if (!token || !canViewReports(roles)) return
    void loadReports()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles, token, mode])

  useEffect(() => {
    if (mode === 'customer' && customers.length === 0 && token) void findCustomers()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  if (!token) return <div className="status-card error">Bạn cần đăng nhập trước khi xem báo cáo.</div>
  if (!canViewReports(roles)) return <div className="status-card error">Tài khoản hiện tại chưa có quyền xem báo cáo.</div>

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Báo cáo thống kê & Đánh giá mô hình AI</span>
          <h2>Theo thời gian, khách hàng, mặt hàng, lợi nhuận & chất lượng AI</h2>
          <p>Thống kê số liệu doanh số kinh doanh và bảng đánh giá độ chính xác của các mô hình AI theo chuẩn đề cương tốt nghiệp.</p>
        </div>
      </section>

      <nav className="report-mode-tabs" aria-label="Chọn loại báo cáo">
        <button className={mode === 'time' ? 'active' : ''} onClick={() => setMode('time')}>Theo thời gian</button>
        <button className={mode === 'customer' ? 'active' : ''} onClick={() => setMode('customer')}>Theo khách hàng</button>
        <button className={mode === 'product' ? 'active' : ''} onClick={() => setMode('product')}>Theo mặt hàng</button>
        <button className={mode === 'order-status' ? 'active' : ''} onClick={() => setMode('order-status')}>Tình trạng đơn hàng</button>
        <button className={mode === 'inventory' ? 'active' : ''} onClick={() => setMode('inventory')}>Tình trạng tồn kho</button>
        <button className={mode === 'profit' ? 'active' : ''} onClick={() => setMode('profit')}>Lợi nhuận (Lãi / Lỗ)</button>
        <button className={mode === 'ai-eval' ? 'active' : ''} onClick={() => setMode('ai-eval')}>🤖 Đánh giá mô hình AI</button>
      </nav>

      {mode !== 'ai-eval' ? (
        <section className="report-filter-card">
          <label>Từ ngày<input type="date" value={filters.fromDate} onChange={(event) => setFilters((current) => ({ ...current, fromDate: event.target.value }))} /></label>
          <label>Đến ngày<input type="date" value={filters.toDate} onChange={(event) => setFilters((current) => ({ ...current, toDate: event.target.value }))} /></label>
          <button disabled={loading} onClick={() => void loadReports()}>{loading ? 'Đang tải...' : 'Xem báo cáo'}</button>
        </section>
      ) : (
        <section className="report-filter-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <span style={{ fontSize: '13px', color: '#64748b' }}>
              Thời điểm chạy kiểm thử gần nhất: <strong style={{ color: '#0f172a' }}>{aiReport?.executedAt ? new Date(aiReport.executedAt).toLocaleString('vi-VN') : 'Đang tải hoặc chưa có'}</strong>
            </span>
          </div>
          <button
            type="button"
            disabled={evalRunning || loading}
            onClick={() => void handleRunBenchmark()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              background: '#0284c7',
              color: '#fff',
              border: 'none',
              padding: '8px 18px',
              borderRadius: '6px',
              fontWeight: 600,
              cursor: evalRunning ? 'not-allowed' : 'pointer',
              boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
            }}
          >
            {evalRunning ? `🔄 Đang kiểm thử ${aiReport?.cases.length ?? 22} kịch bản...` : '▶️ Chạy lại kiểm thử Benchmark'}
          </button>
        </section>
      )}

      {error && <div className="status-card error">{error}</div>}
      {loading && (mode === 'ai-eval' ? !aiReport : !reports) && <div className="status-card">Đang tải dữ liệu báo cáo...</div>}

      {reports && mode === 'time' && (
        <>
          <section className="admin-metrics report-metrics">
            <div><span>Tổng đơn</span><strong>{reports.summary.totalOrders}</strong></div>
            <div><span>Giá trị đơn chưa hủy</span><strong>{formatPrice(reports.summary.grossRevenue)}</strong></div>
            <div><span>Giá trị đã thanh toán</span><strong>{formatPrice(reports.summary.paidRevenue)}</strong></div>
            <div><span>TB đơn chưa hủy</span><strong>{formatPrice(reports.summary.averageOrderValue)}</strong></div>
            <div><span>Đơn hủy</span><strong>{reports.summary.cancelledOrders}</strong></div>
          </section>
          <section className="admin-panel-card">
            <div className="section-heading compact"><div><span className="eyebrow">Theo thời gian</span><h3>Kết quả bán hàng từng ngày</h3></div></div>
            <div className="report-time-definitions">
              <p><strong>Giá trị đơn chưa hủy</strong><span>Tổng tiền của các đơn được tạo trong ngày và chưa bị hủy, bao gồm phí vận chuyển; có thể gồm đơn chưa thanh toán nên không phải doanh thu thực nhận.</span></p>
              <p><strong>Tiền hàng đã xuất kho</strong><span>Tiền hàng sau giảm giá, không gồm phí vận chuyển, của các đơn tạo trong ngày đang giao hoặc đã hoàn thành.</span></p>
            </div>
            <div className="report-time-table">
              <div className="report-time-header" aria-hidden="true">
                <span>Ngày ghi nhận</span><span>Số đơn</span><span>Giá trị đơn chưa hủy</span><span>Tiền hàng đã xuất kho</span>
              </div>
              {reports.salesByDay.length === 0 ? <p className="form-hint">Chưa có đơn trong khoảng ngày này.</p> : reports.salesByDay.map((row) => (
                <div className="report-time-row" key={row.reportDate}>
                  <strong>{formatReportDate(row.reportDate)}</strong>
                  <span><small>Số đơn</small>{row.orderCount} đơn</span>
                  <span><small>Giá trị đơn chưa hủy</small>{formatPrice(row.revenue)}</span>
                  <span><small>Tiền hàng đã xuất kho</small>{formatPrice(row.fulfilledRevenue)}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {reports && mode === 'product' && (
        <section className="admin-panel-card">
          <div className="section-heading compact"><div><span className="eyebrow">Theo mặt hàng</span><h3>Số lượng và giá trị đơn theo mặt hàng</h3><p>Giá trị tiền hàng sau khuyến mãi sản phẩm trên các đơn chưa hủy; chưa phân bổ mã giảm giá cấp đơn.</p></div></div>
          <label className="report-search">Tìm mặt hàng<input value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Tên sản phẩm hoặc mã SKU" /></label>
          <div className="report-list">
            {products.length === 0 ? <p className="form-hint">Không có mặt hàng phù hợp.</p> : products.map((item) => (
              <div key={`${item.skuId}-${item.skuCode}`}><span><strong>{item.productName}</strong><small>SKU {item.skuCode} · Đã bán {item.quantitySold}</small></span><strong>{formatPrice(item.revenue)}</strong></div>
            ))}
          </div>
        </section>
      )}

      {mode === 'customer' && (
        <>
          <section className="customer-report-picker">
            <label>Tìm khách hàng<input value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} placeholder="Họ tên, số điện thoại hoặc email" /></label>
            <button disabled={loading} onClick={() => void findCustomers()}>Tìm</button>
            <label>Chọn khách hàng
              <select value={selectedCustomerId} onChange={(event) => { const id = Number(event.target.value); setSelectedCustomerId(id); void loadCustomerDetail(id) }}>
                <option value={0}>Chọn khách hàng</option>
                {customers.map((customer) => <option key={customer.customerId} value={customer.customerId}>{customer.customerName} — {customer.phone || customer.email || `#${customer.customerId}`}</option>)}
              </select>
            </label>
          </section>
          {customerReport && (
            <>
              <section className="admin-metrics report-metrics customer-metrics">
                <div><span>Khách hàng</span><strong>{customerReport.customer.customerName}</strong></div>
                <div><span>Số đơn đã mua</span><strong>{customerReport.customer.orderCount}</strong></div>
                <div><span>Tổng giá trị mua</span><strong>{formatPrice(customerReport.customer.totalSpent)}</strong></div>
                <div><span>Đã thanh toán</span><strong>{formatPrice(customerReport.customer.paidAmount)}</strong></div>
                <div><span>Trung bình/đơn</span><strong>{formatPrice(customerReport.customer.averageOrderValue)}</strong></div>
              </section>
              <section className="admin-panel-card">
                <div className="section-heading compact"><div><span className="eyebrow">Chi tiết khách hàng</span><h3>{customerReport.customer.phone || 'Chưa có SĐT'} · {customerReport.customer.email || 'Chưa có email'}</h3></div></div>
                <div className="report-order-list">
                  {customerReport.orders.length === 0 ? <p className="form-hint">Khách hàng chưa có đơn trong khoảng thời gian này.</p> : customerReport.orders.map((order) => (
                    <article className={expandedOrderId === order.orderId ? 'expanded' : ''} key={order.orderId}>
                      <button
                        className="report-order-summary"
                        type="button"
                        aria-expanded={expandedOrderId === order.orderId}
                        onClick={() => setExpandedOrderId((current) => current === order.orderId ? null : order.orderId)}
                      >
                        <span><strong>{order.orderCode}</strong><small>{new Date(order.createdAt).toLocaleDateString('vi-VN')} · {order.totalQuantity} sản phẩm · {order.orderStatusName} · {order.paymentStatusName}</small></span>
                        <strong>{formatPrice(order.totalAmount)}</strong>
                        <span className="report-order-chevron" aria-hidden="true">⌄</span>
                      </button>
                      {expandedOrderId === order.orderId && (
                        <div className="report-order-items">
                          <div className="report-order-item report-order-item-header" aria-hidden="true">
                            <span>Mặt hàng</span><span>Đơn giá</span><span>Số lượng</span><span>Thành tiền</span>
                          </div>
                          {(order.items ?? []).map((item) => (
                            <div className="report-order-item" key={item.orderDetailId}>
                              <span><strong>{item.productName}</strong><small>SKU {item.skuCode}</small></span>
                              <span data-label="Đơn giá">{formatPrice(item.unitPrice)}</span>
                              <span data-label="Số lượng">{item.quantity}</span>
                              <strong data-label="Thành tiền">{formatPrice(item.lineTotal)}</strong>
                            </div>
                          ))}
                          {(order.items ?? []).length === 0 && <p className="form-hint">Đơn hàng chưa có chi tiết mặt hàng.</p>}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            </>
          )}
        </>
      )}

      {reports && mode === 'order-status' && (
        <>
          <section className="admin-metrics report-metrics">
            <div><span>Tổng đơn trong kỳ</span><strong>{reports.summary.totalOrders}</strong></div>
            <div><span>Đơn chưa hủy</span><strong>{reports.summary.totalOrders - reports.summary.cancelledOrders}</strong></div>
            <div><span>Đơn đã hủy</span><strong style={{ color: '#dc2626' }}>{reports.summary.cancelledOrders}</strong></div>
            <div><span>Giá trị đơn chưa hủy</span><strong>{formatPrice(reports.summary.grossRevenue)}</strong></div>
          </section>
          <section className="admin-panel-card">
            <div className="section-heading compact">
              <div>
                <span className="eyebrow">Phân bố trạng thái đơn hàng</span>
                <h3>Thống kê số lượng & giá trị theo tình trạng đơn hàng</h3>
              </div>
            </div>
            {reports.orderStatuses.length === 0 ? (
              <p className="form-hint">Chưa có đơn hàng nào trong khoảng thời gian đã chọn.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '14px' }}>
                {reports.orderStatuses.map((status) => {
                  const pct = reports.summary.totalOrders > 0
                    ? Math.round((Number(status.orderCount) / Number(reports.summary.totalOrders)) * 100)
                    : 0
                  const barColor = status.statusCode === 'Completed'
                    ? '#16a34a'
                    : status.statusCode === 'Cancelled'
                      ? '#dc2626'
                      : status.statusCode === 'Shipping'
                        ? '#0284c7'
                        : '#f59e0b'
                  return (
                    <div key={status.statusCode} style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '12px', flexWrap: 'wrap' }}>
                        <div>
                          <strong style={{ color: '#0f172a', fontSize: '14px' }}>{status.statusName}</strong>
                          <small style={{ marginLeft: '8px', color: '#64748b' }}>({status.statusCode})</small>
                        </div>
                        <div style={{ display: 'flex', gap: '16px', alignItems: 'center', fontSize: '13px' }}>
                          <strong>{status.orderCount} đơn ({pct}%)</strong>
                          {status.totalAmount !== undefined && (
                            <span style={{ color: '#0369a1', fontWeight: 700 }}>{formatPrice(Number(status.totalAmount))}</span>
                          )}
                        </div>
                      </div>
                      <div style={{ height: '8px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${pct}%`, background: barColor, borderRadius: '999px' }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </>
      )}

      {reports && mode === 'inventory' && (
        <>
          {reports.inventorySummary && (
            <section className="admin-metrics report-metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <div><span>Tổng mã SKU</span><strong>{reports.inventorySummary.totalSkus}</strong></div>
              <div><span>Tổng tồn thực tế</span><strong>{reports.inventorySummary.totalQuantityOnHand}</strong></div>
              <div><span>Đang giữ cho đơn</span><strong>{reports.inventorySummary.totalQuantityReserved}</strong></div>
              <div><span>Tồn khả dụng</span><strong style={{ color: '#0284c7' }}>{reports.inventorySummary.totalAvailableQuantity}</strong></div>
              <div><span>Cảnh báo tồn thấp</span><strong style={{ color: '#d97706' }}>{reports.inventorySummary.lowStockCount}</strong></div>
              <div><span>Hết hàng</span><strong style={{ color: '#dc2626' }}>{reports.inventorySummary.outOfStockCount}</strong></div>
              <div><span>Giá trị tồn kho</span><strong style={{ color: '#16715b' }}>{formatPrice(Number(reports.inventorySummary.totalInventoryValue))}</strong></div>
            </section>
          )}
          <section className="admin-panel-card">
            <div className="section-heading compact" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <span className="eyebrow">Báo cáo tồn kho hiện tại</span>
                <h3>Tình trạng tồn kho & Cảnh báo nhập hàng</h3>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {([
                  ['all', 'Tất cả'],
                  ['OutOfStock', 'Hết hàng'],
                  ['LowStock', 'Tồn thấp'],
                  ['Healthy', 'Ổn định'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setInventoryStatusFilter(key)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                      fontWeight: 600,
                      background: inventoryStatusFilter === key ? '#0f172a' : '#fff',
                      color: inventoryStatusFilter === key ? '#fff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ overflowX: 'auto', marginTop: '14px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 12px' }}>Sản phẩm / Danh mục</th>
                    <th style={{ padding: '10px 12px' }}>SKU</th>
                    <th style={{ padding: '10px 12px' }}>Kho</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Tồn thực</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Giữ chỗ</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Khả dụng</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Ngưỡng cảnh báo</th>
                    <th style={{ padding: '10px 12px', textAlign: 'center' }}>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {(reports.inventoryItems ?? [])
                    .filter((item) => inventoryStatusFilter === 'all' || item.stockStatus === inventoryStatusFilter)
                    .map((item) => {
                      const badge = item.stockStatus === 'OutOfStock'
                        ? { bg: '#fee2e2', color: '#b91c1c', label: 'Hết hàng' }
                        : item.stockStatus === 'LowStock'
                          ? { bg: '#fef3c7', color: '#92400e', label: 'Tồn thấp' }
                          : { bg: '#dcfce7', color: '#15803d', label: 'Ổn định' }
                      return (
                        <tr key={item.inventoryId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '10px 12px' }}>
                            <strong style={{ display: 'block', color: '#0f172a' }}>{item.productName}</strong>
                            <small style={{ color: '#64748b' }}>{item.brandName} · {item.categoryName}</small>
                          </td>
                          <td style={{ padding: '10px 12px' }}><code>{item.skuCode}</code></td>
                          <td style={{ padding: '10px 12px', color: '#475569' }}>{item.warehouseName}</td>
                          <td style={{ padding: '10px 12px', textAlign: 'right' }}>{item.quantityOnHand}</td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#64748b' }}>{item.quantityReserved}</td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700 }}>{item.availableQuantity}</td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#64748b' }}>{item.reorderLevel}</td>
                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 700, background: badge.bg, color: badge.color }}>
                              {badge.label}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {mode === 'profit' && (
        <>
          {profitReport && (
            <section className="admin-metrics report-metrics">
              <div><span>Tổng máy đã bán</span><strong>{profitReport.summary.totalUnitsSold} chiếc</strong></div>
              <div><span>Tổng doanh thu</span><strong>{formatPrice(profitReport.summary.totalRevenue)}</strong></div>
              <div><span>Tổng giá vốn</span><strong>{formatPrice(profitReport.summary.totalCost)}</strong></div>
              <div><span>Lợi nhuận gộp (Lãi)</span><strong style={{ color: '#16715b' }}>{formatPrice(profitReport.summary.totalGrossProfit)}</strong></div>
              <div><span>Tỷ suất lợi nhuận</span><strong>{profitReport.summary.grossMarginPercentage}%</strong></div>
            </section>
          )}

          <section className="admin-panel-card">
            <div className="section-heading compact">
              <div>
                <span className="eyebrow">Hiệu quả kinh doanh đích danh</span>
                <h3>Báo cáo Lãi / Lỗ chi tiết theo từng sản phẩm & máy bán ra</h3>
                <p>Giá vốn được ghi nhận đích danh theo mã Serial/S/N tại thời điểm xuất kho đơn hàng.</p>
              </div>
            </div>

            <label className="report-search">
              Tìm kiếm
              <input
                value={profitSearch}
                onChange={(event) => setProfitSearch(event.target.value)}
                placeholder="Mã Serial (S/N), tên sản phẩm, SKU hoặc mã đơn..."
              />
            </label>

            <div style={{ overflowX: 'auto', marginTop: '16px' }}>
              <table className="admin-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left' }}>
                    <th style={{ padding: '10px 12px' }}>Mã Serial (S/N)</th>
                    <th style={{ padding: '10px 12px' }}>Sản phẩm</th>
                    <th style={{ padding: '10px 12px' }}>SKU</th>
                    <th style={{ padding: '10px 12px' }}>Đơn hàng</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Giá vốn</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Giá bán</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Tiền lãi (Lãi/Lỗ)</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Tỷ suất</th>
                    <th style={{ padding: '10px 12px' }}>Ngày bán</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProfitItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                        {loading ? 'Đang tính toán báo cáo...' : 'Không có sản phẩm nào bán ra trong khoảng ngày này.'}
                      </td>
                    </tr>
                  ) : (
                    filteredProfitItems.map((item) => {
                      const isProfit = item.profit > 0
                      const isZero = item.profit === 0
                      return (
                        <tr key={item.serialId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '10px 12px' }}>
                            <code style={{ fontSize: '12px', background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px', color: '#334155' }}>
                              {item.serialNumber}
                            </code>
                          </td>
                          <td style={{ padding: '10px 12px', maxWidth: '240px' }}>
                            <strong style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: '#0f172a' }}>
                              {item.productName}
                            </strong>
                            <small style={{ color: '#64748b' }}>{item.categoryName}</small>
                          </td>
                          <td style={{ padding: '10px 12px' }}>
                            <code style={{ fontSize: '11px', color: '#64748b' }}>{item.skuCode}</code>
                          </td>
                          <td style={{ padding: '10px 12px' }}>
                            {item.orderCode ? (
                              <span style={{ fontWeight: 600, color: '#0284c7', fontSize: '12px' }}>{item.orderCode}</span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: '#64748b' }}>
                            {formatPrice(item.costPrice)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: '#0f172a' }}>
                            {formatPrice(item.soldPrice)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: isProfit ? '#16715b' : isZero ? '#64748b' : '#dc2626' }}>
                            {isProfit ? `+${formatPrice(item.profit)}` : formatPrice(item.profit)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              fontSize: '11px',
                              fontWeight: 700,
                              background: isProfit ? '#e6f4ea' : isZero ? '#f1f5f9' : '#fce8e6',
                              color: isProfit ? '#137333' : isZero ? '#5f6368' : '#c5221f',
                            }}>
                              {item.marginPercentage}%
                            </span>
                          </td>
                          <td style={{ padding: '10px 12px', color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                            {item.soldAt ? new Date(item.soldAt).toLocaleDateString('vi-VN') : '—'}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {aiReport && mode === 'ai-eval' && (
        <>
          <section className="admin-panel-card" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
            <h4 style={{ margin: '0 0 8px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>📐</span> Cơ sở lý thuyết & Phương pháp luận đo lường (Hội đồng nghiệm thu)
            </h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', fontSize: '13px', color: '#475569' }}>
              <div>
                <strong style={{ color: '#0284c7' }}>• Precision@K:</strong> Tỷ lệ số sản phẩm phù hợp xuất hiện trong top K kết quả trả về. (Công thức: <code>|Relevant ∩ Retrieved| / K</code>)
              </div>
              <div>
                <strong style={{ color: '#0284c7' }}>• Recall@K:</strong> Khả năng bao phủ các sản phẩm mục tiêu kỳ vọng. (Công thức: <code>|Relevant ∩ Retrieved| / |Relevant|</code>)
              </div>
              <div>
                <strong style={{ color: '#0284c7' }}>• MRR (Mean Reciprocal Rank):</strong> Đánh giá vị trí xuất hiện của sản phẩm phù hợp đầu tiên (<code>1 / Rank_first</code>). Càng gần 1 kết quả càng nằm trên cùng.
              </div>
              <div>
                <strong style={{ color: '#0284c7' }}>• Hit Rate@K & NDCG@K:</strong> Tỷ lệ khuyến nghị trúng đích và thước đo mức độ tối ưu hóa thứ hạng tương đồng cho hệ thống gợi ý.
              </div>
            </div>
          </section>

          {aiReport.methodology && (
            <section className="admin-panel-card" style={{ background: '#f0f9ff', border: '1px solid #bae6fd', marginBottom: '16px', fontSize: '12px', color: '#0c4a6e' }}>
              <strong style={{ display: 'block', marginBottom: '6px' }}>🔬 Quy trình đo lường thực nghiệm trực tiếp (Không sử dụng dữ liệu giả / fallback đáp án):</strong>
              <div>• <strong>Văn bản:</strong> {aiReport.methodology.textSearch}</div>
              <div>• <strong>Hình ảnh:</strong> {aiReport.methodology.imageSearch}</div>
              <div>• <strong>Khuyến nghị:</strong> {aiReport.methodology.recommendation}</div>
            </section>
          )}

          <section className="admin-metrics report-metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
            <div><span>Overall AI Quality</span><strong style={{ color: '#0284c7' }}>{aiReport.summary.overallScore}%</strong></div>
            <div><span>Text Precision@{aiReport.summary.textSearch.k}</span><strong style={{ color: '#16715b' }}>{aiReport.summary.textSearch.precisionAtK}%</strong></div>
            <div><span>Text Recall@{aiReport.summary.textSearch.k}</span><strong style={{ color: '#16715b' }}>{aiReport.summary.textSearch.recallAtK}%</strong></div>
            <div><span>Text MRR</span><strong style={{ color: '#7c3aed' }}>{aiReport.summary.textSearch.mrr}</strong></div>
            <div><span>Image Precision@{aiReport.summary.imageSearch.k}</span><strong style={{ color: '#0284c7' }}>{aiReport.summary.imageSearch.precisionAtK}%</strong></div>
            <div><span>Image Recall@{aiReport.summary.imageSearch.k}</span><strong style={{ color: '#0284c7' }}>{aiReport.summary.imageSearch.recallAtK}%</strong></div>
            {aiReport.summary.imageSearch.mrr !== undefined && (
              <div><span>Image MRR</span><strong style={{ color: '#0284c7' }}>{aiReport.summary.imageSearch.mrr}</strong></div>
            )}
            <div><span>Recs Hit Rate@{aiReport.summary.recommendation.k}</span><strong style={{ color: '#f59e0b' }}>{aiReport.summary.recommendation.hitRateAtK}%</strong></div>
            <div><span>Recs NDCG@{aiReport.summary.recommendation.k}</span><strong style={{ color: '#f59e0b' }}>{aiReport.summary.recommendation.ndcgAtK}</strong></div>
          </section>

          <section className="admin-panel-card">
            <div className="section-heading compact" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <span className="eyebrow">Bộ dữ liệu kiểm chuẩn (Ground-Truth Benchmark)</span>
                <h3>Chi tiết {aiReport.cases.length} Kịch bản Kiểm thử Thực nghiệm</h3>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    fontWeight: 600,
                    background: evalFilterType === 'all' ? '#0f172a' : '#fff',
                    color: evalFilterType === 'all' ? '#fff' : '#475569',
                    cursor: 'pointer'
                  }}
                  onClick={() => setEvalFilterType('all')}
                >
                  Tất cả ({aiReport.cases.length})
                </button>
                <button
                  type="button"
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    fontWeight: 600,
                    background: evalFilterType === 'text' ? '#0284c7' : '#fff',
                    color: evalFilterType === 'text' ? '#fff' : '#475569',
                    cursor: 'pointer'
                  }}
                  onClick={() => setEvalFilterType('text')}
                >
                  🔍 Tìm kiếm văn bản ({aiReport.cases.filter((c) => c.type === 'text').length})
                </button>
                <button
                  type="button"
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    fontWeight: 600,
                    background: evalFilterType === 'image' ? '#0284c7' : '#fff',
                    color: evalFilterType === 'image' ? '#fff' : '#475569',
                    cursor: 'pointer'
                  }}
                  onClick={() => setEvalFilterType('image')}
                >
                  🖼️ Tìm bằng hình ảnh ({aiReport.cases.filter((c) => c.type === 'image').length})
                </button>
                <button
                  type="button"
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    fontWeight: 600,
                    background: evalFilterType === 'recommendation' ? '#0284c7' : '#fff',
                    color: evalFilterType === 'recommendation' ? '#fff' : '#475569',
                    cursor: 'pointer'
                  }}
                  onClick={() => setEvalFilterType('recommendation')}
                >
                  ✨ Gợi ý tương tự ({aiReport.cases.filter((c) => c.type === 'recommendation').length})
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto', marginTop: '16px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 12px' }}>Mã Test</th>
                    <th style={{ padding: '10px 12px' }}>Phân hệ AI</th>
                    <th style={{ padding: '10px 12px' }}>Kịch bản / Truy vấn</th>
                    <th style={{ padding: '10px 12px' }}>Kỳ vọng (Ground Truth)</th>
                    <th style={{ padding: '10px 12px' }}>AI Trả về</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Precision</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Recall</th>
                    <th style={{ padding: '10px 12px', textAlign: 'center' }}>Đánh giá</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCases.map((c) => {
                    const badgeColor =
                      c.type === 'text' ? { bg: '#e0f2fe', text: '#0369a1', label: 'Văn bản (Hybrid)' } :
                      c.type === 'image' ? { bg: '#fef3c7', text: '#92400e', label: 'Hình ảnh (Visual)' } :
                      { bg: '#f3e8ff', text: '#7e22ce', label: 'Khuyến nghị (Vector)' }

                    return (
                      <tr key={c.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 700, color: '#0f172a' }}>
                          <code>{c.id}</code>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <span style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            padding: '3px 8px',
                            borderRadius: '999px',
                            background: badgeColor.bg,
                            color: badgeColor.text,
                            whiteSpace: 'nowrap'
                          }}>
                            {badgeColor.label}
                          </span>
                        </td>
                        <td style={{ padding: '10px 12px', maxWidth: '280px' }}>
                          <strong style={{ display: 'block', color: '#0f172a' }}>{c.name}</strong>
                          <span style={{ fontSize: '12px', color: '#64748b', fontStyle: 'italic' }}>
                            "{c.query}"
                          </span>
                          {c.targetId && (
                            <small style={{ display: 'block', color: '#94a3b8' }}>
                              Target Product ID: #{c.targetId}
                            </small>
                          )}
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {c.expectedProductIds.map((id) => (
                              <span key={id} style={{ fontSize: '11px', background: '#e2e8f0', color: '#334155', padding: '1px 6px', borderRadius: '4px' }}>
                                #{id}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {c.retrievedProductIds.length === 0 ? (
                              <span style={{ color: '#94a3b8', fontSize: '12px' }}>Không có</span>
                            ) : (
                              c.retrievedProductIds.map((id) => {
                                const isMatch = c.expectedProductIds.includes(id)
                                return (
                                  <span
                                    key={id}
                                    style={{
                                      fontSize: '11px',
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      background: isMatch ? '#dcfce7' : '#fee2e2',
                                      color: isMatch ? '#15803d' : '#b91c1c',
                                      fontWeight: isMatch ? 700 : 400,
                                    }}
                                  >
                                    #{id}
                                  </span>
                                )
                              })
                            )}
                          </div>
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>
                          {(c.precision * 100).toFixed(0)}%
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>
                          {(c.recall * 100).toFixed(0)}%
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          <span style={{
                            display: 'inline-block',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 700,
                            background: c.hit ? '#e6f4ea' : '#fce8e6',
                            color: c.hit ? '#137333' : '#c5221f'
                          }}>
                            {c.hit ? 'HIT (ĐẠT)' : 'MISS'}
                          </span>
                          {c.reciprocalRank > 0 && c.type === 'text' && (
                            <small style={{ display: 'block', color: '#64748b', fontSize: '10px', marginTop: '2px' }}>
                              RR: 1/{Math.round(1 / c.reciprocalRank)}
                            </small>
                          )}
                          {c.ndcg !== undefined && c.type === 'recommendation' && (
                            <small style={{ display: 'block', color: '#64748b', fontSize: '10px', marginTop: '2px' }}>
                              NDCG: {c.ndcg}
                            </small>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  )
}

