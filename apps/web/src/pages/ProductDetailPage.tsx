import { ProductDetail } from '../components/ProductDetail'
import { ProductAiChat } from '../components/ProductAiChat'
import type { Product } from '../types'

type Props = {
  error: string
  loading: boolean
  product: Product | null
  onAddToCart: (product: Product) => void
  onBuyNow?: (product: Product) => void
  token: string
  onReviewSubmitted: () => void
}

export function ProductDetailPage({ error, loading, product, onAddToCart, onBuyNow, token, onReviewSubmitted }: Props) {
  return (
    <>
      <ProductDetail
        error={error}
        loading={loading}
        product={product}
        onAddToCart={onAddToCart}
        onBuyNow={onBuyNow}
        token={token}
        onReviewSubmitted={onReviewSubmitted}
        onBack={() => {
          window.location.hash = '#/products'
        }}
      />
      {product && <ProductAiChat product={product} token={token} />}
    </>
  )
}
