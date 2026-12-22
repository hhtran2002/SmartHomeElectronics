import { getPool, sql } from '../config/database.js'
import {
  ACTIVE_PROMOTION_OUTER_APPLY_SQL,
  BUILTIN_CATEGORY_ALIASES,
  FINAL_PRICE_CASE_SQL,
  detectInStockIntent,
  detectPromotionIntent,
  extractQuickQueryIntent,
  invalidateAiCatalogMetaCache as invalidateBaseAiCatalogMetaCache,
  loadDynamicCatalogMeta,
  normalizeVn,
  resolveCanonicalCategory,
  type DynamicCatalogMeta,
} from './aiCatalogMetaService.js'
import {
  TtlCache,
  hasConfiguredGeminiKeys,
  runWithChatModelFallback,
} from './geminiResilience.js'
import { findCatalogCandidates } from './ragIndexService.js'
import { getSimilarProducts } from './recommendationService.js'

const queryParseCache = new TtlCache<ExtractedQueryAttributes>('query_parse', 15 * 60_000, 300)

export function invalidateAiCatalogMetaCache() {
  invalidateBaseAiCatalogMetaCache()
  queryParseCache.clear()
}

export { loadDynamicCatalogMeta, normalizeVn }

export type ExtractedAttribute = {
  attributeName: string
  value: string
  /** Giá trị lý tưởng (số) suy ra từ nhu cầu, dùng để xếp hạng mềm theo độ gần. */
  preferredValue?: number
}

export type ExtractedQueryAttributes = {
  category: string | null
  brand: string | null
  minPrice: number | null
  maxPrice: number | null
  onSale?: boolean
  inStockOnly?: boolean
  attributes: ExtractedAttribute[]
  semanticIntent: string
  detectedKeywords: string[]
}

export type HybridRecommendedProduct = {
  id: number
  productId: number
  name: string
  slug: string
  basePrice: number
  price: number | null
  originalPrice?: number | null
  finalPrice: number | null
  promotionName?: string | null
  categoryName: string
  brandName: string
  imageUrl: string | null
  availableQuantity: number
  similarityScore?: number
  recommendationReason: string
}

export type HybridSearchResult = {
  extracted: ExtractedQueryAttributes
  products: Array<{
    id: number
    productId: number
    name: string
    slug: string
    basePrice: number
    price: number | null
    originalPrice?: number | null
    finalPrice: number | null
    promotionId?: number | null
    promotionName?: string | null
    categoryName: string
    brandName: string
    imageUrl: string | null
    availableQuantity: number
    matchType: 'structured' | 'semantic' | 'hybrid'
    score: number
    matchedAttributes: string[]
  }>
  recommendedProducts: HybridRecommendedProduct[]
}

export type HybridRow = {
  id: number
  name: string
  slug: string
  description: string
  basePrice: number
  price: number | null
  originalPrice?: number | null
  finalPrice?: number | null
  promotionId?: number | null
  promotionName?: string | null
  categoryName: string
  brandName: string
  imageUrl: string | null
  availableQuantity: number
}

export type ProductAttr = {
  name: string
  valueText: string | null
  valueNumber: number | null
  valueBoolean: boolean | null
  unit?: string | null
}

function resolveCategoryAttrName(
  category: string | null,
  keywords: string[],
  fallbackName: string,
  dynamicMeta?: DynamicCatalogMeta,
) {
  if (!category || !dynamicMeta?.attributesByCategory) return fallbackName
  const catEntry = Object.entries(dynamicMeta.attributesByCategory).find(
    ([catName]) => normalizeVn(catName) === normalizeVn(category),
  )
  const attrs = catEntry?.[1] ?? []
  for (const kw of keywords) {
    const found = attrs.find((a) => normalizeVn(a.attributeName).includes(kw))
    if (found) return found.attributeName
  }
  return fallbackName
}

function mapVietnameseCmpOp(rawOp: string | undefined): string {
  const op = (rawOp ?? '').trim()
  if (!op) return ''
  if (op === '>' || op === 'hon' || op === 'lon hon' || op === 'vuot qua') return '>'
  if (op === '>=' || op === 'tren' || op === 'tu') return '>='
  if (op === '<' || op === 'nho hon' || op === 'it hon') return '<'
  if (op === '<=' || op === 'duoi' || op === 'toi da' || op === 'khong qua') return '<='
  return ''
}

