import { getPool, sql } from '../config/database.js'

export type SystemSettings = {
  reviewModerationRequired: boolean
  shippingFeeDefault: number
  freeShippingThreshold: number
  aiDailyMessageLimit: number
  defaultReorderLevel: number
  storeName: string
  storeHotline: string
  storeEmail: string
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  reviewModerationRequired: true,
  shippingFeeDefault: 40_000,
  freeShippingThreshold: 5_000_000,
  aiDailyMessageLimit: 4,
  defaultReorderLevel: 5,
  storeName: 'AA Smart',
  storeHotline: '1900 6868',
  storeEmail: 'support@aasmart.vn',
}

const SETTING_KEYS: Record<keyof SystemSettings, string> = {
  reviewModerationRequired: 'ReviewModerationRequired',
  shippingFeeDefault: 'ShippingFeeDefault',
  freeShippingThreshold: 'FreeShippingThreshold',
  aiDailyMessageLimit: 'AiDailyMessageLimit',
  defaultReorderLevel: 'DefaultReorderLevel',
  storeName: 'StoreName',
  storeHotline: 'StoreHotline',
  storeEmail: 'StoreEmail',
}

function parseNumberSetting(raw: string | undefined, fallback: number, min: number, max: number) {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n < min || n > max) return fallback
  return n
}

export async function getSystemSettings(): Promise<SystemSettings> {
  const pool = await getPool()
  const result = await pool.request().query(`
    SELECT SettingKey, SettingValue
    FROM dbo.AppSetting
  `)

  const map = new Map<string, string>()
  for (const row of result.recordset) {
    map.set(String(row.SettingKey), String(row.SettingValue ?? ''))
  }

  return {
    reviewModerationRequired: map.has(SETTING_KEYS.reviewModerationRequired)
      ? map.get(SETTING_KEYS.reviewModerationRequired) !== 'false'
      : DEFAULT_SYSTEM_SETTINGS.reviewModerationRequired,
    shippingFeeDefault: parseNumberSetting(
      map.get(SETTING_KEYS.shippingFeeDefault),
      DEFAULT_SYSTEM_SETTINGS.shippingFeeDefault,
      0,
      10_000_000,
    ),
    freeShippingThreshold: parseNumberSetting(
      map.get(SETTING_KEYS.freeShippingThreshold),
      DEFAULT_SYSTEM_SETTINGS.freeShippingThreshold,
      0,
      500_000_000,
    ),
    aiDailyMessageLimit: parseNumberSetting(
      map.get(SETTING_KEYS.aiDailyMessageLimit),
      DEFAULT_SYSTEM_SETTINGS.aiDailyMessageLimit,
      1,
      500,
    ),
    defaultReorderLevel: parseNumberSetting(
      map.get(SETTING_KEYS.defaultReorderLevel),
      DEFAULT_SYSTEM_SETTINGS.defaultReorderLevel,
      0,
      10_000,
    ),
    storeName: map.get(SETTING_KEYS.storeName)?.trim() || DEFAULT_SYSTEM_SETTINGS.storeName,
    storeHotline: map.get(SETTING_KEYS.storeHotline)?.trim() || DEFAULT_SYSTEM_SETTINGS.storeHotline,
    storeEmail: map.get(SETTING_KEYS.storeEmail)?.trim() || DEFAULT_SYSTEM_SETTINGS.storeEmail,
  }
}

export async function getPublicStoreSettings() {
  const settings = await getSystemSettings()
  return {
    shippingFeeDefault: settings.shippingFeeDefault,
    freeShippingThreshold: settings.freeShippingThreshold,
    aiDailyMessageLimit: settings.aiDailyMessageLimit,
    storeName: settings.storeName,
    storeHotline: settings.storeHotline,
    storeEmail: settings.storeEmail,
  }
}

