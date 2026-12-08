import { getPool, sql } from '../config/database.js'

export type PurchaseRequestStatus = 'Pending' | 'Approved' | 'Completed' | 'Rejected'
export type PurchaseRequestReason = 'OutOfStock' | 'LowStock' | 'CustomerDemand' | 'Restock'

export type PurchaseRequestDto = {
  purchaseRequestId: number
  requestCode: string
  warehouseId: number
  warehouseName: string
  skuId: number
  skuCode: string
  productId: number
  productName: string
  supplierId: number | null
  supplierName: string | null
  requestedQuantity: number
  currentAvailableQuantity: number
  reorderLevel: number
  reason: string
  customerNote: string | null
  status: PurchaseRequestStatus
  requestedByUserId: number
  requestedByName: string
  approvedByUserId: number | null
  approvedByName: string | null
  approvedAt: string | null
  rejectedReason: string | null
  stockInReceiptId: number | null
  stockInReceiptCode: string | null
  createdAt: string
  updatedAt: string
}

function makeRequestCode() {
  return `PR${Date.now()}`
}

export async function listPurchaseRequests(status?: string): Promise<PurchaseRequestDto[]> {
  const pool = await getPool()
  const result = await pool.request()
    .input('status', sql.VarChar(30), status && status !== 'All' ? status : null)
    .query(`
      SELECT
        pr.PurchaseRequestId AS purchaseRequestId,
        pr.RequestCode AS requestCode,
        pr.WarehouseId AS warehouseId,
        w.WarehouseName AS warehouseName,
        pr.SkuId AS skuId,
        ps.SkuCode AS skuCode,
        p.ProductId AS productId,
        p.ProductName AS productName,
        pr.SupplierId AS supplierId,
        sup.SupplierName AS supplierName,
        pr.RequestedQuantity AS requestedQuantity,
        ISNULL(inv.QuantityOnHand - inv.QuantityReserved, 0) AS currentAvailableQuantity,
        ISNULL(inv.ReorderLevel, 3) AS reorderLevel,
        pr.Reason AS reason,
        pr.CustomerNote AS customerNote,
        pr.Status AS status,
        pr.RequestedByUserId AS requestedByUserId,
        reqUser.FullName AS requestedByName,
        pr.ApprovedByUserId AS approvedByUserId,
        appUser.FullName AS approvedByName,
        pr.ApprovedAt AS approvedAt,
        pr.RejectedReason AS rejectedReason,
        pr.StockInReceiptId AS stockInReceiptId,
        sir.ReceiptCode AS stockInReceiptCode,
        pr.CreatedAt AS createdAt,
        pr.UpdatedAt AS updatedAt
      FROM dbo.PurchaseRequest pr
      INNER JOIN dbo.Warehouse w ON w.WarehouseId = pr.WarehouseId
      INNER JOIN dbo.ProductSku ps ON ps.SkuId = pr.SkuId
      INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
      INNER JOIN dbo.UserAccount reqUser ON reqUser.UserId = pr.RequestedByUserId
      LEFT JOIN dbo.Supplier sup ON sup.SupplierId = pr.SupplierId
      LEFT JOIN dbo.UserAccount appUser ON appUser.UserId = pr.ApprovedByUserId
      LEFT JOIN dbo.StockInReceipt sir ON sir.StockInReceiptId = pr.StockInReceiptId
      LEFT JOIN dbo.Inventory inv ON inv.WarehouseId = pr.WarehouseId AND inv.SkuId = pr.SkuId
      WHERE (@status IS NULL OR pr.Status = @status)
      ORDER BY
        CASE pr.Status
          WHEN 'Pending' THEN 0
          WHEN 'Approved' THEN 1
          WHEN 'Completed' THEN 2
          ELSE 3
        END,
        pr.CreatedAt DESC
    `)

  return result.recordset.map((row) => ({
    purchaseRequestId: Number(row.purchaseRequestId),
    requestCode: String(row.requestCode),
    warehouseId: Number(row.warehouseId),
    warehouseName: String(row.warehouseName),
    skuId: Number(row.skuId),
    skuCode: String(row.skuCode),
    productId: Number(row.productId),
    productName: String(row.productName),
    supplierId: row.supplierId ? Number(row.supplierId) : null,
    supplierName: row.supplierName ? String(row.supplierName) : null,
    requestedQuantity: Number(row.requestedQuantity),
    currentAvailableQuantity: Number(row.currentAvailableQuantity ?? 0),
    reorderLevel: Number(row.reorderLevel ?? 3),
    reason: String(row.reason),
    customerNote: row.customerNote ? String(row.customerNote) : null,
    status: String(row.status) as PurchaseRequestStatus,
    requestedByUserId: Number(row.requestedByUserId),
    requestedByName: String(row.requestedByName),
    approvedByUserId: row.approvedByUserId ? Number(row.approvedByUserId) : null,
    approvedByName: row.approvedByName ? String(row.approvedByName) : null,
    approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
    rejectedReason: row.rejectedReason ? String(row.rejectedReason) : null,
    stockInReceiptId: row.stockInReceiptId ? Number(row.stockInReceiptId) : null,
    stockInReceiptCode: row.stockInReceiptCode ? String(row.stockInReceiptCode) : null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  }))
}