function extractDeterministicNumericAttributes(
  query: string,
  category: string | null,
  dynamicMeta?: DynamicCatalogMeta,
): ExtractedAttribute[] {
  const norm = normalizeVn(query)
  const attributes: ExtractedAttribute[] = []
  const opGroup = '(>=|<=|>|<|lon hon|vuot qua|nho hon|it hon|toi da|khong qua|(?<!cua\\s)(?<!da\\s)tren|duoi|hon|tu)'

  const inchMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d{2,3})\\s*inch\\b`))
  if (inchMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['kich thuoc man hinh'], 'Kích thước màn hình', dynamicMeta),
      value: `${mapVietnameseCmpOp(inchMatch[1])}${inchMatch[2]}`,
    })
  }

  const kgMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*kg\\b`))
  if (kgMatch) {
    const isDryer = category ? normalizeVn(category).includes('may say') : false
    const defaultKgAttr = isDryer ? 'Khối lượng sấy' : 'Khối lượng giặt'
    attributes.push({
      attributeName: resolveCategoryAttrName(
        category,
        isDryer ? ['khoi luong say'] : ['khoi luong giat', 'khoi luong'],
        defaultKgAttr,
        dynamicMeta,
      ),
      value: `${mapVietnameseCmpOp(kgMatch[1])}${kgMatch[2].replace(',', '.')}`,
    })
  }

  const literMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:l|lit)\\b`))
  if (literMatch) {
    const isFridge = category ? normalizeVn(category).includes('tu lanh') : false
    attributes.push({
      attributeName: resolveCategoryAttrName(
        category,
        isFridge ? ['dung tich tong', 'dung tich'] : ['dung tich'],
        isFridge ? 'Dung tích tổng' : 'Dung tích',
        dynamicMeta,
      ),
      value: `${mapVietnameseCmpOp(literMatch[1])}${literMatch[2].replace(',', '.')}`,
    })
  }

  const powerMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(kw|w)\\b`))
  if (powerMatch) {
    const rawNum = Number(powerMatch[2].replace(',', '.'))
    const watts = powerMatch[3] === 'kw' ? Math.round(rawNum * 1000) : rawNum
    const powerAttr = resolveCategoryAttrName(category, ['cong suat'], 'Công suất', dynamicMeta)
    attributes.push({
      attributeName: powerAttr,
      value: `${mapVietnameseCmpOp(powerMatch[1])}${watts}W`,
    })
  }

  const paMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*pa\\b`))
  if (paMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['luc hut'], 'Lực hút', dynamicMeta),
      value: `${mapVietnameseCmpOp(paMatch[1])}${paMatch[2].replace(',', '.')}`,
    })
  }

  const hzMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d{2,3})\\s*hz\\b`))
  if (hzMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['tan so quet'], 'Tần số quét', dynamicMeta),
      value: `${mapVietnameseCmpOp(hzMatch[1])}${hzMatch[2]}`,
    })
  }

  const areaMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:m2|m²)\\b`))
  if (areaMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['dien tich su dung', 'pham vi'], 'Diện tích sử dụng', dynamicMeta),
      value: `${mapVietnameseCmpOp(areaMatch[1])}${areaMatch[2].replace(',', '.')}`,
    })
  }

  const hpMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:hp|ngua)\\b`))
  if (hpMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['nang suat lam lanh'], 'Năng suất làm lạnh', dynamicMeta),
      value: `${mapVietnameseCmpOp(hpMatch[1])}${hpMatch[2].replace(',', '.')}`,
    })
  }

  const rpmMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(\\d{3,4})\\s*(?:vong\\/phut|rpm)\\b`))
  if (rpmMatch) {
    attributes.push({
      attributeName: resolveCategoryAttrName(category, ['toc do vat'], 'Tốc độ vắt tối đa', dynamicMeta),
      value: `${mapVietnameseCmpOp(rpmMatch[1])}${rpmMatch[2]}`,
    })
  }

  const yearMatch = norm.match(new RegExp(`(?:${opGroup}\\s*)?(?:doi|nam|model)\\s*(202[0-9])\\b`))
    ?? norm.match(/\b(202[3-6])\b/)
  if (yearMatch) {
    const op = yearMatch.length >= 3 ? mapVietnameseCmpOp(yearMatch[1]) : ''
    const yearVal = yearMatch.length >= 3 ? yearMatch[2] : yearMatch[1]
    attributes.push({ attributeName: 'Năm ra mắt', value: `${op}${yearVal}` })
  }

  return attributes
}

export function ruleBasedFallbackParse(query: string, dynamicMeta?: DynamicCatalogMeta): ExtractedQueryAttributes {
  const norm = normalizeVn(query)
  const quick = extractQuickQueryIntent(query, dynamicMeta)

  const attributes: ExtractedAttribute[] = extractDeterministicNumericAttributes(query, quick.category, dynamicMeta)
  if (/\binverter\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ Inverter', value: 'Có' })
  if (/\bqled\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ màn hình', value: 'QLED' })
  if (/\b4k\b/.test(norm)) attributes.push({ attributeName: 'Độ phân giải', value: '4K' })
  if (/\b4 canh|multi door\b/.test(norm)) attributes.push({ attributeName: 'Kiểu tủ', value: '4 cánh' })
  if (/\bcua tren|long dung\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trên' })
  if (/\bcua truoc|long ngang\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trước' })
  if (/\bgiat gie|tram sac|omni\b/.test(norm)) attributes.push({ attributeName: 'Trạm sạc OMNI tự động', value: 'Có' })

  return normalizeExtractedQuery({
    category: quick.category,
    brand: quick.brand,
    minPrice: quick.minPrice,
    maxPrice: quick.maxPrice,
    onSale: quick.onSale,
    inStockOnly: quick.inStockOnly,
    attributes,
    semanticIntent: query,
    detectedKeywords: norm.split(/\s+/).filter((w) => w.length >= 2).slice(0, 8),
  }, query, dynamicMeta)
}

// ---------------------------------------------------------------------------
// Chuẩn hóa kết quả phân tích (dùng chung cho LLM và rule-based)
// ---------------------------------------------------------------------------

function canonicalCategory(category: string | null, dynamicMeta?: DynamicCatalogMeta): string | null {
  return resolveCanonicalCategory(category, dynamicMeta?.categories)
}

type HouseholdTier = { maxPeople: number; value: string; preferred: number }
// ASSUMPTION: Bảng quy đổi "số người dùng" → thông số kỹ thuật theo khuyến nghị phổ biến của
// các chuỗi điện máy (khoảng cách xem/phòng khách, lít/người, kg/người). Chỉ dùng để xếp hạng mềm.
const HOUSEHOLD_RULES: Record<string, { attributeName: string; tiers: HouseholdTier[] }> = {
  'Tivi': {
    attributeName: 'Kích thước màn hình',
    tiers: [
      { maxPeople: 2, value: '<=50', preferred: 43 },
      { maxPeople: 4, value: '>=50', preferred: 55 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=55', preferred: 65 },
    ],
  },
  'Tủ lạnh': {
    attributeName: 'Dung tích tổng',
    tiers: [
      { maxPeople: 2, value: '<=300', preferred: 220 },
      { maxPeople: 4, value: '>=300', preferred: 360 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=400', preferred: 500 },
    ],
  },
  'Máy giặt': {
    attributeName: 'Khối lượng giặt',
    tiers: [
      { maxPeople: 2, value: '<=9', preferred: 8 },
      { maxPeople: 4, value: '>=9', preferred: 10 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=10', preferred: 12 },
    ],
  },
  'Máy sấy quần áo': {
    attributeName: 'Khối lượng sấy',
    tiers: [
      { maxPeople: 2, value: '<=8', preferred: 7 },
      { maxPeople: 4, value: '>=7', preferred: 8 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=8', preferred: 9 },
    ],
  },
  'nồi cơm điện': {
    attributeName: 'Dung tích',
    tiers: [
      { maxPeople: 2, value: '<=1.2', preferred: 1 },
      { maxPeople: 4, value: '>=1.2', preferred: 1.5 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=1.8', preferred: 1.8 },
    ],
  },
  'Nồi chiên không dầu': {
    attributeName: 'Dung tích',
    tiers: [
      { maxPeople: 2, value: '<=5', preferred: 4 },
      { maxPeople: 4, value: '>=5', preferred: 6 },
      { maxPeople: Number.POSITIVE_INFINITY, value: '>=6', preferred: 7.5 },
    ],
  },
}

const VAGUE_NEED_PATTERN = /(phu hop|gia dinh|so nguoi|thanh vien|nhu cau|muc dich|doi tuong|nguoi dung|\d+\s*nguoi)/

export function detectHouseholdSize(query: string): number | null {
  const norm = normalizeVn(query)
  const range = norm.match(/(\d+)\s*(?:-|den|toi)\s*(\d+)\s*(?:nguoi|thanh vien)/)
  if (range) return Number(range[2])
  const single = norm.match(/(\d+)\s*(?:nguoi|thanh vien|mieng an)/)
  if (single) return Number(single[1])
  if (/\b(doc than|1 minh|mot minh|sinh vien|o tro)\b/.test(norm)) return 1
  if (/\b(cap doi|vo chong|hai nguoi|2 vo chong|moi cuoi)\b/.test(norm)) return 2
  if (/\bgia dinh (lon|dong nguoi|nhieu the he|dong)\b/.test(norm)) return 6
  if (/\bgia dinh nho\b/.test(norm)) return 3
  return null
}

function attributeNameRelated(a: string, b: string) {
  const na = normalizeVn(a).replace(/[:]/g, '').trim()
  const nb = normalizeVn(b).replace(/[:]/g, '').trim()
  if (!na || !nb) return false
  return na.includes(nb) || nb.includes(na)
}

/**
 * Chuẩn hóa kết quả parse: đưa category về tên chuẩn trong DB và quy đổi nhu cầu mơ hồ
 * (vd. "gia đình 5 người") thành thuộc tính kỹ thuật đo được (vd. Kích thước màn hình >=55, ưu tiên 65).
 */
export function normalizeExtractedQuery(
  extracted: ExtractedQueryAttributes,
  query: string,
  dynamicMeta?: DynamicCatalogMeta,
): ExtractedQueryAttributes {
  const category = canonicalCategory(extracted.category, dynamicMeta)
  let attributes: ExtractedAttribute[] = (extracted.attributes ?? [])
    .filter((a) => a && String(a.attributeName ?? '').trim() && String(a.value ?? '').trim())
    .map((a) => ({
      // LLM hay thêm đơn vị: "Kích thước màn hình (inch)" → "Kích thước màn hình"
      attributeName: String(a.attributeName).replace(/\s*\([^)]*\)\s*$/, '').trim(),
      value: String(a.value).trim(),
      ...(typeof a.preferredValue === 'number' && Number.isFinite(a.preferredValue) ? { preferredValue: a.preferredValue } : {}),
    }))

  const rule = category ? HOUSEHOLD_RULES[category] : undefined
  const people = detectHouseholdSize(query)
  if (rule && people !== null && people > 0) {
    const tier = rule.tiers.find((t) => people <= t.maxPeople) ?? rule.tiers[rule.tiers.length - 1]
    // Bỏ các thuộc tính chung chung không ánh xạ được tới cột dữ liệu nào.
    attributes = attributes.filter((a) => {
      if (attributeNameRelated(a.attributeName, rule.attributeName)) return true
      return !VAGUE_NEED_PATTERN.test(normalizeVn(`${a.attributeName} ${a.value}`))
    })
    const existing = attributes.find((a) => attributeNameRelated(a.attributeName, rule.attributeName))
    if (existing) {
      if (existing.preferredValue === undefined) existing.preferredValue = tier.preferred
    } else {
      attributes.push({ attributeName: rule.attributeName, value: tier.value, preferredValue: tier.preferred })
    }
  }

  // Bổ sung chắc chắn các thông số số tường minh (VD: "trên 2000W", "10kg", "55 inch", "400 lít")
  // phòng trường hợp LLM bỏ sót khi phân tích câu truy vấn.
  for (const detAttr of extractDeterministicNumericAttributes(query, category, dynamicMeta)) {
    const alreadyExists = attributes.some((a) => attributeNameRelated(a.attributeName, detAttr.attributeName))
    if (!alreadyExists) {
      attributes.push(detAttr)
    }
  }

  return {
    category,
    brand: extracted.brand ? String(extracted.brand).trim() || null : null,
    minPrice: typeof extracted.minPrice === 'number' && Number.isFinite(extracted.minPrice) ? extracted.minPrice : null,
    maxPrice: typeof extracted.maxPrice === 'number' && Number.isFinite(extracted.maxPrice) ? extracted.maxPrice : null,
    onSale: Boolean(extracted.onSale) || detectPromotionIntent(query),
    inStockOnly: Boolean(extracted.inStockOnly) || detectInStockIntent(query),
    attributes,
    semanticIntent: String(extracted.semanticIntent || query),
    detectedKeywords: Array.isArray(extracted.detectedKeywords) ? extracted.detectedKeywords.map(String) : [],
  }
}

export async function parseNaturalLanguageQuery(
  query: string,
  preloadedMeta?: DynamicCatalogMeta,
): Promise<ExtractedQueryAttributes> {
  const dynamicMeta = preloadedMeta ?? await loadDynamicCatalogMeta()
  if (!hasConfiguredGeminiKeys()) return ruleBasedFallbackParse(query, dynamicMeta)

  const cacheKey = `${normalizeVn(query)}|c:${dynamicMeta.categories.length}|b:${dynamicMeta.brands.length}|v:${dynamicMeta.version ?? 0}`
  const cached = queryParseCache.get(cacheKey)
  if (cached) {
    return {
      ...cached,
      attributes: cached.attributes.map((attr) => ({ ...attr })),
      detectedKeywords: [...cached.detectedKeywords],
    }
  }

  const categoryListText = dynamicMeta.categories.map((c) => c.name).join(', ')
  const brandListText = dynamicMeta.brands.join(', ')
  const dynamicAttrEntries = Object.entries(dynamicMeta.attributesByCategory ?? {})
  const attributeCatalogText = dynamicAttrEntries.length > 0
    ? dynamicAttrEntries
      .map(([catName, attrs]) => `- ${catName}: ${attrs.map((a) => (a.unit ? `${a.attributeName} (${a.unit})` : a.attributeName)).join(', ')}`)
      .join('\n')
    : [
      '- Tivi: Kích thước màn hình (inch), Độ phân giải, Công nghệ màn hình, Tần số quét (Hz), Tổng công suất loa (W)',
      '- Tủ lạnh: Dung tích tổng (lít), Kiểu tủ, Công nghệ Inverter',
      '- Máy giặt: Khối lượng giặt (kg), Công suất tiêu thụ (W), Loại máy giặt, Công nghệ Inverter, Tốc độ vắt tối đa (vòng/phút)',
      '- Máy sấy quần áo: Khối lượng sấy (kg), Công suất tiêu thụ (W)',
      '- nồi cơm điện / Nồi chiên không dầu: Dung tích (lít), Công suất (W)',
      '- Máy lọc không khí: Diện tích sử dụng (m2), Công suất hoạt động (W), Màng lọc bụi',
      '- Robot hút bụi: Lực hút (Pa), Trạm sạc OMNI tự động, Dung lượng pin (mAh)',
      '- Chung cho mọi danh mục: Năm ra mắt',
    ].join('\n')

  const systemPrompt = `Bạn là chuyên gia phân tích truy vấn mua sắm điện máy gia dụng thông minh (Smart Home Electronics).
