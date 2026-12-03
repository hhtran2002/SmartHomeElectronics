import { getPool, sql } from '../config/database.js'

export type CategoryDto = {
  id: number
  name: string
  slug: string
  status?: string
  productCount: number
  attributeCount?: number
}

export type FilterableCategoryAttribute = {
  attributeId: number
  attributeName: string
  dataType: 'Text' | 'Number' | 'Boolean'
  unit: string | null
  options: string[]
  minValue: number | null
  maxValue: number | null
}

export type AdminCategoryAttribute = {
  attributeId: number
  categoryId: number
  attributeName: string
  dataType: 'Text' | 'Number' | 'Boolean'
  unit: string | null
  isFilterable: boolean
  isSearchable: boolean
  usageCount: number
}

export async function getActiveCategories(): Promise<CategoryDto[]> {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      c.CategoryId AS id,
      c.CategoryName AS name,
      c.Slug AS slug,
      COUNT(p.ProductId) AS productCount
    FROM dbo.Category c
    LEFT JOIN dbo.Product p ON p.CategoryId = c.CategoryId AND p.Status = 'Active'
    WHERE c.Status = 'Active'
    GROUP BY c.CategoryId, c.CategoryName, c.Slug
    ORDER BY c.CategoryName
  `)

  return result.recordset.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    productCount: Number(row.productCount),
  }))
}

export async function getAllAdminCategories(): Promise<CategoryDto[]> {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      c.CategoryId AS id,
      c.CategoryName AS name,
      c.Slug AS slug,
      c.Status AS status,
      ISNULL(prod.productCount, 0) AS productCount,
      ISNULL(attr.attributeCount, 0) AS attributeCount
    FROM dbo.Category c
    OUTER APPLY (
      SELECT COUNT(*) AS productCount
      FROM dbo.Product p
      WHERE p.CategoryId = c.CategoryId
    ) prod
    OUTER APPLY (
      SELECT COUNT(*) AS attributeCount
      FROM dbo.CategoryAttribute ca
      WHERE ca.CategoryId = c.CategoryId
    ) attr
    ORDER BY c.CategoryId DESC
  `)

  return result.recordset.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    status: String(row.status),
    productCount: Number(row.productCount),
    attributeCount: Number(row.attributeCount),
  }))
}

export async function createCategoryService(name: string, slug: string): Promise<number> {
  const pool = await getPool()
  const existing = await pool.request()
    .input('slug', sql.VarChar(100), slug)
    .query('SELECT TOP (1) CategoryId FROM dbo.Category WHERE Slug = @slug')
  const finalSlug = existing.recordset.length > 0 ? `${slug}-${Date.now().toString().slice(-4)}` : slug

  const result = await pool.request()
    .input('name', sql.NVarChar(100), name)
    .input('slug', sql.VarChar(100), finalSlug)
    .query(`
      INSERT INTO dbo.Category (CategoryName, Slug, Status)
      OUTPUT INSERTED.CategoryId
      VALUES (@name, @slug, 'Active')
    `)
  return Number(result.recordset[0].CategoryId)
}

export async function updateCategoryService(
  categoryId: number,
  input: { name: string; slug: string; status: 'Active' | 'Inactive' },
) {
  const pool = await getPool()
  const duplicate = await pool.request()
    .input('slug', sql.VarChar(100), input.slug)
    .input('categoryId', sql.BigInt, categoryId)
    .query('SELECT TOP (1) CategoryId FROM dbo.Category WHERE Slug = @slug AND CategoryId <> @categoryId')

  if (duplicate.recordset.length > 0) {
    throw new Error('Slug danh mục đã tồn tại.')
  }

  const result = await pool.request()
    .input('categoryId', sql.BigInt, categoryId)
    .input('name', sql.NVarChar(100), input.name)
    .input('slug', sql.VarChar(100), input.slug)
    .input('status', sql.VarChar(20), input.status)
    .query(`
      UPDATE dbo.Category
      SET CategoryName = @name,
          Slug = @slug,
          Status = @status
      OUTPUT INSERTED.CategoryId AS id, INSERTED.CategoryName AS name, INSERTED.Slug AS slug, INSERTED.Status AS status
      WHERE CategoryId = @categoryId
    `)

  if (!result.recordset.length) throw new Error('Không tìm thấy danh mục.')
  const row = result.recordset[0]
  return {
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    status: String(row.status),
  }
}

