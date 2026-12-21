import type { NextFunction, Request, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import { getImageIndexStatus, indexProductImageCatalog } from '../services/imageSearchService.js'
import { getGeminiPoolStatus, probeGeminiKeys } from '../services/geminiResilience.js'
import { getRagStatus, indexProductCatalog } from '../services/ragIndexService.js'
import {
  getEvaluationHistory,
  getLatestSavedEvaluation,
  runAiEvaluation,
} from '../services/aiEvaluationService.js'

export async function getCatalogIndexStatus(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getRagStatus() })
  } catch (error) {
    next(error)
  }
}

export async function reindexCatalog(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await indexProductCatalog() })
  } catch (error) {
    next(error)
  }
}

export async function getCatalogImageIndexStatus(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getImageIndexStatus() })
  } catch (error) {
    next(error)
  }
}

export async function reindexCatalogImages(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await indexProductImageCatalog() })
  } catch (error) {
    next(error)
  }
}

let evaluationInFlight: Promise<Awaited<ReturnType<typeof runAiEvaluation>>> | null = null

export async function getAiEvaluationReport(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    let report = await getLatestSavedEvaluation()
    // Chỉ chạy lần đầu duy nhất nếu CSDL chưa có bản báo cáo nào; các lần sau đọc thẳng bản đã lưu ổn định.
    if (!report) {
      evaluationInFlight ??= runAiEvaluation({ userId: request.user?.userId ?? null, saveToDb: true })
        .finally(() => { evaluationInFlight = null })
      report = await evaluationInFlight
    }
    const history = await getEvaluationHistory(6).catch(() => [])
    response.json({ data: report, history })
  } catch (error) {
    next(error)
  }
}

export async function getGeminiKeyPoolStatus(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: getGeminiPoolStatus() })
  } catch (error) {
    next(error)
  }
}

export async function probeGeminiKeyPool(request: Request, response: Response, next: NextFunction) {
  try {
    const includeEmbedding = request.query?.includeEmbedding !== 'false'
    response.json({ data: await probeGeminiKeys({ includeEmbedding, printLog: true }) })
  } catch (error) {
    next(error)
  }
}

export async function runAiEvaluationBenchmark(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const rawRepeat = Number(request.body?.repeatCount ?? 20)
    const repeatCount = Number.isInteger(rawRepeat) ? Math.max(3, Math.min(30, rawRepeat)) : 20
    evaluationInFlight ??= runAiEvaluation({ userId: request.user?.userId ?? null, saveToDb: true, repeatCount })
      .finally(() => { evaluationInFlight = null })
    const report = await evaluationInFlight
    const history = await getEvaluationHistory(6).catch(() => [])
    response.json({ data: report, history })
  } catch (error) {
    next(error)
  }
}
