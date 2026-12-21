import { getConfiguredChatModels } from './geminiResilience.js'
import { getPool, sql } from '../config/database.js'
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
  latencyMs?: number
}

export type RepeatedBenchmarkCase = {
  id: string
  name: string
  type: 'text' | 'image' | 'recommendation'
  query: string
  targetId?: number
  queryImageId?: number
  expectedProductIds: number[]
  sampleRetrievedIds: number[]
  repeatCount: number
  passedRuns: number
  passRate: number
  consistencyRate: number
  avgPrecision: number
  avgRecall: number
  avgMrr: number
  avgNdcg?: number
  avgLatencyMs: number
  runOutcomes: boolean[]
}

export type RepeatedBenchmarkSummary = {
  repeatCount: number
  totalScenarios: number
  totalExecutions: number
  totalPassedExecutions: number
  overallPassRate: number
  overallConsistencyRate: number
  byModule: {
    textSearch: { scenarios: number; executions: number; passedExecutions: number; passRate: number; consistencyRate: number; avgLatencyMs: number }
    imageSearch: { scenarios: number; executions: number; passedExecutions: number; passRate: number; consistencyRate: number; avgLatencyMs: number }
    recommendation: { scenarios: number; executions: number; passedExecutions: number; passRate: number; consistencyRate: number; avgLatencyMs: number }
  }
  cases: RepeatedBenchmarkCase[]
}

export type AiModelCard = {
  llmPrimary: string
  llmFallback: string
  embeddingModel: string
  vectorDimension: number
  vectorDatabase: string
  hybridStrategy: string
  imageStrategy: string
  recommendationStrategy: string
}

export type ModuleReliability = {
  passedCount: number
  totalCount: number
  passRate: number
  avgLatencyMs: number
}

