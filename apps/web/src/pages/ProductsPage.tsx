import { useEffect, useRef, useState } from 'react'
import {
  askAiAboutProducts,
  getCategoryFilterAttributes,
  getProduct,
  parseAiQuery,
  searchProductsByImage,
  searchProductsHybrid,
} from '../api'
import { ProductFilters } from '../components/ProductFilters'
import { ProductGrid } from '../components/ProductGrid'
import type {
  AiImageSearchResponse,
  AiQuota,
  Brand,
  Category,
  FilterableCategoryAttribute,
  HybridSearchResponse,
  Product,
  ProductFilters as Filters,
} from '../types'
import { formatPrice } from '../utils'
import './StorefrontPages.css'
import './AiSearchWorkspace.css'

type Props = {
  brands: Brand[]
  categories: Category[]
  error: string
  filters: Filters
  loading: boolean
  products: Product[]
  total: number
  onAddToCart: (product: Product) => void
  onFiltersChange: (filters: Filters) => void
  onResetFilters: () => void
  onViewDetail: (slug: string) => void
  roles: string[]
  token: string
}

type AiConversationMessage = {
  role: 'user' | 'assistant'
  content: string
  imageName?: string
  imageResult?: AiImageSearchResponse['data']
}

const imageDecisionLabels: Record<AiImageSearchResponse['data']['decision'], string> = {
  exact_match: 'Có khả năng trùng mẫu',
  similar_matches: 'Các mẫu tương tự',
  need_clarification: 'Cần thêm đặc điểm',
  no_match: 'Chưa tìm thấy mẫu phù hợp',
}