async function upsertSetting(tx: () => sql.Request, key: string, value: string, updatedBy: number) {
  await tx()
    .input('settingKey', sql.VarChar(100), key)
    .input('settingValue', sql.NVarChar(1000), value)
    .input('updatedBy', sql.BigInt, updatedBy)
    .query(`
      MERGE dbo.AppSetting AS target
      USING (SELECT @settingKey AS SettingKey) AS source
        ON target.SettingKey = source.SettingKey
      WHEN MATCHED THEN
        UPDATE SET SettingValue = @settingValue,
                   UpdatedAt = SYSDATETIME(),
                   UpdatedBy = @updatedBy
      WHEN NOT MATCHED THEN
        INSERT (SettingKey, SettingValue, UpdatedAt, UpdatedBy)
        VALUES (@settingKey, @settingValue, SYSDATETIME(), @updatedBy);
    `)
}

export async function updateSystemSettings(
  patch: Partial<SystemSettings>,
  updatedBy: number,
): Promise<SystemSettings> {
  const entries: Array<[string, string]> = []

  if (typeof patch.reviewModerationRequired === 'boolean') {
    entries.push([SETTING_KEYS.reviewModerationRequired, patch.reviewModerationRequired ? 'true' : 'false'])
  }
  if (patch.shippingFeeDefault !== undefined) {
    const val = Number(patch.shippingFeeDefault)
    if (!Number.isFinite(val) || val < 0 || val > 10_000_000) {
      throw new Error('Phí giao hàng mặc định không hợp lệ (0 – 10.000.000đ).')
    }
    entries.push([SETTING_KEYS.shippingFeeDefault, String(Math.round(val))])
  }
  if (patch.freeShippingThreshold !== undefined) {
    const val = Number(patch.freeShippingThreshold)
    if (!Number.isFinite(val) || val < 0 || val > 500_000_000) {
      throw new Error('Ngưỡng miễn phí vận chuyển không hợp lệ.')
    }
    entries.push([SETTING_KEYS.freeShippingThreshold, String(Math.round(val))])
  }
  if (patch.aiDailyMessageLimit !== undefined) {
    const val = Number(patch.aiDailyMessageLimit)
    if (!Number.isInteger(val) || val < 1 || val > 500) {
      throw new Error('Hạn mức lượt hỏi AI/ngày phải là số nguyên từ 1 đến 500.')
    }
    entries.push([SETTING_KEYS.aiDailyMessageLimit, String(val)])
  }
  if (patch.defaultReorderLevel !== undefined) {
    const val = Number(patch.defaultReorderLevel)
    if (!Number.isInteger(val) || val < 0 || val > 10_000) {
      throw new Error('Ngưỡng cảnh báo tồn kho thấp phải là số nguyên từ 0 đến 10.000.')
    }
    entries.push([SETTING_KEYS.defaultReorderLevel, String(val)])
  }
  if (patch.storeName !== undefined) {
    const val = String(patch.storeName).trim()
    if (!val || val.length > 150) throw new Error('Tên cửa hàng không hợp lệ.')
    entries.push([SETTING_KEYS.storeName, val])
  }
  if (patch.storeHotline !== undefined) {
    const val = String(patch.storeHotline).trim()
    if (!val || val.length > 50) throw new Error('Hotline không hợp lệ.')
    entries.push([SETTING_KEYS.storeHotline, val])
  }
  if (patch.storeEmail !== undefined) {
    const val = String(patch.storeEmail).trim()
    if (!val || val.length > 150) throw new Error('Email liên hệ không hợp lệ.')
    entries.push([SETTING_KEYS.storeEmail, val])
  }

  if (entries.length > 0) {
    const pool = await getPool()
    const transaction = new sql.Transaction(pool)
    try {
      await transaction.begin()
      const tx = () => new sql.Request(transaction)
      for (const [key, value] of entries) {
        await upsertSetting(tx, key, value, updatedBy)
      }
      await transaction.commit()
    } catch (error) {
      await transaction.rollback().catch(() => undefined)
      throw error
    }
  }

  return getSystemSettings()
}
