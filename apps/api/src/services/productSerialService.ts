import { getPool, sql } from '../config/database.js'

export type SerialFilters = {
  search?: string
  status?: string
  skuId?: number
  warehouseId?: number
  page?: number
  pageSize?: number
}

export type ManualSerialInput = {
  serialNumber: string
  costPrice: number
  modelYear?: number | null
}

export type SerialReportFilters = {
  fromDate?: string
  toDate?: string
  skuId?: number
  search?: string
}

export async function getAdminSerials(filters: SerialFilters = {}) {
  const pool = await getPool()
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.max(1, Math.min(100, filters.pageSize ?? 20))
  const offset = (page - 1) * pageSize
  const searchPattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null

  const countReq = pool.request()
    .input('status', sql.VarChar(50), filters.status && filters.status !== 'All' ? filters.status : null)
    .input('skuId', sql.BigInt, filters.skuId && filters.skuId > 0 ? filters.skuId : null)
    .input('warehouseId', sql.BigInt, filters.warehouseId && filters.warehouseId > 0 ? filters.warehouseId : null)
    .input('search', sql.NVarChar(200), searchPattern)

  const countResult = await countReq.query(`
    SELECT COUNT(*) AS total
    FROM dbo.ProductSerial ps
    INNER JOIN dbo.ProductSku sku ON sku.SkuId = ps.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    LEFT JOIN dbo.SalesOrder so ON so.OrderId = ps.OrderId
    WHERE (@status IS NULL OR ps.Status = @status)
      AND (@skuId IS NULL OR ps.SkuId = @skuId)
      AND (@warehouseId IS NULL OR ps.WarehouseId = @warehouseId)
      AND (@search IS NULL OR ps.SerialNumber LIKE @search OR p.ProductName LIKE @search OR sku.SkuCode LIKE @search OR so.OrderCode LIKE @search)
  `)

  const total = Number(countResult.recordset[0]?.total ?? 0)

  const dataReq = pool.request()
    .input('status', sql.VarChar(50), filters.status && filters.status !== 'All' ? filters.status : null)
    .input('skuId', sql.BigInt, filters.skuId && filters.skuId > 0 ? filters.skuId : null)
    .input('warehouseId', sql.BigInt, filters.warehouseId && filters.warehouseId > 0 ? filters.warehouseId : null)
    .input('search', sql.NVarChar(200), searchPattern)
    .input('offset', sql.Int, offset)
    .input('pageSize', sql.Int, pageSize)

  const dataResult = await dataReq.query(`
    SELECT
      ps.SerialId AS serialId,
      ps.SerialNumber AS serialNumber,
      ps.ProductId AS productId,
      p.ProductName AS productName,
      ps.SkuId AS skuId,
      sku.SkuCode AS skuCode,
      w.WarehouseId AS warehouseId,
      w.WarehouseName AS warehouseName,
      ps.CostPrice AS costPrice,
      ps.ModelYear AS modelYear,
      ps.Status AS status,
      ps.StockInReceiptId AS stockInReceiptId,
      ps.OrderId AS orderId,
      so.OrderCode AS orderCode,
      ps.SoldPrice AS soldPrice,
      ps.SoldAt AS soldAt,
      ps.CreatedAt AS createdAt
    FROM dbo.ProductSerial ps
    INNER JOIN dbo.ProductSku sku ON sku.SkuId = ps.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = ps.WarehouseId
    LEFT JOIN dbo.SalesOrder so ON so.OrderId = ps.OrderId
    WHERE (@status IS NULL OR ps.Status = @status)
      AND (@skuId IS NULL OR ps.SkuId = @skuId)
      AND (@warehouseId IS NULL OR ps.WarehouseId = @warehouseId)
      AND (@search IS NULL OR ps.SerialNumber LIKE @search OR p.ProductName LIKE @search OR sku.SkuCode LIKE @search OR so.OrderCode LIKE @search)
    ORDER BY ps.SerialId DESC
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
  `)

  return {
    data: dataResult.recordset.map((row) => ({
      serialId: Number(row.serialId),
      serialNumber: String(row.serialNumber),
      productId: Number(row.productId),
      productName: String(row.productName),
      skuId: Number(row.skuId),
      skuCode: String(row.skuCode),
      warehouseId: Number(row.warehouseId),
      warehouseName: String(row.warehouseName),
      costPrice: Number(row.costPrice),
      modelYear: row.modelYear !== null && row.modelYear !== undefined ? Number(row.modelYear) : null,
      status: String(row.status),
      stockInReceiptId: row.stockInReceiptId ? Number(row.stockInReceiptId) : null,
      orderId: row.orderId ? Number(row.orderId) : null,
      orderCode: row.orderCode ? String(row.orderCode) : null,
      soldPrice: row.soldPrice !== null ? Number(row.soldPrice) : null,
      soldAt: row.soldAt ? new Date(row.soldAt).toISOString() : null,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    total,
    page,
    pageSize,
  }
}

export async function getSerialProfitReport(filters: SerialReportFilters = {}) {
  const pool = await getPool()
  const searchPattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null

  const req = pool.request()
    .input('fromDate', sql.Date, filters.fromDate || '2000-01-01')
    .input('toDate', sql.Date, filters.toDate || '2099-12-31')
    .input('skuId', sql.BigInt, filters.skuId && filters.skuId > 0 ? filters.skuId : null)
    .input('search', sql.NVarChar(200), searchPattern)

  const result = await req.query(`
    SELECT
      ps.SerialId AS serialId,
      ps.SerialNumber AS serialNumber,
      p.ProductId AS productId,
      p.ProductName AS productName,
      c.CategoryName AS categoryName,
      sku.SkuId AS skuId,
      sku.SkuCode AS skuCode,
      ps.CostPrice AS costPrice,
      ps.SoldPrice AS soldPrice,
      (ps.SoldPrice - ps.CostPrice) AS profit,
      CASE
        WHEN ps.SoldPrice > 0 THEN CAST((ps.SoldPrice - ps.CostPrice) * 100.0 / ps.SoldPrice AS DECIMAL(5,2))
        ELSE 0
      END AS marginPercentage,
      so.OrderId AS orderId,
      so.OrderCode AS orderCode,
      ps.SoldAt AS soldAt
    FROM dbo.ProductSerial ps
    INNER JOIN dbo.ProductSku sku ON sku.SkuId = ps.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    LEFT JOIN dbo.SalesOrder so ON so.OrderId = ps.OrderId
    WHERE ps.Status = 'Sold'
      AND (ps.SoldAt >= @fromDate AND ps.SoldAt < DATEADD(day, 1, @toDate))
      AND (@skuId IS NULL OR ps.SkuId = @skuId)
      AND (@search IS NULL OR ps.SerialNumber LIKE @search OR p.ProductName LIKE @search OR sku.SkuCode LIKE @search OR so.OrderCode LIKE @search)
    ORDER BY ps.SoldAt DESC, ps.SerialId DESC
  `)

  const items = result.recordset.map((row) => ({
    serialId: Number(row.serialId),
    serialNumber: String(row.serialNumber),
    productId: Number(row.productId),
    productName: String(row.productName),
    categoryName: String(row.categoryName),
    skuId: Number(row.skuId),
    skuCode: String(row.skuCode),
    costPrice: Number(row.costPrice),
    soldPrice: Number(row.soldPrice),
    profit: Number(row.profit),
    marginPercentage: Number(row.marginPercentage),
    orderId: row.orderId ? Number(row.orderId) : null,
    orderCode: row.orderCode ? String(row.orderCode) : null,
    soldAt: row.soldAt ? new Date(row.soldAt).toISOString() : null,
  }))

  const totalUnitsSold = items.length
  const totalRevenue = items.reduce((sum, item) => sum + item.soldPrice, 0)
  const totalCost = items.reduce((sum, item) => sum + item.costPrice, 0)
  const totalGrossProfit = totalRevenue - totalCost
  const grossMarginPercentage = totalRevenue > 0 ? Number(((totalGrossProfit / totalRevenue) * 100).toFixed(2)) : 0

  return {
    summary: {
      totalUnitsSold,
      totalRevenue,
      totalCost,
      totalGrossProfit,
      grossMarginPercentage,
    },
    items,
  }
}

/**
 * Ghi nhận từng mã Serial vật lý do nhân viên kho nhập tay/quét mã vạch, kèm giá nhập & năm sản xuất riêng,
 * chạy TRONG CÙNG transaction của phiếu nhập để đảm bảo toàn vẹn tồn kho.
 */
export async function insertManualSerialsInTransaction(
  tx: TxRequestFactory,
  params: {
    productId: number
    skuId: number
    warehouseId: number
    stockInReceiptId: number
    items: ManualSerialInput[]
  },
) {
  const seen = new Set<string>()
  const normalizedItems = params.items.map((item, idx) => {
    const sn = String(item.serialNumber ?? '').trim()
    if (!sn) {
      throw new Error(`Dòng sản phẩm #${idx + 1} chưa nhập mã SerialNumber.`)
    }
    if (sn.length > 100) {
      throw new Error(`Mã SerialNumber "${sn.slice(0, 20)}..." vượt quá 100 ký tự.`)
    }
    const key = sn.toUpperCase()
    if (seen.has(key)) {
      throw new Error(`Mã SerialNumber "${sn}" bị trùng lặp trong cùng phiếu nhập.`)
    }
    seen.add(key)

    const costPrice = Number(item.costPrice)
    if (!Number.isFinite(costPrice) || costPrice <= 0) {
      throw new Error(`Giá nhập của mã SerialNumber "${sn}" phải lớn hơn 0.`)
    }

    let modelYear: number | null = null
    if (item.modelYear !== null && item.modelYear !== undefined && String(item.modelYear).trim() !== '') {
      const y = Number(item.modelYear)
      if (!Number.isInteger(y) || y < 2010 || y > 2035) {
        throw new Error(`Năm sản xuất của mã SerialNumber "${sn}" không hợp lệ (2010–2035).`)
      }
      modelYear = y
    }

    return { serialNumber: sn, costPrice, modelYear }
  })

  // Kiểm tra trùng mã SerialNumber đã tồn tại trong CSDL
  for (const item of normalizedItems) {
    const dup = await tx()
      .input('sn', sql.NVarChar(100), item.serialNumber)
      .query('SELECT TOP (1) SerialId FROM dbo.ProductSerial WITH (UPDLOCK, HOLDLOCK) WHERE SerialNumber = @sn')
    if (dup.recordset.length > 0) {
      throw new Error(`Mã SerialNumber "${item.serialNumber}" đã tồn tại trong hệ thống kho. Vui lòng kiểm tra lại tem máy vật lý.`)
    }
  }

  const createdSerials: string[] = []
  for (const item of normalizedItems) {
    await tx()
      .input('prodId', sql.BigInt, params.productId)
      .input('skuId', sql.BigInt, params.skuId)
      .input('whId', sql.BigInt, params.warehouseId)
      .input('sn', sql.NVarChar(100), item.serialNumber)
      .input('cost', sql.Decimal(18, 2), item.costPrice)
      .input('modelYear', sql.Int, item.modelYear)
      .input('receiptId', sql.BigInt, params.stockInReceiptId)
      .query(`
        INSERT INTO dbo.ProductSerial (
          ProductId, SkuId, WarehouseId, SerialNumber, CostPrice, ModelYear, Status, StockInReceiptId, CreatedAt, UpdatedAt
        )
        VALUES (
          @prodId, @skuId, @whId, @sn, @cost, @modelYear, 'InStock', @receiptId, SYSDATETIME(), SYSDATETIME()
        )
      `)
    createdSerials.push(item.serialNumber)
  }

  return createdSerials
}

export async function getInventorySkuSerials(warehouseId: number, skuId: number, status?: string) {
  const pool = await getPool()
  const result = await pool.request()
    .input('warehouseId', sql.BigInt, warehouseId)
    .input('skuId', sql.BigInt, skuId)
    .input('status', sql.VarChar(50), status && status !== 'All' ? status : null)
    .query(`
      SELECT
        ps.SerialId AS serialId,
        ps.SerialNumber AS serialNumber,
        ps.CostPrice AS costPrice,
        ps.ModelYear AS modelYear,
        ps.Status AS status,
        ps.StockInReceiptId AS stockInReceiptId,
        sir.ReceiptCode AS stockInReceiptCode,
        ps.OrderId AS orderId,
        so.OrderCode AS orderCode,
        ps.SoldPrice AS soldPrice,
        ps.SoldAt AS soldAt,
        ps.CreatedAt AS createdAt
      FROM dbo.ProductSerial ps
      LEFT JOIN dbo.StockInReceipt sir ON sir.StockInReceiptId = ps.StockInReceiptId
      LEFT JOIN dbo.SalesOrder so ON so.OrderId = ps.OrderId
      WHERE ps.WarehouseId = @warehouseId
        AND ps.SkuId = @skuId
        AND (@status IS NULL OR ps.Status = @status)
      ORDER BY
        CASE WHEN ps.Status = 'InStock' THEN 0 ELSE 1 END,
        ps.SerialId DESC
    `)

  return result.recordset.map((row) => ({
    serialId: Number(row.serialId),
    serialNumber: String(row.serialNumber),
    costPrice: Number(row.costPrice),
    modelYear: row.modelYear !== null && row.modelYear !== undefined ? Number(row.modelYear) : null,
    status: String(row.status),
    stockInReceiptId: row.stockInReceiptId ? Number(row.stockInReceiptId) : null,
    stockInReceiptCode: row.stockInReceiptCode ? String(row.stockInReceiptCode) : null,
    orderId: row.orderId ? Number(row.orderId) : null,
    orderCode: row.orderCode ? String(row.orderCode) : null,
    soldPrice: row.soldPrice !== null && row.soldPrice !== undefined ? Number(row.soldPrice) : null,
    soldAt: row.soldAt ? new Date(row.soldAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
  }))
}

export async function createSerialsForStockIn(
  warehouseId: number,
  skuId: number,
  quantity: number,
  unitCost: number,
  stockInReceiptId?: number
) {
  const pool = await getPool()
  const skuInfo = await pool.request()
    .input('skuId', sql.BigInt, skuId)
    .query('SELECT ps.ProductId, ps.SkuCode FROM dbo.ProductSku ps WHERE ps.SkuId = @skuId')

  if (!skuInfo.recordset.length) return []
  const { ProductId, SkuCode } = skuInfo.recordset[0]
  const cleanSku = String(SkuCode).replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const createdSerials: string[] = []

  for (let i = 0; i < quantity; i++) {
    const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase()
    const serialNumber = `SN-${cleanSku}-${Date.now().toString().slice(-4)}${randomSuffix}`

    await pool.request()
      .input('prodId', sql.BigInt, ProductId)
      .input('skuId', sql.BigInt, skuId)
      .input('whId', sql.BigInt, warehouseId)
      .input('sn', sql.NVarChar(100), serialNumber)
      .input('cost', sql.Decimal(18, 2), unitCost)
      .input('receiptId', sql.BigInt, stockInReceiptId ?? null)
      .query(`
        INSERT INTO dbo.ProductSerial (ProductId, SkuId, WarehouseId, SerialNumber, CostPrice, Status, StockInReceiptId, CreatedAt, UpdatedAt)
        VALUES (@prodId, @skuId, @whId, @sn, @cost, 'InStock', @receiptId, SYSDATETIME(), SYSDATETIME())
      `)

    createdSerials.push(serialNumber)
  }

  return createdSerials
}

export async function assignSerialsForOrder(
  orderId: number,
  orderDetailId: number,
  skuId: number,
  quantity: number,
  unitSoldPrice: number
) {
  const pool = await getPool()
  // Lấy danh sách serial InStock của SKU này theo FIFO
  const available = await pool.request()
    .input('skuId', sql.BigInt, skuId)
    .input('qty', sql.Int, quantity)
    .query(`
      SELECT TOP (@qty) SerialId
      FROM dbo.ProductSerial WITH (UPDLOCK, HOLDLOCK)
      WHERE SkuId = @skuId AND Status = 'InStock'
      ORDER BY SerialId ASC
    `)

  for (const row of available.recordset) {
    await pool.request()
      .input('sId', sql.BigInt, row.SerialId)
      .input('orderId', sql.BigInt, orderId)
      .input('detailId', sql.BigInt, orderDetailId)
      .input('price', sql.Decimal(18, 2), unitSoldPrice)
      .query(`
        UPDATE dbo.ProductSerial
        SET Status = 'Sold',
            OrderId = @orderId,
            OrderDetailId = @detailId,
            SoldPrice = @price,
            SoldAt = SYSDATETIME(),
            UpdatedAt = SYSDATETIME()
        WHERE SerialId = @sId
      `)
  }
}

type TxRequestFactory = () => InstanceType<typeof sql.Request>

/**
 * Giá vốn đích danh (specific identification): chọn serial InStock theo FIFO, trong CÙNG transaction
 * với phiếu xuất, đánh dấu Sold và trả về tổng giá vốn thực tế của các serial đó.
 * Số lượng chưa có serial (dữ liệu cũ nhập trước khi có serial) được tính theo giá bình quân dự phòng.
 */
export async function allocateSerialsInTransaction(
  tx: TxRequestFactory,
  params: {
    warehouseId: number
    skuId: number
    quantity: number
    fallbackUnitCost: number
    orderId: number
    orderDetailId: number
    soldPrice: number
  },
) {
  const picked = await tx()
    .input('warehouseId', sql.BigInt, params.warehouseId)
    .input('skuId', sql.BigInt, params.skuId)
    .input('qty', sql.Int, params.quantity)
    .query(`
      SELECT TOP (@qty) SerialId, CostPrice
      FROM dbo.ProductSerial WITH (UPDLOCK, ROWLOCK, READPAST)
      WHERE SkuId = @skuId AND WarehouseId = @warehouseId AND Status = 'InStock'
      ORDER BY SerialId ASC
    `)

  let serialCost = 0
  for (const row of picked.recordset) {
    serialCost += Number(row.CostPrice)
    await tx()
      .input('serialId', sql.BigInt, row.SerialId)
      .input('orderId', sql.BigInt, params.orderId)
      .input('detailId', sql.BigInt, params.orderDetailId)
      .input('price', sql.Decimal(18, 2), params.soldPrice)
      .query(`
        UPDATE dbo.ProductSerial
        SET Status = 'Sold', OrderId = @orderId, OrderDetailId = @detailId,
            SoldPrice = @price, SoldAt = SYSDATETIME(), UpdatedAt = SYSDATETIME()
        WHERE SerialId = @serialId
      `)
  }

  const missing = params.quantity - picked.recordset.length
  const totalCost = serialCost + missing * params.fallbackUnitCost
  return { totalCost, serialCount: picked.recordset.length, missingSerialCount: missing }
}

/** Xuất thủ công (hủy, hỏng, điều chỉnh...): lấy serial FIFO, đánh dấu WrittenOff, trả về tổng giá vốn thực. */
export async function writeOffSerialsInTransaction(
  tx: TxRequestFactory,
  params: { warehouseId: number; skuId: number; quantity: number; fallbackUnitCost: number },
) {
  const picked = await tx()
    .input('warehouseId', sql.BigInt, params.warehouseId)
    .input('skuId', sql.BigInt, params.skuId)
    .input('qty', sql.Int, params.quantity)
    .query(`
      SELECT TOP (@qty) SerialId, CostPrice
      FROM dbo.ProductSerial WITH (UPDLOCK, ROWLOCK, READPAST)
      WHERE SkuId = @skuId AND WarehouseId = @warehouseId AND Status = 'InStock'
      ORDER BY SerialId ASC
    `)

  let serialCost = 0
  for (const row of picked.recordset) {
    serialCost += Number(row.CostPrice)
    await tx()
      .input('serialId', sql.BigInt, row.SerialId)
      .query(`UPDATE dbo.ProductSerial SET Status = 'WrittenOff', UpdatedAt = SYSDATETIME() WHERE SerialId = @serialId`)
  }
  const missing = params.quantity - picked.recordset.length
  return { totalCost: serialCost + missing * params.fallbackUnitCost }
}

/** Khách trả hàng: trả đúng các serial đã bán của dòng đơn về kho, trả về giá vốn thực của chúng. */
export async function restoreSerialsForReturnInTransaction(
  tx: TxRequestFactory,
  params: { orderDetailId: number; quantity: number; fallbackUnitCost: number },
) {
  const picked = await tx()
    .input('detailId', sql.BigInt, params.orderDetailId)
    .input('qty', sql.Int, params.quantity)
    .query(`
      SELECT TOP (@qty) SerialId, CostPrice
      FROM dbo.ProductSerial WITH (UPDLOCK, ROWLOCK)
      WHERE OrderDetailId = @detailId AND Status = 'Sold'
      ORDER BY SerialId DESC
    `)

  let serialCost = 0
  for (const row of picked.recordset) {
    serialCost += Number(row.CostPrice)
    await tx()
      .input('serialId', sql.BigInt, row.SerialId)
      .query(`
        UPDATE dbo.ProductSerial
        SET Status = 'InStock', OrderId = NULL, OrderDetailId = NULL,
            SoldPrice = NULL, SoldAt = NULL, UpdatedAt = SYSDATETIME()
        WHERE SerialId = @serialId
      `)
  }
  const missing = params.quantity - picked.recordset.length
  return { totalCost: serialCost + missing * params.fallbackUnitCost }
}
