import { getPool, sql } from '../config/database.js'

export type MasterStatus = 'Active' | 'Inactive'

function normalizeStatus(value: unknown): MasterStatus {
  return String(value).trim() === 'Inactive' ? 'Inactive' : 'Active'
}

// ============================================================================
// 1. DANH MỤC THƯƠNG HIỆU (dbo.Brand)
// ============================================================================

export async function listAdminBrands() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      b.BrandId AS brandId,
      b.BrandName AS brandName,
      b.Country AS country,
      b.Description AS description,
      b.Status AS status,
      (SELECT COUNT(*) FROM dbo.Product p WHERE p.BrandId = b.BrandId) AS productCount
    FROM dbo.Brand b
    ORDER BY b.BrandName ASC
  `)
  return result.recordset.map((row) => ({
    brandId: Number(row.brandId),
    brandName: String(row.brandName),
    country: row.country ? String(row.country) : null,
    description: row.description ? String(row.description) : null,
    status: String(row.status) as MasterStatus,
    productCount: Number(row.productCount ?? 0),
  }))
}

export async function createAdminBrand(input: { brandName: string; country?: string | null; description?: string | null }) {
  const pool = await getPool()
  const dup = await pool.request()
    .input('name', sql.NVarChar(100), input.brandName)
    .query('SELECT TOP (1) BrandId FROM dbo.Brand WHERE BrandName = @name')
  if (dup.recordset.length > 0) throw new Error('Tên thương hiệu đã tồn tại.')

  const result = await pool.request()
    .input('name', sql.NVarChar(100), input.brandName)
    .input('country', sql.NVarChar(100), input.country || null)
    .input('description', sql.NVarChar(500), input.description || null)
    .query(`
      INSERT INTO dbo.Brand (BrandName, Country, Description, Status)
      OUTPUT INSERTED.BrandId AS brandId, INSERTED.BrandName AS brandName, INSERTED.Country AS country, INSERTED.Description AS description, INSERTED.Status AS status
      VALUES (@name, @country, @description, 'Active')
    `)
  const row = result.recordset[0]
  return {
    brandId: Number(row.brandId),
    brandName: String(row.brandName),
    country: row.country ? String(row.country) : null,
    description: row.description ? String(row.description) : null,
    status: String(row.status) as MasterStatus,
  }
}

export async function updateAdminBrand(
  brandId: number,
  input: { brandName: string; country?: string | null; description?: string | null; status: MasterStatus },
) {
  const pool = await getPool()
  const dup = await pool.request()
    .input('name', sql.NVarChar(100), input.brandName)
    .input('id', sql.BigInt, brandId)
    .query('SELECT TOP (1) BrandId FROM dbo.Brand WHERE BrandName = @name AND BrandId <> @id')
  if (dup.recordset.length > 0) throw new Error('Tên thương hiệu đã tồn tại.')

  const result = await pool.request()
    .input('id', sql.BigInt, brandId)
    .input('name', sql.NVarChar(100), input.brandName)
    .input('country', sql.NVarChar(100), input.country || null)
    .input('description', sql.NVarChar(500), input.description || null)
    .input('status', sql.VarChar(20), normalizeStatus(input.status))
    .query(`
      UPDATE dbo.Brand
      SET BrandName = @name, Country = @country, Description = @description, Status = @status
      OUTPUT INSERTED.BrandId AS brandId, INSERTED.BrandName AS brandName, INSERTED.Country AS country, INSERTED.Description AS description, INSERTED.Status AS status
      WHERE BrandId = @id
    `)
  if (!result.recordset.length) throw new Error('Không tìm thấy thương hiệu.')
  const row = result.recordset[0]
  return {
    brandId: Number(row.brandId),
    brandName: String(row.brandName),
    country: row.country ? String(row.country) : null,
    description: row.description ? String(row.description) : null,
    status: String(row.status) as MasterStatus,
  }
}

// ============================================================================
// 2. DANH MỤC KHO HÀNG (dbo.Warehouse)
// ============================================================================

export async function listAdminWarehouses() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      w.WarehouseId AS warehouseId,
      w.WarehouseName AS warehouseName,
      w.Address AS address,
      w.Status AS status,
      ISNULL(inv.skuCount, 0) AS skuCount,
      ISNULL(inv.totalStock, 0) AS totalStock
    FROM dbo.Warehouse w
    OUTER APPLY (
      SELECT COUNT(*) AS skuCount, SUM(QuantityOnHand) AS totalStock
      FROM dbo.Inventory i
      WHERE i.WarehouseId = w.WarehouseId
    ) inv
    ORDER BY w.WarehouseId ASC
  `)
  return result.recordset.map((row) => ({
    warehouseId: Number(row.warehouseId),
    warehouseName: String(row.warehouseName),
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
    skuCount: Number(row.skuCount ?? 0),
    totalStock: Number(row.totalStock ?? 0),
  }))
}

export async function createAdminWarehouse(input: { warehouseName: string; address?: string | null }) {
  const pool = await getPool()
  const result = await pool.request()
    .input('name', sql.NVarChar(150), input.warehouseName)
    .input('address', sql.NVarChar(300), input.address || null)
    .query(`
      INSERT INTO dbo.Warehouse (WarehouseName, Address, Status)
      OUTPUT INSERTED.WarehouseId AS warehouseId, INSERTED.WarehouseName AS warehouseName, INSERTED.Address AS address, INSERTED.Status AS status
      VALUES (@name, @address, 'Active')
    `)
  const row = result.recordset[0]
  return {
    warehouseId: Number(row.warehouseId),
    warehouseName: String(row.warehouseName),
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
  }
}

