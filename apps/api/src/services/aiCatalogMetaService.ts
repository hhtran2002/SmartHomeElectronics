import { getPool } from '../config/database.js'

export type DynamicCategoryItem = {
  id: number
  name: string
  slug: string
}

export type DynamicCategoryAttribute = {
  categoryName: string
  attributeName: string
  dataType: 'Text' | 'Number' | 'Boolean'
  unit: string | null
}

export type DynamicCatalogMeta = {
  categories: DynamicCategoryItem[]
  brands: string[]
  attributesByCategory?: Record<string, DynamicCategoryAttribute[]>
  version?: number
}

export type QuickQueryIntent = {
  category: string | null
  brand: string | null
  minPrice: number | null
  maxPrice: number | null
  onSale: boolean
  inStockOnly: boolean
}

export function normalizeVn(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim()
}

export function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function containsWholePhrase(normalizedText: string, normalizedPhrase: string) {
  if (!normalizedPhrase) return false
  const pattern = new RegExp(`(?:^|[\\s,.;:!?()/\\-])${escapeRegex(normalizedPhrase)}(?:$|[\\s,.;:!?()/\\-])`)
  return pattern.test(normalizedText)
}

export const BUILTIN_CATEGORY_ALIASES: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'Tivi', aliases: ['tivi', 'tv', 'smart tv', 'ti vi', 'television'] },
  { canonical: 'Máy giặt', aliases: ['may giat'] },
  { canonical: 'Tủ lạnh', aliases: ['tu lanh'] },
  { canonical: 'Robot hút bụi', aliases: ['robot hut bui', 'robot'] },
  { canonical: 'Máy lọc nước', aliases: ['may loc nuoc', 'loc nuoc', 'loc nuoc ro'] },
  { canonical: 'Máy lọc không khí', aliases: ['may loc khong khi', 'loc khong khi'] },
  { canonical: 'Máy lạnh', aliases: ['may lanh', 'dieu hoa', 'may dieu hoa'] },
  { canonical: 'Lò vi sóng', aliases: ['lo vi song', 'lo vi ba', 'microwave'] },
  { canonical: 'Nồi chiên không dầu', aliases: ['noi chien khong dau', 'noi chien', 'lo chien'] },
  { canonical: 'nồi cơm điện', aliases: ['noi com dien', 'noi com'] },
  { canonical: 'Máy sấy quần áo', aliases: ['may say quan ao', 'may say'] },
  { canonical: 'Quạt', aliases: ['quat', 'quat dien'] },
]

export const DEFAULT_BRAND_NAMES = [
  'Samsung', 'LG', 'Sony', 'TCL', 'Toshiba', 'Panasonic', 'Aqua',
  'Xiaomi', 'Dreame', 'Ecovacs', 'Philips', 'Sharp', 'Electrolux',
  'Hitachi', 'Haier', 'Senko', 'Lifan', 'Asia', 'Kangaroo',
  'Nagakawa', 'Tefal', 'Sunhouse', 'BlueStone', 'Daikin', 'Karofi', 'Hòa Phát',
]

export const DEFAULT_CATALOG_META: DynamicCatalogMeta = {
  categories: BUILTIN_CATEGORY_ALIASES.map((item, idx) => ({
    id: idx + 1,
    name: item.canonical,
    slug: normalizeVn(item.canonical).replace(/\s+/g, '-'),
  })),
  brands: [...DEFAULT_BRAND_NAMES],
}

const CATALOG_META_TTL_MS = 60_000
let cachedCatalogMeta: { data: DynamicCatalogMeta; expiresAt: number } | null = null
let catalogMetaVersion = 1

export function invalidateAiCatalogMetaCache() {
  cachedCatalogMeta = null
  catalogMetaVersion += 1
}

/**
 * Nạp động danh mục, thương hiệu và thuộc tính kỹ thuật đang Active từ SQL Server (cache ngắn 60s).
 * Khi admin tạo/sửa danh mục, thương hiệu hoặc thuộc tính mới, AI nhận diện được ngay mà không cần sửa code.
 */
