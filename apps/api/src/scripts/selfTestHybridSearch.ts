/**
 * Selftest cho Hybrid Search (LLM/rule parse + SQL filter + Qdrant vector + RRF).
 *
 *   npm run test:hybrid-search            # unit + integration (DB + Qdrant, LLM nếu có GEMINI_API_KEY)
 *   npm run test:hybrid-search -- --unit  # chỉ unit test thuần (không cần DB/Qdrant/LLM)
 */
import assert from 'node:assert/strict'
import { hasConfiguredGeminiKeys } from '../services/geminiResilience.js'
import {
  detectHouseholdSize,
  hybridProductSearch,
  isHardConstraintAttribute,
  loadAttributesForProducts,
  matchExtractedAttribute,
  normalizeExtractedQuery,
  rankHybridCandidates,
  ruleBasedFallbackParse,
  type ExtractedQueryAttributes,
  type HybridRow,
  type ProductAttr,
} from '../services/aiQueryService.js'

type TestFn = () => void | Promise<void>
const results: Array<{ name: string; ok: boolean; error?: string }> = []

async function test(name: string, fn: TestFn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`  PASS  ${name}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    results.push({ name, ok: false, error: message })
    console.log(`  FAIL  ${name}\n        ${message.split('\n').join('\n        ')}`)
  }
}

// ---------------------------------------------------------------------------
// Fixtures cho unit test
// ---------------------------------------------------------------------------

function row(id: number, categoryName: string, name: string, price: number, brandName = 'Brand'): HybridRow {
  return { id, name, slug: `p-${id}`, description: '', basePrice: price, price, categoryName, brandName, imageUrl: null, availableQuantity: 5 }
}

function extractedOf(partial: Partial<ExtractedQueryAttributes>, query = ''): ExtractedQueryAttributes {
  return normalizeExtractedQuery({
    category: null, brand: null, minPrice: null, maxPrice: null, attributes: [],
    semanticIntent: query, detectedKeywords: [], ...partial,
  }, query)
}

const tvs = [
  row(24, 'Tivi', 'Sony Google TV BRAVIA 2 II 55 inch 4K', 17_090_000, 'Sony'),
  row(44, 'Tivi', 'Google Tivi TCL AI 4K 55 inch', 14_000_000, 'TCL'),
  row(42, 'Tivi', 'Smart Tivi QLED Samsung AI 4K 65 inch', 19_000_000, 'Samsung'),
  row(22, 'Tivi', 'Samsung Smart TV QLED 65 inch 4K', 12_990_000, 'Samsung'),
]
const tvAttrs = new Map<number, ProductAttr[]>([
  [24, [{ name: 'Kích thước màn hình', valueText: null, valueNumber: 55, valueBoolean: null }]],
  [44, [{ name: 'Kích thước màn hình', valueText: null, valueNumber: 55, valueBoolean: null }]],
  [42, [{ name: 'Kích thước màn hình', valueText: null, valueNumber: 65, valueBoolean: null }]],
  [22, [{ name: 'Kích thước màn hình', valueText: null, valueNumber: 65, valueBoolean: null }]],
])
const others = [
  row(28, 'Máy giặt', 'Máy giặt Panasonic 8.5 Kg', 4_970_000, 'Panasonic'),
  row(30, 'Tủ lạnh', 'Tủ lạnh Samsung Inverter 488 lít', 18_410_000, 'Samsung'),
  row(67, 'Quạt', 'Quạt hộp Senko 5 cánh', 200_000, 'Senko'),
]

async function runUnitTests() {
  console.log('\n[Unit] Hàm thuần (không cần DB/Qdrant/LLM)')

  await test('Lỗi 1: vector-only khác danh mục KHÔNG được chen vào khi đã lọc category=Tivi', () => {
    const query = 'tivi phù hợp gia đình 5 người'
    const extracted = extractedOf({ category: 'Tivi' }, query)
    const products = rankHybridCandidates({
      query, extracted,
      structuredRows: tvs,
      vectorOnlyRows: others,
      vectorCandidates: [24, 44, 28, 42, 27, 30, 67, 22].map((productId, i) => ({ productId, score: 0.9 - i * 0.01 })),
      attrsByProduct: tvAttrs,
      limit: 10,
    })
    assert.ok(products.length > 0)
    assert.deepEqual([...new Set(products.map((p) => p.categoryName))], ['Tivi'])
    assert.equal(products.length, 4, 'không được độn thêm sản phẩm ngoài bộ lọc cho đủ limit')
  })

  await test('Lỗi 1: vector-only vi phạm brand/giá cũng bị loại', () => {
    const extracted = extractedOf({ brand: 'Samsung', maxPrice: 15_000_000 })
    const products = rankHybridCandidates({
      query: 'samsung dưới 15 triệu', extracted,
      structuredRows: [], vectorOnlyRows: [...tvs, ...others],
      vectorCandidates: [42, 22, 30, 67].map((productId, i) => ({ productId, score: 0.9 - i * 0.01 })),
      attrsByProduct: new Map(), limit: 10,
    })
    assert.deepEqual(products.map((p) => p.id), [22])
  })

  await test('Lỗi 2: "gia đình 5 người" + Tivi → Kích thước màn hình >=55 (ưu tiên 65), bỏ thuộc tính mơ hồ', () => {
    const extracted = extractedOf({
      category: 'TV',
      attributes: [{ attributeName: 'phù hợp gia đình', value: '5 người' }],
    }, 'tivi phù hợp gia đình 5 người')
    assert.equal(extracted.category, 'Tivi')
    assert.equal(extracted.attributes.length, 1)
    assert.equal(extracted.attributes[0].attributeName, 'Kích thước màn hình')
    assert.equal(extracted.attributes[0].value, '>=55')
    assert.equal(extracted.attributes[0].preferredValue, 65)
  })

  await test('Lỗi 2: quy đổi nhu cầu cho tủ lạnh/máy giặt/nồi cơm và rule-based parser', () => {
    const fridge = ruleBasedFallbackParse('tủ lạnh cho 2 vợ chồng')
    assert.equal(fridge.category, 'Tủ lạnh')
    assert.deepEqual(fridge.attributes.map((a) => [a.attributeName, a.value]), [['Dung tích tổng', '<=300']])
    const washer = ruleBasedFallbackParse('máy giặt cho nhà 4 người')
    assert.deepEqual(washer.attributes.map((a) => [a.attributeName, a.value]), [['Khối lượng giặt', '>=9']])
    const rice = ruleBasedFallbackParse('nồi cơm điện gia đình 4-6 người')
    assert.equal(rice.category, 'nồi cơm điện')
    assert.deepEqual(rice.attributes.map((a) => [a.attributeName, a.value]), [['Dung tích', '>=1.8']])
    assert.equal(detectHouseholdSize('quạt cho sinh viên'), 1)
    assert.equal(detectHouseholdSize('tivi đẹp'), null)
  })

  await test('Lỗi 2: LLM đã trả đúng thuộc tính thì giữ nguyên value, chỉ bổ sung preferredValue', () => {
    const extracted = extractedOf({
      category: 'Tivi',
      attributes: [{ attributeName: 'Kích thước màn hình', value: '55-65' }],
    }, 'tivi gia đình 5 người')
    assert.equal(extracted.attributes.length, 1)
    assert.equal(extracted.attributes[0].value, '55-65')
    assert.equal(extracted.attributes[0].preferredValue, 65)
  })

  await test('Matcher: số không thỏa thì không fallback so chuỗi; hỗ trợ khoảng "a-b"', () => {
    const attrs: ProductAttr[] = [{ name: 'Khối lượng giặt', valueText: null, valueNumber: 8.5, valueBoolean: null }]
    assert.equal(matchExtractedAttribute({ attributeName: 'Khối lượng giặt', value: '>=10' }, attrs, 'may giat 10 che do giat'), false)
    assert.equal(matchExtractedAttribute({ attributeName: 'Khối lượng giặt', value: '8-9' }, attrs, ''), true)
    assert.equal(matchExtractedAttribute({ attributeName: 'Độ phân giải', value: '4K' }, attrs, 'tivi 4k'), true)
  })

  await test('Lỗi 2+3: TV 65 inch xếp trên 55 inch cho gia đình 5 người dù vector xếp 55 inch cao hơn', () => {
    const query = 'tivi phù hợp gia đình 5 người'
    const extracted = extractedOf({ category: 'Tivi' }, query)
    const products = rankHybridCandidates({
      query, extracted, structuredRows: tvs, vectorOnlyRows: [],
      vectorCandidates: [24, 44, 42, 22].map((productId, i) => ({ productId, score: 0.9 - i * 0.01 })),
      attrsByProduct: tvAttrs, limit: 10,
    })
    assert.deepEqual(products.slice(0, 2).map((p) => p.id), [42, 22])
    assert.deepEqual(products.slice(2).map((p) => p.id), [24, 44], 'trong nhóm 55 inch, vector rank quyết định')
  })

  await test('Lỗi 3: điểm RRF cùng thang đo — sản phẩm có ở cả 2 nguồn luôn trên sản phẩm chỉ có 1 nguồn cùng hạng', () => {
    const query = 'tivi 4k'
    const extracted = extractedOf({}, query)
    const a = row(1, 'Tivi', 'Tivi 4K A', 10_000_000)
    const b = row(2, 'Tivi', 'Tivi 4K B', 10_000_000)
    const c = row(3, 'Quạt', 'Quạt C', 300_000)
    const products = rankHybridCandidates({
      query, extracted, structuredRows: [a, b], vectorOnlyRows: [c],
      vectorCandidates: [{ productId: 3, score: 0.99 }, { productId: 2, score: 0.5 }],
      attrsByProduct: new Map(), limit: 10,
    })
    assert.equal(products[0].id, 2)
    assert.equal(products[0].matchType, 'hybrid')
    for (const p of products) assert.ok(p.score > 0 && p.score <= 2 / 61 + 1e-9, `score ${p.score} vượt thang RRF`)
  })

  await test('Không có bộ lọc cứng: sản phẩm chỉ khớp ngữ nghĩa vẫn được trả về (semantic)', () => {
    const query = 'thiết bị làm mát mùa hè'
    const extracted = extractedOf({}, query)
    const fan = row(67, 'Quạt', 'Quạt hộp Senko', 200_000)
    const products = rankHybridCandidates({
      query, extracted, structuredRows: [fan], vectorOnlyRows: [],
      vectorCandidates: [{ productId: 67, score: 0.8 }], attrsByProduct: new Map(), limit: 5,
    })
    assert.deepEqual(products.map((p) => [p.id, p.matchType]), [[67, 'semantic']])
  })

  await test('Danh mục động từ DB: nhận diện danh mục/hãng mới tạo (VD: Đèn LED / Điện Quang) và không trộn danh mục khác', () => {
    const dynamicMeta = {
      categories: [
        { id: 9, name: 'Tivi', slug: 'tivi' },
        { id: 15, name: 'Đèn LED', slug: 'den-led' },
      ],
      brands: ['Samsung', 'Điện Quang'],
    }
    const extracted = ruleBasedFallbackParse('tìm đèn led điện quang', dynamicMeta)
    assert.equal(extracted.category, 'Đèn LED')
    assert.equal(extracted.brand, 'Điện Quang')

    const led = row(69, 'Đèn LED', 'Đèn LED Điện Quang 12W', 120_000, 'Điện Quang')
    const products = rankHybridCandidates({
      query: 'tìm đèn led điện quang',
      extracted,
      structuredRows: [led],
      vectorOnlyRows: [...tvs, ...others],
      vectorCandidates: [69, 24, 28, 30].map((productId, i) => ({ productId, score: 0.8 - i * 0.05 })),
      attrsByProduct: new Map(),
      limit: 10,
    })
    assert.deepEqual(products.map((p) => p.id), [69])
  })

  await test('Khuyến mãi & giá sau giảm: lọc đúng onSale, inStockOnly và tính maxPrice theo finalPrice', () => {
    const parsed = ruleBasedFallbackParse('thiết bị đang có ưu đãi tốt và còn hàng dưới 15 triệu')
    assert.equal(parsed.onSale, true)
    assert.equal(parsed.inStockOnly, true)
    assert.equal(parsed.maxPrice, 15_000_000)

    const saleTv: HybridRow = {
      ...row(101, 'Tivi', 'Tivi Sale 16tr còn 13.5tr', 16_000_000, 'Samsung'),
      originalPrice: 16_000_000,
      finalPrice: 13_500_000,
      promotionId: 9,
      promotionName: 'Giảm giá đầu năm',
      availableQuantity: 3,
    }
    const outOfStockSaleTv: HybridRow = {
      ...saleTv,
      id: 102,
      slug: 'p-102',
      availableQuantity: 0,
    }
    const normalTv = row(103, 'Tivi', 'Tivi không giảm giá 12tr', 12_000_000, 'Samsung')
    const products = rankHybridCandidates({
      query: 'thiết bị đang có ưu đãi tốt và còn hàng dưới 15 triệu',
      extracted: parsed,
      structuredRows: [saleTv, outOfStockSaleTv, normalTv],
      vectorOnlyRows: [],
      vectorCandidates: [],
      attrsByProduct: new Map(),
      limit: 10,
    })
    assert.deepEqual(products.map((p) => p.id), [101])
    assert.equal(products[0].finalPrice, 13_500_000)
    assert.equal(products[0].promotionName, 'Giảm giá đầu năm')
  })

  await test('Danh mục không tồn tại trong cửa hàng: không kéo sản phẩm danh mục khác vào', () => {
    const extracted = extractedOf({ category: 'Máy rửa bát' }, 'máy rửa bát bosch')
    const products = rankHybridCandidates({
      query: 'máy rửa bát bosch',
      extracted,
      structuredRows: [],
      vectorOnlyRows: [...tvs, ...others],
      vectorCandidates: [28, 30, 67].map((productId, i) => ({ productId, score: 0.7 - i * 0.05 })),
      attrsByProduct: new Map(),
      limit: 10,
    })
    assert.deepEqual(products, [])
  })

  await test('Lọc cứng thuộc tính kỹ thuật tường minh (công suất >2000W): loại bỏ sản phẩm không thỏa, quy đổi kW->W', () => {
    const washerRows = [
      row(25, 'Máy giặt', 'Máy giặt Aqua 11 Kg', 5_190_000, 'Aqua'),
      row(59, 'Máy giặt', 'Máy giặt Hitachi 10.5 Kg', 7_800_000, 'Hitachi'),
      row(60, 'Máy giặt', 'Máy giặt LG 9 Kg', 8_000_000, 'LG'),
    ]
    const washerAttrs = new Map<number, ProductAttr[]>([
      [25, [
        { name: 'Công suất tiêu thụ', valueText: null, valueNumber: 450, valueBoolean: null, unit: 'W' },
        { name: 'Công nghệ Inverter', valueText: null, valueNumber: null, valueBoolean: false },
      ]],
      [59, [
        { name: 'Công suất tiêu thụ', valueText: null, valueNumber: 1900, valueBoolean: null, unit: 'W' },
        { name: 'Công nghệ Inverter', valueText: null, valueNumber: null, valueBoolean: true },
      ]],
      [60, [
        { name: 'Công suất tiêu thụ', valueText: null, valueNumber: 1700, valueBoolean: null, unit: 'W' },
        { name: 'Công nghệ Inverter', valueText: null, valueNumber: null, valueBoolean: true },
      ]],
      [27, [
        { name: 'Công suất tiêu thụ', valueText: null, valueNumber: 400, valueBoolean: null, unit: 'W' },
        { name: 'Công nghệ Inverter', valueText: null, valueNumber: null, valueBoolean: true },
      ]],
    ])
    washerRows.push(row(27, 'Máy giặt', 'Máy giặt Toshiba Inverter 12 Kg', 7_090_000, 'Toshiba'))

    const parsedOver2000 = ruleBasedFallbackParse('máy giặt công suất trên 2000W')
    assert.equal(parsedOver2000.category, 'Máy giặt')
    assert.ok(parsedOver2000.attributes.some((a) => isHardConstraintAttribute(a) && /2000/.test(a.value)))

    const zeroMatch = rankHybridCandidates({
      query: 'máy giặt công suất trên 2000W',
      extracted: parsedOver2000,
      structuredRows: washerRows,
      vectorOnlyRows: [],
      vectorCandidates: [25, 59, 60].map((productId, i) => ({ productId, score: 0.9 - i * 0.05 })),
      attrsByProduct: washerAttrs,
      limit: 10,
    })
    assert.deepEqual(zeroMatch, [], 'không máy giặt nào >2000W nên products phải rỗng')

    const parsedOver1500 = ruleBasedFallbackParse('máy giặt công suất trên 1500W')
    const matched1500 = rankHybridCandidates({
      query: 'máy giặt công suất trên 1500W',
      extracted: parsedOver1500,
      structuredRows: washerRows,
      vectorOnlyRows: [],
      vectorCandidates: [25, 59, 60].map((productId, i) => ({ productId, score: 0.9 - i * 0.05 })),
      attrsByProduct: washerAttrs,
      limit: 10,
    })
    assert.deepEqual(matched1500.map((p) => p.id).sort((a, b) => a - b), [59, 60], 'chỉ giữ máy giặt >=1500W')

    const kwAttr = { attributeName: 'Công suất tiêu thụ', value: '>=2kW' }
    assert.equal(matchExtractedAttribute(kwAttr, washerAttrs.get(59)!, 'may giat hitachi'), false)
    assert.equal(matchExtractedAttribute({ attributeName: 'Công suất tiêu thụ', value: '>=1.5kW' }, washerAttrs.get(59)!, 'may giat hitachi'), true)
  })

  await test('Regex an toàn: "máy giặt cửa trên 8.5kg" không biến 8.5kg thành >=8.5; máy sấy dùng Khối lượng sấy', () => {
    const topLoad = ruleBasedFallbackParse('máy giặt cửa trên 8.5kg')
    const kgAttr = topLoad.attributes.find((a) => a.attributeName === 'Khối lượng giặt')
    assert.equal(kgAttr?.value, '8.5')

    const dryer = ruleBasedFallbackParse('máy sấy thông hơi 7kg Toshiba')
    assert.equal(dryer.category, 'Máy sấy quần áo')
    assert.ok(dryer.attributes.some((a) => a.attributeName === 'Khối lượng sấy' && a.value === '7'))
  })
}

// ---------------------------------------------------------------------------
// Integration: DB thật + Qdrant + (LLM nếu có)
// ---------------------------------------------------------------------------

type Case = {
  query: string
  check: (ctx: {
    products: Awaited<ReturnType<typeof hybridProductSearch>>['products']
    recommendedProducts: Awaited<ReturnType<typeof hybridProductSearch>>['recommendedProducts']
    num: (id: number, attr: string) => number | null
  }) => void
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()

function allCategory(products: Array<{ categoryName: string; name: string }>, category: string) {
  assert.ok(products.length > 0, 'không có kết quả')
  const wrong = products.filter((p) => norm(p.categoryName) !== norm(category))
  assert.equal(wrong.length, 0, `có sản phẩm sai danh mục: ${wrong.map((p) => `${p.name} (${p.categoryName})`).join(', ')}`)
}

function numericOrder(products: Array<{ id: number; name: string }>, value: (id: number) => number | null, ok: (v: number) => boolean) {
  // Mọi sản phẩm thỏa điều kiện phải đứng trước mọi sản phẩm không thỏa.
  let seenBad = false
  for (const p of products) {
    const v = value(p.id)
    const good = v !== null && ok(v)
    if (!good) seenBad = true
    else assert.ok(!seenBad, `"${p.name}" (${v}) thỏa điều kiện nhưng xếp sau sản phẩm không thỏa`)
  }
}

const cases: Case[] = [
  {
    query: 'tivi phù hợp gia đình 5 người',
    check: ({ products, num }) => {
      allCategory(products, 'Tivi')
      const sizes = products.map((p) => num(p.id, 'Kích thước màn hình'))
      assert.ok(sizes.every((s) => s !== null && s >= 55), `có TV < 55 inch: ${sizes.join(',')}`)
      assert.equal(sizes[0], 65, `TV đầu tiên nên là 65 inch, thực tế ${sizes[0]}`)
    },
  },
  {
    query: 'máy giặt trên 10kg',
    check: ({ products, num }) => {
      allCategory(products, 'Máy giặt')
      numericOrder(products, (id) => num(id, 'Khối lượng giặt'), (v) => v >= 10)
      assert.ok((num(products[0].id, 'Khối lượng giặt') ?? 0) >= 10)
    },
  },
  {
    query: 'tủ lạnh cho 2 vợ chồng',
    check: ({ products, num }) => {
      allCategory(products, 'Tủ lạnh')
      // LLM có thể chọn ngưỡng khác (<=200, <=250...), nên chỉ kiểm tra kết quả đầu là tủ nhỏ.
      const top = num(products[0].id, 'Dung tích tổng')
      assert.ok(top !== null && top <= 300, `tủ đầu tiên ${top} lít, kỳ vọng <= 300`)
      const biggest = Math.max(...products.map((p) => num(p.id, 'Dung tích tổng') ?? 0))
      assert.notEqual(num(products[0].id, 'Dung tích tổng'), biggest)
    },
  },
  {
    query: 'nồi cơm điện cho gia đình 6 người',
    check: ({ products, num }) => {
      allCategory(products, 'nồi cơm điện')
      numericOrder(products, (id) => num(id, 'Dung tích'), (v) => v >= 1.8)
    },
  },
  {
    query: 'tủ lạnh samsung',
    check: ({ products }) => {
      allCategory(products, 'Tủ lạnh')
      assert.ok(products.every((p) => norm(p.brandName) === 'samsung'), products.map((p) => p.brandName).join(','))
    },
  },
  {
    query: 'tivi dưới 15 triệu',
    check: ({ products }) => {
      allCategory(products, 'Tivi')
      assert.ok(products.every((p) => (p.price ?? p.basePrice) <= 15_000_000), products.map((p) => p.price).join(','))
    },
  },
  {
    query: 'thiết bị giúp làm sạch bụi trong nhà',
    check: ({ products }) => {
      assert.ok(products.length > 0, 'truy vấn ngữ nghĩa không có kết quả')
      const top3 = products.slice(0, 3).map((p) => norm(p.categoryName))
      assert.ok(top3.some((c) => c.includes('robot hut bui') || c.includes('may loc khong khi')), `top3: ${top3.join(', ')}`)
    },
  },
  {
    query: 'máy giặt công suất trên 2000W',
    check: ({ products, recommendedProducts }) => {
      assert.equal(products.length, 0, `không có máy giặt >2000W trong DB nhưng vẫn trả ${products.length} sản phẩm`)
      assert.ok(recommendedProducts.length >= 2, 'phải có gợi ý thay thế gần tiêu chí nhất')
      assert.deepEqual(recommendedProducts.slice(0, 2).map((r) => r.id), [59, 60], 'phải ưu tiên máy giặt gần 2000W nhất (1900W, 1700W)')
    },
  },
  {
    query: 'máy giặt công suất trên 1500W',
    check: ({ products }) => {
      allCategory(products, 'Máy giặt')
      assert.deepEqual(products.map((p) => p.id).sort((a, b) => a - b), [59, 60], 'chỉ giữ các máy giặt >=1500W (1900W & 1700W), không lẫn máy 400W')
    },
  },
]

async function runIntegrationTests() {
  console.log('\n[Integration] DB + Qdrant')

  await test('Lỗi 4: loadAttributesForProducts chỉ trả về thuộc tính của id được yêu cầu', async () => {
    const attrs = await loadAttributesForProducts([21, 22, -1, Number.NaN])
    assert.deepEqual([...attrs.keys()].sort(), [21, 22])
    assert.equal((await loadAttributesForProducts([])).size, 0)
  })

  const parsers: Array<'rule' | 'auto'> = ['rule']
  if (hasConfiguredGeminiKeys()) parsers.push('auto')
  else console.log('  (bỏ qua chế độ LLM: thiếu GEMINI_API_KEYS / GEMINI_API_KEY)')

  for (const parser of parsers) {
    for (const c of cases) {
      await test(`[${parser === 'rule' ? 'rule' : 'LLM'}] "${c.query}"`, async () => {
        const result = await hybridProductSearch(c.query, 10, { parser })
        const attrs = await loadAttributesForProducts(result.products.map((p) => p.id))
        const num = (id: number, attr: string) => {
          const a = (attrs.get(id) ?? []).find((x) => norm(x.name).replace(':', '').trim() === norm(attr))
          return a?.valueNumber ?? null
        }
        try {
          c.check({ products: result.products, recommendedProducts: result.recommendedProducts, num })
        } catch (err) {
          const detail = result.products.map((p, i) => `#${i + 1} ${p.id} ${p.categoryName} | ${p.matchType} | ${p.score} | ${p.name}`).join('\n')
          throw new Error(`${err instanceof Error ? err.message : String(err)}\nextracted=${JSON.stringify(result.extracted)}\n${detail}`)
        }
      })
    }
  }
}

async function main() {
  const unitOnly = process.argv.includes('--unit')
  await runUnitTests()
  if (!unitOnly) await runIntegrationTests()

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
