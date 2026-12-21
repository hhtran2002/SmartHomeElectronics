import { getPool, sql } from '../config/database.js'
import {
  allocateSerialsInTransaction,
  getInventorySkuSerials,
  insertManualSerialsInTransaction,
  writeOffSerialsInTransaction,
  type ManualSerialInput,
} from './productSerialService.js'

type StockInInput = {
  warehouseId: number
  skuId: number
  supplierId?: number | null
  purchaseRequestId?: number | null
  items: ManualSerialInput[]
  costWarningAccepted: boolean
  note: string | null
  userId: number
}

type StockOutInput = {
  warehouseId: number
  skuId: number
  quantity: number
  reason: string
  note: string | null
  userId: number
}

function makeReceiptCode(prefix: 'IN' | 'OUT') {
  return `${prefix}${Date.now()}`
}

export async function getWarehouses() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT WarehouseId AS warehouseId, WarehouseName AS warehouseName, Address AS address, Status AS status
    FROM dbo.Warehouse
    ORDER BY WarehouseName
  `)
  return result.recordset.map((warehouse) => ({
    ...warehouse,
    warehouseId: Number(warehouse.warehouseId),
  }))
}

export async function getActiveSuppliers() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT SupplierId AS supplierId, SupplierName AS supplierName, Phone AS phone, Email AS email, Address AS address, Status AS status
    FROM dbo.Supplier
    WHERE Status = 'Active'
    ORDER BY SupplierName
  `)
  return result.recordset.map((row) => ({
    supplierId: Number(row.supplierId),
    supplierName: String(row.supplierName),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    address: row.address ? String(row.address) : null,
    status: String(row.status),
  }))
}

export async function getInventoryItems() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      i.InventoryId AS inventoryId,
      i.WarehouseId AS warehouseId,
      w.WarehouseName AS warehouseName,
      i.SkuId AS skuId,
      p.ProductId AS productId,
      ps.SkuCode AS skuCode,
      p.ProductName AS productName,
      c.CategoryName AS categoryName,
      b.BrandName AS brandName,
      i.QuantityOnHand AS quantityOnHand,
      i.QuantityReserved AS quantityReserved,
      i.QuantityOnHand - i.QuantityReserved AS availableQuantity,
      i.ReorderLevel AS reorderLevel,
      i.AverageUnitCost AS averageUnitCost,
      i.UpdatedAt AS updatedAt,
      ISNULL(serialStats.inStockCount, 0) AS serialInStockCount,
      ISNULL(serialStats.totalCount, 0) AS totalSerialCount
    FROM dbo.Inventory i
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = i.WarehouseId
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
    OUTER APPLY (
      SELECT
        SUM(CASE WHEN s.Status = 'InStock' THEN 1 ELSE 0 END) AS inStockCount,
        COUNT(*) AS totalCount
      FROM dbo.ProductSerial s
      WHERE s.WarehouseId = i.WarehouseId AND s.SkuId = i.SkuId
    ) serialStats
    ORDER BY availableQuantity ASC, p.ProductName
  `)
  return result.recordset.map((item) => ({
    ...item,
    inventoryId: Number(item.inventoryId),
    warehouseId: Number(item.warehouseId),
    skuId: Number(item.skuId),
    productId: Number(item.productId),
    serialInStockCount: Number(item.serialInStockCount ?? 0),
    totalSerialCount: Number(item.totalSerialCount ?? 0),
  }))
}

export async function getInventorySerialsBySku(warehouseId: number, skuId: number, status?: string) {
  return getInventorySkuSerials(warehouseId, skuId, status)
}

export async function getStockableSkus() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      ps.SkuId AS skuId,
      ps.SkuCode AS skuCode,
      p.ProductId AS productId,
      p.ProductName AS productName,
      ps.Price AS sellingPrice,
      CAST(modelYearAttr.ValueNumber AS INT) AS defaultModelYear,
      lastCost.CostPrice AS lastUnitCost
    FROM dbo.ProductSku ps
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    OUTER APPLY (
      SELECT TOP (1) pav.ValueNumber
      FROM dbo.ProductAttributeValue pav
      INNER JOIN dbo.CategoryAttribute ca ON ca.AttributeId = pav.AttributeId
      WHERE pav.ProductId = p.ProductId AND ca.AttributeName = N'Năm ra mắt'
    ) modelYearAttr
    OUTER APPLY (
      SELECT TOP (1) s.CostPrice
      FROM dbo.ProductSerial s
      WHERE s.SkuId = ps.SkuId
      ORDER BY s.SerialId DESC
    ) lastCost
    WHERE ps.Status = 'Active' AND p.Status = 'Active'
    ORDER BY p.ProductName, ps.SkuCode
  `)
  return result.recordset.map((item) => ({
    skuId: Number(item.skuId),
    skuCode: String(item.skuCode),
    productId: Number(item.productId),
    productName: String(item.productName),
    sellingPrice: Number(item.sellingPrice),
    defaultModelYear: item.defaultModelYear !== null && item.defaultModelYear !== undefined ? Number(item.defaultModelYear) : null,
    lastUnitCost: item.lastUnitCost !== null && item.lastUnitCost !== undefined ? Number(item.lastUnitCost) : null,
  }))
}

