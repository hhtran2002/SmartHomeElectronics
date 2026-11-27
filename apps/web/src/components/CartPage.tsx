import { useEffect, useState } from 'react'
import { getCartRecommendations, getPublicStoreSettings } from '../api'
import type { CartItem, RecommendedProduct } from '../types'
import { formatPrice } from '../utils'
import '../pages/CommerceFlow.css'

type Props = {
  items: CartItem[]
  selectedSkuIds: number[]
  onBackToProducts: () => void
  onClearCart: () => void
  onGoToCheckout: () => void
  onRemoveItem: (skuId: number) => void
  onSelectionChange: (skuIds: number[]) => void
  onUpdateQuantity: (skuId: number, quantity: number) => void
  onViewDetail?: (slug: string) => void
}

export function CartPage({
  items, selectedSkuIds, onBackToProducts, onClearCart, onGoToCheckout,
  onRemoveItem, onSelectionChange, onUpdateQuantity, onViewDetail,
}: Props) {
  const [shippingConfig, setShippingConfig] = useState({ shippingFeeDefault: 40_000, freeShippingThreshold: 5_000_000 })
  const [recommendations, setRecommendations] = useState<RecommendedProduct[]>([])

  useEffect(() => {
    void getPublicStoreSettings()
      .then((res) => setShippingConfig({
        shippingFeeDefault: res.data.shippingFeeDefault,
        freeShippingThreshold: res.data.freeShippingThreshold,
      }))
      .catch(() => {})
  }, [])

  const cartSkuKey = items.map((i) => i.skuId).sort((a, b) => a - b).join(',')
  useEffect(() => {
    if (items.length === 0) {
      setRecommendations([])
      return
    }
    let cancelled = false
    void getCartRecommendations(items.map((i) => i.skuId), 4)
      .then((res) => {
        if (!cancelled) setRecommendations(res.data ?? [])
      })
      .catch(() => {
        if (!cancelled) setRecommendations([])
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartSkuKey])

  const selectedSet = new Set(selectedSkuIds)
  const selectedItems = items.filter((item) => selectedSet.has(item.skuId))
  const subtotal = selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const shippingFee = subtotal >= shippingConfig.freeShippingThreshold || subtotal === 0
    ? 0
    : shippingConfig.shippingFeeDefault
  const total = subtotal + shippingFee

  return (
    <main className="cart-page commerce-flow-page">
      <section className="section-heading flow-intro">
        <div>
          <span className="eyebrow">01 — Giỏ hàng</span>
          <h1>Những món<br />bạn đã chọn.</h1>
          <p>Chọn riêng những sản phẩm bạn muốn mua trong lần đặt hàng này.</p>
        </div>
        {items.length > 0 && <button className="flow-text-button" onClick={onClearCart}>Xóa tất cả</button>}
      </section>

      {items.length === 0 ? (
        <div className="status-card cart-empty">
          <h3>Giỏ hàng đang trống</h3>
          <p>Hãy khám phá catalog và chọn những thiết bị phù hợp với ngôi nhà của bạn.</p>
          <button onClick={onBackToProducts}>Khám phá sản phẩm</button>
        </div>
      ) : (
        <section className="cart-layout">
          <div className="cart-list">
            <label className="cart-select-all">
              <input
                type="checkbox"
                checked={selectedItems.length === items.length}
                onChange={(event) => onSelectionChange(event.target.checked ? items.map((item) => item.skuId) : [])}
              />
              Chọn tất cả ({items.length} mặt hàng)
            </label>
            {items.map((item) => (
              <article className={`cart-item ${selectedSet.has(item.skuId) ? 'selected' : ''}`} key={item.skuId}>
                <label className="cart-item-selector" aria-label={`Chọn ${item.productName}`}>
                  <input
                    type="checkbox"
                    checked={selectedSet.has(item.skuId)}
                    onChange={(event) => onSelectionChange(event.target.checked
                      ? [...selectedSkuIds, item.skuId]
                      : selectedSkuIds.filter((skuId) => skuId !== item.skuId))}
                  />
                </label>
                <div className="cart-item-image">
                  {item.imageUrl ? <img src={item.imageUrl} alt={item.productName} /> : <span>⌂</span>}
                </div>
                <div className="cart-item-info">
                  <span>{item.categoryName} · {item.brandName}</span>
                  <h3>{item.productName}</h3>
                  <small>SKU {item.skuCode} · còn {item.availableQuantity}</small>
                  <button onClick={() => onRemoveItem(item.skuId)}>Xóa</button>
                </div>
                <div className="cart-item-actions">
                  {item.originalPrice && item.originalPrice > item.price && <small className="old-price">{formatPrice(item.originalPrice)}</small>}
                  <strong>{formatPrice(item.price)}</strong>
                  {item.promotionName && <small className="promotion-label">{item.promotionName}</small>}
                  <div className="quantity-box">
                    <button onClick={() => onUpdateQuantity(item.skuId, item.quantity - 1)}>-</button>
                    <span>{item.quantity}</span>
                    <button disabled={item.quantity >= item.availableQuantity} onClick={() => onUpdateQuantity(item.skuId, item.quantity + 1)}>+</button>
                  </div>
                  <small>Tạm tính {formatPrice(item.price * item.quantity)}</small>
                </div>
              </article>
            ))}
          </div>

          <aside className="cart-summary">
            <span className="summary-kicker">Đơn hàng của bạn</span>
            <h3>Tóm tắt</h3>
            <div><span>Mặt hàng đã chọn</span><strong>{selectedItems.length} / {items.length}</strong></div>
            <div><span>Số lượng đã chọn</span><strong>{selectedItems.reduce((sum, item) => sum + item.quantity, 0)}</strong></div>
            <div><span>Tạm tính</span><strong>{formatPrice(subtotal)}</strong></div>
            <div><span>Phí giao hàng dự kiến</span><strong>{formatPrice(shippingFee)}</strong></div>
            <div><span>Tổng dự kiến</span><strong>{formatPrice(total)}</strong></div>
            <button disabled={selectedItems.length === 0} onClick={onGoToCheckout}>
              {selectedItems.length === 0 ? 'Chọn sản phẩm để mua' : 'Thanh toán sản phẩm đã chọn'}
            </button>
            <p className="form-hint">
              Miễn phí vận chuyển cho đơn từ {formatPrice(shippingConfig.freeShippingThreshold)}. Các sản phẩm chưa chọn vẫn được giữ trong giỏ hàng.
            </p>
          </aside>
        </section>
      )}

      {recommendations.length > 0 && (
        <section style={{ marginTop: '36px', padding: '24px', borderRadius: '18px', border: '1px solid #e2e8f0', background: '#ffffff' }}>
          <div style={{ marginBottom: '16px' }}>
            <span className="eyebrow" style={{ color: '#0284c7', fontWeight: 800 }}>✨ AI Co-Purchase Recommendation</span>
            <h2 style={{ margin: '4px 0', fontSize: '20px' }}>Có thể bạn muốn mua kèm</h2>
            <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>
              Gợi ý dựa trên lịch sử đồng mua (Collaborative Filtering) và sản phẩm bổ trợ cho giỏ hàng hiện tại.
            </p>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '16px' }}>
            {recommendations.map((rec) => {
              const price = rec.finalPrice ?? rec.price ?? rec.basePrice
              return (
                <article
                  key={rec.id}
                  onClick={() => {
                    if (onViewDetail) onViewDetail(rec.slug)
                    else window.location.hash = `#/products/${encodeURIComponent(rec.slug)}`
                  }}
                  style={{
                    cursor: 'pointer',
                    border: '1px solid #e2e8f0',
                    borderRadius: '14px',
                    padding: '12px',
                    background: '#f8fafc',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ height: '120px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '10px', overflow: 'hidden' }}>
                      {rec.imageUrl ? (
                        <img src={rec.imageUrl} alt={rec.name} style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                      ) : (
                        <span style={{ color: '#cbd5e1', fontSize: '28px' }}>⌂</span>
                      )}
                    </div>
                    <small style={{ display: 'block', marginTop: '8px', color: '#64748b', fontSize: '11px' }}>
                      {rec.brandName} · {rec.categoryName}
                    </small>
                    <h4 style={{ margin: '4px 0', fontSize: '13px', color: '#0f172a', lineHeight: 1.35 }}>{rec.name}</h4>
                    {rec.recommendationReason && (
                      <small style={{ display: 'block', color: '#0369a1', fontSize: '11px' }}>{rec.recommendationReason}</small>
                    )}
                  </div>
                  <div style={{ marginTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: '#16715b', fontSize: '14px' }}>{formatPrice(price)}</strong>
                    <span style={{ fontSize: '12px', color: '#0284c7', fontWeight: 700 }}>Xem →</span>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}
    </main>
  )
}
