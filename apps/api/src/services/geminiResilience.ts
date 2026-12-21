import dns from 'node:dns'
import net from 'node:net'
import { GoogleGenAI } from '@google/genai'

// Tắt Happy Eyeballs (16 socket song song) và ưu tiên IPv4 để tránh nghẽn TLS / UND_ERR_CONNECT_TIMEOUT trên Windows & Wi-Fi
try {
  dns.setDefaultResultOrder('ipv4first')
  net.setDefaultAutoSelectFamily(false)
} catch {
  // Bỏ qua nếu môi trường Node không hỗ trợ
}

const defaultChatModel = 'gemini-3.5-flash-lite'
const defaultFallbackModel = 'gemini-3.5-flash'
const defaultEmbeddingModel = 'gemini-embedding-2'

const RPM_COOLDOWN_MS = 65_000
const RPD_COOLDOWN_MS = 45 * 60_000
const TRANSIENT_COOLDOWN_MS = 15_000
const MODEL_OVERLOADED_COOLDOWN_MS = 60_000
const MODEL_UNAVAILABLE_COOLDOWN_MS = 10 * 60_000
const PROBE_TIMEOUT_MS = 18_000
const EMBED_ATTEMPT_TIMEOUT_MS = 18_000
const CHAT_ATTEMPT_TIMEOUT_MS = 30_000

const retryableStatuses = new Set([429, 500, 502, 503, 504])
const retryableNetworkCodes = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'FETCH_ERROR',
])

export type GeminiErrorKind =
  | 'invalid_key'
  | 'rpd_quota'
  | 'rpm_or_overloaded'
  | 'transient'
  | 'model_unavailable'
  | 'non_retryable'

export type GeminiExecutionMeta = {
  keyIndex: number
  keyLabel: string
  scope: string
}

type ScopeCooldown = {
  until: number
  reason: 'rpm' | 'rpd' | 'transient'
  message: string
}

type KeyStartupCheck = {
  status: 'ok' | 'cooldown' | 'disabled' | 'error' | 'unchecked'
  latencyMs: number | null
  model: string | null
  embeddingOk: boolean | null
  detail: string | null
  checkedAt: string | null
}

type KeyEntry = {
  index: number
  label: string
  apiKey: string
  client: GoogleGenAI
  disabled: boolean
  disabledReason: string | null
  scopeCooldowns: Map<string, ScopeCooldown>
  totalCalls: number
  successCount: number
  failCount: number
  lastUsedAt: string | null
  lastSuccessAt: string | null
  lastErrorAt: string | null
  lastErrorKind: GeminiErrorKind | null
  lastLatencyMs: number | null
  startupCheck: KeyStartupCheck
}

export class AiServiceUnavailableError extends Error {
  constructor() {
    super('Dịch vụ AI đang quá tải hoặc tạm thời gián đoạn. Vui lòng thử lại sau ít phút.')
    this.name = 'AiServiceUnavailableError'
  }
}

// ---------------------------------------------------------------------------
// Bounded TTL Cache (dùng chung cho embedding, parse query, ảnh...)
// ---------------------------------------------------------------------------

export type CacheStats = {
  name: string
  size: number
  maxEntries: number
  ttlMs: number
  hits: number
  misses: number
}

const registeredCaches = new Map<string, TtlCache<unknown>>()

export class TtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>()
  private hits = 0
  private misses = 0

  constructor(
    public readonly name: string,
    private readonly ttlMs: number,
    private readonly maxEntries = 250,
  ) {
    registeredCaches.set(name, this as TtlCache<unknown>)
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key)
    if (!entry) {
      this.misses += 1
      return undefined
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key)
      this.misses += 1
      return undefined
    }
    // Refresh LRU order
    this.store.delete(key)
    this.store.set(key, entry)
    this.hits += 1
    return entry.value
  }

  set(key: string, value: T): void {
    const now = Date.now()
    if (this.store.has(key)) {
      this.store.delete(key)
    } else if (this.store.size >= this.maxEntries) {
      // Evict expired first, otherwise oldest
      for (const [k, v] of this.store.entries()) {
        if (v.expiresAt <= now) this.store.delete(k)
      }
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value
        if (oldestKey === undefined) break
        this.store.delete(oldestKey)
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs })
  }

  clear(): void {
    this.store.clear()
  }

  getStats(): CacheStats {
    const now = Date.now()
    for (const [k, v] of this.store.entries()) {
      if (v.expiresAt <= now) this.store.delete(k)
    }
    return {
      name: this.name,
      size: this.store.size,
      maxEntries: this.maxEntries,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
    }
  }
}