export async function getStockMovements() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT TOP (80)
      sm.StockMovementId AS stockMovementId,
      sm.WarehouseId AS warehouseId,
      w.WarehouseName AS warehouseName,
      sm.SkuId AS skuId,
      ps.SkuCode AS skuCode,
      p.ProductName AS productName,
      sm.MovementType AS movementType,
      sm.QuantityChange AS quantityChange,
      sm.UnitCost AS unitCost,
      sm.SourceType AS sourceType,
      sm.AdjustmentNote AS adjustmentNote,
      sm.CreatedAt AS createdAt,
      u.FullName AS createdBy
    FROM dbo.StockMovement sm
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = sm.WarehouseId
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = sm.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.UserAccount u ON u.UserId = sm.CreatedByUserId
    ORDER BY sm.CreatedAt DESC, sm.StockMovementId DESC
  `)
  return result.recordset
}

export async function getReadyOrdersForExport() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      so.OrderId AS orderId,
      so.OrderCode AS orderCode,
      so.ReceiverName AS receiverName,
      so.ReceiverPhone AS receiverPhone,
      so.ShippingAddressSnapshot AS shippingAddress,
      so.UpdatedAt AS readyAt,
      sod.OrderDetailId AS orderDetailId,
      sod.SkuId AS skuId,
      sod.SkuCodeSnapshot AS skuCode,
      sod.ProductNameSnapshot AS productName,
      sod.Quantity AS quantity,
      w.WarehouseId AS warehouseId,
      w.WarehouseName AS warehouseName,
      oir.QuantityReserved - oir.QuantityFulfilled AS quantityWaiting,
      shipment.ShipmentId AS shipmentId,
      shipment.ShippingStatus AS shipmentStatus,
      shipment.DeliveryStaffId AS deliveryStaffId,
      deliveryStaff.FullName AS deliveryStaffName,
      shipment.VehicleId AS vehicleId,
      vehicle.VehicleCode AS vehicleCode,
      vehicle.LicensePlate AS licensePlate,
      shipment.EstimatedDeliveryAt AS estimatedDeliveryAt
    FROM dbo.SalesOrder so
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    INNER JOIN dbo.SalesOrderDetail sod ON sod.OrderId = so.OrderId
    INNER JOIN dbo.OrderInventoryReservation oir ON oir.OrderDetailId = sod.OrderDetailId
    INNER JOIN dbo.Inventory i ON i.InventoryId = oir.InventoryId
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = i.WarehouseId
    LEFT JOIN dbo.Shipment shipment
      ON shipment.OrderId = so.OrderId
      AND shipment.WarehouseId = w.WarehouseId
    LEFT JOIN dbo.UserAccount deliveryStaff ON deliveryStaff.UserId = shipment.DeliveryStaffId
    LEFT JOIN dbo.DeliveryVehicle vehicle ON vehicle.VehicleId = shipment.VehicleId
    WHERE os.StatusCode = 'ReadyToShip'
      AND oir.QuantityReserved > oir.QuantityFulfilled
    ORDER BY so.UpdatedAt, so.OrderId, sod.OrderDetailId
  `)

  const orders = new Map<number, {
    orderId: number
    orderCode: string
    receiverName: string
    receiverPhone: string
    shippingAddress: string
    readyAt: string
    shipmentId: number | null
    shipmentStatus: string | null
    deliveryStaffId: number | null
    deliveryStaffName: string | null
    vehicleId: number | null
    vehicleCode: string | null
    licensePlate: string | null
    estimatedDeliveryAt: string | null
    items: unknown[]
  }>()

  for (const row of result.recordset) {
    const orderId = Number(row.orderId)
    if (!orders.has(orderId)) {
      orders.set(orderId, {
        orderId,
        orderCode: row.orderCode,
        receiverName: row.receiverName,
        receiverPhone: row.receiverPhone,
        shippingAddress: row.shippingAddress,
        readyAt: row.readyAt,
        shipmentId: row.shipmentId ? Number(row.shipmentId) : null,
        shipmentStatus: row.shipmentStatus,
        deliveryStaffId: row.deliveryStaffId ? Number(row.deliveryStaffId) : null,
        deliveryStaffName: row.deliveryStaffName,
        vehicleId: row.vehicleId ? Number(row.vehicleId) : null,
        vehicleCode: row.vehicleCode,
        licensePlate: row.licensePlate,
        estimatedDeliveryAt: row.estimatedDeliveryAt,
        items: [],
      })
    }
    orders.get(orderId)!.items.push({
      orderDetailId: row.orderDetailId,
      skuId: row.skuId,
      skuCode: row.skuCode,
      productName: row.productName,
      quantity: row.quantity,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouseName,
      quantityWaiting: row.quantityWaiting,
    })
  }

  return [...orders.values()]
}