export async function getAdminCategoryAttributes(categoryId: number): Promise<AdminCategoryAttribute[]> {
  const pool = await getPool()
  const result = await pool.request()
    .input('categoryId', sql.BigInt, categoryId)
    .query(`
      SELECT
        ca.AttributeId AS attributeId,
        ca.CategoryId AS categoryId,
        ca.AttributeName AS attributeName,
        ca.DataType AS dataType,
        ca.Unit AS unit,
        ca.IsFilterable AS isFilterable,
        ca.IsSearchable AS isSearchable,
        (SELECT COUNT(*) FROM dbo.ProductAttributeValue pav WHERE pav.AttributeId = ca.AttributeId) AS usageCount
      FROM dbo.CategoryAttribute ca
      WHERE ca.CategoryId = @categoryId
      ORDER BY ca.AttributeId ASC
    `)

  return result.recordset.map((row) => ({
    attributeId: Number(row.attributeId),
    categoryId: Number(row.categoryId),
    attributeName: String(row.attributeName),
    dataType: String(row.dataType) as 'Text' | 'Number' | 'Boolean',
    unit: row.unit ? String(row.unit) : null,
    isFilterable: Boolean(row.isFilterable),
    isSearchable: Boolean(row.isSearchable),
    usageCount: Number(row.usageCount ?? 0),
  }))
}

export async function updateCategoryAttributeService(
  categoryId: number,
  attributeId: number,
  input: {
    attributeName: string
    dataType: 'Text' | 'Number' | 'Boolean'
    unit: string | null
    isFilterable: boolean
    isSearchable: boolean
  },
) {
  const pool = await getPool()
  const result = await pool.request()
    .input('categoryId', sql.BigInt, categoryId)
    .input('attributeId', sql.BigInt, attributeId)
    .input('attributeName', sql.NVarChar(150), input.attributeName)
    .input('dataType', sql.VarChar(20), input.dataType)
    .input('unit', sql.NVarChar(50), input.unit)
    .input('isFilterable', sql.Bit, input.isFilterable ? 1 : 0)
    .input('isSearchable', sql.Bit, input.isSearchable ? 1 : 0)
    .query(`
      UPDATE dbo.CategoryAttribute
      SET AttributeName = @attributeName,
          DataType = @dataType,
          Unit = @unit,
          IsFilterable = @isFilterable,
          IsSearchable = @isSearchable
      OUTPUT INSERTED.AttributeId AS attributeId, INSERTED.CategoryId AS categoryId,
             INSERTED.AttributeName AS attributeName, INSERTED.DataType AS dataType,
             INSERTED.Unit AS unit, INSERTED.IsFilterable AS isFilterable, INSERTED.IsSearchable AS isSearchable
      WHERE AttributeId = @attributeId AND CategoryId = @categoryId
    `)

  if (!result.recordset.length) throw new Error('Không tìm thấy thuộc tính danh mục.')
  const row = result.recordset[0]
  return {
    attributeId: Number(row.attributeId),
    categoryId: Number(row.categoryId),
    attributeName: String(row.attributeName),
    dataType: String(row.dataType) as 'Text' | 'Number' | 'Boolean',
    unit: row.unit ? String(row.unit) : null,
    isFilterable: Boolean(row.isFilterable),
    isSearchable: Boolean(row.isSearchable),
  }
}

export async function deleteCategoryAttributeService(categoryId: number, attributeId: number) {
  const pool = await getPool()
  const transaction = new sql.Transaction(pool)
  try {
    await transaction.begin()
    const tx = () => new sql.Request(transaction)

    const exists = await tx()
      .input('categoryId', sql.BigInt, categoryId)
      .input('attributeId', sql.BigInt, attributeId)
      .query('SELECT TOP (1) AttributeId FROM dbo.CategoryAttribute WHERE AttributeId = @attributeId AND CategoryId = @categoryId')

    if (!exists.recordset.length) throw new Error('Không tìm thấy thuộc tính cần xóa.')

    await tx()
      .input('attributeId', sql.BigInt, attributeId)
      .query('DELETE FROM dbo.ProductAttributeValue WHERE AttributeId = @attributeId')

    await tx()
      .input('attributeId', sql.BigInt, attributeId)
      .query('DELETE FROM dbo.CategoryAttribute WHERE AttributeId = @attributeId')

    await transaction.commit()
    return { attributeId }
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }
}

