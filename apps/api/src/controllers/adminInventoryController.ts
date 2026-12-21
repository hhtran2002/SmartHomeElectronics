import type { NextFunction, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import {
  confirmOrderExport,
  createStockIn,
  createStockOut,
  getActiveSuppliers,
  getInventoryItems,
  getInventorySerialsBySku,
  getStockableSkus,
  getReadyOrdersForExport,
  getStockMovements,
  getWarehouses,
} from '../services/adminInventoryService.js'

function toPositiveInt(value: unknown) {
  const numberValue = Number(value)
  return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null
}

function readText(value: unknown) {
  return String(value ?? '').trim()
}

export async function listWarehouses(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getWarehouses() })
  } catch (error) {
    next(error)
  }
}

export async function listSuppliers(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getActiveSuppliers() })
  } catch (error) {
    next(error)
  }
}

export async function listInventoryItems(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getInventoryItems() })
  } catch (error) {
    next(error)
  }
}

export async function listInventorySkuSerials(request: AuthRequest, response: Response, next: NextFunction) {
  const warehouseId = toPositiveInt(request.query.warehouseId)
  const skuId = toPositiveInt(request.query.skuId)
  const status = request.query.status ? String(request.query.status) : undefined

  if (!warehouseId || !skuId) {
    response.status(400).json({ message: 'Thiếu warehouseId hoặc skuId hợp lệ.' })
    return
  }

  try {
    response.json({ data: await getInventorySerialsBySku(warehouseId, skuId, status) })
  } catch (error) {
    next(error)
  }
}

export async function listStockableSkus(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getStockableSkus() })
  } catch (error) { next(error) }
}

export async function listStockMovements(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getStockMovements() })
  } catch (error) {
    next(error)
  }
}

export async function listReadyOrdersForExport(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getReadyOrdersForExport() })
  } catch (error) {
    next(error)
  }
}

export async function confirmReadyOrderExport(request: AuthRequest, response: Response, next: NextFunction) {
  const orderId = toPositiveInt(request.params.orderId)
  if (!orderId) {
    response.status(400).json({ message: 'Đơn hàng không hợp lệ.' })
    return
  }

  try {
    response.json({ data: await confirmOrderExport(orderId, request.user!.userId) })
  } catch (error) {
    if (error instanceof Error) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}

export async function createStockInReceipt(request: AuthRequest, response: Response, next: NextFunction) {
  const warehouseId = toPositiveInt(request.body.warehouseId)
  const skuId = toPositiveInt(request.body.skuId)
  const supplierId = request.body.supplierId ? toPositiveInt(request.body.supplierId) : null
  const purchaseRequestId = request.body.purchaseRequestId ? toPositiveInt(request.body.purchaseRequestId) : null
  const costWarningAccepted = request.body.costWarningAccepted === true
  const note = readText(request.body.note) || null
  const rawItems = Array.isArray(request.body.items) ? request.body.items : []

  if (!warehouseId || !skuId || rawItems.length === 0) {
    response.status(400).json({ message: 'Vui lòng chọn kho, mã SKU và nhập đầy đủ mã SerialNumber cùng giá nhập cho từng sản phẩm.' })
    return
  }

  const items = rawItems.map((row: Record<string, unknown>) => ({
    serialNumber: readText(row?.serialNumber),
    costPrice: Number(row?.costPrice),
    modelYear: row?.modelYear !== undefined && row?.modelYear !== null && String(row.modelYear).trim() !== ''
      ? Number(row.modelYear)
      : null,
  }))

  try {
    const result = await createStockIn({
      warehouseId,
      skuId,
      supplierId,
      purchaseRequestId,
      items,
      costWarningAccepted,
      note,
      userId: request.user!.userId,
    })
    response.status(201).json({ data: result })
  } catch (error) {
    if (error instanceof Error) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}

export async function createStockOutReceipt(request: AuthRequest, response: Response, next: NextFunction) {
  const warehouseId = toPositiveInt(request.body.warehouseId)
  const skuId = toPositiveInt(request.body.skuId)
  const quantity = toPositiveInt(request.body.quantity)
  const reason = readText(request.body.reason) || 'Adjustment'
  const note = readText(request.body.note) || null

  if (!warehouseId || !skuId || !quantity) {
    response.status(400).json({ message: 'Dữ liệu xuất kho không hợp lệ.' })
    return
  }

  const allowedReasons = new Set(['Order', 'Transfer', 'Warranty', 'Damage', 'ReturnHandling', 'Adjustment'])
  if (!allowedReasons.has(reason)) {
    response.status(400).json({ message: 'Lý do xuất kho không hợp lệ.' })
    return
  }

  try {
    const result = await createStockOut({
      warehouseId,
      skuId,
      quantity,
      reason,
      note,
      userId: request.user!.userId,
    })
    response.status(201).json({ data: result })
  } catch (error) {
    if (error instanceof Error) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}
