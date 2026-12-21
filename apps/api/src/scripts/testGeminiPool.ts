import assert from 'node:assert/strict'
import { config as loadEnv } from 'dotenv'
import { resolve } from 'node:path'

loadEnv({
  path: resolve(__dirname, '../../../../.env'),
  quiet: true,
})

import {
  AiServiceUnavailableError,
  classifyGeminiError,
  getGeminiKeyCount,
  getGeminiPoolStatus,
  probeGeminiKeys,
  resetGeminiPoolState,
  runWithChatModelFallback,
  runWithGeminiKey,
} from '../services/geminiResilience.js'

async function runUnitFailoverTests() {
  console.log('\n=== [1/2] UNIT TEST: Round-Robin, Instant Failover, Cooldown & Model Fallback ===')

  const origKeys = process.env.GEMINI_API_KEYS
  const origSingle = process.env.GEMINI_API_KEY
  const origModels = process.env.GEMINI_CHAT_MODELS
  const origPrimary = process.env.GEMINI_CHAT_MODEL
  const origFallback = process.env.GEMINI_FALLBACK_MODEL

  try {
    process.env.GEMINI_API_KEYS = 'fake-k1,fake-k2,fake-k3,fake-k4'
    process.env.GEMINI_API_KEY = ''
    process.env.GEMINI_CHAT_MODELS = 'model-a,model-b'
    process.env.GEMINI_CHAT_MODEL = ''
    process.env.GEMINI_FALLBACK_MODEL = ''
    resetGeminiPoolState()

    assert.equal(getGeminiKeyCount(), 4, 'Phải nạp đúng 4 key')

    // 1. Round-Robin test
    const seenRoundRobin: string[] = []
    for (let i = 0; i < 6; i += 1) {
      await runWithGeminiKey('embed-test', async (_client, meta) => {
        seenRoundRobin.push(meta.keyLabel)
        return 'ok'
      })
    }
    assert.deepEqual(
      seenRoundRobin,
      ['key#1', 'key#2', 'key#3', 'key#4', 'key#1', 'key#2'],
      'Round-Robin phải xoay đều qua tất cả key',
    )
    console.log('  [PASS] Round-Robin xoay đều:', seenRoundRobin.join(' -> '))

    // 2. Instant Failover on 429 RPM + 429 RPD + 403 Invalid Key -> lands on key#4
    resetGeminiPoolState()
    const startedAt = Date.now()
    const triedLabels: string[] = []
    const result = await runWithChatModelFallback(async (_client, model, meta) => {
      triedLabels.push(`${meta.keyLabel}:${model}`)
      if (meta.keyLabel === 'key#1') {
        const err = Object.assign(new Error('429 RESOURCE_EXHAUSTED rate limit per minute'), { status: 429 })
        throw err
      }
      if (meta.keyLabel === 'key#2') {
        const err = Object.assign(new Error('429 Quota exceeded for GenerateRequestsPerDay'), { status: 429 })
        throw err
      }
      if (meta.keyLabel === 'key#3') {
        const err = Object.assign(new Error('400 API_KEY_INVALID'), { status: 400 })
        throw err
      }
      return `success:${meta.keyLabel}:${model}`
    })
    const elapsedMs = Date.now() - startedAt
    assert.equal(result, 'success:key#4:model-a')
    assert.deepEqual(triedLabels, ['key#1:model-a', 'key#2:model-a', 'key#3:model-a', 'key#4:model-a'])
    assert.ok(elapsedMs < 200, `Failover phải tức thì (<200ms), thực tế ${elapsedMs}ms`)

    const snap = getGeminiPoolStatus()
    assert.equal(snap.keys[0].activeCooldowns[0]?.reason, 'rpm', 'key#1 phải cooldown RPM')
    assert.equal(snap.keys[1].activeCooldowns[0]?.reason, 'rpd', 'key#2 phải cooldown RPD')
    assert.equal(snap.keys[2].state, 'disabled', 'key#3 phải bị disable do API_KEY_INVALID')
    assert.equal(snap.keys[3].state, 'healthy', 'key#4 phải healthy')
    console.log(`  [PASS] Instant Failover (${elapsedMs}ms): key#1(RPM 65s) -> key#2(RPD 45p) -> key#3(DISABLED) -> key#4(OK)`)

    // 3. Multi-model fallback when all remaining healthy keys hit 429 on model-a
    const modelTried: string[] = []
    const fallbackResult = await runWithChatModelFallback(async (_client, model, meta) => {
      modelTried.push(`${meta.keyLabel}:${model}`)
      if (model === 'model-a') {
        throw Object.assign(new Error('503 model is overloaded'), { status: 503 })
      }
      return `fallback-ok:${meta.keyLabel}:${model}`
    })
    assert.ok(fallbackResult.startsWith('fallback-ok:') && fallbackResult.endsWith(':model-b'))
    assert.ok(!modelTried.some((x) => x.startsWith('key#3:')), 'key#3 đã bị disable không được gọi lại')
    console.log('  [PASS] Multi-Model Fallback sang model-b:', modelTried.join(' -> '))

    // 4. All keys & models exhausted -> AiServiceUnavailableError
    resetGeminiPoolState()
    await assert.rejects(
      () => runWithChatModelFallback(async () => {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 })
      }),
      AiServiceUnavailableError,
    )
    console.log('  [PASS] Toàn bộ pool cạn -> ném AiServiceUnavailableError (để chat fallback mềm xử lý)')

    // 5. Log sanitization check
    const classified = classifyGeminiError(new Error('Request failed for fake-k1 with status 403 PERMISSION_DENIED'))
    assert.equal(classified.kind, 'invalid_key')
    assert.ok(!classified.summary.includes('fake-k1'), 'Không được lộ key thật trong error summary')
    console.log('  [PASS] Bảo mật log: key thật được ẩn hoàn toàn ->', classified.summary)
  } finally {
    const restoreEnv = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    restoreEnv('GEMINI_API_KEYS', origKeys)
    restoreEnv('GEMINI_API_KEY', origSingle)
    restoreEnv('GEMINI_CHAT_MODELS', origModels)
    restoreEnv('GEMINI_CHAT_MODEL', origPrimary)
    restoreEnv('GEMINI_FALLBACK_MODEL', origFallback)
    resetGeminiPoolState()
  }
}