export async function getFilterableAttributesByCategorySlug(
  categorySlug: string,
): Promise<FilterableCategoryAttribute[]> {
  const pool = await getPool()
  const attrsResult = await pool.request()
    .input('slug', sql.VarChar(200), categorySlug)
    .query(`
      SELECT
        ca.AttributeId AS attributeId,
        ca.AttributeName AS attributeName,
        ca.DataType AS dataType,
        ca.Unit AS unit
      FROM dbo.CategoryAttribute ca
      INNER JOIN dbo.Category c ON c.CategoryId = ca.CategoryId
      WHERE c.Slug = @slug
        AND c.Status = 'Active'
        AND ca.IsFilterable = 1
      ORDER BY ca.AttributeId ASC
    `)

  if (!attrsResult.recordset.length) return []

  const valuesResult = await pool.request()
    .input('slug', sql.VarChar(200), categorySlug)
    .query(`
      SELECT
        pav.AttributeId AS attributeId,
        pav.ValueText AS valueText,
        pav.ValueNumber AS valueNumber,
        pav.ValueBoolean AS valueBoolean
      FROM dbo.ProductAttributeValue pav
      INNER JOIN dbo.CategoryAttribute ca ON ca.AttributeId = pav.AttributeId
      INNER JOIN dbo.Product p ON p.ProductId = pav.ProductId
      INNER JOIN dbo.Category c ON c.CategoryId = ca.CategoryId
      WHERE c.Slug = @slug
        AND p.Status = 'Active'
        AND ca.IsFilterable = 1
    `)

  const textOptions = new Map<number, Set<string>>()
  const numValues = new Map<number, number[]>()
  const boolValues = new Map<number, Set<string>>()

  for (const row of valuesResult.recordset) {
    const attrId = Number(row.attributeId)
    if (row.valueText !== null && String(row.valueText).trim()) {
      const set = textOptions.get(attrId) ?? new Set<string>()
      set.add(String(row.valueText).trim())
      textOptions.set(attrId, set)
    }
    if (row.valueNumber !== null && Number.isFinite(Number(row.valueNumber))) {
      const arr = numValues.get(attrId) ?? []
      arr.push(Number(row.valueNumber))
      numValues.set(attrId, arr)
    }
    if (row.valueBoolean !== null && row.valueBoolean !== undefined) {
      const set = boolValues.get(attrId) ?? new Set<string>()
      set.add(row.valueBoolean ? 'true' : 'false')
      boolValues.set(attrId, set)
    }
  }

  return attrsResult.recordset
    .map((row) => {
      const attributeId = Number(row.attributeId)
      const dataType = String(row.dataType) as 'Text' | 'Number' | 'Boolean'
      let options: string[] = []
      let minValue: number | null = null
      let maxValue: number | null = null

      if (dataType === 'Text') {
        options = [...(textOptions.get(attributeId) ?? [])].sort((a, b) => a.localeCompare(b, 'vi'))
      } else if (dataType === 'Boolean') {
        const set = boolValues.get(attributeId) ?? new Set<string>()
        options = ['true', 'false'].filter((v) => set.has(v))
      } else if (dataType === 'Number') {
        const nums = [...new Set(numValues.get(attributeId) ?? [])].sort((a, b) => a - b)
        if (nums.length > 0) {
          minValue = nums[0]
          maxValue = nums[nums.length - 1]
          options = nums.map((n) => String(n))
        }
      }

      return {
        attributeId,
        attributeName: String(row.attributeName),
        dataType,
        unit: row.unit ? String(row.unit) : null,
        options,
        minValue,
        maxValue,
      }
    })
    .filter((attr) => attr.options.length > 0)
}