export type EvaluationReport = {
  runId?: number
  executedAt: string
  source?: 'database' | 'live'
  modelCard: AiModelCard
  methodology: {
    textSearch: string
    imageSearch: string
    recommendation: string
  }
  reliability: {
    totalPassed: number
    totalCases: number
    overallPassRate: number
    avgLatencyMs: number
    trustVerdict: string
    byModule: {
      textSearch: ModuleReliability
      imageSearch: ModuleReliability
      recommendation: ModuleReliability
    }
  }
  repeatedBenchmark?: RepeatedBenchmarkSummary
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

export type EvaluationRunHistoryItem = {
  runId: number
  runMode: string
  repeatCount: number
  chatModel: string
  embeddingModel: string
  overallScore: number
  executedAt: string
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

const IMAGE_SEARCH_TEST_CASES = [
  { id: 'I01', targetProductId: 21, name: 'Ảnh Tivi TCL 55 inch 4K (truy hồi Tivi 4K)', expected: [21, 22, 23, 24, 42, 44] },
  { id: 'I02', targetProductId: 25, name: 'Ảnh Máy giặt Aqua 11Kg (truy hồi Máy giặt)', expected: [25, 26, 27, 28, 59, 60] },
  { id: 'I03', targetProductId: 29, name: 'Ảnh Tủ lạnh Samsung Inverter (truy hồi Tủ lạnh)', expected: [29, 30, 31, 32, 43, 66] },
  { id: 'I04', targetProductId: 34, name: 'Ảnh Robot hút bụi Xiaomi X20+ (truy hồi Robot hút bụi)', expected: [33, 34, 35, 36, 55] },
  { id: 'I05', targetProductId: 37, name: 'Ảnh Máy lọc không khí Xiaomi (truy hồi Máy lọc không khí)', expected: [37, 38, 39, 40, 57, 58] },
  { id: 'I06', targetProductId: 61, name: 'Ảnh Nồi chiên không dầu Kangaroo 8L (truy hồi Nồi chiên)', expected: [61, 62, 63, 64, 65] },
]

// Bộ 3 kịch bản đại diện mỗi phân hệ để chạy lặp N lần (mặc định N = 20) đo độ ổn định & độ tin cậy mô hình
const REPEATED_TEXT_CASES = [
  { id: 'RT01', name: 'Tìm kiếm: "Tivi 55 inch 4K độ phân giải cao"', query: 'Tivi 55 inch 4K độ phân giải cao', expected: [21, 23, 24, 44] },
  { id: 'RT02', name: 'Tìm kiếm: "Tủ lạnh Samsung Inverter tiết kiệm điện"', query: 'Tủ lạnh Samsung Inverter tiết kiệm điện', expected: [29, 30] },
  { id: 'RT03', name: 'Tìm kiếm: "Máy giặt Inverter khối lượng giặt lớn trên 10kg"', query: 'Máy giặt Inverter khối lượng giặt lớn trên 10kg', expected: [26, 27, 59] },
]

const REPEATED_IMAGE_CASES = [
  { id: 'RI01', targetProductId: 21, name: 'Ảnh Tivi TCL 55 inch 4K (truy hồi Tivi 4K)', expected: [21, 22, 23, 24, 42, 44] },
  { id: 'RI02', targetProductId: 29, name: 'Ảnh Tủ lạnh Samsung Inverter (truy hồi Tủ lạnh)', expected: [29, 30, 31, 32, 43, 66] },
  { id: 'RI03', targetProductId: 34, name: 'Ảnh Robot hút bụi Xiaomi X20+ (truy hồi Robot hút bụi)', expected: [33, 34, 35, 36, 55] },
]

const REPEATED_REC_CASES = [
  { id: 'RR01', targetId: 21, name: 'Gợi ý tương tự TCL 55C6KS 55 inch 4K', expected: [22, 23, 24, 42, 44] },
  { id: 'RR02', targetId: 29, name: 'Gợi ý tương tự Tủ lạnh Samsung Inverter 236L', expected: [30, 31, 32, 43, 66] },
  { id: 'RR03', targetId: 25, name: 'Gợi ý tương tự Máy giặt Aqua 11Kg', expected: [26, 27, 28, 59, 60] },
]

export function getCurrentModelCard(): AiModelCard {
  const chatModels = getConfiguredChatModels()
  return {
    llmPrimary: chatModels[0] || 'gemini-3.5-flash-lite',
    llmFallback: chatModels.slice(1).join(', ') || 'gemini-3.5-flash',
    embeddingModel: 'gemini-embedding-2',
    vectorDimension: 768,
    vectorDatabase: 'Qdrant Cloud / Local (Cosine Similarity)',
    hybridStrategy: 'LLM Structured Extraction + SQL Attribute Filter + Qdrant RRF (K=60) + Similar Recommendations',
    imageStrategy: 'Multimodal Image Embedding (768-dim) + Leave-One-Out Visual Retrieval trên Qdrant',
    recommendationStrategy: 'Content-Based Vector Similarity (Qdrant) + Co-Purchase Collaborative Filtering',
  }
}

function calcPrecisionAtK(retrieved: number[], expected: number[], k: number): number {
  if (k <= 0) return 0
  const topK = retrieved.slice(0, k)
  if (topK.length === 0) return 0
  const expectedSet = new Set(expected)
  const matches = topK.filter((id) => expectedSet.has(id)).length
  return Number((matches / k).toFixed(4))
}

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

/** Tính độ nhất quán (%) dựa trên tỷ lệ trùng tập kết quả Top-K (Jaccard similarity so với tập kết quả phổ biến nhất). */
function calcConsistencyRate(runs: number[][]): { consistencyRate: number; sampleRetrievedIds: number[] } {
  if (runs.length === 0) return { consistencyRate: 0, sampleRetrievedIds: [] }
  const freq = new Map<string, { count: number; ids: number[] }>()
  for (const ids of runs) {
    const key = [...ids].sort((a, b) => a - b).join(',')
    const entry = freq.get(key)
    if (entry) entry.count += 1
    else freq.set(key, { count: 1, ids })
  }
  let modeIds = runs[0]
  let bestCount = -1
  for (const entry of freq.values()) {
    if (entry.count > bestCount) {
      bestCount = entry.count
      modeIds = entry.ids
    }
  }
  const modeSet = new Set(modeIds)
  let totalJaccard = 0
  for (const ids of runs) {
    const curSet = new Set(ids)
    if (modeSet.size === 0 && curSet.size === 0) {
      totalJaccard += 1
      continue
    }
    const union = new Set([...modeSet, ...curSet])
    let inter = 0
    for (const id of curSet) {
      if (modeSet.has(id)) inter += 1
    }
    totalJaccard += union.size > 0 ? inter / union.size : 0
  }
  return {
    consistencyRate: Number(((totalJaccard / runs.length) * 100).toFixed(1)),
    sampleRetrievedIds: modeIds,
  }
}

function summarizeReliability(cases: EvaluationTestCase[]): ModuleReliability {
  const totalCount = cases.length
  const passedCount = cases.filter((c) => c.hit).length
  const passRate = totalCount > 0 ? Number(((passedCount / totalCount) * 100).toFixed(1)) : 0
  const avgLatencyMs = totalCount > 0
    ? Math.round(cases.reduce((sum, c) => sum + (c.latencyMs ?? 0), 0) / totalCount)
    : 0
  return { passedCount, totalCount, passRate, avgLatencyMs }
}

function summarizeRepeatedModule(cases: RepeatedBenchmarkCase[]) {
  const scenarios = cases.length
  const executions = cases.reduce((sum, c) => sum + c.repeatCount, 0)
  const passedExecutions = cases.reduce((sum, c) => sum + c.passedRuns, 0)
  const passRate = executions > 0 ? Number(((passedExecutions / executions) * 100).toFixed(1)) : 0
  const consistencyRate = scenarios > 0
    ? Number((cases.reduce((sum, c) => sum + c.consistencyRate, 0) / scenarios).toFixed(1))
    : 0
  const avgLatencyMs = scenarios > 0
    ? Math.round(cases.reduce((sum, c) => sum + c.avgLatencyMs, 0) / scenarios)
    : 0
  return { scenarios, executions, passedExecutions, passRate, consistencyRate, avgLatencyMs }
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

export async function getEvaluationHistory(limit = 6): Promise<EvaluationRunHistoryItem[]> {
  const pool = await getPool()
  const res = await pool.request()
    .input('limit', sql.Int, Math.max(1, Math.min(20, limit)))
    .query(`
      SELECT TOP (@limit)
        RunId AS runId,
        RunMode AS runMode,
        RepeatCount AS repeatCount,
        ChatModel AS chatModel,
        EmbeddingModel AS embeddingModel,
        OverallScore AS overallScore,
        ExecutedAt AS executedAt
      FROM dbo.AiEvaluationRun
      ORDER BY ExecutedAt DESC, RunId DESC
    `)
  return res.recordset.map((row) => ({
    runId: Number(row.runId),
    runMode: String(row.runMode),
    repeatCount: Number(row.repeatCount ?? 1),
    chatModel: String(row.chatModel),
    embeddingModel: String(row.embeddingModel),
    overallScore: Number(row.overallScore),
    executedAt: new Date(row.executedAt).toISOString(),
  }))
}

export async function getLatestSavedEvaluation(): Promise<EvaluationReport | null> {
  const pool = await getPool()
  const res = await pool.request().query(`
    SELECT TOP (1)
      RunId AS runId,
      ReportJson AS reportJson,
      ExecutedAt AS executedAt
    FROM dbo.AiEvaluationRun
    ORDER BY ExecutedAt DESC, RunId DESC
  `)
  if (!res.recordset.length) return null
  const row = res.recordset[0]
  try {
    const parsed = JSON.parse(String(row.reportJson)) as EvaluationReport
    return {
      ...parsed,
      runId: Number(row.runId),
      executedAt: new Date(row.executedAt).toISOString(),
      source: 'database',
      modelCard: parsed.modelCard ?? getCurrentModelCard(),
    }
  } catch {
    return null
  }
}

export async function saveEvaluationReport(report: EvaluationReport, userId?: number | null): Promise<number> {
  const pool = await getPool()
  const repeatCount = report.repeatedBenchmark?.repeatCount ?? 1
  const runMode = repeatCount > 1 ? 'repeated_benchmark' : 'standard'
  const result = await pool.request()
    .input('runMode', sql.VarChar(30), runMode)
    .input('repeatCount', sql.Int, repeatCount)
    .input('chatModel', sql.NVarChar(100), report.modelCard.llmPrimary)
    .input('fallbackModel', sql.NVarChar(100), report.modelCard.llmFallback)
    .input('embeddingModel', sql.NVarChar(100), report.modelCard.embeddingModel)
    .input('vectorSize', sql.Int, report.modelCard.vectorDimension)
    .input('overallScore', sql.Decimal(5, 2), report.summary.overallScore)
    .input('reportJson', sql.NVarChar(sql.MAX), JSON.stringify(report))
    .input('userId', sql.BigInt, userId ?? null)
    .query(`
      INSERT INTO dbo.AiEvaluationRun (
        RunMode, RepeatCount, ChatModel, FallbackModel, EmbeddingModel,
        VectorSize, OverallScore, ReportJson, ExecutedByUserId, ExecutedAt
      )
      OUTPUT INSERTED.RunId AS runId
      VALUES (
        @runMode, @repeatCount, @chatModel, @fallbackModel, @embeddingModel,
        @vectorSize, @overallScore, @reportJson, @userId, SYSDATETIME()
      )
    `)
  return Number(result.recordset[0].runId)
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) at ${label}`)), ms)
    promise.then(
      (val) => { clearTimeout(timer); resolve(val) },
      (err) => { clearTimeout(timer); reject(err) },
    )
  })
}

async function runRepeatedReliabilityBenchmark(repeatCount: number, primaryImageMap: Map<number, number>): Promise<RepeatedBenchmarkSummary> {
  const safeRepeat = Math.max(3, Math.min(30, Math.floor(repeatCount)))
  const K_TEXT = 3
  const K_IMG = 3
  const K_REC = 4

  // 1. Văn bản: 3 kịch bản × N lần (chạy theo nhóm 2 để ổn định quota API & có timeout bảo vệ)
  const textRepeated: RepeatedBenchmarkCase[] = []
  for (const tc of REPEATED_TEXT_CASES) {
    const runs: Array<{ ids: number[]; hit: boolean; precision: number; recall: number; mrr: number; latencyMs: number }> = []
    const chunkSize = 2
    for (let start = 0; start < safeRepeat; start += chunkSize) {
      const count = Math.min(chunkSize, safeRepeat - start)
      const chunkRes = await Promise.all(
        Array.from({ length: count }, async () => {
          const t0 = Date.now()
          let ids: number[] = []
          try {
            const res = await withTimeout(
              hybridProductSearch(tc.query, K_TEXT, { includeRecommendations: false }),
              12_000,
              `repeat-text-${tc.id}`,
            )
            ids = res.products.map((p) => p.id)
          } catch {
            // Fallback offline parser khi gói free API bị quá tải tạm thời
            try {
              const fallbackRes = await withTimeout(
                hybridProductSearch(tc.query, K_TEXT, { parser: 'rule', includeRecommendations: false }),
                8_000,
                `repeat-text-fallback-${tc.id}`,
              )
              ids = fallbackRes.products.map((p) => p.id)
            } catch {
              ids = []
            }
          }
          const latencyMs = Date.now() - t0
          return {
            ids,
            hit: calcHitRateAtK(ids, tc.expected, K_TEXT),
            precision: calcPrecisionAtK(ids, tc.expected, K_TEXT),
            recall: calcRecallAtK(ids, tc.expected, K_TEXT),
            mrr: calcMRR(ids, tc.expected),
            latencyMs,
          }
        }),
      )
      runs.push(...chunkRes)
      if (start + chunkSize < safeRepeat) {
        await new Promise((r) => setTimeout(r, 250))
      }
    }

    const passedRuns = runs.filter((r) => r.hit).length
    const { consistencyRate, sampleRetrievedIds } = calcConsistencyRate(runs.map((r) => r.ids))
    textRepeated.push({
      id: tc.id,
      name: tc.name,
      type: 'text',
      query: tc.query,
      expectedProductIds: tc.expected,
      sampleRetrievedIds,
      repeatCount: safeRepeat,
      passedRuns,
      passRate: Number(((passedRuns / safeRepeat) * 100).toFixed(1)),
      consistencyRate,
      avgPrecision: Number(((runs.reduce((s, r) => s + r.precision, 0) / safeRepeat) * 100).toFixed(1)),
      avgRecall: Number(((runs.reduce((s, r) => s + r.recall, 0) / safeRepeat) * 100).toFixed(1)),
      avgMrr: Number((runs.reduce((s, r) => s + r.mrr, 0) / safeRepeat).toFixed(3)),
      avgLatencyMs: Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / safeRepeat),
      runOutcomes: runs.map((r) => r.hit),
    })
  }

  // 2. Hình ảnh: 3 kịch bản × N lần (truy hồi Leave-One-Out trên Qdrant, 0 tốn Gemini API)
  const imageRepeated: RepeatedBenchmarkCase[] = []
  for (const tc of REPEATED_IMAGE_CASES) {
    const queryImageId = primaryImageMap.get(tc.targetProductId)
    const runs: Array<{ ids: number[]; hit: boolean; precision: number; recall: number; mrr: number; latencyMs: number }> = []
    for (let start = 0; start < safeRepeat; start += 5) {
      const count = Math.min(5, safeRepeat - start)
      const chunkRes = await Promise.all(
        Array.from({ length: count }, async () => {
          const t0 = Date.now()
          let ids: number[] = []
          if (queryImageId) {
            try {
              const candidates = await withTimeout(
                evaluateImageVectorRetrieval(queryImageId, K_IMG),
                8_000,
                `repeat-img-${tc.id}`,
              )
              ids = candidates.map((c) => c.productId)
            } catch {
              ids = []
            }
          }
          const latencyMs = Date.now() - t0
          return {
            ids,
            hit: calcHitRateAtK(ids, tc.expected, K_IMG),
            precision: calcPrecisionAtK(ids, tc.expected, K_IMG),
            recall: calcRecallAtK(ids, tc.expected, K_IMG),
            mrr: calcMRR(ids, tc.expected),
            latencyMs,
          }
        }),
      )
      runs.push(...chunkRes)
    }

    const passedRuns = runs.filter((r) => r.hit).length
    const { consistencyRate, sampleRetrievedIds } = calcConsistencyRate(runs.map((r) => r.ids))
    imageRepeated.push({
      id: tc.id,
      name: tc.name,
      type: 'image',
      query: queryImageId ? `Ảnh thực Product #${tc.targetProductId} (ImageId #${queryImageId})` : `Product #${tc.targetProductId}`,
      targetId: tc.targetProductId,
      queryImageId,
      expectedProductIds: tc.expected,
      sampleRetrievedIds,
      repeatCount: safeRepeat,
      passedRuns,
      passRate: Number(((passedRuns / safeRepeat) * 100).toFixed(1)),
      consistencyRate,
      avgPrecision: Number(((runs.reduce((s, r) => s + r.precision, 0) / safeRepeat) * 100).toFixed(1)),
      avgRecall: Number(((runs.reduce((s, r) => s + r.recall, 0) / safeRepeat) * 100).toFixed(1)),
      avgMrr: Number((runs.reduce((s, r) => s + r.mrr, 0) / safeRepeat).toFixed(3)),
      avgLatencyMs: Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / safeRepeat),
      runOutcomes: runs.map((r) => r.hit),
    })
  }

  // 3. Khuyến nghị: 3 kịch bản × N lần (truy hồi Content-Based Vector trên Qdrant, 0 tốn Gemini API)
  const recRepeated: RepeatedBenchmarkCase[] = []
  for (const tc of REPEATED_REC_CASES) {
    const runs: Array<{ ids: number[]; hit: boolean; precision: number; recall: number; mrr: number; ndcg: number; latencyMs: number }> = []
    for (let start = 0; start < safeRepeat; start += 5) {
      const count = Math.min(5, safeRepeat - start)
      const chunkRes = await Promise.all(
        Array.from({ length: count }, async () => {
          const t0 = Date.now()
          let ids: number[] = []
          try {
            const recs = await withTimeout(getSimilarProducts(tc.targetId, K_REC), 8_000, `repeat-rec-${tc.id}`)
            ids = recs.map((p) => p.id)
          } catch {
            ids = []
          }
          const latencyMs = Date.now() - t0
          return {
            ids,
            hit: calcHitRateAtK(ids, tc.expected, K_REC),
            precision: calcPrecisionAtK(ids, tc.expected, K_REC),
            recall: calcRecallAtK(ids, tc.expected, K_REC),
            mrr: calcMRR(ids, tc.expected),
            ndcg: calcNDCGAtK(ids, tc.expected, K_REC),
            latencyMs,
          }
        }),
      )
      runs.push(...chunkRes)
    }

    const passedRuns = runs.filter((r) => r.hit).length
    const { consistencyRate, sampleRetrievedIds } = calcConsistencyRate(runs.map((r) => r.ids))
    recRepeated.push({
      id: tc.id,
      name: tc.name,
      type: 'recommendation',
      query: `Sản phẩm gốc #${tc.targetId}`,
      targetId: tc.targetId,
      expectedProductIds: tc.expected,
      sampleRetrievedIds,
      repeatCount: safeRepeat,
      passedRuns,
      passRate: Number(((passedRuns / safeRepeat) * 100).toFixed(1)),
      consistencyRate,
      avgPrecision: Number(((runs.reduce((s, r) => s + r.precision, 0) / safeRepeat) * 100).toFixed(1)),
      avgRecall: Number(((runs.reduce((s, r) => s + r.recall, 0) / safeRepeat) * 100).toFixed(1)),
      avgMrr: Number((runs.reduce((s, r) => s + r.mrr, 0) / safeRepeat).toFixed(3)),
      avgNdcg: Number((runs.reduce((s, r) => s + r.ndcg, 0) / safeRepeat).toFixed(3)),
      avgLatencyMs: Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / safeRepeat),
      runOutcomes: runs.map((r) => r.hit),
    })
  }

  const allCases = [...textRepeated, ...imageRepeated, ...recRepeated]
  const textMod = summarizeRepeatedModule(textRepeated)
  const imgMod = summarizeRepeatedModule(imageRepeated)
  const recMod = summarizeRepeatedModule(recRepeated)
  const totalExecutions = textMod.executions + imgMod.executions + recMod.executions
  const totalPassedExecutions = textMod.passedExecutions + imgMod.passedExecutions + recMod.passedExecutions

  return {
    repeatCount: safeRepeat,
    totalScenarios: allCases.length,
    totalExecutions,
    totalPassedExecutions,
    overallPassRate: totalExecutions > 0 ? Number(((totalPassedExecutions / totalExecutions) * 100).toFixed(1)) : 0,
    overallConsistencyRate: allCases.length > 0
      ? Number((allCases.reduce((s, c) => s + c.consistencyRate, 0) / allCases.length).toFixed(1))
      : 0,
    byModule: {
      textSearch: textMod,
      imageSearch: imgMod,
      recommendation: recMod,
    },
    cases: allCases,
  }
}