async function confirmOrderExportInternal(orderId: number, userId: number, requireShipperWorkflow: boolean) {
  const pool = await getPool()
  const transaction = new sql.Transaction(pool)

  try {
    await transaction.begin()
    const tx = () => new sql.Request(transaction)

    const orderResult = await tx()
      .input('orderId', sql.BigInt, orderId)
      .query(`
        SELECT so.OrderCode, so.OrderStatusId, os.StatusCode
        FROM dbo.SalesOrder so WITH (UPDLOCK, ROWLOCK)
        INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
        WHERE so.OrderId = @orderId
      `)

    const order = orderResult.recordset[0]
    if (!order) throw new Error('Không tìm thấy đơn hàng.')
    if (order.StatusCode !== 'ReadyToShip') throw new Error('Chỉ đơn ở trạng thái Sẵn sàng giao/xuất kho mới được xác nhận xuất.')

    const existing = await tx()
      .input('orderId', sql.BigInt, orderId)
      .query(`
        SELECT TOP (1) StockOutReceiptId
        FROM dbo.StockOutReceipt WITH (UPDLOCK, HOLDLOCK)
        WHERE OrderId = @orderId AND Reason = 'Order' AND Status = 'Confirmed'
      `)
    if (existing.recordset.length) throw new Error('Đơn hàng này đã được xuất kho.')

    const allocations = await tx()
      .input('orderId', sql.BigInt, orderId)
      .query(`
        SELECT
          sod.OrderDetailId,
          sod.SkuId,
          sod.UnitPrice,
          oir.OrderInventoryReservationId,
          oir.InventoryId,
          i.WarehouseId,
          i.QuantityOnHand,
          i.QuantityReserved,
          i.AverageUnitCost,
          oir.QuantityReserved - oir.QuantityFulfilled AS QuantityToExport
        FROM dbo.SalesOrderDetail sod
        INNER JOIN dbo.OrderInventoryReservation oir WITH (UPDLOCK, ROWLOCK)
          ON oir.OrderDetailId = sod.OrderDetailId
        INNER JOIN dbo.Inventory i WITH (UPDLOCK, ROWLOCK)
          ON i.InventoryId = oir.InventoryId
        WHERE sod.OrderId = @orderId
          AND oir.QuantityReserved > oir.QuantityFulfilled
        ORDER BY i.WarehouseId, sod.OrderDetailId
    `)
    if (!allocations.recordset.length) throw new Error('Đơn không còn hàng đang giữ để xuất.')

    const warehouseIds = [...new Set(allocations.recordset.map((item) => Number(item.WarehouseId)))]
    if (warehouseIds.length !== 1) throw new Error('Luồng giao nội bộ hiện yêu cầu toàn bộ đơn được lấy từ đúng một kho.')

    const shipmentResult = await tx()
      .input('orderId', sql.BigInt, orderId)
      .input('warehouseId', sql.BigInt, warehouseIds[0])
      .query(`
        SELECT
          shipment.ShipmentId,
          shipment.ShippingStatus,
          shipment.DeliveryStaffId,
          shipment.VehicleId,
          deliveryStaff.FullName AS DeliveryStaffName,
          vehicle.VehicleCode,
          vehicle.LicensePlate
        FROM dbo.Shipment shipment WITH (UPDLOCK, ROWLOCK)
        LEFT JOIN dbo.UserAccount deliveryStaff ON deliveryStaff.UserId = shipment.DeliveryStaffId
        LEFT JOIN dbo.DeliveryVehicle vehicle ON vehicle.VehicleId = shipment.VehicleId
        WHERE shipment.OrderId = @orderId AND shipment.WarehouseId = @warehouseId
      `)
    const shipment = shipmentResult.recordset[0]
    if (requireShipperWorkflow && (!shipment || shipment.ShippingStatus !== 'Picking' || !shipment.DeliveryStaffId || !shipment.VehicleId)) {
      throw new Error('Đơn phải được phân công shipper và phương tiện trước khi bàn giao xuất kho.')
    }

    const receiptIds = new Map<number, number>()
    for (const item of allocations.recordset) {
      const quantity = Number(item.QuantityToExport)
      if (quantity < 1 || Number(item.QuantityOnHand) < quantity || Number(item.QuantityReserved) < quantity) {
        throw new Error(`Tồn kho của SKU ${item.SkuId} không khớp với lượng đang giữ.`)
      }

      const warehouseId = Number(item.WarehouseId)
      // Giá vốn đích danh theo serial (FIFO); chỉ dùng bình quân cho hàng cũ chưa có serial.
      const allocation = await allocateSerialsInTransaction(tx, {
        warehouseId,
        skuId: Number(item.SkuId),
        quantity,
        fallbackUnitCost: Number(item.AverageUnitCost),
        orderId,
        orderDetailId: Number(item.OrderDetailId),
        soldPrice: Number(item.UnitPrice),
      })
      const totalCost = allocation.totalCost
      const unitCost = totalCost / quantity
      let receiptId = receiptIds.get(warehouseId)
      if (!receiptId) {
        const receipt = await tx()
          .input('receiptCode', sql.VarChar(50), `ORD-${orderId}-${warehouseId}`)
          .input('warehouseId', sql.BigInt, warehouseId)
          .input('orderId', sql.BigInt, orderId)
          .input('userId', sql.BigInt, userId)
          .query(`
            INSERT INTO dbo.StockOutReceipt (
              ReceiptCode, WarehouseId, OrderId, CreatedByUserId,
              Reason, ReceiptDate, Status, Note
            )
            OUTPUT INSERTED.StockOutReceiptId
            VALUES (
              @receiptCode, @warehouseId, @orderId, @userId,
              'Order', SYSDATETIME(), 'Confirmed', N'Nhân viên kho xác nhận xuất theo đơn'
            )
          `)
        receiptId = Number(receipt.recordset[0].StockOutReceiptId)
        receiptIds.set(warehouseId, receiptId)
      }

      await tx()
        .input('receiptId', sql.BigInt, receiptId)
        .input('orderDetailId', sql.BigInt, item.OrderDetailId)
        .input('skuId', sql.BigInt, item.SkuId)
        .input('quantity', sql.Int, quantity)
        .input('unitCost', sql.Decimal(18, 2), unitCost)
        .query(`
          INSERT INTO dbo.StockOutReceiptDetail (StockOutReceiptId, OrderDetailId, SkuId, Quantity, UnitCost)
          VALUES (@receiptId, @orderDetailId, @skuId, @quantity, @unitCost)
        `)

      await tx()
        .input('orderDetailId', sql.BigInt, item.OrderDetailId)
        .input('costOfGoodsSold', sql.Decimal(18, 2), totalCost)
        .query(`UPDATE dbo.SalesOrderDetail SET CostOfGoodsSold = CostOfGoodsSold + @costOfGoodsSold WHERE OrderDetailId = @orderDetailId`)

      if (requireShipperWorkflow) {
        await tx()
          .input('shipmentId', sql.BigInt, shipment.ShipmentId)
          .input('orderDetailId', sql.BigInt, item.OrderDetailId)
          .input('quantity', sql.Int, quantity)
          .query(`
            INSERT INTO dbo.ShipmentItem (ShipmentId, OrderDetailId, Quantity)
            VALUES (@shipmentId, @orderDetailId, @quantity)
          `)
      }

      await tx()
        .input('inventoryId', sql.BigInt, item.InventoryId)
        .input('quantity', sql.Int, quantity)
        .query(`
          UPDATE dbo.Inventory
          SET QuantityOnHand = QuantityOnHand - @quantity,
              QuantityReserved = QuantityReserved - @quantity,
              UpdatedAt = SYSDATETIME()
          WHERE InventoryId = @inventoryId
        `)

      await tx()
        .input('reservationId', sql.BigInt, item.OrderInventoryReservationId)
        .input('quantity', sql.Int, quantity)
        .query(`
          UPDATE dbo.OrderInventoryReservation
          SET QuantityFulfilled = QuantityFulfilled + @quantity,
              UpdatedAt = SYSDATETIME()
          WHERE OrderInventoryReservationId = @reservationId
        `)

      await tx()
        .input('warehouseId', sql.BigInt, warehouseId)
        .input('skuId', sql.BigInt, item.SkuId)
        .input('quantity', sql.Int, -quantity)
        .input('unitCost', sql.Decimal(18, 2), unitCost)
        .input('receiptId', sql.BigInt, receiptId)
        .input('userId', sql.BigInt, userId)
        .query(`
          INSERT INTO dbo.StockMovement (
            WarehouseId, SkuId, MovementType, QuantityChange, SourceType,
            StockOutReceiptId, UnitCost, AdjustmentNote, CreatedByUserId, CreatedAt
          )
          VALUES (
            @warehouseId, @skuId, 'OUT', @quantity, 'StockOut',
            @receiptId, @unitCost, N'Xuất theo đơn hàng', @userId, SYSDATETIME()
          )
        `)
    }

    if (requireShipperWorkflow) {
      await tx()
        .input('shipmentId', sql.BigInt, shipment.ShipmentId)
        .query(`
          UPDATE dbo.Shipment
          SET ShippingStatus = 'Shipping',
              HandedOverAt = SYSDATETIME(),
              UpdatedAt = SYSDATETIME()
          WHERE ShipmentId = @shipmentId
        `)

      await tx()
        .input('shipmentId', sql.BigInt, shipment.ShipmentId)
        .input('changedByUserId', sql.BigInt, userId)
        .input(
          'note',
          sql.NVarChar(500),
          `Kho bàn giao cho ${shipment.DeliveryStaffName}; xe ${shipment.VehicleCode}${shipment.LicensePlate ? ` (${shipment.LicensePlate})` : ''}.`,
        )
        .query(`
          INSERT INTO dbo.ShipmentStatusHistory (ShipmentId, Status, ChangedByUserId, Note, ChangedAt)
          VALUES (@shipmentId, 'Shipping', @changedByUserId, @note, SYSDATETIME())
        `)
    }

    await tx()
      .input('orderId', sql.BigInt, orderId)
      .query(`
        UPDATE dbo.SalesOrder
        SET OrderStatusId = (SELECT OrderStatusId FROM dbo.OrderStatus WHERE StatusCode = 'Shipping'),
            UpdatedAt = SYSDATETIME()
        WHERE OrderId = @orderId
      `)

    await tx()
      .input('orderId', sql.BigInt, orderId)
      .input('fromStatusId', sql.TinyInt, order.OrderStatusId)
      .input('changedByUserId', sql.BigInt, userId)
      .input('note', sql.NVarChar(500), requireShipperWorkflow
        ? 'Kho bàn giao hàng cho shipper và xác nhận xuất kho'
        : 'Thủ kho xác nhận xuất kho; đơn chuyển sang đang giao')
      .query(`
        INSERT INTO dbo.OrderStatusHistory (
          OrderId, FromStatusId, ToStatusId, ChangedByUserId, Note, ChangedAt
        )
        VALUES (
          @orderId,
          @fromStatusId,
          (SELECT OrderStatusId FROM dbo.OrderStatus WHERE StatusCode = 'Shipping'),
          @changedByUserId,
          @note,
          SYSDATETIME()
        )
      `)

    await transaction.commit()

    return {
      orderId,
      orderCode: order.OrderCode,
      shipmentId: shipment ? Number(shipment.ShipmentId) : null,
      deliveryStaffName: shipment?.DeliveryStaffName ?? null,
      vehicleCode: shipment?.VehicleCode ?? null,
      receiptIds: [...receiptIds.values()],
    }
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }
}

