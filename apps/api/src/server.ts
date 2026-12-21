import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import { getPool } from './config/database.js'
import { getGeminiPoolStatus, probeGeminiKeys } from './services/geminiResilience.js'
import { adminDashboardRouter } from './routes/adminDashboard.js'
import { adminAiRouter } from './routes/adminAi.js'
import { adminCategoriesRouter } from './routes/adminCategories.js'
import { adminCodRemittancesRouter } from './routes/adminCodRemittances.js'
import { adminSettingsRouter } from './routes/adminSettings.js'
import { getPublicSettings } from './controllers/adminSettingsController.js'
import { aiAssistantRouter } from './routes/aiAssistant.js'
import { adminInventoryRouter } from './routes/adminInventory.js'
import { adminOrdersRouter } from './routes/adminOrders.js'
import { adminProductsRouter } from './routes/adminProducts.js'
import { adminPromotionsRouter } from './routes/adminPromotions.js'
import { adminReportsRouter } from './routes/adminReports.js'
import { adminReturnsRouter } from './routes/adminReturns.js'
import { adminReviewsRouter } from './routes/adminReviews.js'
import { adminUsersRouter } from './routes/adminUsers.js'
import { adminSerialsRouter } from './routes/adminSerials.js'
import { adminPurchaseRequestsRouter } from './routes/adminPurchaseRequests.js'
import { adminMasterDataRouter } from './routes/adminMasterData.js'
import { authRouter } from './routes/auth.js'
import { brandsRouter } from './routes/brands.js'
import { cartRouter } from './routes/cart.js'
import { categoriesRouter } from './routes/categories.js'
import { ordersRouter } from './routes/orders.js'
import { paymentMethodsRouter } from './routes/paymentMethods.js'
import { paymentsRouter } from './routes/payments.js'
import { productsRouter } from './routes/products.js'
import { customerProfileRouter } from './routes/customerProfile.js'
import { locationsRouter } from './routes/locations.js'
import { shipperRouter } from './routes/shipper.js'
import { warehouseDeliveriesRouter } from './routes/warehouseDeliveries.js'

const app = express()
const port = Number(process.env.PORT ?? 3000)

app.use(cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' }))
app.use(express.json())

app.get('/api/health', async (_request, response, next) => {
  try {
    const pool = await getPool()
    const result = await pool.request().query(`
      SELECT DB_NAME() AS databaseName, SYSDATETIME() AS serverTime
    `)
    const geminiPool = getGeminiPoolStatus().summary
    response.json({
      status: 'ok',
      database: result.recordset[0].databaseName,
      serverTime: result.recordset[0].serverTime,
      aiPool: {
        totalKeys: geminiPool.totalKeys,
        healthyKeys: geminiPool.healthyKeys,
        cooldownKeys: geminiPool.cooldownKeys,
        disabledKeys: geminiPool.disabledKeys,
        ready: geminiPool.ready,
        chatModels: geminiPool.chatModels,
      },
    })
  } catch (error) {
    next(error)
  }
})

app.use('/api/products', productsRouter)
app.use('/api/ai', aiAssistantRouter)
app.use('/api/categories', categoriesRouter)
app.get('/api/settings/public', getPublicSettings)
app.use('/api/brands', brandsRouter)
app.use('/api/cart', cartRouter)
app.use('/api/orders', ordersRouter)
app.use('/api/payment-methods', paymentMethodsRouter)
app.use('/api/payments', paymentsRouter)
app.use('/api/auth', authRouter)
app.use('/api/profile', customerProfileRouter)
app.use('/api/locations', locationsRouter)
app.use('/api/shipper', shipperRouter)
app.use('/api/warehouse/deliveries', warehouseDeliveriesRouter)
app.use('/api/admin/dashboard', adminDashboardRouter)
app.use('/api/admin/ai', adminAiRouter)
app.use('/api/admin/categories', adminCategoriesRouter)
app.use('/api/admin/settings', adminSettingsRouter)
app.use('/api/admin/cod-remittances', adminCodRemittancesRouter)
app.use('/api/admin/inventory', adminInventoryRouter)
app.use('/api/admin/orders', adminOrdersRouter)
app.use('/api/admin/products', adminProductsRouter)
app.use('/api/admin/promotions', adminPromotionsRouter)
app.use('/api/admin/reports', adminReportsRouter)
app.use('/api/admin/returns', adminReturnsRouter)
app.use('/api/admin/reviews', adminReviewsRouter)
app.use('/api/admin/users', adminUsersRouter)
app.use('/api/admin/serials', adminSerialsRouter)
app.use('/api/admin/purchase-requests', adminPurchaseRequestsRouter)
app.use('/api/admin/master-data', adminMasterDataRouter)

app.use((
  error: unknown,
  _request: express.Request,
  response: express.Response,
  _next: express.NextFunction,
) => {
  console.error(error)
  response.status(500).json({
    message: 'Không thể xử lý yêu cầu. Vui lòng thử lại sau.',
  })
})

app.listen(port, () => {
  console.log(`API đang chạy tại http://localhost:${port}`)
  if (process.env.GEMINI_SKIP_STARTUP_PROBE !== 'true') {
    void probeGeminiKeys({ includeEmbedding: true, printLog: true }).catch((error) => {
      console.error(
        '[Gemini Pool] Không thể kiểm tra sức khỏe API key khi khởi động:',
        error instanceof Error ? error.message : String(error),
      )
    })
  }
})