export function ProductsPage({
  brands,
  categories,
  error,
  filters,
  loading,
  products,
  total,
  onAddToCart,
  onFiltersChange,
  onResetFilters,
  onViewDetail,
  roles,
  token,
}: Props) {
  const totalPages = Math.max(1, Math.ceil(total / 12))
  const [aiQuery, setAiQuery] = useState('')
  const [aiMessages, setAiMessages] = useState<AiConversationMessage[]>([])
  const [aiProducts, setAiProducts] = useState<Product[]>([])
  const [aiIsRecommendation, setAiIsRecommendation] = useState(false)
  const [aiContextProductIds, setAiContextProductIds] = useState<number[]>([])
  const [aiLoading, setAiLoading] = useState(false)
  const [aiQuota, setAiQuota] = useState<AiQuota | null>(null)
  const [aiStatus, setAiStatus] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState('')
  const [pendingImageQuestion, setPendingImageQuestion] = useState('')
  const [showAiModal, setShowAiModal] = useState(false)
  const [filterableAttributes, setFilterableAttributes] = useState<FilterableCategoryAttribute[]>([])
  const [hybridResult, setHybridResult] = useState<HybridSearchResponse | null>(null)
  const [hybridLoading, setHybridLoading] = useState(false)
  const [hybridError, setHybridError] = useState('')
  const [extractedAttributes, setExtractedAttributes] = useState<{
    category: string | null
    brand: string | null
    minPrice: number | null
    maxPrice: number | null
    onSale?: boolean
    inStockOnly?: boolean
    attributes: Array<{ attributeName: string; value: string }>
    semanticIntent: string
    detectedKeywords: string[]
  } | null>(null)
  const chatHistoryRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const aiQuotaUnlimited = roles.includes('SystemAdmin') || aiQuota?.unlimited === true
  const aiQuotaExhausted = !aiQuotaUnlimited && aiQuota?.remaining === 0

  useEffect(() => {
    chatHistoryRef.current?.scrollTo({ top: chatHistoryRef.current.scrollHeight, behavior: 'smooth' })
  }, [aiMessages])

  useEffect(() => {
    if (!filters.category) {
      setFilterableAttributes([])
      return
    }
    let cancelled = false
    void getCategoryFilterAttributes(filters.category)
      .then((res) => {
        if (!cancelled) setFilterableAttributes(res.data ?? [])
      })
      .catch(() => {
        if (!cancelled) setFilterableAttributes([])
      })
    return () => { cancelled = true }
  }, [filters.category])

  async function runHybridSearch() {
    const q = filters.search.trim()
    if (!q || hybridLoading) return
    setHybridLoading(true)
    setHybridError('')
    try {
      const res = await searchProductsHybrid(q, 12)
      setHybridResult(res.data)
    } catch (err) {
      setHybridError(err instanceof Error ? err.message : 'Không chạy được tìm kiếm AI Hybrid.')
    } finally {
      setHybridLoading(false)
    }
  }

  useEffect(() => {
    if (!showAiModal) return
    const previousOverflow = document.body.style.overflow

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setShowAiModal(false)
    }

    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [showAiModal])

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl('')
      return
    }

    const previewUrl = URL.createObjectURL(imageFile)
    setImagePreviewUrl(previewUrl)
    return () => URL.revokeObjectURL(previewUrl)
  }, [imageFile])

  function clearImageAttachment() {
    setImageFile(null)
    setPendingImageQuestion('')
    if (imageInputRef.current) imageInputRef.current.value = ''
  }

  async function submitAiSearch(event: React.FormEvent) {
    event.preventDefault()
    const question = aiQuery.trim()
    const attachedImage = imageFile
    if ((!question && !attachedImage) || aiLoading) return
    if (!token) {
      setAiStatus('Bạn cần đăng nhập để dùng tư vấn AI.')
      return
    }
    if (aiQuotaExhausted) {
      setAiStatus('Bạn đã dùng hết 4 lượt tư vấn AI hôm nay.')
      return
    }
    setAiStatus('')
    setAiLoading(true)
    setAiQuery('')
    const userMessage = attachedImage
      ? question || 'Tìm sản phẩm trong ảnh này.'
      : question
    const history = aiMessages
      .slice(-4)
      .map(({ role, content }) => ({ role, content }))
    setAiMessages((current) => [...current, {
      role: 'user',
      content: userMessage,
      imageName: attachedImage?.name,
    }])

    try {
      if (attachedImage) {
        const result = await searchProductsByImage(
          attachedImage,
          question,
          pendingImageQuestion ? aiContextProductIds : [],
          token,
        )
        setAiMessages((current) => [...current, {
          role: 'assistant',
          content: result.data.answer,
          imageResult: result.data,
        }])
        const imageFallback = result.data.products.length === 0 && (result.data.recommendedProducts?.length ?? 0) > 0
        setAiContextProductIds(
          imageFallback
            ? result.data.recommendedProducts!.map((product) => product.productId)
            : result.data.productIds,
        )
        setAiQuota(result.data.quota)
        const imageSlugs = (imageFallback ? result.data.recommendedProducts! : result.data.products).map((product) => product.slug)
        const details = await Promise.all(imageSlugs.map((slug) => getProduct(slug)))
        setAiProducts(details.map((item) => item.data))
        setAiIsRecommendation(imageFallback)

        if (result.data.decision === 'need_clarification') {
          setPendingImageQuestion(result.data.clarifyingQuestion)
        } else {
          clearImageAttachment()
        }
      } else {
        void parseAiQuery(question)
          .then((res) => setExtractedAttributes(res.data))
          .catch(() => {})
        const answer = await askAiAboutProducts(question, history, aiContextProductIds, token)
        setAiMessages((current) => [...current, {
          role: 'assistant',
          content: answer.data.answer,
        }])
        const textFallback = answer.data.products.length === 0 && (answer.data.recommendedProducts?.length ?? 0) > 0
        if (answer.data.productIds.length > 0) {
          setAiContextProductIds(answer.data.productIds)
        } else if (textFallback) {
          setAiContextProductIds(answer.data.recommendedProducts!.map((product) => product.productId))
        }
        setAiQuota(answer.data.quota)
        const textSlugs = (textFallback ? answer.data.recommendedProducts! : answer.data.products).map((product) => product.slug)
        const details = await Promise.all(textSlugs.map((slug) => getProduct(slug)))
        if (details.length > 0) {
          setAiProducts(details.map((item) => item.data))
          setAiIsRecommendation(textFallback)
        } else if (answer.data.decision === 'no_match') {
          setAiProducts([])
          setAiIsRecommendation(false)
        }
      }
    } catch (error) {
      setAiStatus(error instanceof Error ? error.message : 'Chưa thể tư vấn bằng AI. Vui lòng thử lại sau.')
    } finally {
      setAiLoading(false)
    }
  }

  function selectImage(file: File | null) {
    setAiStatus('')
    setPendingImageQuestion('')

    if (!file) {
      clearImageAttachment()
      return
    }
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      clearImageAttachment()
      setAiStatus('Vui lòng chọn ảnh JPEG hoặc PNG.')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      clearImageAttachment()
      setAiStatus('Ảnh chỉ được lớn tối đa 8 MB.')
      return
    }

    setImageFile(file)
  }

  return (
    <main className="catalog-page">
      <section className="products-section catalog-section" id="products">
        <header className="catalog-intro">
          <div>
            <h1>Thiết bị cho mọi không gian.</h1>
            <p>Khám phá sản phẩm chính hãng được tuyển chọn cho ngôi nhà hiện đại.</p>
          </div>
          <div className="catalog-intro-aside" aria-live="polite">
            <strong>{total}</strong>
            <span>sản phẩm phù hợp</span>
          </div>
        </header>

        <div className="catalog-search-row">
          <div className="catalog-search-field">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="m16 16 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              aria-label="Tìm kiếm sản phẩm"
              value={filters.search}
              onChange={(e) => {
                onFiltersChange({ ...filters, search: e.target.value, page: 1 })
                if (!e.target.value.trim()) setHybridResult(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filters.search.trim().split(/\s+/).length >= 3) {
                  void runHybridSearch()
                }
              }}
              placeholder="Tìm theo tên hoặc mô tả tự nhiên (Ví dụ: Tivi 55 inch 4K dưới 15 triệu)..."
            />
          </div>
          <div className="catalog-search-actions">
            <button
              className="catalog-ai-button catalog-hybrid-button"
              type="button"
              disabled={hybridLoading || !filters.search.trim()}
              onClick={() => void runHybridSearch()}
            >
              {hybridLoading ? 'Đang phân tích...' : 'Tìm AI Hybrid'}
            </button>
            <button
              className="catalog-ai-button catalog-assistant-button"
              type="button"
              onClick={() => setShowAiModal(true)}
            >
              Trợ lý AI & Ảnh
            </button>
            <button
              className="catalog-reset-button"
              type="button"
              onClick={() => {
                setHybridResult(null)
                setHybridError('')
                onResetFilters()
              }}
            >
              Đặt lại
            </button>
          </div>
        </div>

        {hybridError && <div className="status-card error" style={{ marginBottom: '16px' }}>{hybridError}</div>}

        {hybridResult && (
          <section className="catalog-hybrid-results">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
              <div>
                <strong style={{ color: '#0f172a', fontSize: '15px' }}>
                  ⚡ Kết quả Tìm kiếm Lai (LLM + Thuộc tính SQL + Qdrant Vector) — {hybridResult.products.length} sản phẩm
                </strong>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                  {hybridResult.extracted.category && (
                    <span style={{ background: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      Danh mục: {hybridResult.extracted.category}
                    </span>
                  )}
                  {hybridResult.extracted.brand && (
                    <span style={{ background: '#f3e8ff', color: '#7e22ce', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      Hãng: {hybridResult.extracted.brand}
                    </span>
                  )}
                  {(hybridResult.extracted.minPrice || hybridResult.extracted.maxPrice) && (
                    <span style={{ background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      Giá: {hybridResult.extracted.minPrice ? formatPrice(hybridResult.extracted.minPrice) : '0đ'} – {hybridResult.extracted.maxPrice ? formatPrice(hybridResult.extracted.maxPrice) : '∞'}
                    </span>
                  )}
                  {hybridResult.extracted.onSale && (
                    <span style={{ background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      Đang khuyến mãi
                    </span>
                  )}
                  {hybridResult.extracted.inStockOnly && (
                    <span style={{ background: '#ecfdf5', color: '#047857', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      Còn hàng
                    </span>
                  )}
                  {hybridResult.extracted.attributes.map((a, idx) => (
                    <span key={idx} style={{ background: '#fef3c7', color: '#92400e', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 700 }}>
                      {a.attributeName}: {a.value}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHybridResult(null)}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
              >
                Đóng kết quả Hybrid ×
              </button>
            </div>
            {hybridResult.products.length === 0 ? (
              <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: '13px' }}>Không tìm thấy sản phẩm khớp chính xác toàn bộ tiêu chí trên. Xem các gợi ý tương đồng bên dưới:</p>
            ) : (
              <div className="catalog-hybrid-grid">
                {hybridResult.products.map((item) => (
                  <article
                    key={item.id}
                    onClick={() => onViewDetail(item.slug)}
                    style={{ cursor: 'pointer', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: item.matchType === 'hybrid' ? '#dcfce7' : item.matchType === 'structured' ? '#e0f2fe' : '#f3e8ff',
                          color: item.matchType === 'hybrid' ? '#15803d' : item.matchType === 'structured' ? '#0369a1' : '#7e22ce',
                        }}>
                          {item.matchType === 'hybrid' ? 'Hybrid (SQL+Vector)' : item.matchType === 'structured' ? 'Thuộc tính SQL' : 'Ngữ nghĩa Vector'}
                        </span>
                        <small style={{ fontSize: '10px', color: '#94a3b8' }}>#{item.id}</small>
                      </div>
                      <div style={{ height: '110px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', borderRadius: '8px', overflow: 'hidden' }}>
                        {item.imageUrl ? <img src={item.imageUrl} alt={item.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <span>⌂</span>}
                      </div>
                      <small style={{ display: 'block', marginTop: '6px', color: '#64748b', fontSize: '11px' }}>{item.brandName} · {item.categoryName}</small>
                      <h4 style={{ margin: '3px 0', fontSize: '13px', color: '#0f172a', lineHeight: 1.35 }}>{item.name}</h4>
                      {item.matchedAttributes.length > 0 && (
                        <small style={{ display: 'block', color: '#047857', fontSize: '11px' }}>
                          Khớp: {item.matchedAttributes.join(', ')}
                        </small>
                      )}
                    </div>
                    <div style={{ marginTop: '8px' }}>
                      {item.originalPrice && item.finalPrice && item.finalPrice < item.originalPrice && (
                        <small style={{ display: 'block', color: '#94a3b8', textDecoration: 'line-through', fontSize: '11px' }}>
                          {formatPrice(item.originalPrice)}
                        </small>
                      )}
                      <strong style={{ color: '#16715b', fontSize: '14px' }}>
                        {formatPrice(item.finalPrice ?? item.price ?? item.basePrice)}
                      </strong>
                      {item.promotionName && item.originalPrice && item.finalPrice && item.finalPrice < item.originalPrice && (
                        <small style={{ display: 'block', color: '#b91c1c', fontSize: '11px', fontWeight: 600 }}>
                          {item.promotionName}
                        </small>
                      )}
                      <small style={{
                        display: 'inline-block',
                        marginTop: '4px',
                        padding: '2px 7px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: 600,
                        background: item.availableQuantity > 0 ? '#ecfdf5' : '#fee2e2',
                        color: item.availableQuantity > 0 ? '#047857' : '#b91c1c',
                      }}>
                        {item.availableQuantity > 0 ? `Còn ${item.availableQuantity} sản phẩm` : 'Tạm hết hàng'}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {hybridResult.recommendedProducts && hybridResult.recommendedProducts.length > 0 && (
              <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px dashed #cbd5e1' }}>
                <strong style={{ display: 'block', color: '#7c3aed', fontSize: '14px', marginBottom: '10px' }}>
                  {hybridResult.recommendedProducts.every((rec) => rec.availableQuantity > 0)
                    ? `Các sản phẩm tương tự và đang còn hàng tại cửa hàng (${hybridResult.recommendedProducts.length} mẫu)`
                    : `Gợi ý sản phẩm tương đồng & thay thế phù hợp (${hybridResult.recommendedProducts.length} mẫu)`}
                </strong>
                <div className="catalog-hybrid-grid">
                  {hybridResult.recommendedProducts.map((rec) => (
                    <article
                      key={`rec-${rec.id}`}
                      onClick={() => onViewDetail(rec.slug)}
                      style={{ cursor: 'pointer', background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '12px', padding: '12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                          <span style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: '999px',
                            background: '#f3e8ff',
                            color: '#7e22ce',
                          }}>
                            Khuyến nghị tương đồng
                          </span>
                          {rec.similarityScore !== undefined && (
                            <small style={{ fontSize: '10px', color: '#7e22ce', fontWeight: 700 }}>
                              {(rec.similarityScore * 100).toFixed(0)}%
                            </small>
                          )}
                        </div>
                        <div style={{ height: '100px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', borderRadius: '8px', overflow: 'hidden' }}>
                          {rec.imageUrl ? <img src={rec.imageUrl} alt={rec.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <span>⌂</span>}
                        </div>
                        <small style={{ display: 'block', marginTop: '6px', color: '#64748b', fontSize: '11px' }}>{rec.brandName} · {rec.categoryName}</small>
                        <h4 style={{ margin: '3px 0', fontSize: '13px', color: '#0f172a', lineHeight: 1.35 }}>{rec.name}</h4>
                        <small style={{ display: 'block', color: '#6b21a8', fontSize: '11px' }}>
                          {rec.recommendationReason}
                        </small>
                      </div>
                      <div style={{ marginTop: '8px' }}>
                        {rec.originalPrice && rec.finalPrice && rec.finalPrice < rec.originalPrice && (
                          <small style={{ display: 'block', color: '#94a3b8', textDecoration: 'line-through', fontSize: '11px' }}>
                            {formatPrice(rec.originalPrice)}
                          </small>
                        )}
                        <strong style={{ color: '#16715b', fontSize: '14px' }}>
                          {formatPrice(rec.finalPrice ?? rec.price ?? rec.basePrice)}
                        </strong>
                        {rec.promotionName && rec.originalPrice && rec.finalPrice && rec.finalPrice < rec.originalPrice && (
                          <small style={{ display: 'block', color: '#b91c1c', fontSize: '11px', fontWeight: 600 }}>
                            {rec.promotionName}
                          </small>
                        )}
                        <small style={{
                          display: 'inline-block',
                          marginTop: '4px',
                          padding: '2px 7px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 600,
                          background: rec.availableQuantity > 0 ? '#ecfdf5' : '#fee2e2',
                          color: rec.availableQuantity > 0 ? '#047857' : '#b91c1c',
                        }}>
                          {rec.availableQuantity > 0 ? `Còn ${rec.availableQuantity} sản phẩm` : 'Tạm hết hàng'}
                        </small>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        <div className="catalog-layout">
          <ProductFilters
            brands={brands}
            categories={categories}
            filterableAttributes={filterableAttributes}
            filters={filters}
            onChange={onFiltersChange}
            onReset={onResetFilters}
          />
          <div className="catalog-results">
            <div className="catalog-results-heading">
              <span>Kết quả</span>
              <small>{total} sản phẩm</small>
            </div>
            <ProductGrid
              error={error}
              loading={loading}
              products={products}
              onAddToCart={onAddToCart}
              onViewDetail={onViewDetail}
            />
            <div className="pagination">
              <button
                disabled={filters.page <= 1}
                onClick={() => onFiltersChange({ ...filters, page: filters.page - 1 })}
              >
                Trang trước
              </button>
              <span>Trang {filters.page} / {totalPages}</span>
              <button
                disabled={filters.page >= totalPages}
                onClick={() => onFiltersChange({ ...filters, page: filters.page + 1 })}
              >
                Trang sau
              </button>
            </div>
          </div>
        </div>
      </section>

      {showAiModal && (
        <div className="modal-backdrop ai-workspace-backdrop" role="presentation" onMouseDown={() => setShowAiModal(false)}>
          <section
            aria-modal="true"
            aria-labelledby="ai-workspace-title"
            className="ai-workspace"
            role="dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="ai-workspace-head">
              <div>
                <span>AA Smart Intelligence</span>
                <h2 id="ai-workspace-title">Tư vấn mua sắm cùng AI</h2>
              </div>
              <button aria-label="Đóng trợ lý AI" onClick={() => setShowAiModal(false)} type="button">Đóng <span>×</span></button>
            </header>

            <div className="ai-workspace-body">
              <section className="ai-conversation-panel">
                <header className="ai-panel-heading">
                  <div><span>Cuộc trò chuyện</span><strong>Mô tả điều bạn đang tìm</strong></div>
                  <small>Ảnh chỉ dùng để tìm kiếm và không được lưu lại.</small>
                </header>

                <div className={`ai-conversation-content${aiMessages.length ? ' has-messages' : ''}`} ref={chatHistoryRef}>
                  {aiMessages.length > 0 ? (
                    <div className="ai-chat-history">
                      {aiMessages.map((message, index) => (
                        <article className={`ai-message ${message.role}`} key={`${message.role}-${index}`}>
                          <span className="ai-message-author">{message.role === 'user' ? 'Bạn' : 'AA Smart AI'}</span>
                          {message.imageName && <span className="ai-message-image">Ảnh đính kèm · {message.imageName}</span>}
                          <div className="ai-message-body"><p>{message.content}</p></div>

                          {message.imageResult && (
                            <div className={`ai-image-answer ${message.imageResult.decision}`}>
                              <strong className="image-decision-badge">{imageDecisionLabels[message.imageResult.decision]}</strong>
                              {(message.imageResult.observed.category
                                || message.imageResult.observed.brand
                                || message.imageResult.observed.modelText
                                || message.imageResult.observed.color
                                || message.imageResult.observed.visibleFeatures.length > 0) && (
                                <div className="image-observations">
                                  {message.imageResult.observed.category && <span>Loại · {message.imageResult.observed.category}</span>}
                                  {message.imageResult.observed.brand && <span>Hãng · {message.imageResult.observed.brand}</span>}
                                  {message.imageResult.observed.modelText && <span>Model · {message.imageResult.observed.modelText}</span>}
                                  {message.imageResult.observed.color && <span>Màu · {message.imageResult.observed.color}</span>}
                                  {message.imageResult.observed.visibleFeatures.map((feature) => <span key={feature}>{feature}</span>)}
                                </div>
                              )}
                              {message.imageResult.clarifyingQuestion && <p className="clarifying-question">{message.imageResult.clarifyingQuestion}</p>}
                              {message.imageResult.uncertaintyReasons.length > 0 && (
                                <small className="uncertainty-note">Chưa chắc chắn vì: {message.imageResult.uncertaintyReasons.join('; ')}.</small>
                              )}
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="ai-conversation-empty">
                      <span className="ai-monogram">AI</span>
                      <p>Bắt đầu bằng nhu cầu thực tế, mức giá hoặc một bức ảnh thiết bị.</p>
                      <div>
                        <button onClick={() => setAiQuery('Tìm TV 4K cho phòng khách, ngân sách dưới 15 triệu')} type="button">TV phòng khách dưới 15 triệu</button>
                        <button onClick={() => setAiQuery('Tư vấn máy giặt phù hợp cho gia đình 4 người')} type="button">Máy giặt cho gia đình 4 người</button>
                        <button onClick={() => setAiQuery('Thiết bị nào đang có ưu đãi tốt và còn hàng?')} type="button">Sản phẩm đang có ưu đãi</button>
                      </div>
                    </div>
                  )}
                </div>

                {imageFile && imagePreviewUrl && (
                  <div className="ai-image-attachment">
                    <img src={imagePreviewUrl} alt="Ảnh đính kèm" />
                    <div><strong>{imageFile.name}</strong><small>{pendingImageQuestion ? `Đang chờ phản hồi: ${pendingImageQuestion}` : 'Ảnh sẽ được gửi cùng câu hỏi.'}</small></div>
                    <button aria-label="Bỏ ảnh đính kèm" type="button" onClick={clearImageAttachment}>×</button>
                  </div>
                )}

                <form className="ai-workspace-composer" onSubmit={submitAiSearch}>
                  <div className="ai-composer-row">
                    <input
                      id="ai-catalog-query"
                      value={aiQuery}
                      onChange={(event) => setAiQuery(event.target.value)}
                      placeholder={pendingImageQuestion || 'Mô tả nhu cầu, ngân sách hoặc sản phẩm bạn quan tâm...'}
                      maxLength={imageFile ? 300 : 400}
                    />
                    <input ref={imageInputRef} className="visually-hidden" accept="image/jpeg,image/png" capture="environment" type="file" onChange={(event) => selectImage(event.target.files?.[0] ?? null)} />
                    <button className="camera-button" aria-label="Chụp hoặc chọn ảnh" type="button" disabled={aiLoading || aiQuotaExhausted} onClick={() => imageInputRef.current?.click()}>
                      <svg viewBox="0 0 24 24" fill="none"><path d="M8.5 5.5 10 3.5h4l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2h3.5Z" /><circle cx="12" cy="12.5" r="4" /></svg>
                    </button>
                    <button className="ai-send-button" disabled={aiLoading || aiQuotaExhausted || (!aiQuery.trim() && !imageFile)}>
                      {aiLoading ? 'Đang tìm' : imageFile ? 'Gửi ảnh' : 'Tìm sản phẩm'}
                    </button>
                  </div>
                  <div className="ai-composer-meta">
                    <span>
                    {aiQuotaUnlimited
                        ? 'Quyền kiểm thử không giới hạn'
                      : aiQuota === null
                          ? '4 lượt mỗi ngày · JPEG/PNG tối đa 8 MB'
                          : `Còn ${aiQuota.remaining}/${aiQuota.limit} lượt hôm nay`}
                    </span>
                    {aiStatus && <strong>{aiStatus}</strong>}
                  </div>
                </form>
              </section>

              <aside className="ai-result-section">
                <header className="ai-panel-heading">
                  <div>
                    <span>Đề xuất sản phẩm</span>
                    <strong>{aiProducts.length ? (aiIsRecommendation ? 'Gợi ý sản phẩm tương đồng' : 'Phù hợp với cuộc trò chuyện') : aiLoading ? 'Đang phân tích yêu cầu' : aiMessages.length ? 'Đang hoàn thiện đề xuất' : 'Sẵn sàng tìm kiếm'}</strong>
                  </div>
                  <small>{aiProducts.length ? `${aiProducts.length} kết quả` : 'Kết quả sẽ cập nhật tại đây'}</small>
                </header>
                {extractedAttributes && (extractedAttributes.category || extractedAttributes.brand || extractedAttributes.minPrice || extractedAttributes.maxPrice || extractedAttributes.onSale || extractedAttributes.inStockOnly || (extractedAttributes.attributes && extractedAttributes.attributes.length > 0)) && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '10px 14px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', alignItems: 'center' }}>
                    <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>⚡ AI trích xuất:</span>
                    {extractedAttributes.category && (
                      <span style={{ background: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        {extractedAttributes.category}
                      </span>
                    )}
                    {extractedAttributes.brand && (
                      <span style={{ background: '#f3e8ff', color: '#7e22ce', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        {extractedAttributes.brand}
                      </span>
                    )}
                    {(extractedAttributes.minPrice || extractedAttributes.maxPrice) && (
                      <span style={{ background: '#ecfdf5', color: '#047857', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        {extractedAttributes.minPrice ? `${(extractedAttributes.minPrice / 1000000).toFixed(0)}tr` : '0'} - {extractedAttributes.maxPrice ? `${(extractedAttributes.maxPrice / 1000000).toFixed(0)}tr` : '∞'}
                      </span>
                    )}
                    {extractedAttributes.onSale && (
                      <span style={{ background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        Đang khuyến mãi
                      </span>
                    )}
                    {extractedAttributes.inStockOnly && (
                      <span style={{ background: '#ecfdf5', color: '#047857', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        Còn hàng
                      </span>
                    )}
                    {extractedAttributes.attributes?.map((attr: { attributeName: string; value: string }, idx: number) => (
                      <span key={idx} style={{ background: '#f1f5f9', color: '#334155', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>
                        {attr.attributeName}: {attr.value}
                      </span>
                    ))}
                  </div>
                )}
                <div className="ai-results-scroll">
                  {aiIsRecommendation && aiProducts.length > 0 && (
                    <p style={{ margin: '0 0 10px', padding: '8px 12px', background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '8px', color: '#6b21a8', fontSize: '12px' }}>
                      {aiProducts.some((p) => p.availableQuantity > 0)
                        ? 'Chưa có đúng mẫu bạn tìm. Dưới đây là các sản phẩm tương tự và đang còn hàng tại cửa hàng của chúng tôi để bạn tham khảo.'
                        : 'Chưa có đúng mẫu bạn tìm. Đây là các sản phẩm tương đồng gần nhất để bạn tham khảo.'}
                    </p>
                  )}
                  {aiProducts.length > 0 ? (
                    <ProductGrid error="" loading={false} products={aiProducts} onAddToCart={onAddToCart} onViewDetail={(slug) => { setShowAiModal(false); onViewDetail(slug); }} />
                  ) : (
                    <div className={`ai-results-empty${aiLoading ? ' is-searching' : ''}`} aria-live="polite">
                      <div className="ai-result-skeleton-grid" aria-hidden="true">
                        {[0, 1, 2].map((item) => (
                          <article key={item}>
                            <div className="ai-skeleton-image"><span /></div>
                            <i /><i /><i />
                          </article>
                        ))}
                      </div>
                      <div className="ai-result-waiting-copy">
                        <span>{aiLoading ? 'Đang xử lý' : 'AI product matching'}</span>
                        <h3>{aiLoading ? 'Đang đối chiếu nhu cầu với danh mục sản phẩm.' : aiMessages.length ? 'Đang chờ thêm dữ liệu phù hợp từ cuộc trò chuyện.' : 'Kết quả phù hợp sẽ xuất hiện tại đây.'}</h3>
                        <p>{aiLoading ? 'Phân tích nhu cầu, mức giá và tình trạng tồn kho.' : 'Hãy bắt đầu bằng một nhu cầu, khoảng giá hoặc ảnh sản phẩm.'}</p>
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
