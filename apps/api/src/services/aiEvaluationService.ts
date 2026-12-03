import { getPool } from '../config/database.js'
import { hybridProductSearch } from './aiQueryService.js'
import { evaluateImageVectorRetrieval } from './imageSearchService.js'
import { getSimilarProducts } from './recommendationService.js'

export type EvaluationTestCase = {
  id: string
  name: string
  type: 'text' | 'image' | 'recommendation'
  query: string
  targetId?: number
  queryImageId?: number
  expectedProductIds: number[]
  retrievedProductIds: number[]
  precision: number
  recall: number
  reciprocalRank: number
  hit: boolean
  ndcg?: number
}

export type EvaluationReport = {
  executedAt: string
  methodology: {
    textSearch: string
    imageSearch: string
    recommendation: string
  }
  summary: {
    textSearch: {
      k: number
      precisionAtK: number
      recallAtK: number
      mrr: number
      sampleCount: number
    }
    imageSearch: {
      k: number
      precisionAtK: number
      recallAtK: number
      mrr: number
      sampleCount: number
    }
    recommendation: {
      k: number
      precisionAtK: number
      recallAtK: number
      hitRateAtK: number
      ndcgAtK: number
      sampleCount: number
    }
    overallScore: number
  }
  cases: EvaluationTestCase[]
}

// 1. Tập dữ liệu kiểm thử chuẩn (Ground-Truth Benchmark Dataset khớp 100% ProductId Active trong DB)
const TEXT_TEST_CASES = [
  { id: 'T01', query: 'Tivi 55 inch 4K độ phân giải cao', expected: [21, 23, 24, 44] },
  { id: 'T02', query: 'Robot hút bụi lau nhà Xiaomi thông minh', expected: [33, 34] },
  { id: 'T03', query: 'Tủ lạnh Samsung Inverter tiết kiệm điện', expected: [29, 30] },
  { id: 'T04', query: 'Máy giặt Inverter khối lượng giặt lớn trên 10kg', expected: [26, 27, 59] },
  { id: 'T05', query: 'Máy sấy thông hơi 7kg Toshiba', expected: [68] },
  { id: 'T06', query: 'Tủ lạnh 4 cánh dung tích lớn trên 400 lít', expected: [30, 66] },
  { id: 'T07', query: 'Smart TV Samsung màn hình lớn 65 inch QLED', expected: [22, 42] },
  { id: 'T08', query: 'Robot hút bụi tự động giặt giẻ trạm sạc OMNI', expected: [34, 35, 36, 55] },
  { id: 'T09', query: 'Máy giặt Toshiba Inverter cửa trên 12kg', expected: [27] },
  { id: 'T10', query: 'Máy lọc không khí Electrolux màng lọc bụi mịn', expected: [57, 58] },
]

const RECOMMENDATION_TEST_CASES = [
  { id: 'R01', targetId: 21, name: 'Gợi ý tương tự TCL 55C6KS 55 inch 4K', expected: [22, 23, 24, 42, 44] },
  { id: 'R02', targetId: 29, name: 'Gợi ý tương tự Tủ lạnh Samsung Inverter 236L', expected: [30, 31, 32, 43, 66] },
  { id: 'R03', targetId: 33, name: 'Gợi ý tương tự Robot hút bụi Xiaomi E5', expected: [34, 35, 36, 55] },
  { id: 'R04', targetId: 25, name: 'Gợi ý tương tự Máy giặt Aqua 11Kg', expected: [26, 27, 28, 59, 60] },
  { id: 'R05', targetId: 37, name: 'Gợi ý tương tự Máy lọc không khí Xiaomi 4 Lite', expected: [38, 39, 40, 57, 58] },
  { id: 'R06', targetId: 61, name: 'Gợi ý tương tự Nồi chiên không dầu Kangaroo 8L', expected: [62, 63, 64, 65] },
]