export function confirmOrderExport(orderId: number, userId: number) {
  return confirmOrderExportInternal(orderId, userId, false)
}

// Giữ lại luồng giao vận đầy đủ để có thể bật lại sau kỳ thực tập.
export function confirmOrderExportWithShipper(orderId: number, userId: number) {
  return confirmOrderExportInternal(orderId, userId, true)
}

export async function createStockIn(input: StockInInput) {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Vui lòng nhập đầy đủ danh sách mã SerialNumber thực tế cho từng sản phẩm nhập kho.')
  }

  const pool = await getPool()
  const transaction = new sql.Transaction(pool)

  try {
    await transaction.begin()
    const tx = () => new sql.Request(transaction)
    const receiptCode = makeReceiptCode('IN')

    const skuResult = await tx()
      .input('skuId', sql.BigInt, input.skuId)
      .query(`
        SELECT TOP (1) ps.ProductId AS ProductId, ps.Price AS SellingPrice
        FROM dbo.ProductSku ps WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
        WHERE ps.SkuId = @skuId
          AND ps.Status = 'Active'
          AND p.Status = 'Active'
      `)
    const sellingPrice = Number(skuResult.recordset[0]?.SellingPrice)
    const productId = Number(skuResult.recordset[0]?.ProductId)
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0 || !productId) {
      throw new Error('SKU không tồn tại hoặc chưa có giá bán hợp lệ.')
    }

    const quantity = input.items.length
    const totalBatchCost = input.items.reduce((sum, item) => sum + Number(item.costPrice), 0)
    if (!Number.isFinite(totalBatchCost) || totalBatchCost <= 0) {
      throw new Error('Tổng giá nhập phải lớn hơn 0.')
    }
    const batchAverageCost = Number((totalBatchCost / quantity).toFixed(2))

    const unusualItems = input.items.filter(
      (item) => Number(item.costPrice) <= sellingPrice * 0.8 || Number(item.costPrice) > sellingPrice,
    )
    if (unusualItems.length > 0 && !input.costWarningAccepted) {
      throw new Error('Có sản phẩm có giá nhập bất thường so với giá bán. Vui lòng kiểm tra và xác nhận trước khi tiếp tục.')
    }
    const warningAudit = unusualItems.length > 0
      ? `[Đã xác nhận ${unusualItems.length} máy có giá nhập bất thường; giá nhập trung bình ${batchAverageCost}, giá bán ${sellingPrice}]`
      : ''
    const recordedNote = [input.note, warningAudit].filter(Boolean).join('\n').slice(0, 500) || null

    const receipt = await tx()
      .input('receiptCode', sql.VarChar(50), receiptCode)
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('supplierId', sql.BigInt, input.supplierId && input.supplierId > 0 ? input.supplierId : null)
      .input('userId', sql.BigInt, input.userId)
      .input('note', sql.NVarChar(500), recordedNote)
      .query(`
        INSERT INTO dbo.StockInReceipt (ReceiptCode, WarehouseId, SupplierId, CreatedByUserId, ReceiptDate, Status, Note)
        OUTPUT INSERTED.StockInReceiptId
        VALUES (@receiptCode, @warehouseId, @supplierId, @userId, SYSDATETIME(), 'Confirmed', @note)
      `)

    const receiptId = Number(receipt.recordset[0].StockInReceiptId)

    // Ghi nhận từng mã S/N vật lý + giá nhập riêng + năm SX trong CÙNG transaction
    const createdSerials = await insertManualSerialsInTransaction(tx, {
      productId,
      skuId: input.skuId,
      warehouseId: input.warehouseId,
      stockInReceiptId: receiptId,
      items: input.items,
    })

    await tx()
      .input('receiptId', sql.BigInt, receiptId)
      .input('skuId', sql.BigInt, input.skuId)
      .input('quantity', sql.Int, quantity)
      .input('unitCost', sql.Decimal(18, 2), batchAverageCost)
      .query(`
        INSERT INTO dbo.StockInReceiptDetail (StockInReceiptId, SkuId, Quantity, UnitCost)
        VALUES (@receiptId, @skuId, @quantity, @unitCost)
      `)

    const currentInventory = await tx()
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('skuId', sql.BigInt, input.skuId)
      .query(`
        SELECT TOP (1) InventoryId, QuantityOnHand, AverageUnitCost
        FROM dbo.Inventory WITH (UPDLOCK, HOLDLOCK)
        WHERE WarehouseId = @warehouseId AND SkuId = @skuId
      `)

    const current = currentInventory.recordset[0]
    let averageUnitCost = batchAverageCost

    if (current) {
      const oldQuantity = Number(current.QuantityOnHand)
      const oldAverage = Number(current.AverageUnitCost)
      averageUnitCost = ((oldQuantity * oldAverage) + totalBatchCost) / (oldQuantity + quantity)
      await tx()
        .input('inventoryId', sql.BigInt, current.InventoryId)
        .input('quantity', sql.Int, quantity)
        .input('averageUnitCost', sql.Decimal(18, 2), averageUnitCost)
        .query(`UPDATE dbo.Inventory SET QuantityOnHand = QuantityOnHand + @quantity, AverageUnitCost = @averageUnitCost, UpdatedAt = SYSDATETIME() WHERE InventoryId = @inventoryId`)
    } else {
      await tx()
        .input('warehouseId', sql.BigInt, input.warehouseId)
        .input('skuId', sql.BigInt, input.skuId)
        .input('quantity', sql.Int, quantity)
        .input('averageUnitCost', sql.Decimal(18, 2), averageUnitCost)
        .query(`INSERT INTO dbo.Inventory (WarehouseId, SkuId, QuantityOnHand, QuantityReserved, ReorderLevel, AverageUnitCost, UpdatedAt) VALUES (@warehouseId, @skuId, @quantity, 0, 3, @averageUnitCost, SYSDATETIME())`)
    }

    await tx()
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('skuId', sql.BigInt, input.skuId)
      .input('quantity', sql.Int, quantity)
      .input('unitCost', sql.Decimal(18, 2), batchAverageCost)
      .input('receiptId', sql.BigInt, receiptId)
      .input('note', sql.NVarChar(500), recordedNote)
      .input('userId', sql.BigInt, input.userId)
      .query(`
        INSERT INTO dbo.StockMovement (
          WarehouseId, SkuId, MovementType, QuantityChange, SourceType,
          StockInReceiptId, UnitCost, AdjustmentNote, CreatedByUserId, CreatedAt
        )
        VALUES (@warehouseId, @skuId, 'IN', @quantity, 'StockIn', @receiptId, @unitCost, @note, @userId, SYSDATETIME())
      `)

    if (input.purchaseRequestId && input.purchaseRequestId > 0) {
      await tx()
        .input('requestId', sql.BigInt, input.purchaseRequestId)
        .input('receiptId', sql.BigInt, receiptId)
        .query(`
          UPDATE dbo.PurchaseRequest
          SET Status = 'Completed',
              StockInReceiptId = @receiptId,
              UpdatedAt = SYSDATETIME()
          WHERE PurchaseRequestId = @requestId
            AND Status IN ('Pending', 'Approved')
        `)
    }

    await transaction.commit()

    return {
      stockInReceiptId: receiptId,
      receiptCode,
      quantity,
      averageUnitCost: batchAverageCost,
      serialNumbers: createdSerials,
    }
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }
}

