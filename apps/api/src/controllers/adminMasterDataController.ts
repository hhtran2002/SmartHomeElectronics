import type { NextFunction, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import { invalidateAiCatalogMetaCache } from '../services/aiCatalogMetaService.js'
import {
  createAdminBrand,
  createAdminSupplier,
  createAdminWarehouse,
  listAdminBrands,
  listAdminPaymentMethods,
  listAdminSuppliersMaster,
  listAdminWarehouses,
  updateAdminBrand,
  updateAdminPaymentMethod,
  updateAdminSupplier,
  updateAdminWarehouse,
  type MasterStatus,
} from '../services/adminMasterDataService.js'

function toPositiveInt(value: unknown) {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? num : null
}

function toStatus(value: unknown): MasterStatus {
  return String(value).trim() === 'Inactive' ? 'Inactive' : 'Active'
}

export async function getAdminBrandsHandler(_req: AuthRequest, res: Response, next: NextFunction) {
  try { res.json({ data: await listAdminBrands() }) } catch (err) { next(err) }
}

export async function createAdminBrandHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const brandName = String(req.body.brandName ?? '').trim()
  if (!brandName) return void res.status(400).json({ message: 'Vui lòng nhập tên thương hiệu.' })
  try {
    const data = await createAdminBrand({
      brandName,
      country: String(req.body.country ?? '').trim() || null,
      description: String(req.body.description ?? '').trim() || null,
    })
    invalidateAiCatalogMetaCache()
    res.status(201).json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function updateAdminBrandHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const brandId = toPositiveInt(req.params.brandId)
  const brandName = String(req.body.brandName ?? '').trim()
  if (!brandId || !brandName) return void res.status(400).json({ message: 'Thông tin thương hiệu không hợp lệ.' })
  try {
    const data = await updateAdminBrand(brandId, {
      brandName,
      country: String(req.body.country ?? '').trim() || null,
      description: String(req.body.description ?? '').trim() || null,
      status: toStatus(req.body.status),
    })
    invalidateAiCatalogMetaCache()
    res.json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function getAdminWarehousesHandler(_req: AuthRequest, res: Response, next: NextFunction) {
  try { res.json({ data: await listAdminWarehouses() }) } catch (err) { next(err) }
}

export async function createAdminWarehouseHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const warehouseName = String(req.body.warehouseName ?? '').trim()
  if (!warehouseName) return void res.status(400).json({ message: 'Vui lòng nhập tên kho hàng.' })
  try {
    const data = await createAdminWarehouse({
      warehouseName,
      address: String(req.body.address ?? '').trim() || null,
    })
    res.status(201).json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function updateAdminWarehouseHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const warehouseId = toPositiveInt(req.params.warehouseId)
  const warehouseName = String(req.body.warehouseName ?? '').trim()
  if (!warehouseId || !warehouseName) return void res.status(400).json({ message: 'Thông tin kho hàng không hợp lệ.' })
  try {
    const data = await updateAdminWarehouse(warehouseId, {
      warehouseName,
      address: String(req.body.address ?? '').trim() || null,
      status: toStatus(req.body.status),
    })
    res.json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function getAdminSuppliersHandler(_req: AuthRequest, res: Response, next: NextFunction) {
  try { res.json({ data: await listAdminSuppliersMaster() }) } catch (err) { next(err) }
}

export async function createAdminSupplierHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const supplierName = String(req.body.supplierName ?? '').trim()
  if (!supplierName) return void res.status(400).json({ message: 'Vui lòng nhập tên nhà cung cấp.' })
  try {
    const data = await createAdminSupplier({
      supplierName,
      phone: String(req.body.phone ?? '').trim() || null,
      email: String(req.body.email ?? '').trim() || null,
      address: String(req.body.address ?? '').trim() || null,
    })
    res.status(201).json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function updateAdminSupplierHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const supplierId = toPositiveInt(req.params.supplierId)
  const supplierName = String(req.body.supplierName ?? '').trim()
  if (!supplierId || !supplierName) return void res.status(400).json({ message: 'Thông tin nhà cung cấp không hợp lệ.' })
  try {
    const data = await updateAdminSupplier(supplierId, {
      supplierName,
      phone: String(req.body.phone ?? '').trim() || null,
      email: String(req.body.email ?? '').trim() || null,
      address: String(req.body.address ?? '').trim() || null,
      status: toStatus(req.body.status),
    })
    res.json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}

export async function getAdminPaymentMethodsHandler(_req: AuthRequest, res: Response, next: NextFunction) {
  try { res.json({ data: await listAdminPaymentMethods() }) } catch (err) { next(err) }
}

export async function updateAdminPaymentMethodHandler(req: AuthRequest, res: Response, next: NextFunction) {
  const paymentMethodId = toPositiveInt(req.params.paymentMethodId)
  const methodName = String(req.body.methodName ?? '').trim()
  if (!paymentMethodId || !methodName) return void res.status(400).json({ message: 'Thông tin phương thức thanh toán không hợp lệ.' })
  try {
    const data = await updateAdminPaymentMethod(paymentMethodId, {
      methodName,
      status: toStatus(req.body.status),
    })
    res.json({ data })
  } catch (err) {
    if (err instanceof Error) return void res.status(400).json({ message: err.message })
    next(err)
  }
}