// ---------------------------------------------------------------------------
// Pool state & configuration
// ---------------------------------------------------------------------------

let poolSignature = ''
let keyPool: KeyEntry[] = []
const rrCursorByScope = new Map<string, number>()
const modelUnavailableUntil = new Map<string, number>()

function parseConfiguredApiKeys(): string[] {
  const rawList = process.env.GEMINI_API_KEYS ?? ''
  const singleKey = process.env.GEMINI_API_KEY ?? ''

  const items = [
    ...rawList.split(/[\s,;]+/),
    singleKey.trim(),
  ]
    .map((item) => item.trim())
    .filter(Boolean)

  const unique: string[] = []
  for (const key of items) {
    if (!unique.includes(key)) unique.push(key)
  }
  return unique
}

function ensurePool(): KeyEntry[] {
  const keys = parseConfiguredApiKeys()
  const signature = keys.join('|')
  if (signature !== poolSignature) {
    poolSignature = signature
    keyPool = keys.map((apiKey, index) => ({
      index,
      label: `key#${index + 1}`,
      apiKey,
      client: new GoogleGenAI({ apiKey }),
      disabled: false,
      disabledReason: null,
      scopeCooldowns: new Map(),
      totalCalls: 0,
      successCount: 0,
      failCount: 0,
      lastUsedAt: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorKind: null,
      lastLatencyMs: null,
      startupCheck: {
        status: 'unchecked',
        latencyMs: null,
        model: null,
        embeddingOk: null,
        detail: null,
        checkedAt: null,
      },
    }))
    rrCursorByScope.clear()
    modelUnavailableUntil.clear()
  }
  return keyPool
}

export function resetGeminiPoolState(): void {
  poolSignature = ''
  keyPool = []
  rrCursorByScope.clear()
  modelUnavailableUntil.clear()
}

export function hasConfiguredGeminiKeys(): boolean {
  return ensurePool().length > 0
}

export function getGeminiKeyCount(): number {
  return ensurePool().length
}

export function getConfiguredChatModels(): string[] {
  const cleanModel = (value: string | undefined) => {
    const trimmed = (value ?? '').trim()
    return trimmed && trimmed !== 'undefined' && trimmed !== 'null' ? trimmed : ''
  }

  const rawModels = process.env.GEMINI_CHAT_MODELS ?? ''
  const explicitList = rawModels
    .split(/[,;\n]+/)
    .map((item) => cleanModel(item))
    .filter(Boolean)

  const envPrimary = cleanModel(process.env.GEMINI_CHAT_MODEL)
  const envFallback = cleanModel(process.env.GEMINI_FALLBACK_MODEL)

  const combined = explicitList.length > 0
    ? [
      ...(envPrimary ? [envPrimary] : []),
      ...explicitList,
      ...(envFallback ? [envFallback] : []),
    ]
    : [
      envPrimary || defaultChatModel,
      envFallback || defaultFallbackModel,
    ]

  return combined.filter((model, index, items) => Boolean(model) && items.indexOf(model) === index)
}