Nhiệm vụ của bạn là phân tích câu hỏi tự nhiên của khách hàng và trích xuất các thuộc tính có cấu trúc (category, brand, khoảng giá VND, trạng thái khuyến mãi/tồn kho, và các thông số kỹ thuật).

Các danh mục sản phẩm chính xác hiện có trong cửa hàng (nạp động từ CSDL):
- ${categoryListText}.

Các thương hiệu hiện có trong cửa hàng:
- ${brandListText}.

Quy tắc chọn category (rất quan trọng để chống lệch danh mục):
- Nếu khách hỏi một danh mục có trong danh sách trên, trả ĐÚNG tên danh mục đó.
- Nếu khách hỏi ĐÍCH DANH một loại sản phẩm KHÔNG có trong danh sách cửa hàng (vd. "máy rửa bát", "laptop"), VẪN điền đúng tên loại sản phẩm khách hỏi vào trường category (KHÔNG ép sang danh mục khác và KHÔNG để null).
- Chỉ để category là null khi câu hỏi mang tính mở / nhiều danh mục (vd. "sản phẩm đang giảm giá", "đồ gia dụng dưới 5 triệu", "thiết bị giúp làm sạch bụi trong nhà").

Quy đổi giá nếu khách nói:
- "10 triệu" -> 10000000
- "tầm 5 đến 8 củ/triệu" -> minPrice: 5000000, maxPrice: 8000000
- "dưới 15tr" -> maxPrice: 15000000

Khuyến mãi & tồn kho:
- onSale = true nếu khách tìm sản phẩm đang giảm giá, khuyến mãi, ưu đãi, sale, giá sốc; ngược lại false.
- inStockOnly = true nếu khách yêu cầu sản phẩm còn hàng, có sẵn; ngược lại false.

Tên thuộc tính kỹ thuật đang có trong CSDL theo từng danh mục (attributeName phải dùng ĐÚNG tên trong danh sách này):
${attributeCatalogText}

