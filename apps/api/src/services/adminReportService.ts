import { getPool, sql } from '../config/database.js'

export type ReportRange = {
  fromDate: string
  toDate: string
}

function addRangeInputs(request: sql.Request, range: ReportRange) {
  return request
    .input('fromDate', sql.Date, range.fromDate)
    .input('toDate', sql.Date, range.toDate)
}

export async function getAdminReports(range: ReportRange) {
  const pool = await getPool()
  const request = addRangeInputs(pool.request(), range)

  const result = await request.query(`
    SELECT
      COUNT(*) AS totalOrders,
      ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0) ELSE 0 END), 0) AS grossRevenue,
      ISNULL(SUM(CASE WHEN ps.StatusCode = 'Success' THEN so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0) ELSE 0 END), 0) AS paidRevenue,
      ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.ShippingFee ELSE 0 END), 0) AS shippingFee,
      ISNULL(AVG(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0) END), 0) AS averageOrderValue,
      ISNULL(SUM(CASE WHEN os.StatusCode = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelledOrders,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed') THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0)
        ELSE 0
      END), 0) AS fulfilledRevenue,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed') THEN ISNULL(orderCost.costOfGoodsSold, 0)
        ELSE 0
      END), 0) AS costOfGoodsSold,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed')
          THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0) - ISNULL(orderCost.costOfGoodsSold, 0)
        ELSE 0
      END), 0) AS grossProfit,
      CAST(CASE
        WHEN SUM(CASE
          WHEN os.StatusCode IN ('Shipping', 'Completed') THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0)
          ELSE 0
        END) > 0
        THEN SUM(CASE
          WHEN os.StatusCode IN ('Shipping', 'Completed')
            THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0) - ISNULL(orderCost.costOfGoodsSold, 0)
          ELSE 0
        END) * 100.0 / SUM(CASE
          WHEN os.StatusCode IN ('Shipping', 'Completed') THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0)
          ELSE 0
        END)
        ELSE 0
      END AS DECIMAL(9,2)) AS grossMarginPercentage
    FROM dbo.SalesOrder so
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    INNER JOIN dbo.PaymentStatus ps ON ps.PaymentStatusId = so.PaymentStatusId
    OUTER APPLY (
      SELECT SUM(sod.CostOfGoodsSold) AS costOfGoodsSold
      FROM dbo.SalesOrderDetail sod
      WHERE sod.OrderId = so.OrderId
    ) orderCost
    OUTER APPLY (
      SELECT ISNULL(SUM(rr.RefundAmount), 0) AS refundedAmount
      FROM dbo.OrderReturnRequest rr
      WHERE rr.OrderId = so.OrderId AND rr.RefundStatus = 'Refunded'
    ) orderRefund
    WHERE so.CreatedAt >= @fromDate
      AND so.CreatedAt < DATEADD(day, 1, @toDate);

    SELECT
      CONVERT(varchar(10), so.CreatedAt, 23) AS reportDate,
      COUNT(*) AS orderCount,
      ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0) ELSE 0 END), 0) AS revenue,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed') THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0)
        ELSE 0
      END), 0) AS fulfilledRevenue,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed') THEN ISNULL(orderCost.costOfGoodsSold, 0)
        ELSE 0
      END), 0) AS costOfGoodsSold,
      ISNULL(SUM(CASE
        WHEN os.StatusCode IN ('Shipping', 'Completed')
          THEN so.SubtotalAmount - so.DiscountAmount - ISNULL(orderRefund.refundedAmount, 0) - ISNULL(orderCost.costOfGoodsSold, 0)
        ELSE 0
      END), 0) AS grossProfit
    FROM dbo.SalesOrder so
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    OUTER APPLY (
      SELECT SUM(sod.CostOfGoodsSold) AS costOfGoodsSold
      FROM dbo.SalesOrderDetail sod
      WHERE sod.OrderId = so.OrderId
    ) orderCost
    OUTER APPLY (
      SELECT ISNULL(SUM(rr.RefundAmount), 0) AS refundedAmount
      FROM dbo.OrderReturnRequest rr
      WHERE rr.OrderId = so.OrderId AND rr.RefundStatus = 'Refunded'
    ) orderRefund
    WHERE so.CreatedAt >= @fromDate
      AND so.CreatedAt < DATEADD(day, 1, @toDate)
    GROUP BY CONVERT(varchar(10), so.CreatedAt, 23)
    ORDER BY reportDate;

    SELECT
      sod.SkuId AS skuId,
      sod.SkuCodeSnapshot AS skuCode,
      sod.ProductNameSnapshot AS productName,
      SUM(sod.Quantity - ISNULL(returnedItem.returnedQuantity, 0)) AS quantitySold,
      ISNULL(SUM(sod.LineTotal - (sod.LineTotal * ISNULL(returnedItem.returnedQuantity, 0) / NULLIF(sod.Quantity, 0))), 0) AS revenue
    FROM dbo.SalesOrderDetail sod
    INNER JOIN dbo.SalesOrder so ON so.OrderId = sod.OrderId
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    OUTER APPLY (
      SELECT SUM(ri.Quantity) AS returnedQuantity
      FROM dbo.OrderReturnRequestItem ri
      INNER JOIN dbo.OrderReturnRequest rr ON rr.ReturnRequestId = ri.ReturnRequestId
      WHERE ri.OrderDetailId = sod.OrderDetailId AND rr.RefundStatus = 'Refunded'
    ) returnedItem
    WHERE so.CreatedAt >= @fromDate
      AND so.CreatedAt < DATEADD(day, 1, @toDate)
      AND os.StatusCode <> 'Cancelled'
    GROUP BY sod.SkuId, sod.SkuCodeSnapshot, sod.ProductNameSnapshot
    ORDER BY revenue DESC, quantitySold DESC;

    SELECT TOP (10)
      cp.CustomerId AS customerId,
      ua.FullName AS customerName,
      ua.Phone AS phone,
      ua.Email AS email,
      COUNT(*) AS orderCount,
      ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0) ELSE 0 END), 0) AS totalSpent
    FROM dbo.SalesOrder so
    INNER JOIN dbo.CustomerProfile cp ON cp.CustomerId = so.CustomerId
    INNER JOIN dbo.UserAccount ua ON ua.UserId = cp.UserId
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    OUTER APPLY (
      SELECT ISNULL(SUM(rr.RefundAmount), 0) AS refundedAmount
      FROM dbo.OrderReturnRequest rr
      WHERE rr.OrderId = so.OrderId AND rr.RefundStatus = 'Refunded'
    ) orderRefund
    WHERE so.CreatedAt >= @fromDate
      AND so.CreatedAt < DATEADD(day, 1, @toDate)
    GROUP BY cp.CustomerId, ua.FullName, ua.Phone, ua.Email
    ORDER BY totalSpent DESC, orderCount DESC;

    SELECT
      os.StatusCode AS statusCode,
      os.StatusName AS statusName,
      COUNT(*) AS orderCount,
      ISNULL(SUM(so.TotalAmount - ISNULL(orderRefund.refundedAmount, 0)), 0) AS totalAmount
    FROM dbo.SalesOrder so
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    OUTER APPLY (
      SELECT ISNULL(SUM(rr.RefundAmount), 0) AS refundedAmount
      FROM dbo.OrderReturnRequest rr
      WHERE rr.OrderId = so.OrderId AND rr.RefundStatus = 'Refunded'
    ) orderRefund
    WHERE so.CreatedAt >= @fromDate
      AND so.CreatedAt < DATEADD(day, 1, @toDate)
    GROUP BY os.StatusCode, os.StatusName, os.SortOrder
    ORDER BY os.SortOrder;

    SELECT TOP (20)
      i.InventoryId AS inventoryId,
      ps.SkuId AS skuId,
      ps.SkuCode AS skuCode,
      p.ProductName AS productName,
      c.CategoryName AS categoryName,
      w.WarehouseName AS warehouseName,
      i.QuantityOnHand AS quantityOnHand,
      i.QuantityReserved AS quantityReserved,
      i.QuantityOnHand - i.QuantityReserved AS availableQuantity,
      i.ReorderLevel AS reorderLevel
    FROM dbo.Inventory i
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = i.WarehouseId
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    WHERE i.QuantityOnHand - i.QuantityReserved <= i.ReorderLevel
    ORDER BY availableQuantity ASC, i.InventoryId;

    SELECT
      COUNT(*) AS totalSkus,
      ISNULL(SUM(i.QuantityOnHand), 0) AS totalQuantityOnHand,
      ISNULL(SUM(i.QuantityReserved), 0) AS totalQuantityReserved,
      ISNULL(SUM(i.QuantityOnHand - i.QuantityReserved), 0) AS totalAvailableQuantity,
      ISNULL(SUM(CASE WHEN (i.QuantityOnHand - i.QuantityReserved) <= 0 THEN 1 ELSE 0 END), 0) AS outOfStockCount,
      ISNULL(SUM(CASE WHEN (i.QuantityOnHand - i.QuantityReserved) > 0 AND (i.QuantityOnHand - i.QuantityReserved) <= i.ReorderLevel THEN 1 ELSE 0 END), 0) AS lowStockCount,
      ISNULL(SUM(CASE WHEN (i.QuantityOnHand - i.QuantityReserved) > i.ReorderLevel THEN 1 ELSE 0 END), 0) AS healthyStockCount,
      ISNULL(SUM(CAST(i.QuantityOnHand AS DECIMAL(18,2)) * ISNULL(i.AverageUnitCost, ISNULL(ps.CostPrice, 0))), 0) AS totalInventoryValue
    FROM dbo.Inventory i
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId;

    SELECT TOP (60)
      i.InventoryId AS inventoryId,
      ps.SkuId AS skuId,
      ps.SkuCode AS skuCode,
      p.ProductName AS productName,
      c.CategoryName AS categoryName,
      b.BrandName AS brandName,
      w.WarehouseName AS warehouseName,
      i.QuantityOnHand AS quantityOnHand,
      i.QuantityReserved AS quantityReserved,
      i.QuantityOnHand - i.QuantityReserved AS availableQuantity,
      i.ReorderLevel AS reorderLevel,
      ISNULL(i.AverageUnitCost, ISNULL(ps.CostPrice, 0)) AS averageUnitCost,
      CASE
        WHEN (i.QuantityOnHand - i.QuantityReserved) <= 0 THEN 'OutOfStock'
        WHEN (i.QuantityOnHand - i.QuantityReserved) <= i.ReorderLevel THEN 'LowStock'
        ELSE 'Healthy'
      END AS stockStatus
    FROM dbo.Inventory i
    INNER JOIN dbo.Warehouse w ON w.WarehouseId = i.WarehouseId
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
    ORDER BY availableQuantity ASC, i.InventoryId;
  `)

  const recordsets = result.recordsets as unknown as [
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
  ]

  return {
    range,
    summary: recordsets[0][0],
    salesByDay: recordsets[1],
    topProducts: recordsets[2],
    topCustomers: recordsets[3],
    orderStatuses: recordsets[4],
    lowStock: recordsets[5],
    inventorySummary: recordsets[6][0],
    inventoryItems: recordsets[7],
  }
}