export async function loadDynamicCatalogMeta(forceRefresh = false): Promise<DynamicCatalogMeta> {
  if (!forceRefresh && cachedCatalogMeta && cachedCatalogMeta.expiresAt > Date.now()) {
    return cachedCatalogMeta.data
  }

  try {
    const pool = await getPool()
    const [categoriesRes, brandsRes, attributesRes] = await Promise.all([
      pool.request().query(`
        SELECT CategoryId AS id, CategoryName AS name, Slug AS slug
        FROM dbo.Category
        WHERE Status = 'Active'
        ORDER BY CategoryName ASC
      `),
      pool.request().query(`
        SELECT BrandName AS name
        FROM dbo.Brand
        WHERE Status = 'Active'
        ORDER BY BrandName ASC
      `),
      pool.request().query(`
        SELECT
          c.CategoryName AS categoryName,
          ca.AttributeName AS attributeName,
          ca.DataType AS dataType,
          ca.Unit AS unit
        FROM dbo.CategoryAttribute ca
        INNER JOIN dbo.Category c ON c.CategoryId = ca.CategoryId
        WHERE c.Status = 'Active'
        ORDER BY c.CategoryName ASC, ca.AttributeName ASC
      `),
    ])

    const categories: DynamicCategoryItem[] = categoriesRes.recordset
      .map((row) => ({
        id: Number(row.id),
        name: String(row.name ?? '').trim(),
        slug: String(row.slug ?? '').trim(),
      }))
      .filter((item) => item.name.length > 0)

    const brands: string[] = brandsRes.recordset
      .map((row) => String(row.name ?? '').trim())
      .filter(Boolean)

    const attributesByCategory: Record<string, DynamicCategoryAttribute[]> = {}
    for (const row of attributesRes.recordset) {
      const categoryName = String(row.categoryName ?? '').trim()
      const attributeName = String(row.attributeName ?? '').replace(/[:\s]+$/, '').trim()
      if (!categoryName || !attributeName) continue
      const rawType = String(row.dataType ?? 'Text')
      const dataType: 'Text' | 'Number' | 'Boolean' = rawType === 'Number' || rawType === 'Boolean' ? rawType : 'Text'
      const unit = row.unit ? String(row.unit).trim() : null
      const list = attributesByCategory[categoryName] ?? []
      list.push({ categoryName, attributeName, dataType, unit })
      attributesByCategory[categoryName] = list
    }

    const data: DynamicCatalogMeta = {
      categories: categories.length > 0 ? categories : DEFAULT_CATALOG_META.categories,
      brands: brands.length > 0 ? brands : DEFAULT_CATALOG_META.brands,
      attributesByCategory,
      version: catalogMetaVersion,
    }
    cachedCatalogMeta = { data, expiresAt: Date.now() + CATALOG_META_TTL_MS }
    return data
  } catch (err) {
    console.warn('Could not load dynamic catalog metadata from DB, using defaults:', err instanceof Error ? err.message : String(err))
    return cachedCatalogMeta?.data ?? { ...DEFAULT_CATALOG_META, version: catalogMetaVersion }
  }
}

/**
 * Chuẩn hóa tên danh mục theo danh sách động trong DB trước, sau đó mới áp alias chuẩn.
 * Nếu là danh mục ngoài cửa hàng (VD: "Máy rửa bát"), giữ nguyên chuỗi để bộ lọc SQL trả 0 kết quả thay vì đổ rác.
 */
