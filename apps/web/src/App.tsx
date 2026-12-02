import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createOrder, getBrands, getCategories, getPaymentMethods, getProduct, getProducts } from './api'
import './App.css'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { useAuth } from './hooks/useAuth'
import { useCart } from './hooks/useCart'
import { makeCartItem } from './cart'
import { AdminDashboardPage } from './admin/AdminDashboardPage'
import { AdminCategoriesPage } from './admin/AdminCategoriesPage'
import { AdminCodRemittancesPage } from './admin/AdminCodRemittancesPage'
import { AdminInventoryPage } from './admin/AdminInventoryPage'
import { AdminLayout } from './admin/AdminLayout'
import { AdminProductsPage } from './admin/AdminProductsPage'
import { AdminPromotionsPage } from './admin/AdminPromotionsPage'
import { AdminReportsPage } from './admin/AdminReportsPage'
import { AdminReturnsPage } from './admin/AdminReturnsPage'
import { AdminReviewsPage } from './admin/AdminReviewsPage'
import { AdminSettingsPage } from './admin/AdminSettingsPage'
import { AdminUsersPage } from './admin/AdminUsersPage'
import { AdminSerialsPage } from './admin/AdminSerialsPage'
import { CartPage } from './components/CartPage'
import { CheckoutAuthGate } from './components/CheckoutAuthGate'
import { CheckoutPage } from './components/CheckoutPage'
import { PaymentResultPage } from './components/PaymentResultPage'
import { HomePage } from './pages/HomePage'
import { AdminOrdersPage } from './pages/AdminOrdersPage'
import { LoginPage } from './pages/LoginPage'
import { ProductDetailPage } from './pages/ProductDetailPage'
import { ProductsPage } from './pages/ProductsPage'
import { ProfilePage } from './pages/ProfilePage'
import { RegisterPage } from './pages/RegisterPage'
import { SalePage } from './pages/SalePage'
import { ShipperLayout } from './shipper/ShipperLayout'
import { ShipperCodPage } from './shipper/ShipperCodPage'
import { ShipperPage } from './shipper/ShipperPage'
import { WarehouseDeliveriesPage } from './warehouse/WarehouseDeliveriesPage'
import { WarehouseLayout } from './warehouse/WarehouseLayout'
import { featureFlags } from './featureFlags'
import type {
  Brand,
  CartItem,
  Category,
  CheckoutPayload,
  OrderResponse,
  PaymentMethod,
  Product,
  ProductFilters as Filters,
} from './types'

const initialFilters: Filters = {
  search: '',
  category: '',
  brand: '',
  minPrice: '',
  maxPrice: '',
  page: 1,
  attributes: {},
}

const initialCheckoutForm = {
  customerName: '',
  phone: '',
  email: '',
  province: '',
  district: '',
  ward: '',
  streetAddress: '',
  note: '',
  couponCode: '',
}

function defaultAuthenticatedRoute(roles: string[]) {
  if (roles.includes('SystemAdmin')) return '#/admin/dashboard'
  if (roles.includes('WarehouseStaff')) return '#/warehouse'
  if (featureFlags.extendedDeliveryWorkflow && roles.includes('DeliveryStaff')) return '#/shipper'
  return '#/profile'
}