export async function updateAdminWarehouse(
  warehouseId: number,
  input: { warehouseName: string; address?: string | null; status: MasterStatus },
) {
  const pool = await getPool()
  const result = await pool.request()
    .input('id', sql.BigInt, warehouseId)
    .input('name', sql.NVarChar(150), input.warehouseName)
    .input('address', sql.NVarChar(300), input.address || null)
    .input('status', sql.VarChar(20), normalizeStatus(input.status))
    .query(`
      UPDATE dbo.Warehouse
      SET WarehouseName = @name, Address = @address, Status = @status
      OUTPUT INSERTED.WarehouseId AS warehouseId, INSERTED.WarehouseName AS warehouseName, INSERTED.Address AS address, INSERTED.Status AS status
      WHERE WarehouseId = @id
    `)
  if (!result.recordset.length) throw new Error('Không tìm thấy kho hàng.')
  const row = result.recordset[0]
  return {
    warehouseId: Number(row.warehouseId),
    warehouseName: String(row.warehouseName),
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
  }
}

// ============================================================================
// 3. DANH MỤC NHÀ CUNG CẤP (dbo.Supplier)
// ============================================================================

export async function listAdminSuppliersMaster() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      s.SupplierId AS supplierId,
      s.SupplierName AS supplierName,
      s.Phone AS phone,
      s.Email AS email,
      s.Address AS address,
      s.Status AS status,
      (SELECT COUNT(*) FROM dbo.StockInReceipt r WHERE r.SupplierId = s.SupplierId) AS receiptCount
    FROM dbo.Supplier s
    ORDER BY s.SupplierId DESC
  `)
  return result.recordset.map((row) => ({
    supplierId: Number(row.supplierId),
    supplierName: String(row.supplierName),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
    receiptCount: Number(row.receiptCount ?? 0),
  }))
}

export async function createAdminSupplier(input: {
  supplierName: string
  phone?: string | null
  email?: string | null
  address?: string | null
}) {
  const pool = await getPool()
  const result = await pool.request()
    .input('name', sql.NVarChar(200), input.supplierName)
    .input('phone', sql.VarChar(30), input.phone || null)
    .input('email', sql.VarChar(150), input.email || null)
    .input('address', sql.NVarChar(300), input.address || null)
    .query(`
      INSERT INTO dbo.Supplier (SupplierName, Phone, Email, Address, Status)
      OUTPUT INSERTED.SupplierId AS supplierId, INSERTED.SupplierName AS supplierName, INSERTED.Phone AS phone, INSERTED.Email AS email, INSERTED.Address AS address, INSERTED.Status AS status
      VALUES (@name, @phone, @email, @address, 'Active')
    `)
  const row = result.recordset[0]
  return {
    supplierId: Number(row.supplierId),
    supplierName: String(row.supplierName),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
  }
}

export async function updateAdminSupplier(
  supplierId: number,
  input: {
    supplierName: string
    phone?: string | null
    email?: string | null
    address?: string | null
    status: MasterStatus
  },
) {
  const pool = await getPool()
  const result = await pool.request()
    .input('id', sql.BigInt, supplierId)
    .input('name', sql.NVarChar(200), input.supplierName)
    .input('phone', sql.VarChar(30), input.phone || null)
    .input('email', sql.VarChar(150), input.email || null)
    .input('address', sql.NVarChar(300), input.address || null)
    .input('status', sql.VarChar(20), normalizeStatus(input.status))
    .query(`
      UPDATE dbo.Supplier
      SET SupplierName = @name, Phone = @phone, Email = @email, Address = @address, Status = @status
      OUTPUT INSERTED.SupplierId AS supplierId, INSERTED.SupplierName AS supplierName, INSERTED.Phone AS phone, INSERTED.Email AS email, INSERTED.Address AS address, INSERTED.Status AS status
      WHERE SupplierId = @id
    `)
  if (!result.recordset.length) throw new Error('Không tìm thấy nhà cung cấp.')
  const row = result.recordset[0]
  return {
    supplierId: Number(row.supplierId),
    supplierName: String(row.supplierName),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    address: row.address ? String(row.address) : null,
    status: String(row.status) as MasterStatus,
  }
}

// ============================================================================
// 4. DANH MỤC PHƯƠNG THỨC THANH TOÁN (dbo.PaymentMethod)
// ============================================================================

export async function listAdminPaymentMethods() {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      PaymentMethodId AS paymentMethodId,
      MethodCode AS methodCode,
      MethodName AS methodName,
      Status AS status
    FROM dbo.PaymentMethod
    ORDER BY PaymentMethodId ASC
  `)
  return result.recordset.map((row) => ({
    paymentMethodId: Number(row.paymentMethodId),
    methodCode: String(row.methodCode),
    methodName: String(row.methodName),
    status: String(row.status) as MasterStatus,
  }))
}

export async function updateAdminPaymentMethod(
  paymentMethodId: number,
  input: { methodName: string; status: MasterStatus },
) {
  const pool = await getPool()
  const result = await pool.request()
    .input('id', sql.TinyInt, paymentMethodId)
    .input('name', sql.NVarChar(150), input.methodName)
    .input('status', sql.VarChar(20), normalizeStatus(input.status))
    .query(`
      UPDATE dbo.PaymentMethod
      SET MethodName = @name, Status = @status
      OUTPUT INSERTED.PaymentMethodId AS paymentMethodId, INSERTED.MethodCode AS methodCode, INSERTED.MethodName AS methodName, INSERTED.Status AS status
      WHERE PaymentMethodId = @id
    `)
  if (!result.recordset.length) throw new Error('Không tìm thấy phương thức thanh toán.')
  const row = result.recordset[0]
  return {
    paymentMethodId: Number(row.paymentMethodId),
    methodCode: String(row.methodCode),
    methodName: String(row.methodName),
    status: String(row.status) as MasterStatus,
  }
}
