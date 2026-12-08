import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import {
  createAdminBrandHandler,
  createAdminSupplierHandler,
  createAdminWarehouseHandler,
  getAdminBrandsHandler,
  getAdminPaymentMethodsHandler,
  getAdminSuppliersHandler,
  getAdminWarehousesHandler,
  updateAdminBrandHandler,
  updateAdminPaymentMethodHandler,
  updateAdminSupplierHandler,
  updateAdminWarehouseHandler,
} from '../controllers/adminMasterDataController.js'

export const adminMasterDataRouter = Router()

adminMasterDataRouter.use(requireAuth, requireRoles(['SystemAdmin']))

adminMasterDataRouter.get('/brands', getAdminBrandsHandler)
adminMasterDataRouter.post('/brands', createAdminBrandHandler)
adminMasterDataRouter.put('/brands/:brandId', updateAdminBrandHandler)

adminMasterDataRouter.get('/warehouses', getAdminWarehousesHandler)
adminMasterDataRouter.post('/warehouses', createAdminWarehouseHandler)
adminMasterDataRouter.put('/warehouses/:warehouseId', updateAdminWarehouseHandler)

adminMasterDataRouter.get('/suppliers', getAdminSuppliersHandler)
adminMasterDataRouter.post('/suppliers', createAdminSupplierHandler)
adminMasterDataRouter.put('/suppliers/:supplierId', updateAdminSupplierHandler)

adminMasterDataRouter.get('/payment-methods', getAdminPaymentMethodsHandler)
adminMasterDataRouter.put('/payment-methods/:paymentMethodId', updateAdminPaymentMethodHandler)