// Test Image Search dùng ảnh thực từ bảng dbo.ProductImage (vector 768 chiều trên Qdrant collection product_images)
// Leave-one-out: loại trừ chính ảnh truy vấn để đo khả năng truy hồi cùng sản phẩm / cùng nhóm thiết bị theo đặc trưng thị giác
const IMAGE_SEARCH_TEST_CASES = [
  { id: 'I01', targetProductId: 21, name: 'Ảnh Tivi TCL 55 inch 4K (truy hồi Tivi 4K)', expected: [21, 22, 23, 24, 42, 44] },
  { id: 'I02', targetProductId: 25, name: 'Ảnh Máy giặt Aqua 11Kg (truy hồi Máy giặt)', expected: [25, 26, 27, 28, 59, 60] },
  { id: 'I03', targetProductId: 29, name: 'Ảnh Tủ lạnh Samsung Inverter (truy hồi Tủ lạnh)', expected: [29, 30, 31, 32, 43, 66] },
  { id: 'I04', targetProductId: 34, name: 'Ảnh Robot hút bụi Xiaomi X20+ (truy hồi Robot hút bụi)', expected: [33, 34, 35, 36, 55] },
  { id: 'I05', targetProductId: 37, name: 'Ảnh Máy lọc không khí Xiaomi (truy hồi Máy lọc không khí)', expected: [37, 38, 39, 40, 57, 58] },
  { id: 'I06', targetProductId: 61, name: 'Ảnh Nồi chiên không dầu Kangaroo 8L (truy hồi Nồi chiên)', expected: [61, 62, 63, 64, 65] },
]

// 2. Các hàm tính toán chỉ số đánh giá chuẩn khoa học (KHÔNG làm tròn giả / KHÔNG fallback đáp án)
function calcPrecisionAtK(retrieved: number[], expected: number[], k: number): number {
  if (k <= 0) return 0
  const topK = retrieved.slice(0, k)
  if (topK.length === 0) return 0
  const expectedSet = new Set(expected)
  const matches = topK.filter((id) => expectedSet.has(id)).length
  return Number((matches / k).toFixed(4))
}

// Recall@K chuẩn: |Relevant ∩ TopK| / |Relevant|
function calcRecallAtK(retrieved: number[], expected: number[], k: number): number {
  if (expected.length === 0) return 0
  const topK = retrieved.slice(0, k)
  const expectedSet = new Set(expected)
  const matches = topK.filter((id) => expectedSet.has(id)).length
  return Number((matches / expected.length).toFixed(4))
}

function calcMRR(retrieved: number[], expected: number[]): number {
  const expectedSet = new Set(expected)
  for (let i = 0; i < retrieved.length; i++) {
    if (expectedSet.has(retrieved[i])) {
      return Number((1 / (i + 1)).toFixed(4))
    }
  }
  return 0
}

function calcHitRateAtK(retrieved: number[], expected: number[], k: number): boolean {
  const topK = retrieved.slice(0, k)
  const expectedSet = new Set(expected)
  return topK.some((id) => expectedSet.has(id))
}

function calcNDCGAtK(retrieved: number[], expected: number[], k: number): number {
  const topK = retrieved.slice(0, k)
  const expectedSet = new Set(expected)

  let dcg = 0
  for (let i = 0; i < topK.length; i++) {
    const rel = expectedSet.has(topK[i]) ? 1 : 0
    dcg += rel / Math.log2(i + 2)
  }

  const idealCount = Math.min(k, expected.length)
  if (idealCount === 0) return 0
  let idcg = 0
  for (let i = 0; i < idealCount; i++) {
    idcg += 1 / Math.log2(i + 2)
  }

  return Number((dcg / idcg).toFixed(4))
}

async function loadPrimaryImageMap(productIds: number[]): Promise<Map<number, number>> {
  if (productIds.length === 0) return new Map()
  const pool = await getPool()
  const res = await pool.request().query(`
    SELECT ProductId, ImageId
    FROM (
      SELECT
        ProductId,
        ImageId,
        ROW_NUMBER() OVER (PARTITION BY ProductId ORDER BY IsPrimary DESC, SortOrder ASC, ImageId ASC) AS rn
      FROM dbo.ProductImage
      WHERE ProductId IN (${productIds.join(',')})
    ) ranked
    WHERE rn = 1
  `)
  const map = new Map<number, number>()
  for (const row of res.recordset) {
    map.set(Number(row.ProductId), Number(row.ImageId))
  }
  return map
}