export function resolveCanonicalCategory(
  rawCategory: string | null,
  dbCategories?: DynamicCategoryItem[],
): string | null {
  if (!rawCategory) return null
  const trimmed = rawCategory.trim()
  const norm = normalizeVn(trimmed)
  if (!norm) return null

  const activeCategories = dbCategories ?? []
  const dbExact = activeCategories.find((c) => normalizeVn(c.name) === norm)
  if (dbExact) return dbExact.name

  const aliasExact = BUILTIN_CATEGORY_ALIASES.find(
    (c) => normalizeVn(c.canonical) === norm || c.aliases.includes(norm),
  )
  if (aliasExact) {
    const matchingDb = activeCategories.find((c) => normalizeVn(c.name) === normalizeVn(aliasExact.canonical))
    return matchingDb?.name ?? aliasExact.canonical
  }

  // So khớp cục bộ với danh mục DB (ưu tiên tên dài hơn để tránh khớp nhầm từ ngắn)
  const sortedDb = [...activeCategories].sort((a, b) => normalizeVn(b.name).length - normalizeVn(a.name).length)
  const dbPartial = sortedDb.find((c) => {
    const cn = normalizeVn(c.name)
    return cn.length >= 2 && (containsWholePhrase(norm, cn) || containsWholePhrase(cn, norm))
  })
  if (dbPartial) return dbPartial.name

  const aliasPartial = BUILTIN_CATEGORY_ALIASES.find((c) =>
    c.aliases.some((alias) => containsWholePhrase(norm, alias)),
  )
  if (aliasPartial) {
    const matchingDb = activeCategories.find((c) => normalizeVn(c.name) === normalizeVn(aliasPartial.canonical))
    return matchingDb?.name ?? aliasPartial.canonical
  }

  return trimmed
}

export function detectPromotionIntent(query: string): boolean {
  const norm = normalizeVn(query)
  return /\b(giam gia|khuyen mai|uu dai|sale|flash sale|giam sau|gia soc|deal|dang giam|co giam|ha gia)\b/.test(norm)
}

export function detectInStockIntent(query: string): boolean {
  const norm = normalizeVn(query)
  return /\b(con hang|co san|san hang|giao ngay|con kho|dang co hang)\b/.test(norm)
}

export function extractPriceRangeFromText(norm: string): { minPrice: number | null; maxPrice: number | null } {
  let minPrice: number | null = null
  let maxPrice: number | null = null

  const rangeMatch = norm.match(/(?:tu|tam|khoang)?\s*(\d+(?:[.,]\d+)?)\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)\b/)
  if (rangeMatch) {
    minPrice = Number(rangeMatch[1].replace(',', '.')) * 1_000_000
    maxPrice = Number(rangeMatch[2].replace(',', '.')) * 1_000_000
    return { minPrice, maxPrice }
  }

  const underMillion = norm.match(/(?:duoi|<=|toi da|khong qua|nho hon|it hon)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)\b/)
  if (underMillion) {
    maxPrice = Number(underMillion[1].replace(',', '.')) * 1_000_000
  } else {
    const underK = norm.match(/(?:duoi|<=|toi da|khong qua)\s*(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan)\b/)
    if (underK) maxPrice = Number(underK[1].replace(',', '.')) * 1_000
  }

  const overMillion = norm.match(/(?:tren|>=|tu|hon)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)\b/)
  if (overMillion) {
    minPrice = Number(overMillion[1].replace(',', '.')) * 1_000_000
  } else {
    const overK = norm.match(/(?:tren|>=|tu|hon)\s*(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan)\b/)
    if (overK) minPrice = Number(overK[1].replace(',', '.')) * 1_000
  }

  return { minPrice, maxPrice }
}

/**
 * Trích xuất nhanh danh mục (động theo DB), thương hiệu (động theo DB), khoảng giá,
 * nhu cầu khuyến mãi và tồn kho từ câu truy vấn mà không tốn thêm lượt gọi LLM.
 */
