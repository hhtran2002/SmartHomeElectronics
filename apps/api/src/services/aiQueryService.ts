import { GoogleGenAI } from '@google/genai'
import { getPool, sql } from '../config/database.js'
import { runWithChatModelFallback } from './geminiResilience.js'
import { findCatalogCandidates } from './ragIndexService.js'
import { getSimilarProducts } from './recommendationService.js'

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')
  return new GoogleGenAI({ apiKey })
}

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
  finalPrice: number | null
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
    finalPrice: number | null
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
}

export function normalizeVn(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim()
}

export function ruleBasedFallbackParse(query: string): ExtractedQueryAttributes {
  const norm = normalizeVn(query)

  const categoryRules: Array<[RegExp, string]> = [
    [/\b(tivi|tv|smart tv)\b/, 'Tivi'],
    [/\bmay giat\b/, 'Máy giặt'],
    [/\btu lanh\b/, 'Tủ lạnh'],
    [/\brobot hut bui\b/, 'Robot hút bụi'],
    [/\bmay loc khong khi\b/, 'Máy lọc không khí'],
    [/\bnoi chien khong dau|lo chien\b/, 'Nồi chiên không dầu'],
    [/\bnoi com\b/, 'nồi cơm điện'],
    [/\bmay say\b/, 'Máy sấy quần áo'],
    [/\bquat\b/, 'Quạt'],
  ]
  const category = categoryRules.find(([re]) => re.test(norm))?.[1] ?? null

  const brandNames = [
    'Samsung', 'LG', 'Sony', 'TCL', 'Toshiba', 'Panasonic', 'Aqua',
    'Xiaomi', 'Dreame', 'Ecovacs', 'Philips', 'Sharp', 'Electrolux',
    'Hitachi', 'Haier', 'Senko', 'Lifan', 'Asia', 'Kangaroo',
    'Nagakawa', 'Tefal', 'Sunhouse', 'BlueStone',
  ]
  const brand = brandNames.find((b) => new RegExp(`\\b${b.toLowerCase()}\\b`).test(norm)) ?? null

  let minPrice: number | null = null
  let maxPrice: number | null = null
  const rangeMatch = norm.match(/(?:tu|tam)?\s*(\d+(?:[.,]\d+)?)\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)/)
  if (rangeMatch) {
    minPrice = Number(rangeMatch[1].replace(',', '.')) * 1_000_000
    maxPrice = Number(rangeMatch[2].replace(',', '.')) * 1_000_000
  } else {
    const underMatch = norm.match(/(?:duoi|<=|toi da|khong qua)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)/)
    if (underMatch) maxPrice = Number(underMatch[1].replace(',', '.')) * 1_000_000
    const overMatch = norm.match(/(?:tren|>=|tu)\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu)/)
    if (overMatch) minPrice = Number(overMatch[1].replace(',', '.')) * 1_000_000
  }

  const attributes: ExtractedAttribute[] = []
  const inchMatch = norm.match(/(\d{2,3})\s*inch/)
  if (inchMatch) attributes.push({ attributeName: 'Kích thước màn hình', value: inchMatch[1] })
  const kgMatch = norm.match(/(?:tren\s*)?(\d+(?:[.,]\d+)?)\s*kg/)
  if (kgMatch) attributes.push({ attributeName: 'Khối lượng giặt', value: norm.includes('tren') ? `>=${kgMatch[1]}` : kgMatch[1] })
  const literMatch = norm.match(/(?:tren\s*)?(\d+(?:[.,]\d+)?)\s*(?:l|lit)\b/)
  if (literMatch) attributes.push({ attributeName: 'Dung tích', value: norm.includes('tren') ? `>=${literMatch[1]}` : literMatch[1] })
  if (/\binverter\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ Inverter', value: 'Có' })
  if (/\bqled\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ màn hình', value: 'QLED' })
  if (/\b4k\b/.test(norm)) attributes.push({ attributeName: 'Độ phân giải', value: '4K' })
  if (/\b4 canh|multi door\b/.test(norm)) attributes.push({ attributeName: 'Kiểu tủ', value: '4 cánh' })
  if (/\bcua tren|long dung\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trên' })
  if (/\bcua truoc|long ngang\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trước' })
  if (/\bgiat gie|tram sac|omni\b/.test(norm)) attributes.push({ attributeName: 'Trạm sạc OMNI tự động', value: 'Có' })
  const yearMatch = norm.match(/(?:doi|nam|model)\s*(202[0-9])\b/) ?? norm.match(/\b(202[3-6])\b/)
  if (yearMatch) attributes.push({ attributeName: 'Năm ra mắt', value: yearMatch[1] })

  return normalizeExtractedQuery({
    category,
    brand,
    minPrice,
    maxPrice,
    attributes,
    semanticIntent: query,
    detectedKeywords: norm.split(/\s+/).filter((w) => w.length >= 2).slice(0, 8),
  }, query)
}

// ---------------------------------------------------------------------------
// Chuẩn hóa kết quả phân tích (dùng chung cho LLM và rule-based)
// ---------------------------------------------------------------------------

const CANONICAL_CATEGORIES: Array<{ name: string; aliases: string[] }> = [
  { name: 'Tivi', aliases: ['tivi', 'tv', 'smart tv', 'ti vi', 'television'] },
  { name: 'Máy giặt', aliases: ['may giat'] },
  { name: 'Tủ lạnh', aliases: ['tu lanh'] },
  { name: 'Robot hút bụi', aliases: ['robot hut bui', 'robot'] },
  { name: 'Máy lọc không khí', aliases: ['may loc khong khi', 'may loc'] },
  { name: 'Nồi chiên không dầu', aliases: ['noi chien khong dau', 'noi chien', 'lo chien'] },
  { name: 'nồi cơm điện', aliases: ['noi com dien', 'noi com'] },
  { name: 'Máy sấy quần áo', aliases: ['may say quan ao', 'may say'] },
  { name: 'Quạt', aliases: ['quat', 'quat dien'] },
]

function canonicalCategory(category: string | null): string | null {
  if (!category) return null
  const norm = normalizeVn(category)
  if (!norm) return null
  const exact = CANONICAL_CATEGORIES.find((c) => normalizeVn(c.name) === norm || c.aliases.includes(norm))
  if (exact) return exact.name
  const partial = CANONICAL_CATEGORIES.find((c) => c.aliases.some((a) => norm.includes(a)))
  return partial?.name ?? category.trim()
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
export function normalizeExtractedQuery(extracted: ExtractedQueryAttributes, query: string): ExtractedQueryAttributes {
  const category = canonicalCategory(extracted.category)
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

  return {
    category,
    brand: extracted.brand ? String(extracted.brand).trim() || null : null,
    minPrice: typeof extracted.minPrice === 'number' && Number.isFinite(extracted.minPrice) ? extracted.minPrice : null,
    maxPrice: typeof extracted.maxPrice === 'number' && Number.isFinite(extracted.maxPrice) ? extracted.maxPrice : null,
    attributes,
    semanticIntent: String(extracted.semanticIntent || query),
    detectedKeywords: Array.isArray(extracted.detectedKeywords) ? extracted.detectedKeywords.map(String) : [],
  }
}

export async function parseNaturalLanguageQuery(query: string): Promise<ExtractedQueryAttributes> {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) return ruleBasedFallbackParse(query)

  const gemini = getGeminiClient()
  const systemPrompt = `Bạn là chuyên gia phân tích truy vấn mua sắm điện máy gia dụng thông minh (Smart Home Electronics).
Nhiệm vụ của bạn là phân tích câu hỏi tự nhiên của khách hàng và trích xuất các thuộc tính có cấu trúc (category, brand, khoảng giá VND, và các thông số kỹ thuật).

Các danh mục sản phẩm chính xác trong cửa hàng:
- Máy giặt, Tủ lạnh, Tivi, Robot hút bụi, Máy lọc không khí, Nồi chiên không dầu, Quạt, nồi cơm điện, Máy sấy quần áo.

Các thương hiệu tiêu biểu:
- Samsung, LG, Sony, TCL, Toshiba, Panasonic, Aqua, Xiaomi, Dreame, Ecovacs, Philips, Sharp, Electrolux, Hitachi, Haier, Senko, Tefal, Sunhouse, Kangaroo, BlueStone.

Quy đổi giá nếu khách nói:
- "10 triệu" -> 10000000
- "tầm 5 đến 8 củ/triệu" -> minPrice: 5000000, maxPrice: 8000000
- "dưới 15tr" -> maxPrice: 15000000

Tên thuộc tính kỹ thuật dùng trong cửa hàng (attributeName phải dùng đúng tên này):
- Tivi: Kích thước màn hình (inch), Độ phân giải, Công nghệ màn hình, Tần số quét
- Tủ lạnh: Dung tích tổng (lít), Kiểu tủ, Công nghệ Inverter
- Máy giặt: Khối lượng giặt (kg), Loại máy giặt, Công nghệ Inverter
- Máy sấy quần áo: Khối lượng sấy (kg)
- nồi cơm điện / Nồi chiên không dầu: Dung tích (lít)
- Máy lọc không khí: Diện tích sử dụng (m2)
- Chung cho mọi danh mục: Năm ra mắt (ví dụ khách nói "đời 2024", "mẫu 2025", "đời mới từ 2024" -> attributeName: "Năm ra mắt", value: "2024" hoặc ">=2024")

Nếu khách mô tả NHU CẦU thay vì thông số (vd. "gia đình 5 người", "phòng 30m2"), hãy quy đổi thành thông số kỹ thuật ở trên.
KHÔNG tạo thuộc tính chung chung như "phù hợp gia đình" hay "số người".

Với thuộc tính số có điều kiện lớn hơn/nhỏ hơn, trả value dạng ">=10" hoặc "<=50" hoặc giá trị số cụ thể như "55", "4K", "QLED", "Có".
Chỉ trả về JSON đúng cấu trúc yêu cầu.`

  try {
    const response = await runWithChatModelFallback((model) => gemini.models.generateContent({
      model,
      contents: `Phân tích câu truy vấn sau: "${query}"`,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
        responseJsonSchema: {
          type: 'object',
          required: ['category', 'brand', 'minPrice', 'maxPrice', 'attributes', 'semanticIntent', 'detectedKeywords'],
          properties: {
            category: { type: 'string', nullable: true },
            brand: { type: 'string', nullable: true },
            minPrice: { type: 'number', nullable: true },
            maxPrice: { type: 'number', nullable: true },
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
    return normalizeExtractedQuery({
      category: parsed.category || null,
      brand: parsed.brand || null,
      minPrice: typeof parsed.minPrice === 'number' ? parsed.minPrice : null,
      maxPrice: typeof parsed.maxPrice === 'number' ? parsed.maxPrice : null,
      attributes: Array.isArray(parsed.attributes) ? parsed.attributes : [],
      semanticIntent: String(parsed.semanticIntent || query),
      detectedKeywords: Array.isArray(parsed.detectedKeywords) ? parsed.detectedKeywords : [],
    }, query)
  } catch (err) {
    console.warn('Fallback rule-based query parsing:', err instanceof Error ? err.message : String(err))
    return ruleBasedFallbackParse(query)
  }
}

// ---------------------------------------------------------------------------
// So khớp thuộc tính
// ---------------------------------------------------------------------------

export type AttributeMatch = { matched: boolean; closeness: number }

function parseNum(raw: string) {
  return Number(raw.replace(',', '.'))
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

  let hadRelatedStructured = false
  for (const pa of productAttrs) {
    const attrNameNorm = normalizeVn(pa.name).replace(/[:]/g, '').trim()
    const nameRelated = !targetName
      || attrNameNorm.includes(targetName)
      || targetName.includes(attrNameNorm)
      || targetName.split(/\s+/).some((tok) => tok.length >= 3 && attrNameNorm.includes(tok))

    if (!nameRelated) continue

    if (pa.valueBoolean !== null) {
      hadRelatedStructured = true
      const wantsTrue = ['co', 'true', '1', 'yes', 'inverter', 'tu dong'].some((t) => normVal.includes(t))
      const wantsFalse = ['khong', 'false', '0', 'no'].includes(normVal)
      if (wantsTrue && pa.valueBoolean === true) return { matched: true, closeness: 1 }
      if (wantsFalse && pa.valueBoolean === false) return { matched: true, closeness: 1 }
    }

    if (pa.valueNumber !== null) {
      const rangeMatch = normVal.match(/^(\d+(?:[.,]\d+)?)\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)/)
      const cmpMatch = normVal.match(/^(>=|<=|>|<|tren|duoi)?\s*(\d+(?:[.,]\d+)?)/)
      if (rangeMatch || cmpMatch) hadRelatedStructured = true
      const v = pa.valueNumber
      if (rangeMatch) {
        const lo = parseNum(rangeMatch[1])
        const hi = parseNum(rangeMatch[2])
        if (v >= Math.min(lo, hi) && v <= Math.max(lo, hi)) return { matched: true, closeness: closenessOf(v) }
      } else if (cmpMatch) {
        const op = cmpMatch[1] || '='
        const num = parseNum(cmpMatch[2])
        let ok = false
        if (op === '>=' || op === 'tren') ok = v >= num
        else if (op === '>') ok = v > num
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

  // Fallback khớp tên/mô tả sản phẩm (ví dụ "4K", "QLED", "55 inch")
  const cleanVal = normVal.replace(/^(>=|<=|>|<|tren|duoi)\s*/, '')
  if (cleanVal.length >= 2 && cleanVal !== 'co' && cleanVal !== 'khong') {
    return productFullText.includes(cleanVal) ? { matched: true, closeness: 1 } : miss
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
])

export function hasHardFilter(extracted: ExtractedQueryAttributes) {
  return Boolean(extracted.category || extracted.brand || extracted.minPrice !== null || extracted.maxPrice !== null)
}

export function passesHardFilter(row: Pick<HybridRow, 'categoryName' | 'brandName' | 'price' | 'basePrice'>, extracted: ExtractedQueryAttributes) {
  if (extracted.category && !normalizeVn(row.categoryName).includes(normalizeVn(extracted.category))) return false
  if (extracted.brand && !normalizeVn(row.brandName).includes(normalizeVn(extracted.brand))) return false
  const price = row.price ?? row.basePrice
  if (extracted.minPrice !== null && price < extracted.minPrice) return false
  if (extracted.maxPrice !== null && price > extracted.maxPrice) return false
  return true
}

export function buildQueryKeywords(query: string, extracted: ExtractedQueryAttributes) {
  const excluded = new Set<string>()
  const cat = extracted.category ? CANONICAL_CATEGORIES.find((c) => c.name === extracted.category) : undefined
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
  const queryKeywords = buildQueryKeywords(query, extracted)

  const vectorRank = new Map<number, number>()
  vectorCandidates.forEach((c, idx) => {
    if (!vectorRank.has(c.productId)) vectorRank.set(c.productId, idx + 1)
  })

  // 1. Điểm cấu trúc: thuộc tính kỹ thuật (có độ gần với giá trị ưu tiên) + từ khóa.
  const scored: Array<{ row: HybridRow; score: number; tier: number; matched: string[] }> = []
  for (const row of structuredRows) {
    if (!passesHardFilter(row, extracted)) continue
    const fullText = normalizeVn(`${row.name} ${row.categoryName} ${row.brandName} ${row.description}`)
    const pAttrs = attrsByProduct.get(row.id) ?? []

    const matched: string[] = []
    let attrScore = 0
    for (const extAttr of extracted.attributes) {
      const m = matchExtractedAttributeDetailed(extAttr, pAttrs, fullText)
      if (m.matched) {
        matched.push(`${extAttr.attributeName}: ${extAttr.value}`)
        attrScore += extAttr.preferredValue !== undefined ? 0.75 + 0.25 * m.closeness : 1
      }
    }
    const kwHits = queryKeywords.filter((kw) => fullText.includes(kw)).length

    // Không có bộ lọc cứng: chỉ giữ sản phẩm có bằng chứng (từ khóa/thuộc tính); phần còn lại để vector quyết định.
    if (!hardFilter && kwHits === 0 && matched.length === 0) continue

    // tier = mức thỏa thông số kỹ thuật khách yêu cầu (0..1). Đây là ràng buộc tường minh nên được ưu tiên
    // tuyệt đối; RRF chỉ sắp xếp trong cùng tier (tránh vector "ngữ nghĩa gần" đè lên thông số sai).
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
    finalPrice: row.price,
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
  //    vẫn phải thỏa bộ lọc cứng (category/brand/giá).
  const seen = new Set(fused.map((f) => f.product.id))
  for (const row of [...structuredRows, ...vectorOnlyRows]) {
    if (seen.has(row.id)) continue
    const vRank = vectorRank.get(row.id)
    if (!vRank) continue
    if (!passesHardFilter(row, extracted)) continue
    const finalScore = 1 / (RRF_K + vRank)
    fused.push({ tier: 0, finalScore, vRank, product: toProduct(row, finalScore, 'semantic', []) })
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
  return {
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ''),
    basePrice: Number(row.basePrice),
    price: row.price !== null && row.price !== undefined ? Number(row.price) : null,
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
    ISNULL(inventory.AvailableQuantity, 0) AS availableQuantity
  FROM dbo.Product p
  INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
  INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
  OUTER APPLY (
    SELECT TOP (1) pi.ImageUrl FROM dbo.ProductImage pi WHERE pi.ProductId = p.ProductId ORDER BY pi.IsPrimary DESC, pi.SortOrder
  ) image
  OUTER APPLY (
    SELECT TOP (1) ps.Price FROM dbo.ProductSku ps WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active' ORDER BY ps.Price
  ) sku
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
  const parse = options.parser === 'rule'
    ? Promise.resolve(ruleBasedFallbackParse(query))
    : parseNaturalLanguageQuery(query)

  // 1. Phân tích truy vấn (LLM) và truy hồi vector (Qdrant) chạy song song.
  const vectorSearch = findCatalogCandidates(query, Math.max(limit * 2, 20))
    .then((candidates) => candidates.map((c) => ({ productId: c.productId, score: c.score })))
    .catch((err) => {
      console.warn('Vector search not ready or failed:', err instanceof Error ? err.message : String(err))
      return [] as Array<{ productId: number; score: number }>
    })
  const [extracted, vectorCandidates] = await Promise.all([parse, vectorSearch])

  const pool = await getPool()

  // 2. SQL lọc cứng theo danh mục, thương hiệu, giá.
  const structuredResult = await pool.request()
    .input('category', sql.NVarChar(150), extracted.category ? `%${extracted.category}%` : null)
    .input('brand', sql.NVarChar(150), extracted.brand ? `%${extracted.brand}%` : null)
    .input('minPrice', sql.Decimal(18, 2), extracted.minPrice)
    .input('maxPrice', sql.Decimal(18, 2), extracted.maxPrice)
    .query(`${PRODUCT_SELECT}
        AND (@category IS NULL OR c.CategoryName LIKE @category)
        AND (@brand IS NULL OR b.BrandName LIKE @brand)
        AND (@minPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) >= @minPrice)
        AND (@maxPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) <= @maxPrice)
    `)
  const structuredRows = structuredResult.recordset.map(mapRow)

  // 3. Thuộc tính kỹ thuật: chỉ khi truy vấn có thuộc tính và chỉ cho các sản phẩm đã qua bộ lọc.
  const attrsByProduct = extracted.attributes.length > 0
    ? await loadAttributesForProducts(structuredRows.map((r) => r.id))
    : new Map<number, ProductAttr[]>()

  // 4. Ứng viên chỉ có từ vector. Khi đã có bộ lọc cứng, mọi sản phẩm hợp lệ đều đã nằm trong structuredRows,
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
  //    Không chỉ tìm chính xác mà còn gợi ý sản phẩm tương đồng (Qdrant Recommend + nới lỏng hãng/giá ±25%).
  const recommendedProducts: HybridRecommendedProduct[] = []
  if (options.includeRecommendations !== false) {
    const recLimit = Math.max(1, Math.min(12, options.recommendationLimit ?? 6))
    const seenIds = new Set<number>(products.map((p) => p.id))

    // 5a. Dựa trên Top sản phẩm khớp để gọi Content-based Similar Products trên Qdrant
    const seedProducts = products.slice(0, 2)
    const allowedCategories = new Set(
      (extracted.category ? [extracted.category] : seedProducts.map((p) => p.categoryName)).map((c) => normalizeVn(c)),
    )
    const sameCategory = (name: string) => allowedCategories.size === 0
      || [...allowedCategories].some((c) => normalizeVn(name).includes(c) || c.includes(normalizeVn(name)))
    const seedIds = seedProducts.map((p) => p.id)
    for (const seedId of seedIds) {
      if (recommendedProducts.length >= recLimit) break
      try {
        const similars = await getSimilarProducts(seedId, recLimit * 2)
        for (const item of similars) {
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
            finalPrice: item.finalPrice ?? item.price,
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

    // 5b. Nếu kết quả khớp ít/rỗng (vd khách lọc hãng/giá quá chặt) -> nới lỏng hãng & khoảng giá ±25% trong cùng danh mục + vector
    if (recommendedProducts.length < recLimit) {
      const relaxedMin = extracted.minPrice !== null ? Math.floor(extracted.minPrice * 0.75) : null
      const relaxedMax = extracted.maxPrice !== null ? Math.ceil(extracted.maxPrice * 1.25) : null
      const vectorIds = toSafeIdList(vectorCandidates.map((c) => c.productId).filter((id) => !seenIds.has(id)))

      const relaxedRes = await pool.request()
        .input('category', sql.NVarChar(150), extracted.category ? `%${extracted.category}%` : null)
        .input('minPrice', sql.Decimal(18, 2), relaxedMin)
        .input('maxPrice', sql.Decimal(18, 2), relaxedMax)
        .query(`${PRODUCT_SELECT}
          AND (@category IS NULL OR c.CategoryName LIKE @category)
          AND (@minPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) >= @minPrice)
          AND (@maxPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) <= @maxPrice)
        `)

      const vectorScoreMap = new Map(vectorCandidates.map((c) => [c.productId, c.score]))
      const relaxedRows = relaxedRes.recordset
        .map(mapRow)
        .filter((row) => !seenIds.has(row.id))
        .sort((a, b) => (vectorScoreMap.get(b.id) ?? 0) - (vectorScoreMap.get(a.id) ?? 0))

      for (const row of relaxedRows) {
        if (recommendedProducts.length >= recLimit) break
        seenIds.add(row.id)
        const vScore = vectorScoreMap.get(row.id)
        recommendedProducts.push({
          id: row.id,
          productId: row.id,
          name: row.name,
          slug: row.slug,
          basePrice: row.basePrice,
          price: row.price,
          finalPrice: row.price,
          categoryName: row.categoryName,
          brandName: row.brandName,
          imageUrl: row.imageUrl,
          availableQuantity: row.availableQuantity,
          similarityScore: vScore !== undefined ? Number(vScore.toFixed(4)) : undefined,
          recommendationReason: extracted.brand || extracted.maxPrice || extracted.minPrice
            ? 'Gợi ý thay thế tương đồng (mở rộng hãng / phân khúc giá ±25%)'
            : 'Gợi ý tương đồng theo ngữ nghĩa Vector',
        })
      }

      // 5c. Nếu vẫn còn chỗ và có vector candidates ngoài bộ lọc
      if (recommendedProducts.length < recLimit && vectorIds.length > 0) {
        const remainingIds = vectorIds.filter((id) => !seenIds.has(id)).slice(0, recLimit - recommendedProducts.length)
        if (remainingIds.length > 0) {
          const extraVecRes = await pool.request().query(`${PRODUCT_SELECT} AND p.ProductId IN (${remainingIds.join(',')})`)
          for (const row of extraVecRes.recordset.map(mapRow)) {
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
              finalPrice: row.price,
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
    }
  }

  return {
    extracted,
    products,
    recommendedProducts,
  }
}