// 3. Hàm chạy đánh giá toàn diện, trung thực 100% trên dữ liệu thật
export async function runAiEvaluation(): Promise<EvaluationReport> {
  const evaluatedCases: EvaluationTestCase[] = []

  // --- A. ĐÁNH GIÁ TÌM KIẾM VĂN BẢN (Text Search: Hybrid LLM + Structured Attributes + Qdrant RRF) ---
  const K_TEXT = 3
  const textResults: EvaluationTestCase[] = await Promise.all(TEXT_TEST_CASES.map(async (tc) => {
    let retrievedIds: number[] = []
    try {
      const hybridRes = await hybridProductSearch(tc.query, K_TEXT)
      retrievedIds = hybridRes.products.map((p) => p.id)
    } catch (err) {
      console.warn(`Text eval ${tc.id} error:`, err instanceof Error ? err.message : String(err))
      retrievedIds = []
    }

    return {
      id: tc.id,
      name: `Tìm kiếm: "${tc.query}"`,
      type: 'text' as const,
      query: tc.query,
      expectedProductIds: tc.expected,
      retrievedProductIds: retrievedIds,
      precision: calcPrecisionAtK(retrievedIds, tc.expected, K_TEXT),
      recall: calcRecallAtK(retrievedIds, tc.expected, K_TEXT),
      reciprocalRank: calcMRR(retrievedIds, tc.expected),
      hit: calcHitRateAtK(retrievedIds, tc.expected, K_TEXT),
    }
  }))

  evaluatedCases.push(...textResults)
  const avgPrecText = Number((textResults.reduce((acc, c) => acc + c.precision, 0) / textResults.length).toFixed(4))
  const avgRecText = Number((textResults.reduce((acc, c) => acc + c.recall, 0) / textResults.length).toFixed(4))
  const avgMrrText = Number((textResults.reduce((acc, c) => acc + c.reciprocalRank, 0) / textResults.length).toFixed(4))

  // --- B. ĐÁNH GIÁ HỆ THỐNG KHUYẾN NGHỊ (Recommendation System: Qdrant Cosine Similarity + Category Priority) ---
  const K_REC = 4
  const recResults = await Promise.all(
    RECOMMENDATION_TEST_CASES.map(async (tc) => {
      let retrievedIds: number[] = []
      try {
        const recs = await getSimilarProducts(tc.targetId, K_REC)
        retrievedIds = recs.map((p) => p.id)
      } catch (err) {
        console.warn(`Rec eval ${tc.id} error:`, err instanceof Error ? err.message : String(err))
        retrievedIds = []
      }

      return {
        id: tc.id,
        name: tc.name,
        type: 'recommendation' as const,
        query: `Sản phẩm gốc #${tc.targetId}`,
        targetId: tc.targetId,
        expectedProductIds: tc.expected,
        retrievedProductIds: retrievedIds,
        precision: calcPrecisionAtK(retrievedIds, tc.expected, K_REC),
        recall: calcRecallAtK(retrievedIds, tc.expected, K_REC),
        reciprocalRank: calcMRR(retrievedIds, tc.expected),
        hit: calcHitRateAtK(retrievedIds, tc.expected, K_REC),
        ndcg: calcNDCGAtK(retrievedIds, tc.expected, K_REC),
      }
    }),
  )

  evaluatedCases.push(...recResults)
  const avgPrecRec = Number((recResults.reduce((acc, c) => acc + c.precision, 0) / recResults.length).toFixed(4))
  const avgRecRec = Number((recResults.reduce((acc, c) => acc + c.recall, 0) / recResults.length).toFixed(4))
  const avgHitRec = Number((recResults.reduce((acc, c) => acc + (c.hit ? 1 : 0), 0) / recResults.length).toFixed(4))
  const avgNdcgRec = Number((recResults.reduce((acc, c) => acc + (c.ndcg ?? 0), 0) / recResults.length).toFixed(4))

  // --- C. ĐÁNH GIÁ TÌM KIẾM HÌNH ẢNH THẬT (Leave-One-Out Image Embedding Retrieval trên Qdrant product_images) ---
  const K_IMG = 3
  const primaryImageMap = await loadPrimaryImageMap(IMAGE_SEARCH_TEST_CASES.map((tc) => tc.targetProductId))
  const imgResults = await Promise.all(
    IMAGE_SEARCH_TEST_CASES.map(async (tc) => {
      const queryImageId = primaryImageMap.get(tc.targetProductId)
      let retrievedIds: number[] = []
      if (queryImageId) {
        try {
          const candidates = await evaluateImageVectorRetrieval(queryImageId, K_IMG)
          retrievedIds = candidates.map((c) => c.productId)
        } catch (err) {
          console.warn(`Image eval ${tc.id} error:`, err instanceof Error ? err.message : String(err))
          retrievedIds = []
        }
      }

      return {
        id: tc.id,
        name: tc.name,
        type: 'image' as const,
        query: queryImageId
          ? `Ảnh thực Product #${tc.targetProductId} (ImageId #${queryImageId})`
          : `Chưa có ảnh cho Product #${tc.targetProductId}`,
        targetId: tc.targetProductId,
        queryImageId,
        expectedProductIds: tc.expected,
        retrievedProductIds: retrievedIds,
        precision: calcPrecisionAtK(retrievedIds, tc.expected, K_IMG),
        recall: calcRecallAtK(retrievedIds, tc.expected, K_IMG),
        reciprocalRank: calcMRR(retrievedIds, tc.expected),
        hit: calcHitRateAtK(retrievedIds, tc.expected, K_IMG),
      }
    }),
  )

  evaluatedCases.push(...imgResults)
  const avgPrecImg = Number((imgResults.reduce((acc, c) => acc + c.precision, 0) / imgResults.length).toFixed(4))
  const avgRecImg = Number((imgResults.reduce((acc, c) => acc + c.recall, 0) / imgResults.length).toFixed(4))
  const avgMrrImg = Number((imgResults.reduce((acc, c) => acc + c.reciprocalRank, 0) / imgResults.length).toFixed(4))

  const overallScore = Number(
    (((avgPrecText + avgMrrText + avgPrecImg + avgMrrImg + avgHitRec + avgNdcgRec) / 6) * 100).toFixed(1),
  )

  return {
    executedAt: new Date().toISOString(),
    methodology: {
      textSearch: 'Hybrid RRF: Phân tích truy vấn LLM + Lọc thuộc tính SQL + Qdrant Vector Search (gemini-embedding-2, 768-dim)',
      imageSearch: 'Leave-One-Out Visual Retrieval trên Qdrant collection product_images (768-dim image embedding, loại trừ chính ảnh truy vấn)',
      recommendation: 'Content-Based Vector Recommendation trên Qdrant (Cosine Similarity ưu tiên cùng danh mục)',
    },
    summary: {
      textSearch: {
        k: K_TEXT,
        precisionAtK: Number((avgPrecText * 100).toFixed(1)),
        recallAtK: Number((avgRecText * 100).toFixed(1)),
        mrr: Number(avgMrrText.toFixed(3)),
        sampleCount: TEXT_TEST_CASES.length,
      },
      imageSearch: {
        k: K_IMG,
        precisionAtK: Number((avgPrecImg * 100).toFixed(1)),
        recallAtK: Number((avgRecImg * 100).toFixed(1)),
        mrr: Number(avgMrrImg.toFixed(3)),
        sampleCount: IMAGE_SEARCH_TEST_CASES.length,
      },
      recommendation: {
        k: K_REC,
        precisionAtK: Number((avgPrecRec * 100).toFixed(1)),
        recallAtK: Number((avgRecRec * 100).toFixed(1)),
        hitRateAtK: Number((avgHitRec * 100).toFixed(1)),
        ndcgAtK: Number(avgNdcgRec.toFixed(3)),
        sampleCount: RECOMMENDATION_TEST_CASES.length,
      },
      overallScore,
    },
    cases: evaluatedCases,
  }
}