export async function createPurchaseRequest(input: {
  warehouseId: number
  skuId: number
  supplierId?: number | null
  requestedQuantity: number
  reason: PurchaseRequestReason
  customerNote: string | null
  userId: number
}) {
  const pool = await getPool()
  const requestCode = makeRequestCode()

  const skuExists = await pool.request()
    .input('skuId', sql.BigInt, input.skuId)
    .query(`SELECT TOP (1) SkuId FROM dbo.ProductSku WHERE SkuId = @skuId AND Status = 'Active'`)
  if (!skuExists.recordset.length) {
    throw new Error('SKU không tồn tại hoặc không còn kinh doanh.')
  }

  const whExists = await pool.request()
    .input('warehouseId', sql.BigInt, input.warehouseId)
    .query(`SELECT TOP (1) WarehouseId FROM dbo.Warehouse WHERE WarehouseId = @warehouseId AND Status = 'Active'`)
  if (!whExists.recordset.length) {
    throw new Error('Kho hàng không hợp lệ hoặc đang tạm ngưng.')
  }

  const result = await pool.request()
    .input('requestCode', sql.VarChar(50), requestCode)
    .input('warehouseId', sql.BigInt, input.warehouseId)
    .input('skuId', sql.BigInt, input.skuId)
    .input('supplierId', sql.BigInt, input.supplierId && input.supplierId > 0 ? input.supplierId : null)
    .input('requestedQuantity', sql.Int, input.requestedQuantity)
    .input('reason', sql.NVarChar(100), input.reason)
    .input('customerNote', sql.NVarChar(500), input.customerNote)
    .input('userId', sql.BigInt, input.userId)
    .query(`
      INSERT INTO dbo.PurchaseRequest (
        RequestCode, WarehouseId, SkuId, SupplierId, RequestedQuantity,
        Reason, CustomerNote, Status, RequestedByUserId, CreatedAt, UpdatedAt
      )
      OUTPUT INSERTED.PurchaseRequestId AS purchaseRequestId, INSERTED.RequestCode AS requestCode, INSERTED.Status AS status
      VALUES (
        @requestCode, @warehouseId, @skuId, @supplierId, @requestedQuantity,
        @reason, @customerNote, 'Pending', @userId, SYSDATETIME(), SYSDATETIME()
      )
    `)

  const row = result.recordset[0]
  return {
    purchaseRequestId: Number(row.purchaseRequestId),
    requestCode: String(row.requestCode),
    status: String(row.status),
  }
}

export async function reviewPurchaseRequest(
  purchaseRequestId: number,
  input: { action: 'Approved' | 'Rejected'; rejectedReason?: string | null; userId: number },
) {
  const pool = await getPool()
  const existing = await pool.request()
    .input('id', sql.BigInt, purchaseRequestId)
    .query('SELECT TOP (1) Status FROM dbo.PurchaseRequest WHERE PurchaseRequestId = @id')

  if (!existing.recordset.length) {
    throw new Error('Không tìm thấy phiếu đề xuất nhập hàng.')
  }
  if (existing.recordset[0].Status !== 'Pending') {
    throw new Error('Chỉ có thể duyệt hoặc từ chối phiếu đang ở trạng thái Chờ duyệt.')
  }

  await pool.request()
    .input('id', sql.BigInt, purchaseRequestId)
    .input('status', sql.VarChar(30), input.action)
    .input('userId', sql.BigInt, input.userId)
    .input('rejectedReason', sql.NVarChar(500), input.action === 'Rejected' ? (input.rejectedReason || 'Không duyệt nhập hàng') : null)
    .query(`
      UPDATE dbo.PurchaseRequest
      SET Status = @status,
          ApprovedByUserId = @userId,
          ApprovedAt = SYSDATETIME(),
          RejectedReason = @rejectedReason,
          UpdatedAt = SYSDATETIME()
      WHERE PurchaseRequestId = @id
    `)

  return { purchaseRequestId, status: input.action }
}