export function extractQuickQueryIntent(query: string, meta?: DynamicCatalogMeta): QuickQueryIntent {
  const norm = normalizeVn(query)
  const categories = meta?.categories ?? DEFAULT_CATALOG_META.categories
  const brands = meta?.brands ?? DEFAULT_CATALOG_META.brands

  // 1. Ưu tiên khớp tên danh mục thật trong DB (ưu tiên cụm dài hơn trước)
  let category: string | null = null
  const sortedCategories = [...categories].sort((a, b) => normalizeVn(b.name).length - normalizeVn(a.name).length)
  for (const cat of sortedCategories) {
    const catNorm = normalizeVn(cat.name)
    if (catNorm.length >= 2 && containsWholePhrase(norm, catNorm)) {
      category = cat.name
      break
    }
  }

  // 2. Khớp theo alias phổ biến (VD: "tv", "smart tv", "nồi cơm", "lò chiên")
  if (!category) {
    for (const item of BUILTIN_CATEGORY_ALIASES) {
      const matchedAlias = item.aliases.some((alias) => containsWholePhrase(norm, alias))
      if (matchedAlias) {
        const dbMatch = categories.find((c) => normalizeVn(c.name) === normalizeVn(item.canonical))
        category = dbMatch?.name ?? item.canonical
        break
      }
    }
  }

  // 3. Khớp thương hiệu động từ DB + danh sách chuẩn (ưu tiên tên dài hơn)
  const mergedBrands = [...new Set([...brands, ...DEFAULT_BRAND_NAMES])]
    .sort((a, b) => normalizeVn(b).length - normalizeVn(a).length)
  let brand: string | null = null
  for (const candidate of mergedBrands) {
    const bNorm = normalizeVn(candidate)
    if (bNorm.length >= 2 && containsWholePhrase(norm, bNorm)) {
      brand = candidate
      break
    }
  }

  const { minPrice, maxPrice } = extractPriceRangeFromText(norm)

  return {
    category,
    brand,
    minPrice,
    maxPrice,
    onSale: detectPromotionIntent(query),
    inStockOnly: detectInStockIntent(query),
  }
}

/**
 * Biểu thức SQL tính giá cuối sau khuyến mãi đang Active (đồng bộ 100% với productService.ts & recommendationService.ts).
 * Yêu cầu query đã có OUTER APPLY `sku` (SkuId, Price) và `promotion` (PromotionId, PromotionName, DiscountType, DiscountValue).
 */
export const ACTIVE_PROMOTION_OUTER_APPLY_SQL = `
  OUTER APPLY (
    SELECT TOP (1)
      promo.PromotionId,
      promo.PromotionName,
      promo.DiscountType,
      promo.DiscountValue
    FROM dbo.Promotion promo
    WHERE promo.Status = 'Active'
      AND promo.StartAt <= SYSDATETIME()
      AND promo.EndAt > SYSDATETIME()
      AND (
        EXISTS (
          SELECT 1 FROM dbo.PromotionSku psPromo
          WHERE psPromo.PromotionId = promo.PromotionId AND psPromo.SkuId = sku.SkuId
        )
        OR EXISTS (
          SELECT 1 FROM dbo.PromotionProduct pp
          WHERE pp.PromotionId = promo.PromotionId AND pp.ProductId = p.ProductId
        )
      )
    ORDER BY
      CASE promo.DiscountType
        WHEN 'FixedPrice' THEN sku.Price - promo.DiscountValue
        WHEN 'FixedAmount' THEN promo.DiscountValue
        WHEN 'Percent' THEN sku.Price * promo.DiscountValue / 100
        ELSE 0
      END DESC,
      promo.EndAt ASC,
      promo.PromotionId DESC
  ) promotion`

export const FINAL_PRICE_CASE_SQL = `
  CASE
    WHEN promotion.PromotionId IS NULL THEN sku.Price
    WHEN promotion.DiscountType = 'Percent' THEN
      CASE WHEN sku.Price - (sku.Price * promotion.DiscountValue / 100) < 0 THEN 0 ELSE sku.Price - (sku.Price * promotion.DiscountValue / 100) END
    WHEN promotion.DiscountType = 'FixedAmount' THEN
      CASE WHEN sku.Price - promotion.DiscountValue < 0 THEN 0 ELSE sku.Price - promotion.DiscountValue END
    WHEN promotion.DiscountType = 'FixedPrice' THEN
      CASE WHEN promotion.DiscountValue < 0 THEN sku.Price ELSE promotion.DiscountValue END
    ELSE sku.Price
  END`