Quy tắc trích xuất thuộc tính (attributes):
- BẮT BUỘC trích xuất MỌI thông số kỹ thuật cụ thể khách nhắc tới (công suất W/kW, khối lượng kg, dung tích lít, kích thước inch, lực hút Pa, tần số quét Hz, loại máy giặt cửa trước/cửa trên, Inverter, 4K, QLED, 4 cánh, năm ra mắt...).
- Nếu khách mô tả NHU CẦU thay vì thông số (vd. "gia đình 5 người", "phòng 30m2"), hãy quy đổi thành thông số kỹ thuật ở trên.
- KHÔNG tạo thuộc tính cho từ mô tả chung chung (như "phù hợp gia đình", "số người", "tiết kiệm điện", "thông minh", "độ phân giải cao").
- Với thuộc tính số có điều kiện so sánh: "trên X" / "từ X trở lên" -> ">=X", "lớn hơn hẳn X" / "vượt quá X" -> ">X", "dưới X" / "tối đa X" -> "<=X", "nhỏ hơn X" -> "<X", hoặc giá trị số cụ thể như "55", "4K", "QLED", "Có". Nếu khách dùng kW cho thuộc tính đơn vị W, quy đổi sang W (vd "2kW" -> "2000W").
Chỉ trả về JSON đúng cấu trúc yêu cầu.`

  try {
    const response = await runWithChatModelFallback((gemini, model) => gemini.models.generateContent({
      model,
      contents: `Phân tích câu truy vấn sau: "${query}"`,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
        responseJsonSchema: {
          type: 'object',
          required: ['category', 'brand', 'minPrice', 'maxPrice', 'onSale', 'inStockOnly', 'attributes', 'semanticIntent', 'detectedKeywords'],
          properties: {
            category: { type: 'string', nullable: true },
            brand: { type: 'string', nullable: true },
            minPrice: { type: 'number', nullable: true },
            maxPrice: { type: 'number', nullable: true },
            onSale: { type: 'boolean' },
            inStockOnly: { type: 'boolean' },
            attributes: {
              type: 'array',
              items: {
                type: 'object',
                required: ['attributeName', 'value'],
                properties: {
                  attributeName: { type: 'string' },
                  value: { type: 'string' },
                },
              },
            },
            semanticIntent: { type: 'string' },
            detectedKeywords: {
              type: 'array',
              items: { type: 'string' },
            },
          },
        },
      },
    }))

    const parsed = JSON.parse(response.text || '{}')
    const normalized = normalizeExtractedQuery({
      category: parsed.category || null,
      brand: parsed.brand || null,
      minPrice: typeof parsed.minPrice === 'number' ? parsed.minPrice : null,
      maxPrice: typeof parsed.maxPrice === 'number' ? parsed.maxPrice : null,
      onSale: Boolean(parsed.onSale),
      inStockOnly: Boolean(parsed.inStockOnly),
      attributes: Array.isArray(parsed.attributes) ? parsed.attributes : [],
      semanticIntent: String(parsed.semanticIntent || query),
      detectedKeywords: Array.isArray(parsed.detectedKeywords) ? parsed.detectedKeywords : [],
    }, query, dynamicMeta)
    queryParseCache.set(cacheKey, normalized)
    return normalized
  } catch (err) {
    console.warn('Fallback rule-based query parsing:', err instanceof Error ? err.message : String(err))
    return ruleBasedFallbackParse(query, dynamicMeta)
  }
}

// ---------------------------------------------------------------------------
// So khớp thuộc tính
// ---------------------------------------------------------------------------

export type AttributeMatch = { matched: boolean; closeness: number }

function parseNum(raw: string) {
  return Number(raw.replace(',', '.'))
}

function convertValueUnit(num: number, queryUnitRaw: string | undefined, dbUnitRaw: string | null | undefined): number {
  const qUnit = normalizeVn(queryUnitRaw ?? '')
  const dUnit = normalizeVn(dbUnitRaw ?? '')
  if (!qUnit || !dUnit || qUnit === dUnit) return num
  if (qUnit === 'kw' && dUnit === 'w') return num * 1000
  if (qUnit === 'w' && dUnit === 'kw') return num / 1000
  if (qUnit === 'ml' && (dUnit === 'lit' || dUnit === 'l')) return num / 1000
  if ((qUnit === 'lit' || qUnit === 'l') && dUnit === 'ml') return num * 1000
  if (qUnit === 'g' && dUnit === 'kg') return num / 1000
  if (qUnit === 'kg' && dUnit === 'g') return num * 1000
  return num
}

/**
 * Phân biệt thuộc tính ràng buộc tường minh (lọc cứng) vs thuộc tính suy luận / mô tả tự do (xếp hạng mềm):
 * - Ràng buộc cứng: thông số số/so sánh (VD: ">2000W", ">=10", "55", "2025"), giá trị boolean ("Có"/"Không"),
 *   hoặc giá trị kỹ thuật rời rạc rõ ràng ("4K", "QLED", "Cửa trước", "4 cánh").
 * - Xếp hạng mềm: thuộc tính quy đổi từ nhu cầu mơ hồ (có preferredValue, VD "gia đình 5 người") hoặc cụm mô tả tự do.
 */
export function isHardConstraintAttribute(attr: ExtractedAttribute): boolean {
  if (typeof attr.preferredValue === 'number' && Number.isFinite(attr.preferredValue)) {
    return false
  }
  const normVal = normalizeVn(String(attr.value ?? '')).trim()
  if (!normVal) return false
  if (/^(>=|<=|>|<|tren|duoi|hon|tu)?\s*\d+(?:[.,]\d+)?(?:\s*(?:-|den|toi)\s*\d+(?:[.,]\d+)?)?\s*(?:w|kw|kg|g|l|lit|ml|inch|hz|pa|hp|db|m2|cm|mah|phut|vong\/phut|rpm|loi|canh|muc)?$/.test(normVal)) {
    return true
  }
  if (['co', 'khong', 'true', 'false', 'yes', 'no'].includes(normVal)) {
    return true
  }
  if (/^(4k|8k|full hd|hd|qled|oled|mini led|qd-mini led|nanocell|led|cua truoc|cua tren|long ngang|long dung|4 canh|2 canh|multi door|side by side|thong hoi|bom nhiet|ngung tu|inverter)$/.test(normVal)) {
    return true
  }
  return false
}

function parseNumericTarget(attr: ExtractedAttribute): { op: string; target: number; unit?: string } | null {
  const normVal = normalizeVn(String(attr.value ?? '')).trim()
  const rangeMatch = normVal.match(/^(\d+(?:[.,]\d+)?)\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)\s*([a-z/2]+)?$/)
  if (rangeMatch) {
    return { op: 'range', target: (parseNum(rangeMatch[1]) + parseNum(rangeMatch[2])) / 2, unit: rangeMatch[3] }
  }
  const cmpMatch = normVal.match(/^(>=|<=|>|<|tren|duoi|hon|tu)?\s*(\d+(?:[.,]\d+)?)\s*([a-z/2]+)?$/)
  if (!cmpMatch) return null
  return { op: cmpMatch[1] || '=', target: parseNum(cmpMatch[2]), unit: cmpMatch[3] }
}

/**
 * Trả về matched + closeness (0..1) so với preferredValue (nếu có).
 * Nếu sản phẩm có cột thuộc tính số liên quan nhưng không thỏa điều kiện thì KHÔNG fallback sang so chuỗi.
 */
export function matchExtractedAttributeDetailed(
  extracted: ExtractedAttribute,
  productAttrs: ProductAttr[],
  productFullText: string,
): AttributeMatch {
  const targetName = normalizeVn(extracted.attributeName).replace(/[:]/g, '').trim()
  const rawVal = String(extracted.value ?? '').trim()
  const normVal = normalizeVn(rawVal)
  const miss: AttributeMatch = { matched: false, closeness: 0 }
  if (!normVal) return miss

  const closenessOf = (value: number) => {
    const pref = extracted.preferredValue
    if (typeof pref !== 'number' || !Number.isFinite(pref) || pref === 0) return 1
    return Math.max(0, 1 - Math.abs(value - pref) / Math.abs(pref))
  }

  const isRelatedAttrName = (attrNameNorm: string, target: string) => {
    if (!target) return true
    if (attrNameNorm === target || attrNameNorm.includes(target) || target.includes(attrNameNorm)) return true
    const aTokens = attrNameNorm.split(/\s+/).filter((t) => t.length >= 2)
    const tTokens = target.split(/\s+/).filter((t) => t.length >= 2)
    // Khớp theo cụm 2 từ liên tiếp (bigram) để tránh trùng từ tiền tố chung như "công" trong "Công suất" vs "Công nghệ"
    const aBigrams = new Set<string>()
    for (let i = 0; i < aTokens.length - 1; i++) aBigrams.add(`${aTokens[i]} ${aTokens[i + 1]}`)
    for (let i = 0; i < tTokens.length - 1; i++) {
      if (aBigrams.has(`${tTokens[i]} ${tTokens[i + 1]}`)) return true
    }
    // Hoặc khớp từ khóa kỹ thuật đặc thù duy nhất
    const specialKeywords = ['inverter', 'omni', 'cadr', 'hydrogen', 'rpm']
    return specialKeywords.some((kw) => attrNameNorm.includes(kw) && target.includes(kw))
  }

  const isNumericQuery = /^(>=|<=|>|<|tren|duoi|hon|tu)?\s*\d+(?:[.,]\d+)?(?:\s*(?:-|den|toi)\s*\d+(?:[.,]\d+)?)?\s*(?:[a-z/2]+)?$/.test(normVal)
    && normVal !== '1' && normVal !== '0'

  let hadRelatedStructured = false
  for (const pa of productAttrs) {
    const attrNameNorm = normalizeVn(pa.name).replace(/[:]/g, '').trim()
    if (!isRelatedAttrName(attrNameNorm, targetName)) continue

    if (pa.valueBoolean !== null && !isNumericQuery) {
      hadRelatedStructured = true
      const wantsTrue = ['co', 'true', '1', 'yes', 'inverter', 'tu dong'].includes(normVal)
        || /\b(co|inverter|tu dong|omni|ho tro)\b/.test(normVal)
      const wantsFalse = ['khong', 'false', '0', 'no'].includes(normVal)
      if (wantsTrue && pa.valueBoolean === true) return { matched: true, closeness: 1 }
      if (wantsFalse && pa.valueBoolean === false) return { matched: true, closeness: 1 }
    }

    if (pa.valueNumber !== null) {
      const rangeMatch = normVal.match(/^(\d+(?:[.,]\d+)?)\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)\s*([a-z/2]+)?/)
      const cmpMatch = normVal.match(/^(>=|<=|>|<|tren|duoi|hon|tu)?\s*(\d+(?:[.,]\d+)?)\s*([a-z/2]+)?/)
      if (rangeMatch || cmpMatch) hadRelatedStructured = true
      const v = pa.valueNumber
      if (rangeMatch) {
        const lo = convertValueUnit(parseNum(rangeMatch[1]), rangeMatch[3], pa.unit)
        const hi = convertValueUnit(parseNum(rangeMatch[2]), rangeMatch[3], pa.unit)
        if (v >= Math.min(lo, hi) && v <= Math.max(lo, hi)) return { matched: true, closeness: closenessOf(v) }
      } else if (cmpMatch) {
        const op = cmpMatch[1] || '='
        const num = convertValueUnit(parseNum(cmpMatch[2]), cmpMatch[3], pa.unit)
        let ok = false
        if (op === '>=' || op === 'tren' || op === 'tu') ok = v >= num
        else if (op === '>' || op === 'hon') ok = v > num
        else if (op === '<=' || op === 'duoi') ok = v <= num
        else if (op === '<') ok = v < num
        else ok = Math.abs(v - num) <= Math.max(0.5, num * 0.05)
        if (ok) return { matched: true, closeness: closenessOf(v) }
      }
    }

    if (pa.valueText) {
      const textNorm = normalizeVn(pa.valueText)
      if (textNorm.includes(normVal) || normVal.includes(textNorm)) return { matched: true, closeness: 1 }
      const tokens = normVal.split(/\s+/).filter((t) => t.length >= 2)
      if (tokens.length > 0 && tokens.every((t) => textNorm.includes(t))) return { matched: true, closeness: 1 }
    }
  }

  // Sản phẩm có dữ liệu cấu trúc cho thuộc tính này nhưng không thỏa → không đoán bằng chuỗi.
  if (hadRelatedStructured) return miss

  // Không fallback so chuỗi cho điều kiện so sánh số/khoảng (vd ">2000W", ">=10", "55-65")
  const isNumericComparisonOrRange = /^(>=|<=|>|<|tren|duoi|hon|tu)\s*\d/.test(normVal)
    || /^\d+(?:[.,]\d+)?\s*(?:-|den|toi)\s*\d+(?:[.,]\d+)?/.test(normVal)
  if (isNumericComparisonOrRange) return miss

  // Fallback khớp tên/mô tả sản phẩm hoặc giá trị text của thuộc tính khác (ví dụ "4K", "QLED", "55 inch", "bụi mịn")
  const attrsText = productAttrs.map((a) => normalizeVn(a.valueText ?? '')).filter(Boolean).join(' ')
  const combinedText = attrsText ? `${productFullText} ${attrsText}` : productFullText
  const cleanVal = normVal.replace(/^(>=|<=|>|<|tren|duoi|hon|tu)\s*/, '')
  if (cleanVal.length >= 2 && cleanVal !== 'co' && cleanVal !== 'khong') {
    return combinedText.includes(cleanVal) ? { matched: true, closeness: 1 } : miss
  }
  return miss
}

export function matchExtractedAttribute(
  extracted: ExtractedAttribute,
  productAttrs: ProductAttr[],
  productFullText: string,
): boolean {
  return matchExtractedAttributeDetailed(extracted, productAttrs, productFullText).matched
}

// ---------------------------------------------------------------------------
// Xếp hạng & hợp nhất (pure, không truy cập DB — dùng được trong selftest)
// ---------------------------------------------------------------------------

const KEYWORD_STOPWORDS = new Set([
  'cho', 'gia', 'dinh', 'nguoi', 'phu', 'hop', 'toi', 'can', 'mua', 'tim', 'loai', 'nao', 'co', 'va', 'la',
  'cua', 'mot', 'nhung', 'cac', 'duoi', 'tren', 'tu', 'den', 'tam', 'khoang', 'trieu', 'tr', 'cu', 'khong',
  'qua', 'nha', 'minh', 'san', 'pham', 'muon', 'tot', 'gi', 'voi', 'nen', 'hay', 'thi', 'dung', 'su', 'search',
  'thanh', 'vien', 'em', 'anh', 'chi', 'ban', 'giup', 'goi', 'y', 'tu van',
  'dang', 'giam', 'khuyen', 'mai', 'uu', 'dai', 'sale', 'con', 'hang', 'san', 'thiet', 'bi',
])

export function hasHardFilter(extracted: ExtractedQueryAttributes) {
  return Boolean(
    extracted.category
    || extracted.brand
    || extracted.minPrice !== null
    || extracted.maxPrice !== null
    || extracted.onSale
    || extracted.inStockOnly,
  )
}

export function passesHardFilter(
  row: Pick<HybridRow, 'categoryName' | 'brandName' | 'price' | 'finalPrice' | 'basePrice' | 'promotionId' | 'availableQuantity'>,
  extracted: ExtractedQueryAttributes,
) {
  if (extracted.category && !normalizeVn(row.categoryName).includes(normalizeVn(extracted.category))) return false
  if (extracted.brand && !normalizeVn(row.brandName).includes(normalizeVn(extracted.brand))) return false
  const price = row.finalPrice ?? row.price ?? row.basePrice
  if (extracted.minPrice !== null && price < extracted.minPrice) return false
  if (extracted.maxPrice !== null && price > extracted.maxPrice) return false
  if (extracted.onSale && !row.promotionId) return false
  if (extracted.inStockOnly && (row.availableQuantity ?? 0) <= 0) return false
  return true
}

export function buildQueryKeywords(query: string, extracted: ExtractedQueryAttributes) {
  const excluded = new Set<string>()
  const cat = extracted.category
    ? BUILTIN_CATEGORY_ALIASES.find((c) => normalizeVn(c.canonical) === normalizeVn(extracted.category!))
    : undefined
  for (const phrase of [extracted.category ?? '', ...(cat?.aliases ?? [])]) {
    for (const tok of normalizeVn(phrase).split(/\s+/)) excluded.add(tok)
  }
  const tokens = [
    ...extracted.detectedKeywords.flatMap((k) => normalizeVn(String(k)).split(/\s+/)),
    ...normalizeVn(query).split(/\s+/),
  ]
  return [...new Set(tokens)]
    .filter((w) => w.length >= 2 && !/^\d+([.,]\d+)?$/.test(w) && !KEYWORD_STOPWORDS.has(w) && !excluded.has(w))
}

export const RRF_K = 60

export function rankHybridCandidates(params: {
  query: string
  extracted: ExtractedQueryAttributes
  structuredRows: HybridRow[]
  vectorOnlyRows: HybridRow[]
  vectorCandidates: Array<{ productId: number; score: number }>
  attrsByProduct: Map<number, ProductAttr[]>
  limit: number
}): HybridSearchResult['products'] {
  const { query, extracted, structuredRows, vectorOnlyRows, vectorCandidates, attrsByProduct, limit } = params
  const hardFilter = hasHardFilter(extracted)
  const hardAttrs = extracted.attributes.filter(isHardConstraintAttribute)
  const softAttrs = extracted.attributes.filter((a) => !isHardConstraintAttribute(a))
  const queryKeywords = buildQueryKeywords(query, extracted)

  const vectorRank = new Map<number, number>()
  vectorCandidates.forEach((c, idx) => {
    if (!vectorRank.has(c.productId)) vectorRank.set(c.productId, idx + 1)
  })

  // 1. Lọc cứng thuộc tính kỹ thuật tường minh (hardAttrs) + tính điểm xếp hạng mềm (softAttrs + từ khóa).
  const scored: Array<{ row: HybridRow; score: number; tier: number; matched: string[] }> = []
  for (const row of structuredRows) {
    if (!passesHardFilter(row, extracted)) continue
    const fullText = normalizeVn(`${row.name} ${row.categoryName} ${row.brandName} ${row.description}`)
    const pAttrs = attrsByProduct.get(row.id) ?? []

    const matched: string[] = []
    let passesHardAttrs = true
    for (const extAttr of hardAttrs) {
      const m = matchExtractedAttributeDetailed(extAttr, pAttrs, fullText)
      if (!m.matched) {
        passesHardAttrs = false
        break
      }
      matched.push(`${extAttr.attributeName}: ${extAttr.value}`)
    }
    if (!passesHardAttrs) continue

    let attrScore = hardAttrs.length
    for (const extAttr of softAttrs) {
      const m = matchExtractedAttributeDetailed(extAttr, pAttrs, fullText)
      if (m.matched) {
        matched.push(`${extAttr.attributeName}: ${extAttr.value}`)
        attrScore += extAttr.preferredValue !== undefined ? 0.75 + 0.25 * m.closeness : 1
      }
    }
    const kwHits = queryKeywords.filter((kw) => fullText.includes(kw)).length

    // Không có bộ lọc cứng: chỉ giữ sản phẩm có bằng chứng (từ khóa/thuộc tính); phần còn lại để vector quyết định.
    if (!hardFilter && hardAttrs.length === 0 && kwHits === 0 && matched.length === 0) continue

    // tier = mức thỏa thông số kỹ thuật (0..1). RRF sắp xếp trong cùng tier.
    const tier = extracted.attributes.length > 0 ? Math.round((attrScore / extracted.attributes.length) * 100) / 100 : 0
    let score = tier * 4
    if (queryKeywords.length > 0) score += (kwHits / queryKeywords.length) * 2
    scored.push({ row, score, tier, matched })
  }
  scored.sort((a, b) => b.score - a.score)

  // 2. Dense rank: sản phẩm bằng điểm cấu trúc có cùng hạng → vector search quyết định thứ tự.
  const structuredRank = new Map<number, number>()
  let rank = 0
  let prevScore = Number.NaN
  for (const entry of scored) {
    if (!(Math.abs(entry.score - prevScore) < 1e-9)) {
      rank += 1
      prevScore = entry.score
    }
    structuredRank.set(entry.row.id, rank)
  }

  const toProduct = (row: HybridRow, finalScore: number, matchType: 'structured' | 'semantic' | 'hybrid', matched: string[]) => ({
    id: row.id,
    productId: row.id,
    name: row.name,
    slug: row.slug,
    basePrice: row.basePrice,
    price: row.price,
    originalPrice: row.originalPrice ?? row.price,
    finalPrice: row.finalPrice ?? row.price,
    promotionId: row.promotionId ?? null,
    promotionName: row.promotionName ?? null,
    categoryName: row.categoryName,
    brandName: row.brandName,
    imageUrl: row.imageUrl,
    availableQuantity: row.availableQuantity,
    matchType,
    score: Number(finalScore.toFixed(4)),
    matchedAttributes: matched,
  })

  // 3. Reciprocal Rank Fusion chuẩn: score = 1/(K + rank_sql) + 1/(K + rank_vector). Cùng một thang đo.
  const fused: Array<{ tier: number; finalScore: number; vRank: number; product: HybridSearchResult['products'][number] }> = []
  for (const entry of scored) {
    const sRank = structuredRank.get(entry.row.id)!
    const vRank = vectorRank.get(entry.row.id)
    const finalScore = 1 / (RRF_K + sRank) + (vRank ? 1 / (RRF_K + vRank) : 0)
    fused.push({ tier: entry.tier, finalScore, vRank: vRank ?? Number.POSITIVE_INFINITY, product: toProduct(entry.row, finalScore, vRank ? 'hybrid' : 'structured', entry.matched) })
  }

  // 4. Ứng viên chỉ đến từ vector (gồm cả sản phẩm SQL không có bằng chứng từ khóa/thuộc tính):
  //    vẫn phải thỏa bộ lọc cứng (category/brand/giá) VÀ toàn bộ thuộc tính ràng buộc cứng (hardAttrs).
  const seen = new Set(fused.map((f) => f.product.id))
  for (const row of [...structuredRows, ...vectorOnlyRows]) {
    if (seen.has(row.id)) continue
    const vRank = vectorRank.get(row.id)
    if (!vRank) continue
    if (!passesHardFilter(row, extracted)) continue
    const fullText = normalizeVn(`${row.name} ${row.categoryName} ${row.brandName} ${row.description}`)
    const pAttrs = attrsByProduct.get(row.id) ?? []
    const matched: string[] = []
    let passesHardAttrs = true
    for (const extAttr of hardAttrs) {
      const m = matchExtractedAttributeDetailed(extAttr, pAttrs, fullText)
      if (!m.matched) {
        passesHardAttrs = false
        break
      }
      matched.push(`${extAttr.attributeName}: ${extAttr.value}`)
    }
    if (!passesHardAttrs) continue
    const finalScore = 1 / (RRF_K + vRank)
    fused.push({ tier: 0, finalScore, vRank, product: toProduct(row, finalScore, 'semantic', matched) })
    seen.add(row.id)
  }

  return fused
    .sort((a, b) => (b.tier - a.tier) || (b.finalScore - a.finalScore) || (a.vRank - b.vRank) || (a.product.id - b.product.id))
    .slice(0, limit)
    .map((f) => f.product)
}

// ---------------------------------------------------------------------------
// Truy cập dữ liệu
// ---------------------------------------------------------------------------

function mapRow(row: any): HybridRow {
  const price = row.price !== null && row.price !== undefined ? Number(row.price) : null
  const finalPrice = row.finalPrice !== null && row.finalPrice !== undefined ? Number(row.finalPrice) : price
  return {
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ''),
    basePrice: Number(row.basePrice),
    price,
    originalPrice: row.originalPrice !== null && row.originalPrice !== undefined ? Number(row.originalPrice) : price,
    finalPrice,
    promotionId: row.promotionId !== null && row.promotionId !== undefined ? Number(row.promotionId) : null,
    promotionName: row.promotionName ? String(row.promotionName) : null,
    categoryName: String(row.categoryName),
    brandName: String(row.brandName),
    imageUrl: row.imageUrl ? String(row.imageUrl) : null,
    availableQuantity: Number(row.availableQuantity ?? 0),
  }
}

const PRODUCT_SELECT = `
  SELECT
    p.ProductId AS id,
    p.ProductName AS name,
    p.Slug AS slug,
    ISNULL(p.Description, N'') AS description,
    p.BasePrice AS basePrice,
    c.CategoryName AS categoryName,
    b.BrandName AS brandName,
    image.ImageUrl AS imageUrl,
    sku.Price AS price,
    sku.Price AS originalPrice,
    promotion.PromotionId AS promotionId,
    promotion.PromotionName AS promotionName,
    ${FINAL_PRICE_CASE_SQL} AS finalPrice,
    ISNULL(inventory.AvailableQuantity, 0) AS availableQuantity
  FROM dbo.Product p
  INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
  INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
  OUTER APPLY (
    SELECT TOP (1) pi.ImageUrl FROM dbo.ProductImage pi WHERE pi.ProductId = p.ProductId ORDER BY pi.IsPrimary DESC, pi.SortOrder
  ) image
  OUTER APPLY (
    SELECT TOP (1) ps.SkuId, ps.Price FROM dbo.ProductSku ps WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active' ORDER BY ps.Price, ps.SkuId
  ) sku
  ${ACTIVE_PROMOTION_OUTER_APPLY_SQL}
  OUTER APPLY (
    SELECT SUM(QuantityOnHand - QuantityReserved) AS AvailableQuantity
    FROM dbo.Inventory i
    INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId
    WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active'
  ) inventory
  WHERE p.Status = 'Active'`

function toSafeIdList(ids: number[]) {
  return [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))]
}

/** Chỉ tải thuộc tính của các sản phẩm ứng viên (không quét toàn bảng ProductAttributeValue). */
export async function loadAttributesForProducts(productIds: number[]) {
  const attrsByProduct = new Map<number, ProductAttr[]>()
  const ids = toSafeIdList(productIds)
  if (ids.length === 0) return attrsByProduct

  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT
      pav.ProductId AS productId,
      ca.AttributeName AS name,
      ca.Unit AS unit,
      pav.ValueText AS valueText,
      pav.ValueNumber AS valueNumber,
      pav.ValueBoolean AS valueBoolean
    FROM dbo.ProductAttributeValue pav
    INNER JOIN dbo.CategoryAttribute ca ON ca.AttributeId = pav.AttributeId
    WHERE pav.ProductId IN (${ids.join(',')})
  `)
  for (const row of result.recordset) {
    const pid = Number(row.productId)
    const list = attrsByProduct.get(pid) ?? []
    list.push({
      name: String(row.name),
      unit: row.unit ? String(row.unit).trim() : null,
      valueText: row.valueText !== null && row.valueText !== undefined ? String(row.valueText) : null,
      valueNumber: row.valueNumber !== null && row.valueNumber !== undefined ? Number(row.valueNumber) : null,
      valueBoolean: row.valueBoolean !== null && row.valueBoolean !== undefined ? Boolean(row.valueBoolean) : null,
    })
    attrsByProduct.set(pid, list)
  }
  return attrsByProduct
}