export async function searchReportCustomers(range: ReportRange, search: string) {
  const pool = await getPool()
  const result = await addRangeInputs(pool.request(), range)
    .input('search', sql.NVarChar(255), `%${search}%`)
    .query(`
      SELECT TOP (30)
        cp.CustomerId AS customerId, ua.FullName AS customerName, ua.Phone AS phone, ua.Email AS email,
        COUNT(so.OrderId) AS orderCount,
        ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount ELSE 0 END), 0) AS totalSpent
      FROM dbo.CustomerProfile cp
      INNER JOIN dbo.UserAccount ua ON ua.UserId = cp.UserId
      LEFT JOIN dbo.SalesOrder so ON so.CustomerId = cp.CustomerId
        AND so.CreatedAt >= @fromDate AND so.CreatedAt < DATEADD(day, 1, @toDate)
      LEFT JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
      WHERE @search = N'%%' OR ua.FullName LIKE @search OR ua.Phone LIKE @search OR ua.Email LIKE @search
      GROUP BY cp.CustomerId, ua.FullName, ua.Phone, ua.Email
      ORDER BY totalSpent DESC, orderCount DESC, ua.FullName
    `)
  return result.recordset
}

export async function getCustomerReport(range: ReportRange, customerId: number) {
  const pool = await getPool()
  const result = await addRangeInputs(pool.request(), range)
    .input('customerId', sql.BigInt, customerId)
    .query(`
      SELECT TOP (1)
        cp.CustomerId AS customerId, ua.FullName AS customerName, ua.Phone AS phone, ua.Email AS email,
        COUNT(so.OrderId) AS orderCount,
        ISNULL(SUM(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount ELSE 0 END), 0) AS totalSpent,
        ISNULL(SUM(CASE WHEN ps.StatusCode = 'Success' THEN so.TotalAmount ELSE 0 END), 0) AS paidAmount,
        ISNULL(AVG(CASE WHEN os.StatusCode <> 'Cancelled' THEN so.TotalAmount END), 0) AS averageOrderValue
      FROM dbo.CustomerProfile cp
      INNER JOIN dbo.UserAccount ua ON ua.UserId = cp.UserId
      LEFT JOIN dbo.SalesOrder so ON so.CustomerId = cp.CustomerId
        AND so.CreatedAt >= @fromDate AND so.CreatedAt < DATEADD(day, 1, @toDate)
      LEFT JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
      LEFT JOIN dbo.PaymentStatus ps ON ps.PaymentStatusId = so.PaymentStatusId
      WHERE cp.CustomerId = @customerId
      GROUP BY cp.CustomerId, ua.FullName, ua.Phone, ua.Email;

      SELECT
        so.OrderId AS orderId, so.OrderCode AS orderCode, so.CreatedAt AS createdAt,
        so.TotalAmount AS totalAmount, os.StatusName AS orderStatusName, ps.StatusName AS paymentStatusName,
        ISNULL(items.itemCount, 0) AS itemCount, ISNULL(items.totalQuantity, 0) AS totalQuantity
      FROM dbo.SalesOrder so
      INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
      INNER JOIN dbo.PaymentStatus ps ON ps.PaymentStatusId = so.PaymentStatusId
      OUTER APPLY (SELECT COUNT(*) AS itemCount, SUM(Quantity) AS totalQuantity FROM dbo.SalesOrderDetail WHERE OrderId = so.OrderId) items
      WHERE so.CustomerId = @customerId
        AND so.CreatedAt >= @fromDate AND so.CreatedAt < DATEADD(day, 1, @toDate)
      ORDER BY so.CreatedAt DESC;

      SELECT
        sod.OrderId AS orderId,
        sod.OrderDetailId AS orderDetailId,
        sod.ProductNameSnapshot AS productName,
        sod.SkuCodeSnapshot AS skuCode,
        sod.UnitPrice AS unitPrice,
        sod.Quantity AS quantity,
        sod.DiscountAmount AS discountAmount,
        sod.LineTotal AS lineTotal
      FROM dbo.SalesOrderDetail sod
      INNER JOIN dbo.SalesOrder so ON so.OrderId = sod.OrderId
      WHERE so.CustomerId = @customerId
        AND so.CreatedAt >= @fromDate AND so.CreatedAt < DATEADD(day, 1, @toDate)
      ORDER BY sod.OrderId, sod.OrderDetailId;
    `)
  const recordsets = result.recordsets as unknown as [
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>>,
  ]
  const itemsByOrder = new Map<number, Array<Record<string, unknown>>>()
  for (const item of recordsets[2]) {
    const orderId = Number(item.orderId)
    const items = itemsByOrder.get(orderId) ?? []
    items.push(item)
    itemsByOrder.set(orderId, items)
  }
  const orders = recordsets[1].map((order) => ({
    ...order,
    items: itemsByOrder.get(Number(order.orderId)) ?? [],
  }))
  return { range, customer: recordsets[0][0] ?? null, orders }
}
