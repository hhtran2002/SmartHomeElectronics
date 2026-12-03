import { GoogleGenAI } from '@google/genai'
import { getPool, sql } from '../config/database.js'
import { runWithChatModelFallback } from './geminiResilience.js'
import { findCatalogCandidates } from './ragIndexService.js'

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')
  return new GoogleGenAI({ apiKey })
}

export type ExtractedQueryAttributes = {
  category: string | null
  brand: string | null
  minPrice: number | null
  maxPrice: number | null
  attributes: Array<{
    attributeName: string
    value: string
  }>
  semanticIntent: string
  detectedKeywords: string[]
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
}

function normalizeVn(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim()
}

function ruleBasedFallbackParse(query: string): ExtractedQueryAttributes {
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

  const attributes: Array<{ attributeName: string; value: string }> = []
  const inchMatch = norm.match(/(\d{2,3})\s*inch/)
  if (inchMatch) attributes.push({ attributeName: 'Kích thước màn hình', value: inchMatch[1] })
  const kgMatch = norm.match(/(?:tren\s*)?(\d+(?:[.,]\d+)?)\s*kg/)
  if (kgMatch) attributes.push({ attributeName: 'Khối lượng giặt', value: norm.includes('tren') ? `>=${kgMatch[1]}` : kgMatch[1] })
  const literMatch = norm.match(/(?:tren\s*)?(\d+(?:[.,]\d+)?)\s*(?:l|lit)/)
  if (literMatch) attributes.push({ attributeName: 'Dung tích', value: norm.includes('tren') ? `>=${literMatch[1]}` : literMatch[1] })
  if (/\binverter\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ Inverter', value: 'Có' })
  if (/\bqled\b/.test(norm)) attributes.push({ attributeName: 'Công nghệ màn hình', value: 'QLED' })
  if (/\b4k\b/.test(norm)) attributes.push({ attributeName: 'Độ phân giải', value: '4K' })
  if (/\b4 canh|multi door\b/.test(norm)) attributes.push({ attributeName: 'Kiểu tủ', value: '4 cánh' })
  if (/\bcua tren|long dung\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trên' })
  if (/\bcua truoc|long ngang\b/.test(norm)) attributes.push({ attributeName: 'Loại máy giặt', value: 'Cửa trước' })
  if (/\bgiat gie|tram sac|omni\b/.test(norm)) attributes.push({ attributeName: 'Trạm sạc OMNI tự động', value: 'Có' })

  return {
    category,
    brand,
    minPrice,
    maxPrice,
    attributes,
    semanticIntent: query,
    detectedKeywords: norm.split(/\s+/).filter((w) => w.length >= 2).slice(0, 8),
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
    return {
      category: parsed.category || null,
      brand: parsed.brand || null,
      minPrice: typeof parsed.minPrice === 'number' ? parsed.minPrice : null,
      maxPrice: typeof parsed.maxPrice === 'number' ? parsed.maxPrice : null,
      attributes: Array.isArray(parsed.attributes) ? parsed.attributes : [],
      semanticIntent: String(parsed.semanticIntent || query),
      detectedKeywords: Array.isArray(parsed.detectedKeywords) ? parsed.detectedKeywords : [],
    }
  } catch (err) {
    console.warn('Fallback rule-based query parsing:', err instanceof Error ? err.message : String(err))
    return ruleBasedFallbackParse(query)
  }
}

function matchExtractedAttribute(
  extracted: { attributeName: string; value: string },
  productAttrs: Array<{ name: string; valueText: string | null; valueNumber: number | null; valueBoolean: boolean | null }>,
  productFullText: string,
): boolean {
  const targetName = normalizeVn(extracted.attributeName)
  const rawVal = String(extracted.value ?? '').trim()
  const normVal = normalizeVn(rawVal)
  if (!normVal) return false

  // Kiểm tra so khớp trực tiếp trên bảng ProductAttributeValue
  for (const pa of productAttrs) {
    const attrNameNorm = normalizeVn(pa.name)
    const nameRelated = !targetName
      || attrNameNorm.includes(targetName)
      || targetName.includes(attrNameNorm)
      || targetName.split(/\s+/).some((tok) => tok.length >= 3 && attrNameNorm.includes(tok))

    if (!nameRelated) continue

    // Boolean attribute
    if (pa.valueBoolean !== null) {
      const wantsTrue = ['co', 'true', '1', 'yes', 'inverter', 'tu dong'].some((t) => normVal.includes(t))
      const wantsFalse = ['khong', 'false', '0', 'no'].includes(normVal)
      if (wantsTrue && pa.valueBoolean === true) return true
      if (wantsFalse && pa.valueBoolean === false) return true
    }

    // Numeric attribute (>=, <=, >, <, or exact/approximate)
    if (pa.valueNumber !== null) {
      const cmpMatch = normVal.match(/^(>=|<=|>|<|tren|duoi)?\s*(\d+(?:[.,]\d+)?)/)
      if (cmpMatch) {
        const op = cmpMatch[1] || '='
        const num = Number(cmpMatch[2].replace(',', '.'))
        if (op === '>=' || op === 'tren') {
          if (pa.valueNumber >= num) return true
        } else if (op === '>') {
          if (pa.valueNumber > num) return true
        } else if (op === '<=' || op === 'duoi') {
          if (pa.valueNumber <= num) return true
        } else if (op === '<') {
          if (pa.valueNumber < num) return true
        } else if (Math.abs(pa.valueNumber - num) <= Math.max(0.5, num * 0.05)) {
          return true
        }
      }
    }

    // Text attribute
    if (pa.valueText) {
      const textNorm = normalizeVn(pa.valueText)
      if (textNorm.includes(normVal) || normVal.includes(textNorm)) return true
      const tokens = normVal.split(/\s+/).filter((t) => t.length >= 2)
      if (tokens.length > 0 && tokens.every((t) => textNorm.includes(t))) return true
    }
  }

  // Fallback khớp tên/mô tả sản phẩm (ví dụ "4K", "QLED", "55 inch", "7 kg")
  const cleanVal = normVal.replace(/^(>=|<=|>|<|tren|duoi)\s*/, '')
  if (cleanVal.length >= 2 && cleanVal !== 'co' && cleanVal !== 'khong') {
    return productFullText.includes(cleanVal)
  }
  return false
}

export async function hybridProductSearch(query: string, limit = 8): Promise<HybridSearchResult> {
  const extracted = await parseNaturalLanguageQuery(query)
  const pool = await getPool()

  // 1. Truy hồi ngữ nghĩa bằng Vector Embedding (Qdrant)
  let vectorCandidates: Array<{ productId: number; score: number }> = []
  try {
    const candidates = await findCatalogCandidates(query, Math.max(limit * 3, 12))
    vectorCandidates = candidates.map((c) => ({ productId: c.productId, score: c.score }))
  } catch (err) {
    console.warn('Vector search not ready or failed:', err instanceof Error ? err.message : String(err))
  }

  const vectorRankMap = new Map<number, { rank: number; score: number }>()
  vectorCandidates.forEach((c, idx) => {
    vectorRankMap.set(c.productId, { rank: idx + 1, score: c.score })
  })

  // 2. Truy vấn SQL lọc có cấu trúc theo danh mục, thương hiệu, giá và tải thuộc tính kỹ thuật
  const req = pool.request()
    .input('category', sql.NVarChar(150), extracted.category ? `%${extracted.category}%` : null)
    .input('brand', sql.NVarChar(150), extracted.brand ? `%${extracted.brand}%` : null)
    .input('minPrice', sql.Decimal(18, 2), extracted.minPrice)
    .input('maxPrice', sql.Decimal(18, 2), extracted.maxPrice)

  const [sqlProductsResult, allAttrsResult] = await Promise.all([
    req.query(`
      SELECT
        p.ProductId AS id,
        p.ProductId AS productId,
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
      WHERE p.Status = 'Active'
        AND (@category IS NULL OR c.CategoryName LIKE @category)
        AND (@brand IS NULL OR b.BrandName LIKE @brand)
        AND (@minPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) >= @minPrice)
        AND (@maxPrice IS NULL OR ISNULL(sku.Price, p.BasePrice) <= @maxPrice)
    `),
    pool.request().query(`
      SELECT
        pav.ProductId AS productId,
        ca.AttributeName AS name,
        pav.ValueText AS valueText,
        pav.ValueNumber AS valueNumber,
        pav.ValueBoolean AS valueBoolean
      FROM dbo.ProductAttributeValue pav
      INNER JOIN dbo.CategoryAttribute ca ON ca.AttributeId = pav.AttributeId
    `),
  ])

  const attrsByProduct = new Map<number, Array<{
    name: string
    valueText: string | null
    valueNumber: number | null
    valueBoolean: boolean | null
  }>>()
  for (const row of allAttrsResult.recordset) {
    const pid = Number(row.productId)
    const list = attrsByProduct.get(pid) ?? []
    list.push({
      name: String(row.name),
      valueText: row.valueText !== null ? String(row.valueText) : null,
      valueNumber: row.valueNumber !== null ? Number(row.valueNumber) : null,
      valueBoolean: row.valueBoolean !== null && row.valueBoolean !== undefined ? Boolean(row.valueBoolean) : null,
    })
    attrsByProduct.set(pid, list)
  }

  const hasHardStructuredFilter = Boolean(
    extracted.category || extracted.brand || extracted.minPrice !== null || extracted.maxPrice !== null || extracted.attributes.length > 0,
  )

  const queryKeywords = [...new Set([
    ...extracted.detectedKeywords.map(normalizeVn),
    ...normalizeVn(query).split(/\s+/),
  ])].filter((w) => w.length >= 2)

  // 3. Chấm điểm Structured + Attribute Matching + Reciprocal Rank Fusion (RRF) với Vector Search
  const RRF_K = 60
  const scoredStructured: Array<{
    row: any
    structuredScore: number
    matchedAttributes: string[]
  }> = []

  for (const row of sqlProductsResult.recordset) {
    const pid = Number(row.id)
    const pAttrs = attrsByProduct.get(pid) ?? []
    const fullText = normalizeVn(`${row.name} ${row.categoryName} ${row.brandName} ${row.description}`)

    const matchedAttributes: string[] = []
    for (const extAttr of extracted.attributes) {
      if (matchExtractedAttribute(extAttr, pAttrs, fullText)) {
        matchedAttributes.push(`${extAttr.attributeName}: ${extAttr.value}`)
      }
    }

    // Nếu truy vấn có trích xuất thuộc tính kỹ thuật nhưng sản phẩm khớp ít nhất 1 thuộc tính → ưu tiên cao
    let structuredScore = 0
    if (extracted.category) structuredScore += 2.0
    if (extracted.brand) structuredScore += 2.0
    if (extracted.attributes.length > 0) {
      structuredScore += (matchedAttributes.length / extracted.attributes.length) * 4.0
    }
    const kwHits = queryKeywords.filter((kw) => fullText.includes(kw)).length
    if (queryKeywords.length > 0) {
      structuredScore += (kwHits / queryKeywords.length) * 2.0
    }

    // Nếu không có filter cứng và không khớp keyword nào thì bỏ qua để ưu tiên vector
    if (!hasHardStructuredFilter && kwHits === 0) continue

    scoredStructured.push({ row, structuredScore, matchedAttributes })
  }

  scoredStructured.sort((a, b) => b.structuredScore - a.structuredScore)

  const fusedMap = new Map<number, {
    product: HybridSearchResult['products'][number]
    finalScore: number
  }>()

  scoredStructured.forEach((entry, idx) => {
    const id = Number(entry.row.id)
    const vec = vectorRankMap.get(id)
    const structRrf = 1 / (RRF_K + idx + 1)
    const vecRrf = vec ? (1 / (RRF_K + vec.rank)) : 0
    const attrBonus = entry.matchedAttributes.length * 0.015
    const finalScore = structRrf + vecRrf + attrBonus + (vec ? vec.score * 0.02 : 0)

    fusedMap.set(id, {
      finalScore,
      product: {
        id,
        productId: id,
        name: String(entry.row.name),
        slug: String(entry.row.slug),
        basePrice: Number(entry.row.basePrice),
        price: entry.row.price !== null ? Number(entry.row.price) : null,
        finalPrice: entry.row.price !== null ? Number(entry.row.price) : null,
        categoryName: String(entry.row.categoryName),
        brandName: String(entry.row.brandName),
        imageUrl: entry.row.imageUrl ? String(entry.row.imageUrl) : null,
        availableQuantity: Number(entry.row.availableQuantity),
        matchType: vec ? 'hybrid' : 'structured',
        score: Number(finalScore.toFixed(4)),
        matchedAttributes: entry.matchedAttributes,
      },
    })
  })

  // Bổ sung ứng viên chỉ đến từ Vector Semantic Search nếu danh sách chưa đủ limit
  const missingVectorIds = vectorCandidates
    .map((c) => c.productId)
    .filter((id) => !fusedMap.has(id))
    .slice(0, Math.max(limit, 8))

  if (missingVectorIds.length > 0) {
    const extraReq = pool.request()
    const idParams = missingVectorIds.map((id, idx) => {
      const p = `vid_${idx}`
      extraReq.input(p, sql.BigInt, id)
      return `@${p}`
    })
    const extraRes = await extraReq.query(`
      SELECT
        p.ProductId AS id, p.ProductName AS name, p.Slug AS slug, p.BasePrice AS basePrice,
        c.CategoryName AS categoryName, b.BrandName AS brandName, image.ImageUrl AS imageUrl,
        sku.Price AS price, ISNULL(inventory.AvailableQuantity, 0) AS availableQuantity
      FROM dbo.Product p
      INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
      INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
      OUTER APPLY (SELECT TOP (1) ImageUrl FROM dbo.ProductImage WHERE ProductId = p.ProductId ORDER BY IsPrimary DESC, SortOrder) image
      OUTER APPLY (SELECT TOP (1) Price FROM dbo.ProductSku WHERE ProductId = p.ProductId AND Status = 'Active' ORDER BY Price) sku
      OUTER APPLY (SELECT SUM(QuantityOnHand - QuantityReserved) AS AvailableQuantity FROM dbo.Inventory i INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active') inventory
      WHERE p.ProductId IN (${idParams.join(',')}) AND p.Status = 'Active'
    `)

    for (const row of extraRes.recordset) {
      const id = Number(row.id)
      const vec = vectorRankMap.get(id)!
      const finalScore = (1 / (RRF_K + vec.rank)) + vec.score * 0.015
      fusedMap.set(id, {
        finalScore,
        product: {
          id,
          productId: id,
          name: String(row.name),
          slug: String(row.slug),
          basePrice: Number(row.basePrice),
          price: row.price !== null ? Number(row.price) : null,
          finalPrice: row.price !== null ? Number(row.price) : null,
          categoryName: String(row.categoryName),
          brandName: String(row.brandName),
          imageUrl: row.imageUrl ? String(row.imageUrl) : null,
          availableQuantity: Number(row.availableQuantity),
          matchType: 'semantic',
          score: Number(finalScore.toFixed(4)),
          matchedAttributes: [],
        },
      })
    }
  }

  const rankedProducts = [...fusedMap.values()]
    .sort((a, b) => b.finalScore - a.finalScore)
    .slice(0, limit)
    .map((entry) => entry.product)

  return {
    extracted,
    products: rankedProducts,
  }
}