function App() {
  const auth = useAuth()
  const cart = useCart(auth.token)
  const [selectedCartSkuIds, setSelectedCartSkuIds] = useState<number[]>([])
  const cartSelectionInitialized = useRef(false)
  const [buyNowItem, setBuyNowItem] = useState<CartItem | null>(null)
  const [brands, setBrands] = useState<Brand[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [checkoutError, setCheckoutError] = useState('')
  const [checkoutForm, setCheckoutForm] = useState(initialCheckoutForm)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [createdOrder, setCreatedOrder] = useState<OrderResponse['data'] | null>(null)
  const [detail, setDetail] = useState<Product | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState<Filters>(initialFilters)
  const [hash, setHash] = useState(window.location.hash || '#/')
  const [loading, setLoading] = useState(false)
  const [products, setProducts] = useState<Product[]>([])
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([])
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState(1)
  const [total, setTotal] = useState(0)

  const checkoutItems = useMemo(
    () => (buyNowItem ? [buyNowItem] : cart.cartItems.filter((item) => selectedCartSkuIds.includes(item.skuId))),
    [buyNowItem, cart.cartItems, selectedCartSkuIds],
  )

  useEffect(() => {
    const existingIds = new Set(cart.cartItems.map((item) => item.skuId))
    if (cart.cartItems.length === 0) {
      cartSelectionInitialized.current = false
      setSelectedCartSkuIds([])
      return
    }
    if (!cartSelectionInitialized.current) {
      cartSelectionInitialized.current = true
      return
    }
    setSelectedCartSkuIds((current) => current.filter((skuId) => existingIds.has(skuId)))
  }, [cart.cartItems])

  const baseHash = hash.split('?')[0]

  useEffect(() => {
    if (baseHash === '#/cart') setBuyNowItem(null)
  }, [baseHash])
  const selectedSlug = useMemo(() => {
    const match = baseHash.match(/^#\/products\/(.+)$/)
    return match ? decodeURIComponent(match[1]) : ''
  }, [baseHash])

  const needsCatalogData = baseHash === '#/products' || baseHash === '#/admin/products' || selectedSlug !== ''

  useEffect(() => {
    const handleHashChange = () => setHash(window.location.hash || '#/')
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  useEffect(() => {
    if (baseHash !== '#/products') return
    const queryIdx = hash.indexOf('?')
    if (queryIdx === -1) return
    const params = new URLSearchParams(hash.slice(queryIdx + 1))
    const categoryFromUrl = params.get('category')
    if (categoryFromUrl) {
      setFilters((current) => ({ ...current, category: categoryFromUrl, attributes: {}, page: 1 }))
    }
  }, [baseHash, hash])

  useEffect(() => {
    if (!needsCatalogData) return

    void Promise.all([getCategories(), getBrands()])
      .then(([categoryPayload, brandPayload]) => {
        setCategories(categoryPayload.data)
        setBrands(brandPayload.data)
      })
      .catch(() => setError('Chưa tải được danh mục và thương hiệu.'))
  }, [needsCatalogData])

  useEffect(() => {
    if (hash !== '#/checkout') return

    void getPaymentMethods()
      .then((payload) => {
        setPaymentMethods(payload.data)
        const cod = payload.data.find((method) => method.methodCode === 'COD')
        setSelectedPaymentMethodId((current) => {
          if (payload.data.some((method) => method.paymentMethodId === current)) return current
          return cod?.paymentMethodId ?? payload.data[0]?.paymentMethodId ?? 1
        })
      })
      .catch(() => setPaymentMethods([]))
  }, [hash])

  useEffect(() => {
    if (baseHash !== '#/products') return

    setLoading(true)
    setError('')
    void getProducts(filters)
      .then((payload) => {
        setProducts(payload.data)
        setTotal(payload.total)
      })
      .catch(() => setError('Chưa kết nối được API sản phẩm.'))
      .finally(() => setLoading(false))
  }, [filters, baseHash])

  useEffect(() => {
    if (!selectedSlug) return

    setDetailLoading(true)
    setDetailError('')
    setDetail(null)
    void getProduct(selectedSlug)
      .then((payload) => setDetail(payload.data))
      .catch(() => setDetailError('Không tải được chi tiết sản phẩm.'))
      .finally(() => setDetailLoading(false))
  }, [selectedSlug])

  function addToCart(product: Product) {
    setCreatedOrder(null)
    cart.addToCart(product)
  }

  function buyNow(product: Product) {
    setCreatedOrder(null)
    setBuyNowItem(makeCartItem(product))
    window.location.hash = '#/checkout'
  }

  async function handleCheckoutSubmit(event: FormEvent) {
    event.preventDefault()
    setCheckoutError('')
    setCheckoutLoading(true)

    const payload: CheckoutPayload = {
      ...checkoutForm,
      paymentMethodId: selectedPaymentMethodId,
      items: checkoutItems.map((item) => ({
        skuId: Number(item.skuId),
        quantity: Number(item.quantity),
      })),
    }

    try {
      const order = await createOrder(payload, auth.token)
      if (order.data.paymentUrl) {
        if (!buyNowItem) cart.removeItems(selectedCartSkuIds)
        window.location.href = order.data.paymentUrl
        return
      }
      setCreatedOrder(order.data)
      if (buyNowItem) setBuyNowItem(null)
      else cart.removeItems(selectedCartSkuIds)
      setSelectedCartSkuIds([])
      setCheckoutForm(initialCheckoutForm)
      setSelectedPaymentMethodId(1)
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : 'Không tạo được đơn hàng.')
    } finally {
      setCheckoutLoading(false)
    }
  }

  function handleHomeSearch(event: FormEvent) {
    event.preventDefault()
    setFilters((current) => ({ ...current, page: 1 }))
    window.location.hash = '#/products'
  }

  function handleViewDetail(slug: string) {
    window.location.hash = `#/products/${encodeURIComponent(slug)}`
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function reloadDetail() {
    if (!selectedSlug) return
    void getProduct(selectedSlug)
      .then((payload) => setDetail(payload.data))
      .catch(() => setDetailError('Không tải được chi tiết sản phẩm.'))
  }

  let activePage: 'home' | 'products' | 'sale' | 'cart' | 'auth' | 'admin' = 'home'
  let page = (
    <HomePage
      search={filters.search}
      token={auth.token}
      onSearchChange={(search) => setFilters((current) => ({ ...current, search }))}
      onSubmit={handleHomeSearch}
    />
  )

  if (selectedSlug) {
    activePage = 'products'
    page = (
      <ProductDetailPage
        error={detailError}
        loading={detailLoading}
        product={detail}
        onAddToCart={addToCart}
        onBuyNow={buyNow}
        token={auth.token}
        onReviewSubmitted={reloadDetail}
      />
    )
  } else if (baseHash === '#/products') {
    activePage = 'products'
    page = (
      <ProductsPage
        brands={brands}
        categories={categories}
        error={error}
        filters={filters}
        loading={loading}
        products={products}
        total={total}
        onAddToCart={addToCart}
        onFiltersChange={setFilters}
        onResetFilters={() => setFilters(initialFilters)}
        onViewDetail={handleViewDetail}
        roles={auth.user?.roles ?? []}
        token={auth.token}
      />
    )
  } else if (hash === '#/sale') {
    activePage = 'sale'
    page = (
      <SalePage
        onAddToCart={addToCart}
        onViewDetail={handleViewDetail}
      />
    )
  } else if (hash === '#/cart') {
    activePage = 'cart'
    page = (
      <CartPage
        items={cart.cartItems}
        selectedSkuIds={selectedCartSkuIds}
        onBackToProducts={() => {
          window.location.hash = '#/products'
        }}
        onClearCart={cart.clearCart}
        onGoToCheckout={() => {
          window.location.hash = '#/checkout'
        }}
        onSelectionChange={setSelectedCartSkuIds}
        onRemoveItem={cart.removeItem}
        onUpdateQuantity={cart.updateQuantity}
        onViewDetail={handleViewDetail}
      />
    )
  } else if (hash === '#/checkout') {
    if (!auth.token) {
      activePage = 'cart'
      page = (
        <CheckoutAuthGate
          selectedItemCount={checkoutItems.reduce((count, item) => count + item.quantity, 0)}
        />
      )
    } else {
      activePage = 'cart'
      page = (
        <CheckoutPage
          checkoutError={checkoutError}
          checkoutForm={checkoutForm}
          checkoutLoading={checkoutLoading}
          createdOrder={createdOrder}
          items={checkoutItems}
          paymentMethods={paymentMethods}
          selectedPaymentMethodId={selectedPaymentMethodId}
          onBackToCart={() => {
            window.location.hash = '#/cart'
          }}
          onBackToProducts={() => {
            window.location.hash = '#/products'
          }}
          onCheckoutChange={(patch) => setCheckoutForm((current) => ({ ...current, ...patch }))}
          onCheckoutSubmit={handleCheckoutSubmit}
          onPaymentMethodChange={setSelectedPaymentMethodId}
          token={auth.token}
        />
      )
    }

  } else if (hash === '#/checkout/login') {
    activePage = 'auth'
    page = (
      <LoginPage
        registerHref="#/checkout/register"
        onLoginSuccess={(user, token) => {
          auth.signIn(user, token)
          window.location.hash = '#/checkout'
        }}
      />
    )
  } else if (hash === '#/checkout/register') {
    activePage = 'auth'
    page = (
      <RegisterPage
        loginHref="#/checkout/login"
        onRegisterSuccess={(user, token) => {
          auth.signIn(user, token)
          window.location.hash = '#/checkout'
        }}
      />
    )
  } else if (hash === '#/login') {
    activePage = 'auth'
    page = (
      <LoginPage
        onLoginSuccess={(user, token) => {
          auth.signIn(user, token)
          window.location.hash = defaultAuthenticatedRoute(user.roles)
        }}
      />
    )
  } else if (hash === '#/register') {
    activePage = 'auth'
    page = (
      <RegisterPage
        onRegisterSuccess={(user, token) => {
          auth.signIn(user, token)
          window.location.hash = '#/'
        }}
      />
    )
  } else if (hash === '#/profile') {
    activePage = 'auth'
    page = (
      <ProfilePage
        token={auth.token}
        onNameChanged={(fullName, email) => auth.updateUser({ fullName, email })}
      />
    )
  } else if (baseHash === '#/payment/result') {
    activePage = 'cart'
    page = <PaymentResultPage hash={hash} token={auth.token ?? ''} />
  } else if (hash === '#/admin' || hash === '#/admin/dashboard') {
    activePage = 'admin'
    page = (
      <AdminLayout active="dashboard" user={auth.user}>
        <AdminDashboardPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/orders') {
    activePage = 'admin'
    page = (
      <AdminLayout active="orders" user={auth.user}>
        <AdminOrdersPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/products') {
    activePage = 'admin'
    page = (
      <AdminLayout active="products" user={auth.user}>
        <AdminProductsPage
          brands={brands}
          categories={categories}
          roles={auth.user?.roles ?? []}
          token={auth.token}
        />
      </AdminLayout>
    )
  } else if (hash === '#/admin/inventory' || hash === '#/warehouse' || hash === '#/warehouse/inventory') {
    activePage = 'admin'
    page = (
      <WarehouseLayout active="inventory" user={auth.user}>
        <AdminInventoryPage roles={auth.user?.roles ?? []} token={auth.token} />
      </WarehouseLayout>
    )
  } else if (hash === '#/warehouse/deliveries') {
    activePage = 'admin'
    page = (
      <WarehouseLayout active="deliveries" user={auth.user}>
        <WarehouseDeliveriesPage roles={auth.user?.roles ?? []} token={auth.token} />
      </WarehouseLayout>
    )
  } else if (featureFlags.extendedDeliveryWorkflow && hash === '#/shipper') {
    activePage = 'admin'
    page = (
      <ShipperLayout active="shipments" user={auth.user}>
        <ShipperPage roles={auth.user?.roles ?? []} token={auth.token} />
      </ShipperLayout>
    )
  } else if (featureFlags.extendedDeliveryWorkflow && hash === '#/shipper/cod') {
    activePage = 'admin'
    page = (
      <ShipperLayout active="cod" user={auth.user}>
        <ShipperCodPage roles={auth.user?.roles ?? []} token={auth.token} />
      </ShipperLayout>
    )
  } else if (featureFlags.extendedDeliveryWorkflow && hash === '#/admin/cod-remittances') {
    activePage = 'admin'
    page = (
      <AdminLayout active="cod" user={auth.user}>
        <AdminCodRemittancesPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/promotions') {
    activePage = 'admin'
    page = (
      <AdminLayout active="promotions" user={auth.user}>
        <AdminPromotionsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/users') {
    activePage = 'admin'
    page = (
      <AdminLayout active="users" user={auth.user}>
        <AdminUsersPage
          currentUserId={auth.user?.userId ?? null}
          roles={auth.user?.roles ?? []}
          token={auth.token}
        />
      </AdminLayout>
    )
  } else if (hash === '#/admin/reports') {
    activePage = 'admin'
    page = (
      <AdminLayout active="reports" user={auth.user}>
        <AdminReportsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/reviews') {
    activePage = 'admin'
    page = (
      <AdminLayout active="reviews" user={auth.user}>
        <AdminReviewsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/returns') {
    activePage = 'admin'
    page = (
      <AdminLayout active="returns" user={auth.user}>
        <AdminReturnsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/serials') {
    activePage = 'admin'
    page = (
      <AdminLayout active="serials" user={auth.user}>
        <AdminSerialsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/categories') {
    activePage = 'admin'
    page = (
      <AdminLayout active="categories" user={auth.user}>
        <AdminCategoriesPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  } else if (hash === '#/admin/settings') {
    activePage = 'admin'
    page = (
      <AdminLayout active="settings" user={auth.user}>
        <AdminSettingsPage roles={auth.user?.roles ?? []} token={auth.token} />
      </AdminLayout>
    )
  }

  return (
    <div className="site-shell">
      <Header
        activePage={activePage}
        cartCount={cart.cartCount}
        user={auth.user}
        onLogout={() => {
          auth.signOut()
          window.location.hash = '#/'
        }}
      />
      {page}
      <Footer />
    </div>
  )
}

export default App
