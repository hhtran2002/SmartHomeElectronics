import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { getAdminSettings, updateAdminSettings } from '../api'
import type { SystemSettings } from '../types'
import { formatPrice } from '../utils'

type Props = {
  roles: string[]
  token: string
}

export function AdminSettingsPage({ roles, token }: Props) {
  const [settings, setSettings] = useState<SystemSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const canManage = roles.includes('SystemAdmin')

  useEffect(() => {
    if (!token || !canManage) return
    setLoading(true)
    setError('')
    void getAdminSettings(token)
      .then((res) => setSettings(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được tham số hệ thống.'))
      .finally(() => setLoading(false))
  }, [token, canManage])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!settings) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const res = await updateAdminSettings(settings, token)
      setSettings(res.data)
      setSuccess('Đã lưu các tham số hệ thống vào cơ sở dữ liệu (dbo.AppSetting).')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được tham số hệ thống.')
    } finally {
      setSaving(false)
    }
  }

  if (!token) return <div className="status-card error">Bạn cần đăng nhập để cấu hình hệ thống.</div>
  if (!canManage) return <div className="status-card error">Chỉ SystemAdmin mới có quyền quản lý tham số hệ thống.</div>
  if (loading || !settings) return <div className="status-card">Đang tải tham số hệ thống...</div>

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Cấu hình vận hành (dbo.AppSetting)</span>
          <h2>Quản lý Tham số hệ thống</h2>
          <p>Điều chỉnh trực tiếp chính sách vận chuyển, hạn mức trợ lý AI, kiểm duyệt đánh giá và ngưỡng cảnh báo tồn kho.</p>
        </div>
      </section>

      {error && <div className="status-card error">{error}</div>}
      {success && <div className="status-card success">{success}</div>}

      <form onSubmit={handleSubmit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px', marginTop: '16px' }}>
        {/* Vận chuyển & Bán hàng */}
        <section className="admin-panel-card" style={{ margin: 0 }}>
          <span className="eyebrow">Bán hàng & Vận chuyển</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Chính sách giao hàng</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Phí giao hàng mặc định (VNĐ)
              <input
                type="number"
                min={0}
                step={1000}
                value={settings.shippingFeeDefault}
                onChange={(e) => setSettings({ ...settings, shippingFeeDefault: Number(e.target.value) })}
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
              <small style={{ color: '#64748b', fontWeight: 400 }}>
                Hiện tại: {formatPrice(settings.shippingFeeDefault)} · Áp dụng trực tiếp khi đặt hàng & giỏ hàng.
              </small>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Ngưỡng miễn phí vận chuyển (VNĐ)
              <input
                type="number"
                min={0}
                step={100000}
                value={settings.freeShippingThreshold}
                onChange={(e) => setSettings({ ...settings, freeShippingThreshold: Number(e.target.value) })}
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
              <small style={{ color: '#64748b', fontWeight: 400 }}>
                Đơn từ {formatPrice(settings.freeShippingThreshold)} trở lên được miễn phí ship.
              </small>
            </label>
          </div>
        </section>

        {/* AI & Kiểm duyệt & Kho */}
        <section className="admin-panel-card" style={{ margin: 0 }}>
          <span className="eyebrow">Trí tuệ nhân tạo & Vận hành</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Hạn mức AI, Kho & Đánh giá</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Hạn mức lượt hỏi Trợ lý AI / khách / ngày
              <input
                type="number"
                min={1}
                max={500}
                value={settings.aiDailyMessageLimit}
                onChange={(e) => setSettings({ ...settings, aiDailyMessageLimit: Number(e.target.value) })}
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
              <small style={{ color: '#64748b', fontWeight: 400 }}>
                Áp dụng cho tài khoản khách hàng (SystemAdmin không giới hạn).
              </small>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Ngưỡng cảnh báo tồn kho thấp mặc định (Reorder Level)
              <input
                type="number"
                min={0}
                max={10000}
                value={settings.defaultReorderLevel}
                onChange={(e) => setSettings({ ...settings, defaultReorderLevel: Number(e.target.value) })}
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.reviewModerationRequired}
                onChange={(e) => setSettings({ ...settings, reviewModerationRequired: e.target.checked })}
              />
              <span>
                <strong style={{ display: 'block', fontSize: '13px', color: '#0f172a' }}>Yêu cầu duyệt đánh giá trước khi hiển thị</strong>
                <small style={{ color: '#64748b', fontSize: '12px' }}>Nếu bật, đánh giá và hỏi đáp mới sẽ ở trạng thái Chờ duyệt (Pending).</small>
              </span>
            </label>
          </div>
        </section>

        {/* Thông tin cửa hàng */}
        <section className="admin-panel-card" style={{ margin: 0, gridColumn: '1 / -1' }}>
          <span className="eyebrow">Thông tin định danh</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Thông tin cửa hàng</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Tên cửa hàng
              <input
                value={settings.storeName}
                onChange={(e) => setSettings({ ...settings, storeName: e.target.value })}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Hotline hỗ trợ
              <input
                value={settings.storeHotline}
                onChange={(e) => setSettings({ ...settings, storeHotline: e.target.value })}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#334155' }}>
              Email liên hệ
              <input
                type="email"
                value={settings.storeEmail}
                onChange={(e) => setSettings({ ...settings, storeEmail: e.target.value })}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </label>
          </div>
          <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '10px 24px',
                borderRadius: '8px',
                border: 0,
                background: '#0284c7',
                color: '#fff',
                fontWeight: 700,
                fontSize: '14px',
                cursor: saving ? 'not-allowed' : 'pointer',
              }}
            >
              {saving ? 'Đang lưu cấu hình...' : '💾 Lưu tham số hệ thống'}
            </button>
          </div>
        </section>
      </form>
    </>
  )
}