export type HybridSearchOptions = {
  /** 'auto' = LLM nếu có GEMINI_API_KEY, ngược lại rule-based. 'rule' = luôn rule-based (selftest/offline). */
  parser?: 'auto' | 'rule'
  /** Tích hợp gợi ý sản phẩm tương đồng từ Hệ thống Khuyến nghị (mặc định true). */
  includeRecommendations?: boolean
  /** Số sản phẩm khuyến nghị tương đồng tối đa (mặc định 6). */
  recommendationLimit?: number
}

export async function hybridProductSearch(query: string, limit = 12, options: HybridSearchOptions = {}): Promise<HybridSearchResult> {
  const dynamicMeta = await loadDynamicCatalogMeta()
  const parse = options.parser === 'rule'
    ? Promise.resolve(ruleBasedFallbackParse(query, dynamicMeta))
    : parseNaturalLanguageQuery(query, dynamicMeta)

  // 1. Phân tích truy vấn (LLM + danh mục động từ DB) và truy hồi vector (Qdrant có ngưỡng cắt) chạy song song.
  const vectorSearch = findCatalogCandidates(query, Math.max(limit * 2, 20))
    .then((candidates) => candidates.map((c) => ({ productId: c.productId, score: c.score })))
    .catch((err) => {
      console.warn('Vector search not ready or failed:', err instanceof Error ? err.message : String(err))
      return [] as Array<{ productId: number; score: number }>
    })
  const [extracted, vectorCandidates] = await Promise.all([parse, vectorSearch])

  const pool = await getPool()

  // 2. SQL lọc cứng theo danh mục, thương hiệu, giá sau khuyến mãi, trạng thái giảm giá và tồn kho.
  const structuredResult = await pool.request()
    .input('category', sql.NVarChar(150), extracted.category ? `%${extracted.category}%` : null)
    .input('brand', sql.NVarChar(150), extracted.brand ? `%${extracted.brand}%` : null)
    .input('minPrice', sql.Decimal(18, 2), extracted.minPrice)
    .input('maxPrice', sql.Decimal(18, 2), extracted.maxPrice)
    .input('onSale', sql.Bit, extracted.onSale ? 1 : 0)
    .input('inStockOnly', sql.Bit, extracted.inStockOnly ? 1 : 0)
    .query(`${PRODUCT_SELECT}
        AND (@category IS NULL OR c.CategoryName LIKE @category)
        AND (@brand IS NULL OR b.BrandName LIKE @brand)
        AND (@onSale = 0 OR promotion.PromotionId IS NOT NULL)
        AND (@inStockOnly = 0 OR ISNULL(inventory.AvailableQuantity, 0) > 0)
        AND (@minPrice IS NULL OR ISNULL(${FINAL_PRICE_CASE_SQL}, p.BasePrice) >= @minPrice)
        AND (@maxPrice IS NULL OR ISNULL(${FINAL_PRICE_CASE_SQL}, p.BasePrice) <= @maxPrice)
    `)
  const structuredRows = structuredResult.recordset.map(mapRow)

  // 3. Ứng viên chỉ có từ vector. Khi đã có bộ lọc cứng, mọi sản phẩm hợp lệ đều đã nằm trong structuredRows,
  //    nên không cần (và không được) kéo thêm sản phẩm ngoài bộ lọc.
  let vectorOnlyRows: HybridRow[] = []
  if (!hasHardFilter(extracted)) {
    const structuredIds = new Set(structuredRows.map((r) => r.id))
    const missingIds = toSafeIdList(vectorCandidates.map((c) => c.productId).filter((id) => !structuredIds.has(id)))
    if (missingIds.length > 0) {
      const extraRes = await pool.request().query(`${PRODUCT_SELECT} AND p.ProductId IN (${missingIds.join(',')})`)
      vectorOnlyRows = extraRes.recordset.map(mapRow)
    }
  }

  // 4. Thuộc tính kỹ thuật: chỉ khi truy vấn có thuộc tính và chỉ cho các sản phẩm ứng viên.
  const attrsByProduct = extracted.attributes.length > 0
    ? await loadAttributesForProducts([...structuredRows, ...vectorOnlyRows].map((r) => r.id))
    : new Map<number, ProductAttr[]>()

  const products = rankHybridCandidates({
    query,
    extracted,
    structuredRows,
    vectorOnlyRows,
    vectorCandidates,
    attrsByProduct,
    limit,
  })

  // 5. Tích hợp Hệ thống Khuyến nghị (Similar / Alternative Products):
  //    Gợi ý sản phẩm tương đồng CÙNG DANH MỤC (khi câu hỏi nhắm tới 1 danh mục cụ thể hoặc kết quả đều thuộc 1 danh mục).
  //    Khi danh mục chỉ có đúng 1 sản phẩm, KHÔNG kéo sản phẩm từ danh mục khác sang để lấp đầy.
  const recommendedProducts: HybridRecommendedProduct[] = []
  if (options.includeRecommendations !== false) {
    const recLimit = Math.max(1, Math.min(12, options.recommendationLimit ?? 6))
    const seenIds = new Set<number>(products.map((p) => p.id))

    const matchedCategorySet = new Set(products.map((p) => normalizeVn(p.categoryName)))
    const allowedCategories = new Set<string>(
      extracted.category
        ? [normalizeVn(extracted.category)]
        : matchedCategorySet.size === 1
          ? [...matchedCategorySet]
          : [],
    )
    const sameCategory = (name: string) => allowedCategories.size === 0
      || [...allowedCategories].some((c) => normalizeVn(name).includes(c) || c.includes(normalizeVn(name)))

    // 5a. Dựa trên Top sản phẩm khớp để gọi Content-based Similar Products trên Qdrant (đã siết cùng danh mục)
    const seedIds = products.slice(0, 2).map((p) => p.id)
    for (const seedId of seedIds) {
      if (recommendedProducts.length >= recLimit) break
      try {
        const similars = await getSimilarProducts(seedId, recLimit * 2)
        const prioritizedSimilars = [
          ...similars.filter((item) => item.availableQuantity > 0),
          ...similars.filter((item) => item.availableQuantity <= 0),
        ]
        for (const item of prioritizedSimilars) {
          if (recommendedProducts.length >= recLimit) break
          if (seenIds.has(item.id)) continue
          if (!sameCategory(item.categoryName)) continue
          seenIds.add(item.id)
          recommendedProducts.push({
            id: item.id,
            productId: item.productId,
            name: item.name,
            slug: item.slug,
            basePrice: item.basePrice,
            price: item.price,
            originalPrice: item.originalPrice ?? item.price,
            finalPrice: item.finalPrice ?? item.price,
            promotionName: item.promotionName ?? null,
            categoryName: item.categoryName,
            brandName: item.brandName,
            imageUrl: item.imageUrl,
            availableQuantity: item.availableQuantity,
            similarityScore: item.similarityScore,
            recommendationReason: item.recommendationReason ?? 'Sản phẩm tương đồng về thông số & công năng',
          })
        }
      } catch (err) {
        console.warn('Hybrid similar recommendation warning:', err instanceof Error ? err.message : String(err))
      }
    }

    // 5b. Nếu còn chỗ và truy vấn CÓ bộ lọc có thể nới lỏng (danh mục/hãng/giá/sale/thuộc tính)
    //     -> nới lỏng hãng, giá ±25% & thông số kỹ thuật NHƯNG giữ cùng danh mục (Zero-Result Recovery)
    const hardAttrs = extracted.attributes.filter(isHardConstraintAttribute)
    const hasRelaxableFilter = Boolean(
      extracted.category
      || extracted.brand
      || extracted.minPrice !== null
      || extracted.maxPrice !== null
      || extracted.onSale
      || hardAttrs.length > 0,
    )
    if (recommendedProducts.length < recLimit && hasRelaxableFilter) {
      const relaxedMin = extracted.minPrice !== null ? Math.floor(extracted.minPrice * 0.75) : null
      const relaxedMax = extracted.maxPrice !== null ? Math.ceil(extracted.maxPrice * 1.25) : null
      const vectorScoreMap = new Map(vectorCandidates.map((c) => [c.productId, c.score]))

      const sqlCategory = extracted.category ?? (matchedCategorySet.size === 1 ? products[0].categoryName : null)
      const relaxedRes = await pool.request()
        .input('category', sql.NVarChar(150), sqlCategory ? `%${sqlCategory}%` : null)
        .input('minPrice', sql.Decimal(18, 2), relaxedMin)
        .input('maxPrice', sql.Decimal(18, 2), relaxedMax)
        .input('onSale', sql.Bit, extracted.onSale && products.length > 0 ? 1 : 0)
        .query(`${PRODUCT_SELECT}
          AND (@category IS NULL OR c.CategoryName LIKE @category)
          AND (@onSale = 0 OR promotion.PromotionId IS NOT NULL)
          AND (@minPrice IS NULL OR ISNULL(${FINAL_PRICE_CASE_SQL}, p.BasePrice) >= @minPrice)
          AND (@maxPrice IS NULL OR ISNULL(${FINAL_PRICE_CASE_SQL}, p.BasePrice) <= @maxPrice)
        `)

      const relaxedCandidates = relaxedRes.recordset
        .map(mapRow)
        .filter((row) => !seenIds.has(row.id) && sameCategory(row.categoryName))
        .filter((row) => allowedCategories.size > 0 || vectorScoreMap.has(row.id) || (extracted.onSale && Boolean(row.promotionId)))

      // Tải thuộc tính cho các mẫu gợi ý thay thế nếu truy vấn có ràng buộc thuộc tính cứng để xếp mẫu gần tiêu chí nhất lên đầu
      const missingAttrIds = hardAttrs.length > 0
        ? relaxedCandidates.map((r) => r.id).filter((id) => !attrsByProduct.has(id))
        : []
      if (missingAttrIds.length > 0) {
        const extraAttrs = await loadAttributesForProducts(missingAttrIds)
        for (const [pid, list] of extraAttrs.entries()) attrsByProduct.set(pid, list)
      }

      const numericHardTargets = hardAttrs
        .map((a) => ({ attr: a, parsed: parseNumericTarget(a) }))
        .filter((x): x is { attr: ExtractedAttribute; parsed: { op: string; target: number; unit?: string } } => x.parsed !== null)

      const proximityInfo = (row: HybridRow) => {
        const pAttrs = attrsByProduct.get(row.id) ?? []
        const fullText = normalizeVn(`${row.name} ${row.categoryName} ${row.brandName} ${row.description}`)
        let matchedCount = 0
        for (const extAttr of hardAttrs) {
          if (matchExtractedAttributeDetailed(extAttr, pAttrs, fullText).matched) matchedCount += 1
        }
        let minRelDist = Number.POSITIVE_INFINITY
        let nearestLabel: string | null = null
        for (const { attr, parsed } of numericHardTargets) {
          const targetName = normalizeVn(attr.attributeName).replace(/[:]/g, '').trim()
          const matchedPa = pAttrs.find((pa) => {
            if (pa.valueNumber === null) return false
            const paNorm = normalizeVn(pa.name).replace(/[:]/g, '').trim()
            return paNorm.includes(targetName) || targetName.includes(paNorm)
          })
          if (matchedPa && matchedPa.valueNumber !== null) {
            const targetInDbUnit = convertValueUnit(parsed.target, parsed.unit, matchedPa.unit)
            const dist = Math.abs(matchedPa.valueNumber - targetInDbUnit) / Math.max(1, Math.abs(targetInDbUnit))
            if (dist < minRelDist) {
              minRelDist = dist
              const cleanName = matchedPa.name.replace(/[:\s]+$/, '')
              nearestLabel = `${cleanName}: ${matchedPa.valueNumber}${matchedPa.unit ? ` ${matchedPa.unit}` : ''}`
            }
          }
        }
        return { matchedCount, minRelDist, nearestLabel }
      }

      const relaxedScored = relaxedCandidates
        .map((row) => ({ row, ...proximityInfo(row) }))
        .sort((a, b) =>
          (Number(b.row.availableQuantity > 0) - Number(a.row.availableQuantity > 0))
          || (b.matchedCount - a.matchedCount)
          || (a.minRelDist - b.minRelDist)
          || ((vectorScoreMap.get(b.row.id) ?? 0) - (vectorScoreMap.get(a.row.id) ?? 0)),
        )

      for (const { row, nearestLabel } of relaxedScored) {
        if (recommendedProducts.length >= recLimit) break
        seenIds.add(row.id)
        const vScore = vectorScoreMap.get(row.id)
        const reason = products.length === 0 && nearestLabel
          ? `Gợi ý cùng danh mục gần tiêu chí nhất (${nearestLabel})`
          : extracted.brand || extracted.maxPrice || extracted.minPrice
            ? 'Gợi ý thay thế cùng danh mục (mở rộng hãng / phân khúc giá ±25%)'
            : extracted.onSale && row.promotionId
              ? `Đang áp dụng ưu đãi: ${row.promotionName ?? 'Khuyến mãi'}`
              : products.length === 0 && hardAttrs.length > 0
                ? 'Gợi ý thay thế cùng danh mục (nới lỏng tiêu chí kỹ thuật)'
                : 'Gợi ý tương đồng theo ngữ nghĩa Vector'
        recommendedProducts.push({
          id: row.id,
          productId: row.id,
          name: row.name,
          slug: row.slug,
          basePrice: row.basePrice,
          price: row.price,
          originalPrice: row.originalPrice ?? row.price,
          finalPrice: row.finalPrice ?? row.price,
          promotionName: row.promotionName ?? null,
          categoryName: row.categoryName,
          brandName: row.brandName,
          imageUrl: row.imageUrl,
          availableQuantity: row.availableQuantity,
          similarityScore: vScore !== undefined ? Number(vScore.toFixed(4)) : undefined,
          recommendationReason: reason,
        })
      }

      // 5c. Nếu vẫn còn chỗ và có vector candidates điểm cao nằm trong cùng danh mục
      const vectorIds = toSafeIdList(
        vectorCandidates
          .filter((c) => c.score >= 0.52 && !seenIds.has(c.productId))
          .map((c) => c.productId),
      )
      if (recommendedProducts.length < recLimit && vectorIds.length > 0) {
        const remainingIds = vectorIds.slice(0, recLimit - recommendedProducts.length)
        const extraVecRes = await pool.request().query(`${PRODUCT_SELECT} AND p.ProductId IN (${remainingIds.join(',')})`)
        const extraVecRows = extraVecRes.recordset
          .map(mapRow)
          .sort((a, b) => Number(b.availableQuantity > 0) - Number(a.availableQuantity > 0))
        for (const row of extraVecRows) {
          if (recommendedProducts.length >= recLimit) break
          if (seenIds.has(row.id)) continue
          if (!sameCategory(row.categoryName)) continue
          seenIds.add(row.id)
          const vScore = vectorScoreMap.get(row.id)
          recommendedProducts.push({
            id: row.id,
            productId: row.id,
            name: row.name,
            slug: row.slug,
            basePrice: row.basePrice,
            price: row.price,
            originalPrice: row.originalPrice ?? row.price,
            finalPrice: row.finalPrice ?? row.price,
            promotionName: row.promotionName ?? null,
            categoryName: row.categoryName,
            brandName: row.brandName,
            imageUrl: row.imageUrl,
            availableQuantity: row.availableQuantity,
            similarityScore: vScore !== undefined ? Number(vScore.toFixed(4)) : undefined,
            recommendationReason: 'Gợi ý tương đồng theo ngữ nghĩa tìm kiếm',
          })
        }
      }
    }

    // Ưu tiên chỉ giữ các gợi ý ĐANG CÒN HÀNG nếu có sẵn; nếu không còn mẫu nào còn hàng mới hiển thị mẫu hết hàng
    const inStockRecs = recommendedProducts.filter((item) => item.availableQuantity > 0)
    if (inStockRecs.length > 0) {
      recommendedProducts.splice(0, recommendedProducts.length, ...inStockRecs)
    }
  }

  return {
    extracted,
    products,
    recommendedProducts,
  }
}