function sanitizeMessage(text: string): string {
  let safe = String(text ?? '')
  for (const entry of keyPool) {
    if (entry.apiKey && safe.includes(entry.apiKey)) {
      safe = safe.split(entry.apiKey).join(`[${entry.label}]`)
    }
  }
  return safe.replace(/\s+/g, ' ').trim().slice(0, 260)
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

function extractNumericField(error: unknown, key: 'status' | 'code'): number | undefined {
  if (!error || typeof error !== 'object' || !(key in error)) return undefined
  const value = (error as Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function extractStringCode(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const record = error as Record<string, unknown>
  if (typeof record.code === 'string') return record.code
  if (record.cause && typeof record.cause === 'object' && typeof (record.cause as Record<string, unknown>).code === 'string') {
    return String((record.cause as Record<string, unknown>).code)
  }
  return ''
}

function extractErrorText(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) {
    const causeText = error.cause ? ` ${extractErrorText(error.cause)}` : ''
    return `${error.name}: ${error.message}${causeText}`
  }
  if (error && typeof error === 'object') {
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }
  return String(error ?? '')
}

function extractHttpStatus(error: unknown, text: string): number | undefined {
  const direct = extractNumericField(error, 'status') ?? extractNumericField(error, 'code')
  if (direct !== undefined) return direct

  const match = text.match(/"code"\s*:\s*(\d{3})|status(?:\s*code)?[:=\s]+(\d{3})|\bHTTP\s+(\d{3})\b/i)
  if (match) {
    const parsed = Number(match[1] ?? match[2] ?? match[3])
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function classifyGeminiError(error: unknown): {
  kind: GeminiErrorKind
  status?: number
  summary: string
} {
  const rawText = extractErrorText(error)
  const lower = rawText.toLowerCase()
  const status = extractHttpStatus(error, rawText)
  const netCode = extractStringCode(error).toUpperCase()
  const summary = sanitizeMessage(rawText)

  // 1. Model not found / unsupported (404) -> đổi model, KHÔNG khóa key
  if (
    status === 404
    || lower.includes('not_found')
    || /models\/[^\s]+ is not found|not supported for (generatecontent|embedcontent)/i.test(rawText)
  ) {
    return { kind: 'model_unavailable', status, summary }
  }

  // 2. API Key sai / hết hạn / bị khóa / bị thu hồi (400 invalid key, 401, 403 permission)
  const looksLikeQuota = /quota|rate[_\s-]?limit|resource_exhausted|too many requests|per[_\s-]?day|per[_\s-]?minute|rpm|rpd|tpm/i.test(lower)
  const looksLikeInvalidKey = /api[_\s-]?key[_\s-]?invalid|api key not valid|invalid api key|api[_\s-]?key[_\s-]?expired|expired api key|key.*revoked|key.*leaked|key.*suspended|consumer.*suspended|permission_denied|unauthenticated|service_disabled|api has not been used|not authorized/i.test(lower)

  if (
    status === 401
    || (status === 400 && looksLikeInvalidKey)
    || (status === 403 && !looksLikeQuota)
    || (looksLikeInvalidKey && !looksLikeQuota)
  ) {
    return { kind: 'invalid_key', status, summary }
  }

  // 3. Hết hạn mức ngày (RPD)
  const looksLikeDailyQuota = /per[_\s-]?day|daily|requestsperday|\brpd\b|generate_content_free_tier_requests.*day|free_tier_requests.*day|quota.*day|limit:\s*0/i.test(lower)
  if ((status === 429 || status === 403 || looksLikeQuota) && looksLikeDailyQuota) {
    return { kind: 'rpd_quota', status, summary }
  }

  // 4. Quá tải theo phút (RPM) hoặc server quá tải (503)
  if (
    status === 429
    || status === 503
    || looksLikeQuota
    || lower.includes('overloaded')
    || lower.includes('service unavailable')
    || lower.includes('model is overloaded')
  ) {
    return { kind: 'rpm_or_overloaded', status, summary }
  }

  // 5. Lỗi tạm thời (500, 502, 504, mạng, timeout)
  if (
    (status !== undefined && retryableStatuses.has(status))
    || retryableNetworkCodes.has(netCode)
    || lower.includes('fetch failed')
    || lower.includes('econnreset')
    || lower.includes('etimedout')
    || lower.includes('socket hang up')
    || lower.includes('timeout')
    || lower.includes('network')
  ) {
    return { kind: 'transient', status, summary }
  }

  return { kind: 'non_retryable', status, summary }
}

// ---------------------------------------------------------------------------
// Key scheduling (Round-Robin + Cooldowns)
// ---------------------------------------------------------------------------

function cleanupExpiredCooldowns(entry: KeyEntry, now: number) {
  for (const [scope, cd] of entry.scopeCooldowns.entries()) {
    if (cd.until <= now) entry.scopeCooldowns.delete(scope)
  }
}

function getActiveCooldown(entry: KeyEntry, scope: string, now: number): ScopeCooldown | undefined {
  const cd = entry.scopeCooldowns.get(scope)
  if (!cd) return undefined
  if (cd.until <= now) {
    entry.scopeCooldowns.delete(scope)
    return undefined
  }
  return cd
}

function getRoundRobinOrder(pool: KeyEntry[], scope: string): KeyEntry[] {
  if (pool.length <= 1) return [...pool]
  const cursor = (rrCursorByScope.get(scope) ?? 0) % pool.length
  rrCursorByScope.set(scope, (cursor + 1) % pool.length)
  return [...pool.slice(cursor), ...pool.slice(0, cursor)]
}

function applyFailureState(entry: KeyEntry, scope: string, kind: GeminiErrorKind, summary: string) {
  const now = Date.now()
  entry.failCount += 1
  entry.lastErrorAt = new Date(now).toISOString()
  entry.lastErrorKind = kind

  if (kind === 'invalid_key') {
    entry.disabled = true
    entry.disabledReason = summary || 'API key không hợp lệ hoặc bị khóa'
    console.warn(`[Gemini Pool] ${entry.label} bị lỗi/khóa (${summary}) -> loại khỏi pool cho tới khi restart.`)
    return
  }

  if (kind === 'rpd_quota') {
    entry.scopeCooldowns.set(scope, {
      until: now + RPD_COOLDOWN_MS,
      reason: 'rpd',
      message: summary,
    })
    console.warn(`[Gemini Pool] ${entry.label} (${scope}) chạm hạn mức ngày (RPD) -> nghỉ ${Math.round(RPD_COOLDOWN_MS / 60_000)} phút, chuyển ngay sang key kế tiếp.`)
    return
  }

  if (kind === 'rpm_or_overloaded') {
    entry.scopeCooldowns.set(scope, {
      until: now + RPM_COOLDOWN_MS,
      reason: 'rpm',
      message: summary,
    })
    console.warn(`[Gemini Pool] ${entry.label} (${scope}) chạm RPM/503 -> nghỉ ${Math.round(RPM_COOLDOWN_MS / 1_000)}s, chuyển ngay sang key kế tiếp.`)
    return
  }

  if (kind === 'transient') {
    entry.scopeCooldowns.set(scope, {
      until: now + TRANSIENT_COOLDOWN_MS,
      reason: 'transient',
      message: summary,
    })
    console.warn(`[Gemini Pool] ${entry.label} (${scope}) lỗi tạm thời -> chuyển ngay sang key kế tiếp.`)
  }
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function executeOnEntry<T>(
  entry: KeyEntry,
  scope: string,
  operation: (client: GoogleGenAI, meta: GeminiExecutionMeta) => Promise<T>,
  timeoutMs = CHAT_ATTEMPT_TIMEOUT_MS,
): Promise<T> {
  const startedAt = Date.now()
  entry.totalCalls += 1
  entry.lastUsedAt = new Date(startedAt).toISOString()

  const result = await withTimeout(
    operation(entry.client, {
      keyIndex: entry.index,
      keyLabel: entry.label,
      scope,
    }),
    timeoutMs,
    `${entry.label}/${scope}`,
  )

  const finishedAt = Date.now()
  entry.successCount += 1
  entry.lastSuccessAt = new Date(finishedAt).toISOString()
  entry.lastLatencyMs = finishedAt - startedAt
  entry.scopeCooldowns.delete(scope)
  if (entry.startupCheck.status === 'error' || entry.startupCheck.status === 'cooldown') {
    entry.startupCheck.status = 'ok'
    entry.startupCheck.latencyMs = entry.lastLatencyMs
    entry.startupCheck.detail = null
  }
  return result
}

// ---------------------------------------------------------------------------
// Public execution APIs (Embedding + Chat Multi-Model)
// ---------------------------------------------------------------------------

/**
 * Chạy thao tác Gemini cố định 1 model (vd: gemini-embedding-2) với cơ chế
 * Round-Robin + Failover tức thì qua toàn bộ các key khỏe trong pool.
 */
export async function runWithGeminiKey<T>(
  scope: string,
  operation: (client: GoogleGenAI, meta: GeminiExecutionMeta) => Promise<T>,
): Promise<T> {
  const pool = ensurePool()
  if (pool.length === 0) {
    throw new Error('Missing required environment variable: GEMINI_API_KEYS or GEMINI_API_KEY')
  }

  const now = Date.now()
  const ordered = getRoundRobinOrder(pool, scope)
  const healthy: KeyEntry[] = []
  const cooledDown: Array<{ entry: KeyEntry; cooldown: ScopeCooldown }> = []

  for (const entry of ordered) {
    if (entry.disabled) continue
    const cd = getActiveCooldown(entry, scope, now)
    if (!cd) {
      healthy.push(entry)
    } else {
      cooledDown.push({ entry, cooldown: cd })
    }
  }

  const triedInThisCall = new Set<number>()
  let lastError: unknown

  // Pass 1: Thử ngay lập tức tất cả key khỏe theo thứ tự Round-Robin (không chờ backoff)
  for (const entry of healthy) {
    triedInThisCall.add(entry.index)
    try {
      return await executeOnEntry(entry, scope, operation, EMBED_ATTEMPT_TIMEOUT_MS)
    } catch (error) {
      lastError = error
      const classified = classifyGeminiError(error)
      if (classified.kind === 'non_retryable') throw error
      if (classified.kind === 'model_unavailable') {
        console.warn(`[Gemini Pool] Model ${scope} báo không khả dụng (404).`)
        throw new AiServiceUnavailableError()
      }
      applyFailureState(entry, scope, classified.kind, classified.summary)
    }
  }

  // Pass 2: Nếu KHÔNG còn key khỏe nào, thử cứu hộ bằng tối đa 2 key có cooldown ngắn nhất (chưa thử trong request này)
  const rescueCandidates = cooledDown
    .filter(({ entry }) => !entry.disabled && !triedInThisCall.has(entry.index))
    .sort((a, b) => a.cooldown.until - b.cooldown.until)
    .slice(0, 2)

  for (const { entry } of rescueCandidates) {
    await delay(300)
    try {
      return await executeOnEntry(entry, scope, operation, EMBED_ATTEMPT_TIMEOUT_MS)
    } catch (error) {
      lastError = error
      const classified = classifyGeminiError(error)
      if (classified.kind === 'non_retryable') throw error
      applyFailureState(entry, scope, classified.kind, classified.summary)
    }
  }

  // Nếu pool chỉ có 1 key và lỗi tạm thời, thử lại thêm 1 lần ngắn
  if (pool.length === 1 && !pool[0].disabled && lastError) {
    const classified = classifyGeminiError(lastError)
    if (classified.kind === 'transient' || classified.kind === 'rpm_or_overloaded') {
      await delay(500)
      try {
        return await executeOnEntry(pool[0], scope, operation, EMBED_ATTEMPT_TIMEOUT_MS)
      } catch (error) {
        lastError = error
      }
    }
  }

  if (lastError) {
    const classified = classifyGeminiError(lastError)
    if (classified.kind === 'non_retryable') throw lastError
  }
  throw new AiServiceUnavailableError()
}

/**
 * Tương thích ngược với helper cũ cho thao tác embedding hoặc thao tác không truyền client.
 */
export async function retryGeminiOperation<T>(
  operation: (client: GoogleGenAI, meta: GeminiExecutionMeta) => Promise<T>,
  scope = defaultEmbeddingModel,
): Promise<T> {
  return runWithGeminiKey(scope, operation)
}

/**
 * Chạy thao tác Chat / Vision với Multi-Key Round-Robin + Multi-Model Fallback.
 * Ưu tiên đi hết các key khỏe của primary model trước, nếu cạn mới nhảy sang fallback model.
 */
export async function runWithChatModelFallback<T>(
  operation: (client: GoogleGenAI, model: string, meta: GeminiExecutionMeta) => Promise<T>,
): Promise<T> {
  const pool = ensurePool()
  if (pool.length === 0) {
    throw new Error('Missing required environment variable: GEMINI_API_KEYS or GEMINI_API_KEY')
  }

  const allModels = getConfiguredChatModels()
  const now = Date.now()
  const activeModels = allModels.filter((model) => (modelUnavailableUntil.get(model) ?? 0) <= now)
  const modelsToTry = activeModels.length > 0 ? activeModels : allModels

  const triedPairs = new Set<string>()
  let lastError: unknown

  // Pass 1: Thử tất cả cặp (model, key khỏe) - chuyển key tức thì không delay
  for (const model of modelsToTry) {
    const orderedKeys = getRoundRobinOrder(pool, model)
    const healthyKeys = orderedKeys.filter(
      (entry) => !entry.disabled && !getActiveCooldown(entry, model, Date.now()),
    )
    let consecutiveModel503 = 0

    for (const entry of healthyKeys) {
      const pairKey = `${entry.index}:${model}`
      triedPairs.add(pairKey)
      try {
        return await executeOnEntry(entry, model, (client, meta) => operation(client, model, meta))
      } catch (error) {
        lastError = error
        const classified = classifyGeminiError(error)
        if (classified.kind === 'non_retryable') throw error
        if (classified.kind === 'model_unavailable') {
          modelUnavailableUntil.set(model, Date.now() + MODEL_UNAVAILABLE_COOLDOWN_MS)
          console.warn(`[Gemini Pool] Model ${model} không khả dụng (404) -> tạm bỏ qua 10 phút, chuyển sang model dự phòng.`)
          break
        }
        applyFailureState(entry, model, classified.kind, classified.summary)
        if (classified.status === 503) {
          consecutiveModel503 += 1
          if (consecutiveModel503 >= 2 && modelsToTry.length > 1) {
            modelUnavailableUntil.set(model, Date.now() + MODEL_OVERLOADED_COOLDOWN_MS)
            console.warn(`[Gemini Pool] Model ${model} quá tải diện rộng (503 liên tiếp) -> nhảy nhanh sang model dự phòng trong 60s.`)
            break
          }
        } else {
          consecutiveModel503 = 0
        }
      }
    }
  }

  // Pass 2: Nếu tất cả cặp khỏe đều đang cooldown, thử cứu hộ bằng các cặp có cooldown sắp hết nhất
  const rescuePairs: Array<{ entry: KeyEntry; model: string; until: number }> = []
  for (const model of modelsToTry) {
    if ((modelUnavailableUntil.get(model) ?? 0) > Date.now()) continue
    for (const entry of pool) {
      if (entry.disabled) continue
      const pairKey = `${entry.index}:${model}`
      if (triedPairs.has(pairKey)) continue
      const cd = getActiveCooldown(entry, model, Date.now())
      rescuePairs.push({ entry, model, until: cd?.until ?? 0 })
    }
  }

  rescuePairs.sort((a, b) => a.until - b.until)
  for (const pair of rescuePairs.slice(0, 3)) {
    await delay(250)
    try {
      return await executeOnEntry(pair.entry, pair.model, (client, meta) => operation(client, pair.model, meta))
    } catch (error) {
      lastError = error
      const classified = classifyGeminiError(error)
      if (classified.kind === 'non_retryable') throw error
      if (classified.kind === 'model_unavailable') {
        modelUnavailableUntil.set(pair.model, Date.now() + MODEL_UNAVAILABLE_COOLDOWN_MS)
        continue
      }
      applyFailureState(pair.entry, pair.model, classified.kind, classified.summary)
    }
  }

  if (lastError) {
    const classified = classifyGeminiError(lastError)
    if (classified.kind === 'non_retryable') throw lastError
  }
  throw new AiServiceUnavailableError()
}

// ---------------------------------------------------------------------------
// Health Probe & Status Reporting (KHÔNG BAO GIỜ lộ key thật)
// ---------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms (${label})`)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export async function probeGeminiKeys(options: {
  includeEmbedding?: boolean
  printLog?: boolean
} = {}) {
  const { includeEmbedding = false, printLog = true } = options
  const pool = ensurePool()
  const models = getConfiguredChatModels()

  if (pool.length === 0) {
    if (printLog) {
      console.warn('[Gemini Pool] CẢNH BÁO: Chưa cấu hình GEMINI_API_KEYS / GEMINI_API_KEY trong .env!')
    }
    return getGeminiPoolStatus()
  }

  if (printLog) {
    console.log(`[Gemini Pool] Đang kiểm tra sức khỏe ${pool.length} API key (Models: ${models.join(' -> ')})...`)
  }

  const probeOneEntry = async (entry: KeyEntry) => {
    const checkedAt = new Date().toISOString()
    let chatOk = false
    let usedModel: string | null = null
    let latencyMs: number | null = null
    let lastKind: GeminiErrorKind | null = null
    let lastSummary: string | null = null

    const runChatProbe = async () => {
      // Thử tối đa 2 model đầu tiên trong probe để khởi động thật nhanh
      for (const model of models.slice(0, 2)) {
        const startedAt = Date.now()
        try {
          await withTimeout(
            entry.client.models.generateContent({
              model,
              contents: 'Reply OK',
              config: {
                maxOutputTokens: 16,
                temperature: 0,
              },
            }),
            PROBE_TIMEOUT_MS,
            `${entry.label}/${model}`,
          )
          latencyMs = Date.now() - startedAt
          usedModel = model
          chatOk = true
          entry.disabled = false
          entry.disabledReason = null
          entry.scopeCooldowns.delete(model)
          break
        } catch (error) {
          latencyMs = Date.now() - startedAt
          const classified = classifyGeminiError(error)
          lastKind = classified.kind
          lastSummary = classified.summary
          if (classified.kind === 'model_unavailable') {
            modelUnavailableUntil.set(model, Date.now() + MODEL_UNAVAILABLE_COOLDOWN_MS)
            continue
          }
          if (classified.kind === 'invalid_key') {
            entry.disabled = true
            entry.disabledReason = classified.summary
            break
          }
          if (classified.kind === 'rpd_quota' || classified.kind === 'rpm_or_overloaded' || classified.kind === 'transient') {
            const duration = classified.kind === 'rpd_quota'
              ? RPD_COOLDOWN_MS
              : classified.kind === 'rpm_or_overloaded'
                ? RPM_COOLDOWN_MS
                : TRANSIENT_COOLDOWN_MS
            entry.scopeCooldowns.set(model, {
              until: Date.now() + duration,
              reason: classified.kind === 'rpd_quota' ? 'rpd' : classified.kind === 'rpm_or_overloaded' ? 'rpm' : 'transient',
              message: classified.summary,
            })
            continue
          }
          break
        }
      }
    }

    let embeddingOk: boolean | null = null
    const runEmbedProbe = async () => {
      if (!includeEmbedding) return
      try {
        const res = await withTimeout(
          entry.client.models.embedContent({
            model: defaultEmbeddingModel,
            contents: 'kiem tra ket noi',
            config: { outputDimensionality: 768 },
          }),
          PROBE_TIMEOUT_MS,
          `${entry.label}/${defaultEmbeddingModel}`,
        )
        embeddingOk = (res.embeddings?.[0]?.values?.length ?? 0) === 768
      } catch (error) {
        embeddingOk = false
        const classified = classifyGeminiError(error)
        lastSummary = lastSummary ? `${lastSummary} | embed: ${classified.summary}` : `embed: ${classified.summary}`
        if (classified.kind === 'rpd_quota' || classified.kind === 'rpm_or_overloaded') {
          entry.scopeCooldowns.set(defaultEmbeddingModel, {
            until: Date.now() + (classified.kind === 'rpd_quota' ? RPD_COOLDOWN_MS : RPM_COOLDOWN_MS),
            reason: classified.kind === 'rpd_quota' ? 'rpd' : 'rpm',
            message: classified.summary,
          })
        }
      }
    }

    // Chạy chat trước rồi mới chạy embed trên cùng key để tái sử dụng kết nối TLS/HTTP keep-alive
    await runChatProbe()
    if (!entry.disabled) {
      await runEmbedProbe()
    }

    entry.startupCheck = {
      status: chatOk
        ? 'ok'
        : entry.disabled
          ? 'disabled'
          : lastKind === 'rpm_or_overloaded' || lastKind === 'rpd_quota'
            ? 'cooldown'
            : 'error',
      latencyMs,
      model: usedModel,
      embeddingOk,
      detail: chatOk ? null : lastSummary,
      checkedAt,
    }
  }

  // Làm ấm kết nối TLS bằng key#1 trước, rồi kiểm tra các key còn lại theo nhóm 2 để tái sử dụng keep-alive
  if (pool.length > 0) {
    await probeOneEntry(pool[0])
    const rest = pool.slice(1)
    for (let i = 0; i < rest.length; i += 2) {
      await Promise.all(rest.slice(i, i + 2).map((entry) => probeOneEntry(entry)))
    }
  }

  const status = getGeminiPoolStatus()
  if (printLog) {
    const verdict = status.summary.healthyKeys === status.summary.totalKeys
      ? 'SẴN SÀNG BÁO CÁO!'
      : status.summary.healthyKeys > 0
        ? 'HOẠT ĐỘNG (CÓ KEY CẦN LƯU Ý)'
        : 'CẢNH BÁO ĐỎ - KHÔNG CÓ KEY KHỎE!'
    console.log(
      `[Gemini Pool] KẾT QUẢ KIỂM TRA: ${status.summary.healthyKeys}/${status.summary.totalKeys} key KHỎE - ${verdict}`,
    )
    for (const k of status.keys) {
      const embedSuffix = k.startupCheck.embeddingOk === null
        ? ''
        : ` | embed: ${k.startupCheck.embeddingOk ? 'OK' : 'FAIL'}`
      if (k.startupCheck.status === 'ok') {
        console.log(`  [OK]   ${k.label}: ${k.startupCheck.latencyMs}ms | model: ${k.startupCheck.model}${embedSuffix}`)
      } else {
        console.warn(`  [FAIL] ${k.label}: ${k.startupCheck.status.toUpperCase()} (${k.startupCheck.detail ?? 'unknown'})${embedSuffix}`)
      }
    }
  }
  return status
}

export function getGeminiPoolStatus() {
  const pool = ensurePool()
  const now = Date.now()
  const models = getConfiguredChatModels()
  const primaryModel = models[0] ?? defaultChatModel

  let healthyKeys = 0
  let cooldownKeys = 0
  let disabledKeys = 0

  const keys = pool.map((entry) => {
    cleanupExpiredCooldowns(entry, now)
    const activeCooldowns = [...entry.scopeCooldowns.entries()].map(([scope, cd]) => ({
      scope,
      reason: cd.reason,
      remainingSeconds: Math.max(0, Math.ceil((cd.until - now) / 1_000)),
    }))

    const primaryBlocked = activeCooldowns.some((c) => c.scope === primaryModel)
    const allModelsBlocked = models.every((m) => activeCooldowns.some((c) => c.scope === m))

    let state: 'healthy' | 'partial_cooldown' | 'cooldown' | 'disabled' = 'healthy'
    if (entry.disabled) {
      state = 'disabled'
      disabledKeys += 1
    } else if (
      allModelsBlocked
      || (entry.successCount === 0 && (entry.startupCheck.status === 'error' || entry.startupCheck.status === 'cooldown'))
    ) {
      state = 'cooldown'
      cooldownKeys += 1
    } else if (primaryBlocked || activeCooldowns.length > 0) {
      state = 'partial_cooldown'
      healthyKeys += 1
    } else {
      healthyKeys += 1
    }

    return {
      label: entry.label,
      state,
      disabledReason: entry.disabledReason,
      activeCooldowns,
      totalCalls: entry.totalCalls,
      successCount: entry.successCount,
      failCount: entry.failCount,
      lastLatencyMs: entry.lastLatencyMs,
      lastUsedAt: entry.lastUsedAt,
      lastSuccessAt: entry.lastSuccessAt,
      lastErrorAt: entry.lastErrorAt,
      lastErrorKind: entry.lastErrorKind,
      startupCheck: entry.startupCheck,
    }
  })

  return {
    summary: {
      totalKeys: pool.length,
      healthyKeys,
      cooldownKeys,
      disabledKeys,
      ready: healthyKeys > 0,
      chatModels: models,
      embeddingModel: defaultEmbeddingModel,
    },
    keys,
    caches: [...registeredCaches.values()].map((cache) => cache.getStats()),
  }
}