export async function runAiEvaluation(options?: {
  userId?: number | null
  saveToDb?: boolean
  repeatCount?: number
}): Promise<EvaluationReport> {
  const evaluatedCases: EvaluationTestCase[] = []
  const modelCard = getCurrentModelCard()
  const repeatCount = Math.max(3, Math.min(30, Math.floor(options?.repeatCount ?? 20)))

  // --- A. ĐÁNH GIÁ TÌM KIẾM VĂN BẢN (10 kịch bản Ground-Truth) ---
  const K_TEXT = 3
  const textResults: EvaluationTestCase[] = []
  const batchSize = 4
  for (let i = 0; i < TEXT_TEST_CASES.length; i += batchSize) {
    const batch = TEXT_TEST_CASES.slice(i, i + batchSize)
    const batchResults = await Promise.all(batch.map(async (tc) => {
      const t0 = Date.now()
      let retrievedIds: number[] = []
      try {
        const hybridRes = await withTimeout(
          hybridProductSearch(tc.query, K_TEXT, { includeRecommendations: false }),
          12_000,
          `eval-text-${tc.id}`,
        )
        retrievedIds = hybridRes.products.map((p) => p.id)
      } catch (err) {
        console.warn(`Text eval ${tc.id} timeout/error, retrying rule parser:`, err instanceof Error ? err.message : String(err))
        try {
          const fallbackRes = await withTimeout(
            hybridProductSearch(tc.query, K_TEXT, { parser: 'rule', includeRecommendations: false }),
            8_000,
            `eval-text-fallback-${tc.id}`,
          )
          retrievedIds = fallbackRes.products.map((p) => p.id)
        } catch {
          retrievedIds = []
        }
      }
      const latencyMs = Date.now() - t0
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
        latencyMs,
      }
    }))
    textResults.push(...batchResults)
  }

  evaluatedCases.push(...textResults)
  const avgPrecText = Number((textResults.reduce((acc, c) => acc + c.precision, 0) / textResults.length).toFixed(4))
  const avgRecText = Number((textResults.reduce((acc, c) => acc + c.recall, 0) / textResults.length).toFixed(4))
  const avgMrrText = Number((textResults.reduce((acc, c) => acc + c.reciprocalRank, 0) / textResults.length).toFixed(4))

  // --- B. ĐÁNH GIÁ HỆ THỐNG KHUYẾN NGHỊ (6 kịch bản Ground-Truth) ---
  const K_REC = 4
  const recResults = await Promise.all(
    RECOMMENDATION_TEST_CASES.map(async (tc) => {
      const t0 = Date.now()
      let retrievedIds: number[] = []
      try {
        const recs = await getSimilarProducts(tc.targetId, K_REC)
        retrievedIds = recs.map((p) => p.id)
      } catch (err) {
        console.warn(`Rec eval ${tc.id} error:`, err instanceof Error ? err.message : String(err))
        retrievedIds = []
      }
      const latencyMs = Date.now() - t0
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
        latencyMs,
      }
    }),
  )

  evaluatedCases.push(...recResults)
  const avgPrecRec = Number((recResults.reduce((acc, c) => acc + c.precision, 0) / recResults.length).toFixed(4))
  const avgRecRec = Number((recResults.reduce((acc, c) => acc + c.recall, 0) / recResults.length).toFixed(4))
  const avgHitRec = Number((recResults.reduce((acc, c) => acc + (c.hit ? 1 : 0), 0) / recResults.length).toFixed(4))
  const avgNdcgRec = Number((recResults.reduce((acc, c) => acc + (c.ndcg ?? 0), 0) / recResults.length).toFixed(4))

  // --- C. ĐÁNH GIÁ TÌM KIẾM HÌNH ẢNH THẬT (6 kịch bản Ground-Truth) ---
  const K_IMG = 3
  const allImgIds = [...new Set([...IMAGE_SEARCH_TEST_CASES.map((tc) => tc.targetProductId), ...REPEATED_IMAGE_CASES.map((tc) => tc.targetProductId)])]
  const primaryImageMap = await loadPrimaryImageMap(allImgIds)
  const imgResults = await Promise.all(
    IMAGE_SEARCH_TEST_CASES.map(async (tc) => {
      const t0 = Date.now()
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
      const latencyMs = Date.now() - t0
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
        latencyMs,
      }
    }),
  )

  evaluatedCases.push(...imgResults)
  const avgPrecImg = Number((imgResults.reduce((acc, c) => acc + c.precision, 0) / imgResults.length).toFixed(4))
  const avgRecImg = Number((imgResults.reduce((acc, c) => acc + c.recall, 0) / imgResults.length).toFixed(4))
  const avgMrrImg = Number((imgResults.reduce((acc, c) => acc + c.reciprocalRank, 0) / imgResults.length).toFixed(4))

  // --- D. KIỂM THỬ ĐỘ ỔN ĐỊNH LẶP LẠI (3 kịch bản/phân hệ × N lần lặp) ---
  const repeatedBenchmark = await runRepeatedReliabilityBenchmark(repeatCount, primaryImageMap)

  const overallScore = Number(
    (((avgPrecText + avgMrrText + avgPrecImg + avgMrrImg + avgHitRec + avgNdcgRec) / 6) * 100).toFixed(1),
  )

  const textRel = summarizeReliability(textResults)
  const imgRel = summarizeReliability(imgResults)
  const recRel = summarizeReliability(recResults)
  const totalPassed = textRel.passedCount + imgRel.passedCount + recRel.passedCount
  const totalCases = evaluatedCases.length
  const overallPassRate = totalCases > 0 ? Number(((totalPassed / totalCases) * 100).toFixed(1)) : 0
  const avgLatencyMs = totalCases > 0
    ? Math.round(evaluatedCases.reduce((sum, c) => sum + (c.latencyMs ?? 0), 0) / totalCases)
    : 0

  const trustVerdict = repeatedBenchmark.overallPassRate >= 90 && overallScore >= 75
    ? `Đạt chuẩn tin cậy cao (${repeatedBenchmark.totalPassedExecutions}/${repeatedBenchmark.totalExecutions} lượt chạy đúng)`
    : overallPassRate >= 70
      ? 'Đạt mức khả dụng — Cần tiếp tục tối ưu dữ liệu thuộc tính'
      : 'Cần kiểm tra lại kết nối Vector DB / API key'

  const report: EvaluationReport = {
    executedAt: new Date().toISOString(),
    source: 'live',
    modelCard,
    methodology: {
      textSearch: `Hybrid RRF: Phân tích truy vấn LLM (${modelCard.llmPrimary}) + Lọc thuộc tính SQL + Qdrant Vector (${modelCard.embeddingModel}, ${modelCard.vectorDimension}-dim)`,
      imageSearch: `Leave-One-Out Visual Retrieval trên Qdrant collection product_images (${modelCard.embeddingModel} ${modelCard.vectorDimension}-dim, loại trừ chính ảnh truy vấn)`,
      recommendation: 'Content-Based Vector Recommendation trên Qdrant (Cosine Similarity ưu tiên cùng danh mục) kết hợp Collaborative Filtering',
    },
    reliability: {
      totalPassed,
      totalCases,
      overallPassRate,
      avgLatencyMs,
      trustVerdict,
      byModule: {
        textSearch: textRel,
        imageSearch: imgRel,
        recommendation: recRel,
      },
    },
    repeatedBenchmark,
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

  if (options?.saveToDb !== false) {
    try {
      const runId = await saveEvaluationReport(report, options?.userId ?? null)
      report.runId = runId
    } catch (err) {
      console.warn('Could not persist AI evaluation report to DB:', err instanceof Error ? err.message : String(err))
    }
  }

  return report
}
