import type { NextFunction, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import {
  createPurchaseRequest,
  listPurchaseRequests,
  reviewPurchaseRequest,
  type PurchaseRequestReason,
} from '../services/purchaseRequestService.js'
import { getActiveSuppliers, getStockableSkus, getWarehouses } from '../services/adminInventoryService.js'

function toPositiveInt(value: unknown) {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? num : null
}

const ALLOWED_REASONS = new Set<PurchaseRequestReason>(['OutOfStock', 'LowStock', 'CustomerDemand', 'Restock'])

export async function getPurchaseRequestOptionsHandler(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const [warehouses, suppliers, skus] = await Promise.all([
      getWarehouses(),
      getActiveSuppliers(),
      getStockableSkus(),
    ])
    response.json({ data: { warehouses, suppliers, skus } })
  } catch (error) {
    next(error)
  }
}

export async function getPurchaseRequestsHandler(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const status = request.query.status ? String(request.query.status) : undefined
    response.json({ data: await listPurchaseRequests(status) })
  } catch (error) {
    next(error)
  }
}

export async function createPurchaseRequestHandler(request: AuthRequest, response: Response, next: NextFunction) {
  const warehouseId = toPositiveInt(request.body.warehouseId)
  const skuId = toPositiveInt(request.body.skuId)
  const supplierId = request.body.supplierId ? toPositiveInt(request.body.supplierId) : null
  const requestedQuantity = toPositiveInt(request.body.requestedQuantity)
  const reason = String(request.body.reason ?? 'LowStock').trim() as PurchaseRequestReason
  const customerNote = String(request.body.customerNote ?? '').trim().slice(0, 500) || null

  if (!warehouseId || !skuId || !requestedQuantity) {
    response.status(400).json({ message: 'Vui lòng chọn kho, SKU và số lượng đề xuất hợp lệ.' })
    return
  }
  if (!ALLOWED_REASONS.has(reason)) {
    response.status(400).json({ message: 'Lý do đề xuất nhập hàng không hợp lệ.' })
    return
  }

  try {
    const result = await createPurchaseRequest({
      warehouseId,
      skuId,
      supplierId,
      requestedQuantity,
      reason,
      customerNote,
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

export async function reviewPurchaseRequestHandler(request: AuthRequest, response: Response, next: NextFunction) {
  const requestId = toPositiveInt(request.params.requestId)
  const action = String(request.body.action ?? '').trim()
  const rejectedReason = String(request.body.rejectedReason ?? '').trim().slice(0, 500) || null

  if (!requestId || (action !== 'Approved' && action !== 'Rejected')) {
    response.status(400).json({ message: 'Thông tin duyệt phiếu đề xuất không hợp lệ.' })
    return
  }

  try {
    const result = await reviewPurchaseRequest(requestId, {
      action,
      rejectedReason,
      userId: request.user!.userId,
    })
    response.json({ data: result })
  } catch (error) {
    if (error instanceof Error) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}