export async function createStockOut(input: StockOutInput) {
  const pool = await getPool()
  const transaction = new sql.Transaction(pool)

  try {
    await transaction.begin()
    const tx = () => new sql.Request(transaction)

    const inventory = await tx()
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('skuId', sql.BigInt, input.skuId)
      .query(`
        SELECT TOP (1) InventoryId, QuantityOnHand, QuantityReserved, AverageUnitCost
        FROM dbo.Inventory WITH (UPDLOCK, ROWLOCK)
        WHERE WarehouseId = @warehouseId AND SkuId = @skuId
      `)

    const current = inventory.recordset[0]
    if (!current || Number(current.QuantityOnHand) - Number(current.QuantityReserved) < input.quantity) {
      throw new Error('Không đủ số lượng tồn kho còn khả dụng để xuất kho.')
    }

    const receiptCode = makeReceiptCode('OUT')
    const writeOff = await writeOffSerialsInTransaction(tx, {
      warehouseId: input.warehouseId,
      skuId: input.skuId,
      quantity: input.quantity,
      fallbackUnitCost: Number(current.AverageUnitCost),
    })
    const unitCost = writeOff.totalCost / input.quantity
    const receipt = await tx()
      .input('receiptCode', sql.VarChar(50), receiptCode)
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('userId', sql.BigInt, input.userId)
      .input('reason', sql.VarChar(50), input.reason)
      .input('note', sql.NVarChar(500), input.note)
      .query(`
        INSERT INTO dbo.StockOutReceipt (ReceiptCode, WarehouseId, OrderId, CreatedByUserId, Reason, ReceiptDate, Status, Note)
        OUTPUT INSERTED.StockOutReceiptId
        VALUES (@receiptCode, @warehouseId, NULL, @userId, @reason, SYSDATETIME(), 'Confirmed', @note)
      `)

    const receiptId = receipt.recordset[0].StockOutReceiptId as number

    await tx()
      .input('receiptId', sql.BigInt, receiptId)
      .input('skuId', sql.BigInt, input.skuId)
      .input('quantity', sql.Int, input.quantity)
      .input('unitCost', sql.Decimal(18, 2), unitCost)
      .query(`
        INSERT INTO dbo.StockOutReceiptDetail (StockOutReceiptId, OrderDetailId, SkuId, Quantity, UnitCost)
        VALUES (@receiptId, NULL, @skuId, @quantity, @unitCost)
      `)

    await tx()
      .input('inventoryId', sql.BigInt, current.InventoryId)
      .input('quantity', sql.Int, input.quantity)
      .query(`
        UPDATE dbo.Inventory
        SET QuantityOnHand = QuantityOnHand - @quantity,
            UpdatedAt = SYSDATETIME()
        WHERE InventoryId = @inventoryId
      `)

    await tx()
      .input('warehouseId', sql.BigInt, input.warehouseId)
      .input('skuId', sql.BigInt, input.skuId)
      .input('quantity', sql.Int, -input.quantity)
      .input('unitCost', sql.Decimal(18, 2), unitCost)
      .input('receiptId', sql.BigInt, receiptId)
      .input('note', sql.NVarChar(500), input.note)
      .input('userId', sql.BigInt, input.userId)
      .query(`
        INSERT INTO dbo.StockMovement (
          WarehouseId, SkuId, MovementType, QuantityChange, SourceType,
          StockOutReceiptId, UnitCost, AdjustmentNote, CreatedByUserId, CreatedAt
        )
        VALUES (@warehouseId, @skuId, 'OUT', @quantity, 'StockOut', @receiptId, @unitCost, @note, @userId, SYSDATETIME())
      `)

    await transaction.commit()
    return { stockOutReceiptId: receiptId, receiptCode }
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }
}
