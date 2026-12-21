import { useEffect, useState } from 'react'
import { getAdminReturnRequests, updateAdminReturnRequestStatus, updateAdminReturnWorkflow } from '../api'
import type { AdminReturnRequest } from '../types'
import { formatPrice } from '../utils'

type Props = { roles: string[]; token: string }
type WorkflowStatus = AdminReturnRequest['workflowStatus']
type ProcessWorkflowStatus = Exclude<WorkflowStatus, 'Rejected'>

const workflowLabels: Record<WorkflowStatus, string> = {
  Reviewing: 'Đang xử lý',
  Returning: 'Đang hoàn hàng',
  Refunded: 'Đã hoàn tiền',
  Rejected: 'Đã từ chối',
}

export function AdminReturnsPage({ roles, token }: Props) {
  const [requests, setRequests] = useState<AdminReturnRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [workingId, setWorkingId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [rejectionReasons, setRejectionReasons] = useState<Record<number, string>>({})
  const allowed = roles.some((role) => ['SystemAdmin', 'OrderAdmin', 'CustomerSupport'].includes(role))

  async function loadData() {
    if (!token || !allowed) return
    setLoading(true)
    setError('')
    try {
      const payload = await getAdminReturnRequests(token)
      setRequests(payload.data)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không tải được yêu cầu hoàn hàng.')
    } finally { setLoading(false) }
  }

  useEffect(() => { void loadData() }, [token, allowed]) // eslint-disable-line react-hooks/exhaustive-deps

  async function changeWorkflow(item: AdminReturnRequest, workflowStatus: ProcessWorkflowStatus) {
    if (workflowStatus === item.workflowStatus) return
    if (workflowStatus === 'Refunded' && !window.confirm(
      `Xác nhận đã nhận lại hàng và hoàn tiền cho đơn ${item.orderCode}? Hệ thống sẽ nhập trả tồn kho và không thể chuyển lùi trạng thái.`,
    )) return
    setWorkingId(item.returnRequestId)
    setError('')
    setMessage('')
    try {
      await updateAdminReturnWorkflow(item.returnRequestId, workflowStatus, token)
      setMessage(`Đã chuyển yêu cầu ${item.orderCode} sang “${workflowLabels[workflowStatus]}”.`)
      await loadData()
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Không cập nhật được trạng thái hoàn hàng.')
    } finally { setWorkingId(null) }
  }

  async function rejectRequest(item: AdminReturnRequest) {
    const reason = rejectionReasons[item.returnRequestId]?.trim() ?? ''
    if (!reason) {
      setError(item.workflowStatus === 'Returning'
        ? 'Vui lòng nhập lý do hủy yêu cầu hoàn hàng.'
        : 'Vui lòng nhập lý do từ chối yêu cầu hoàn hàng.')
      return
    }
    if (item.workflowStatus === 'Returning' && !window.confirm(
      `Hủy yêu cầu hoàn hàng của đơn ${item.orderCode}? Khách sẽ không được hoàn tiền và hàng sẽ không được nhập lại kho.`,
    )) return
    setWorkingId(item.returnRequestId)
    setError('')
    setMessage('')
    try {
      await updateAdminReturnRequestStatus(item.returnRequestId, {
        status: 'Rejected',
        refundStatus: 'Pending',
        adminNote: reason,
      }, token)
      setRejectionReasons((current) => ({ ...current, [item.returnRequestId]: '' }))
      setMessage(item.workflowStatus === 'Returning'
        ? `Đã hủy yêu cầu hoàn hàng của đơn ${item.orderCode}.`
        : `Đã từ chối yêu cầu hoàn hàng của đơn ${item.orderCode}.`)
      await loadData()
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Không từ chối được yêu cầu hoàn hàng.')
    } finally { setWorkingId(null) }
  }

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  if (!allowed) return <div className="status-card error">Tài khoản chưa có quyền xử lý yêu cầu hoàn hàng.</div>

  const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
  const query = normalize(search.trim())
  const matches = requests.filter((r) => normalize([
    '#' + r.returnRequestId, r.orderCode, r.customerName, r.phone, r.email, r.reason,
  ].join(' ')).includes(query))
  const visible = matches.filter((r) => filter === 'All' || filter === r.workflowStatus)
  const dateText = (value: string) => new Date(value).toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Quản lý đơn hàng</span>
          <h2>Khiếu nại và hoàn hàng</h2>
        </div>
      </section>
      <section className="aa-returns" aria-label="Yêu cầu hoàn hàng">
        <style>{`
          .aa-returns { color: var(--admin-ink,#1b302a); font-size: 13px; min-width: 0; line-height: 1.5; }
          .aa-returns .rr-tools { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 18px; }
          .aa-returns .rr-tabs { display: flex; gap: 5px; flex-wrap: wrap; }
          .aa-returns .rr-tabs button { display: flex; gap: 7px; align-items: center; background: transparent; border: 0; border-bottom: 2px solid transparent; color: #475951; font-size: 12px; font-weight: 650; padding: 10px; cursor: pointer; }
          .aa-returns .rr-tabs button[aria-pressed=true] { color: #126451; border-color: #17725f; }
          .aa-returns .rr-tabs span { border-radius: 12px; padding: 1px 7px; background: #e6ebe7; font-variant-numeric: tabular-nums; }
          .aa-returns .rr-tabs button[aria-pressed=true] span { background: #176c59; color: white; }
          .aa-returns .rr-tools input { background: white; padding: 11px 13px; border: 1px solid #cfdad4; border-radius: 5px; width: min(100%,340px); font-size: 13px; }
          .aa-returns .rr-list { border: 1px solid #d8e2dc; border-radius: 7px; overflow: hidden; background: white; }
          .aa-returns .rr-grid { display: grid; grid-template-columns: 1.22fr 1.12fr 1.42fr 1fr 1fr 76px; gap: 16px; align-items: center; padding: 16px 18px; overflow-wrap: anywhere; }
          .aa-returns .rr-head { background: #e5eee9; color: #203d34; font-weight: 700; padding-block: 13px; }
          .aa-returns .rr-grid > :nth-child(4) { text-align: right; font-variant-numeric: tabular-nums; }
          .aa-returns .rr-grid > :nth-child(n+5) { text-align: center; }
          .aa-returns details { border-top: 1px solid #dfe7e2; }
          .aa-returns summary { cursor: pointer; list-style: none; }
          .aa-returns summary::-webkit-details-marker { display: none; }
          .aa-returns summary:hover, .aa-returns details[open] summary { background: #f1f8f5; }
          .aa-returns summary:focus-visible { outline: 2px solid #17725f; outline-offset: -3px; }
          .aa-returns small { display: block; color: #5d7069; font-size: 11px; margin-top: 3px; }
          .aa-returns .rr-tag { display: inline-block; padding: 5px 9px; border-radius: 5px; font-size: 11px; font-weight: 700; }
          .aa-returns .Reviewing { background: #fff2d5; color: #845000; }
          .aa-returns .Returning { background: #e7f1ff; color: #235c99; }
          .aa-returns .Refunded { background: #def4e8; color: #146347; }
          .aa-returns .Rejected { background: #fce8e6; color: #96342f; }
          .aa-returns .rr-toggle { color: #126451; font-weight: 700; font-size: 12px; }
          .aa-returns details[open] .rr-open, .aa-returns details:not([open]) .rr-close { display: none; }
          .aa-returns .rr-info { padding: 18px; border-top: 1px solid #e1ebe6; overflow-wrap: anywhere; }
          .aa-returns .rr-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
          .aa-returns .rr-info h3 { margin: 0 0 7px; font-size: 11px; color: #306653; text-transform: uppercase; letter-spacing: .05em; }
          .aa-returns .rr-info p { margin: 4px 0; white-space: pre-line; }
          .aa-returns .rr-info a { display: inline-block; margin-top: 6px; color: #126451; font-weight: 650; text-decoration: underline; text-underline-offset: 3px; }
          .aa-returns .rr-alert { color: #7a4911; background: #fff6e6; padding: 10px 14px; margin-bottom: 14px; border-left: 3px solid #d59737; }
          .aa-returns .rr-info .return-review-actions { max-width: 100%; padding-top: 16px; border-top: 1px solid #dfe7e2; justify-items: start; }
          .aa-returns .return-review-actions label { width: min(100%,560px); }
          .aa-returns .return-review-actions textarea { width: 100%; padding: 10px; border: 1px solid #cfdad4; border-radius: 4px; }
          .aa-returns .return-review-actions button { background: #176c59; border: 1px solid #176c59; color: white; padding: 10px 14px; border-radius: 5px; font-weight: 650; cursor: pointer; }
          .aa-returns .return-review-actions button.danger-button { color: #9e352f; background: white; border-color: #dbb3af; }
          .aa-returns button:disabled { opacity: .55; cursor: not-allowed; }
          .aa-returns .rr-empty { text-align: center; color: #54675d; padding: 30px 16px; }
          @media (max-width: 1250px) {
            .aa-returns .rr-head { display: none; }
            .aa-returns summary.rr-grid { grid-template-columns: 1fr 1fr; gap: 14px; }
            .aa-returns summary.rr-grid > :nth-child(n+4) { text-align: left; }
            .aa-returns summary [data-title]::before { content: attr(data-title); display: block; color: #5d7069; font-size: 11px; font-weight: 500; margin-bottom: 3px; }
            .aa-returns .rr-toggle { justify-self: end; }
          }
          @media (max-width: 620px) {
            .aa-returns .rr-pair { grid-template-columns: 1fr; gap: 16px; }
            .aa-returns .rr-grid { padding: 13px; }
            .aa-returns .rr-tools input { width: 100%; }
          }
        `}</style>
        {error && <div role="alert" className="status-card error">{error}</div>}
        {message && <div role="status" className="status-card success">{message}</div>}
        <div className="rr-tools">
          <div className="rr-tabs" role="group" aria-label="Lọc theo trạng thái">
            {Object.entries({ All: 'Tất cả', ...workflowLabels }).map(([code, label]) => (
              <button type="button" key={code} aria-pressed={filter === code} onClick={() => setFilter(code)}>
                {label}<span>{code === 'All' ? matches.length : matches.filter((r) => r.workflowStatus === code).length}</span>
              </button>
            ))}
          </div>
          <input type="search" aria-label="Tìm yêu cầu hoàn hàng" placeholder="Tìm mã đơn hàng, khách hàng, số điện thoại, lý do…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        {loading ? <div className="status-card">Đang tải yêu cầu hoàn hàng...</div> : (
          <div className="rr-list">
            <div className="rr-grid rr-head">
              <span>Đơn hàng</span><span>Khách hàng</span><span>Lý do</span>
              <span>Tiền hoàn</span><span>Trạng thái</span><span>Chi tiết</span>
            </div>
            {!visible.length && <div className="rr-empty">{requests.length ? 'Không có yêu cầu phù hợp với bộ lọc.' : 'Chưa có yêu cầu hoàn hàng.'}</div>}
            {visible.map((item) => (
              <details key={item.returnRequestId}>
                <summary className="rr-grid">
                  <span data-title="Đơn hàng"><strong>{item.orderCode}</strong><small>#{item.returnRequestId} · {dateText(item.createdAt)}</small></span>
                  <span data-title="Khách hàng"><strong>{item.customerName}</strong><small>{item.phone || item.email || 'Chưa có liên hệ'}</small></span>
                  <span data-title="Lý do">{item.reason}{item.hasPreviousRejected && <small style={{color:'#925607'}}>Từng bị từ chối</small>}</span>
                  <span data-title="Tiền hoàn">{item.refundAmount == null
                    ? <>Chưa xác định<small>Giá trị đơn {formatPrice(item.totalAmount)}</small></>
                    : <strong>{formatPrice(item.refundAmount)}</strong>}</span>
                  <span data-title="Trạng thái"><span className={`rr-tag ${item.workflowStatus}`}>{workingId === item.returnRequestId ? 'Đang cập nhật…' : workflowLabels[item.workflowStatus]}</span></span>
                  <span className="rr-toggle"><span className="rr-open">Xem ＋</span><span className="rr-close">Thu gọn −</span></span>
                </summary>
                <div className="rr-info">
                  {item.hasPreviousRejected && <div className="rr-alert">Đơn này từng có yêu cầu bị từ chối. {item.previousRejectedReason}</div>}
                  <div className="rr-pair">
                    <div>
                      <h3>Nội dung yêu cầu</h3>
                      <strong>{item.reason}</strong>
                      {item.note && <p>{item.note}</p>}
                      {item.evidenceUrl && <a href={item.evidenceUrl} rel="noreferrer" target="_blank">Xem minh chứng đính kèm</a>}
                    </div>
                    <div>
                      <h3>Tài khoản nhận hoàn tiền</h3>
                      <strong>{item.bankName || 'Chưa cung cấp ngân hàng'}</strong>
                      <p>{item.bankAccountNumber || '—'} · {item.bankAccountName || '—'}</p>
                    </div>
                  </div>
                  {item.warehouseConfirmedAt && <p>Kho xác nhận lúc {dateText(item.warehouseConfirmedAt)}</p>}
                  {item.inventoryRestockedAt && <p>Đã nhập lại kho lúc {dateText(item.inventoryRestockedAt)}</p>}
                  {item.workflowStatus === 'Reviewing' && (
                    <div className="return-review-actions">
                      <button disabled={workingId === item.returnRequestId} onClick={() => void changeWorkflow(item, 'Returning')} type="button">Duyệt yêu cầu hoàn hàng</button>
                      <label>Lý do nếu từ chối
                        <textarea
                          disabled={workingId === item.returnRequestId}
                          value={rejectionReasons[item.returnRequestId] ?? ''}
                          onChange={(event) => setRejectionReasons((current) => ({ ...current, [item.returnRequestId]: event.target.value }))}
                        />
                      </label>
                      <button className="danger-button" disabled={workingId === item.returnRequestId || !rejectionReasons[item.returnRequestId]?.trim()} onClick={() => void rejectRequest(item)} type="button">Từ chối yêu cầu</button>
                    </div>
                  )}
                  {item.workflowStatus === 'Returning' && (
                    <div className="return-review-actions">
                      <p>Yêu cầu đã được duyệt. Chỉ xác nhận sau khi đã nhận lại hàng và hoàn tiền cho khách.</p>
                      <button disabled={workingId === item.returnRequestId} onClick={() => void changeWorkflow(item, 'Refunded')} type="button">Xác nhận đã nhận hàng & hoàn tiền</button>
                      {!item.warehouseConfirmedAt && !item.inventoryRestockedAt && (
                        <>
                          <label>Lý do hủy yêu cầu
                            <textarea
                              disabled={workingId === item.returnRequestId}
                              placeholder="Ví dụ: hàng khách giao không đúng sản phẩm đã mua"
                              value={rejectionReasons[item.returnRequestId] ?? ''}
                              onChange={(event) => setRejectionReasons((current) => ({ ...current, [item.returnRequestId]: event.target.value }))}
                            />
                          </label>
                          <button className="danger-button" disabled={workingId === item.returnRequestId || !rejectionReasons[item.returnRequestId]?.trim()} onClick={() => void rejectRequest(item)} type="button">Hủy yêu cầu</button>
                        </>
                      )}
                    </div>
                  )}
                  {item.workflowStatus === 'Rejected' && item.adminNote && <div className="status-card error">Lý do từ chối: {item.adminNote}</div>}
                </div>
              </details>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
