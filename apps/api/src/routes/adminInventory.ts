import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import {
  confirmReadyOrderExport,
  createStockInReceipt,
  createStockOutReceipt,
  listInventoryItems,
  listInventorySkuSerials,
  listStockableSkus,
  listSuppliers,
  listReadyOrdersForExport,
  listStockMovements,
  listWarehouses,
} from '../controllers/adminInventoryController.js'

export const adminInventoryRouter = Router()

adminInventoryRouter.use(requireAuth, requireRoles(['WarehouseStaff', 'SystemAdmin']))

adminInventoryRouter.get('/warehouses', listWarehouses)
adminInventoryRouter.get('/suppliers', listSuppliers)
adminInventoryRouter.get('/', listInventoryItems)
adminInventoryRouter.get('/serials', listInventorySkuSerials)
adminInventoryRouter.get('/skus', listStockableSkus)
adminInventoryRouter.get('/movements', listStockMovements)
adminInventoryRouter.get('/ready-orders', listReadyOrdersForExport)
adminInventoryRouter.post('/ready-orders/:orderId/confirm-export', confirmReadyOrderExport)
adminInventoryRouter.post('/stock-in', createStockInReceipt)
adminInventoryRouter.post('/stock-out', createStockOutReceipt)