async function runLivePoolTests() {
  console.log('\n=== [2/2] LIVE TEST: Kiểm tra tất cả API Key thật trong .env ===')
  const status = await probeGeminiKeys({ includeEmbedding: true, printLog: true })
  assert.ok(status.summary.totalKeys > 0, 'Chưa có key nào trong .env')
  assert.ok(status.summary.healthyKeys > 0, 'Không có key nào khỏe!')

  console.log('\n=== [LIVE ROUND-ROBIN] Gửi 6 request Chat liên tiếp để kiểm chứng xoay vòng key ===')
  const usedKeys: string[] = []
  for (let i = 0; i < Math.min(6, status.summary.totalKeys); i += 1) {
    const out = await runWithChatModelFallback(async (client, model, meta) => {
      const res = await client.models.generateContent({
        model,
        contents: `Trả về duy nhất số ${i + 1}`,
        config: { maxOutputTokens: 8, temperature: 0 },
      })
      return { text: (res.text ?? '').trim(), keyLabel: meta.keyLabel, model }
    })
    usedKeys.push(out.keyLabel)
    console.log(`  Request #${i + 1} -> ${out.keyLabel} (${out.model}) => "${out.text}"`)
  }
  console.log('  Chuỗi xoay vòng thực tế:', usedKeys.join(' -> '))

  console.log('\n=== [LIVE EMBEDDING] Gửi 2 request Embedding để kiểm chứng xoay vòng embedding ===')
  for (let i = 0; i < 2; i += 1) {
    const out = await runWithGeminiKey('gemini-embedding-2', async (client, meta) => {
      const res = await client.models.embedContent({
        model: 'gemini-embedding-2',
        contents: `Tivi Samsung 55 inch 4K QLED test ${i + 1}`,
        config: { outputDimensionality: 768 },
      })
      return { dims: res.embeddings?.[0]?.values?.length ?? 0, keyLabel: meta.keyLabel }
    })
    assert.equal(out.dims, 768)
    console.log(`  Embed #${i + 1} -> ${out.keyLabel} => vector ${out.dims} chiều (OK)`)
  }

  console.log('\n=== TỔNG KẾT POOL ===')
  const finalStatus = getGeminiPoolStatus()
  console.log(
    `Healthy: ${finalStatus.summary.healthyKeys}/${finalStatus.summary.totalKeys} | Cooldown: ${finalStatus.summary.cooldownKeys} | Disabled: ${finalStatus.summary.disabledKeys}`,
  )
}

async function main() {
  await runUnitFailoverTests()
  await runLivePoolTests()
  console.log('\nTẤT CẢ BÀI TEST ĐỀU ĐẠT! HỆ THỐNG AI SẴN SÀNG BÁO CÁO HỘI ĐỒNG.')
}

main().catch((err) => {
  console.error('\nTEST THẤT BẠI:', err)
  process.exit(1)
})
