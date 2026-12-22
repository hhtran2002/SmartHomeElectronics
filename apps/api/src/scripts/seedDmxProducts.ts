/**
 * Seed thêm sản phẩm lấy từ Điện Máy Xanh (dữ liệu crawl sẵn trong data/dmxNewProducts.json):
 *  - Tạo danh mục mới (Máy lạnh, Lò vi sóng, Máy lọc nước) + thuộc tính danh mục
 *  - Tạo thương hiệu còn thiếu
 *  - Tạo sản phẩm, biến thể (SKU), hình ảnh CDN tgdd, giá trị thuộc tính
 *  - Nhập kho sẵn một số SKU (phiếu nhập + S/N + tồn kho + StockMovement)
 *  - Đồng bộ vector lên Qdrant (collection products + product_images)
 *
 * Chạy: npx tsx src/scripts/seedDmxProducts.ts   (idempotent: bỏ qua sản phẩm đã có Slug)
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getPool, sql } from '../config/database.js'
import { indexProduct } from '../services/ragIndexService.js'
import { indexProductImages } from '../services/imageSearchService.js'

type DmxSpec = { name: string; value: string }
type DmxSku = { label: string; code: string; price: number | null; name: string | null; path: string }
type DmxProduct = {
  category: string
  slug: string
  url: string
  name: string
  brand: string
  sku: string
  price: number
  warrantyDays: number | null
  description: string
  images: string[]
  specs: DmxSpec[]
  skus: DmxSku[]
}

type AttrDef = {
  name: string
  dataType: 'Text' | 'Number' | 'Boolean'
  unit?: string
  filterable: boolean
  searchable: boolean
  pick: (s: (n: string) => string | undefined) => string | number | boolean | undefined
}

const ADMIN_USER_ID = 3
const WAREHOUSE_ID = 3

const num = (v?: string) => {
  const m = v?.replace(',', '.').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : undefined
}

const CATEGORIES: Record<string, { name: string; prefix: string; installRequired: boolean; attrs: AttrDef[] }> = {
  'may-lanh': {
    name: 'Máy lạnh',
    prefix: 'ML',
    installRequired: true,
    attrs: [
      { name: 'Năng suất làm lạnh', dataType: 'Number', unit: 'HP', filterable: true, searchable: true, pick: (s) => num(s('Năng suất làm lạnh')) },
      { name: 'Loại máy', dataType: 'Text', filterable: true, searchable: true, pick: (s) => s('Loại máy') },
      { name: 'Công nghệ Inverter', dataType: 'Boolean', filterable: true, searchable: true, pick: (s) => /inverter/i.test(s('Loại Inverter') ?? '') && !/không/i.test(s('Loại Inverter') ?? '') },
      { name: 'Phạm vi sử dụng', dataType: 'Text', filterable: true, searchable: true, pick: (s) => s('Phạm vi sử dụng') },
      { name: 'Điện năng tiêu thụ', dataType: 'Number', unit: 'kW/h', filterable: false, searchable: true, pick: (s) => num(s('Điện năng tiêu thụ')) },
      { name: 'Nhãn năng lượng', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Nhãn năng lượng') },
      { name: 'Loại Gas', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Loại Gas') },
      { name: 'Công nghệ lọc', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Công nghệ lọc') },
      { name: 'Độ ồn', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Độ ồn') },
      { name: 'Tiện ích', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Tiện ích') },
    ],
  },
  'lo-vi-song': {
    name: 'Lò vi sóng',
    prefix: 'LVS',
    installRequired: false,
    attrs: [
      { name: 'Dung tích', dataType: 'Number', unit: 'lít', filterable: true, searchable: true, pick: (s) => num(s('Dung lượng')) },
      { name: 'Loại lò', dataType: 'Text', filterable: true, searchable: true, pick: (s) => s('Loại sản phẩm') },
      { name: 'Có chức năng nướng', dataType: 'Boolean', filterable: true, searchable: true, pick: (s) => /có nướng/i.test(s('Loại sản phẩm') ?? '') },
      { name: 'Công suất vi sóng', dataType: 'Number', unit: 'W', filterable: true, searchable: true, pick: (s) => num(s('Công suất vi sóng')) },
      { name: 'Chức năng', dataType: 'Text', filterable: false, searchable: true, pick: (s) => [s('Chức năng'), s('Chức năng khác')].filter(Boolean).join(', ') || undefined },
      { name: 'Bảng điều khiển', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Bảng điều khiển') },
      { name: 'Chất liệu khoang lò', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Chất liệu ruột') },
      { name: 'Tiện ích', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Tiện ích') },
    ],
  },
  'may-loc-nuoc': {
    name: 'Máy lọc nước',
    prefix: 'MLN',
    installRequired: true,
    attrs: [
      { name: 'Số lõi lọc', dataType: 'Number', unit: 'lõi', filterable: true, searchable: true, pick: (s) => num(s('Số lõi lọc')) },
      { name: 'Loại máy lọc', dataType: 'Text', filterable: true, searchable: true, pick: (s) => s('Loại sản phẩm') },
      { name: 'Chức năng nóng lạnh', dataType: 'Boolean', filterable: true, searchable: true, pick: (s) => /nóng/i.test(s('Loại sản phẩm') ?? '') },
      { name: 'Công suất lọc', dataType: 'Number', unit: 'lít/giờ', filterable: true, searchable: true, pick: (s) => num(s('Công suất lọc')) },
      { name: 'Công nghệ lọc', dataType: 'Text', filterable: false, searchable: true, pick: (s) => [s('Công nghệ'), s('Lõi RO/Nano/UF')].filter(Boolean).join(' - ') || undefined },
      { name: 'Kiểu lắp đặt', dataType: 'Text', filterable: true, searchable: true, pick: (s) => s('Kiểu lắp đặt') },
      { name: 'Dung tích bình chứa', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Dung lượng') },
      { name: 'Chỉ số Hydrogen', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Chỉ số Hydrogen') },
      { name: 'Tiện ích', dataType: 'Text', filterable: false, searchable: true, pick: (s) => s('Tiện ích') },
    ],
  },
}

const BRAND_COUNTRY: Record<string, string> = {
  Daikin: 'Nhật Bản',
  Karofi: 'Việt Nam',
  'Hòa Phát': 'Việt Nam',
  Kangaroo: 'Việt Nam',
  Sunhouse: 'Việt Nam',
  Electrolux: 'Thụy Điển',
}

/** Kế hoạch nhập kho sẵn: slug -> số lượng theo thứ tự biến thể */
const STOCK_PLAN: Record<string, number[]> = {
  'daikin-inverter-1-hp-atkb25yvmv': [4, 2],
  'panasonic-inverter-1-hp-cu-cs-pu9akh-8': [3],
  'samsung-inverter-1-hp-ar40h09d0atnsv': [5, 3],
  'lg-inverter-1-hp-iec09m2': [3, 2],
  'lo-vi-song-sharp-r-2029e-bk-20-lit': [6],
  'lo-vi-song-samsung-ms20a3010al-sv-20-lit': [5],
  'samsung-mg23k3575as-sv-n': [4],
  'may-loc-nuoc-ro-nong-nguoi-lanh-karofi-kad-x59-12-loi': [3],
  'may-loc-nuoc-ro-nong-nguoi-lanh-hoa-phat-hpn666-11-loi': [4],
}

const SUPPLIER_BY_BRAND: Record<string, number> = { Samsung: 1, LG: 3 }
const DEFAULT_SUPPLIER = 2 // Digiworld

const ascii = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')

function extractModel(name: string) {
  const tokens = name.split(/\s+/).filter((t) => /[A-Za-z]/.test(t) && /\d/.test(t) && t.length >= 5)
  const best = tokens.sort((a, b) => b.length - a.length)[0] ?? name
  return ascii(best).toUpperCase().replace(/[()]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')
}

const roundTo = (v: number, step: number) => Math.round(v / step) * step

function buildTexts(p: DmxProduct, spec: (n: string) => string | undefined, catName: string) {
  const keyNames: Record<string, string[]> = {
    'may-lanh': ['Năng suất làm lạnh', 'Phạm vi sử dụng', 'Loại Inverter', 'Công nghệ làm lạnh', 'Công nghệ lọc', 'Nhãn năng lượng', 'Chế độ gió', 'Loại Gas'],
    'lo-vi-song': ['Dung lượng', 'Loại sản phẩm', 'Công suất vi sóng', 'Chức năng', 'Chức năng khác', 'Bảng điều khiển', 'Chất liệu ruột', 'Tiện ích'],
    'may-loc-nuoc': ['Số lõi lọc', 'Loại sản phẩm', 'Công nghệ', 'Lõi RO/Nano/UF', 'Công suất lọc', 'Dung lượng', 'Chỉ số Hydrogen', 'Kháng khuẩn'],
  }
  const lines = (keyNames[p.category] ?? [])
    .map((k) => [k, spec(k)] as const)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}.`)

  const origin = spec('Sản xuất tại')
  const year = spec('Dòng sản phẩm') ?? spec('Thời gian ra mắt')
  const utilities = spec('Tiện ích')
  const description = [
    p.description,
    `${p.name} là sản phẩm ${catName.toLowerCase()} chính hãng ${p.brand}${origin ? `, sản xuất tại ${origin}` : ''}${year ? `, dòng sản phẩm năm ${year}` : ''}.`,
    lines.slice(0, 5).join(' '),
    utilities ? `Tiện ích nổi bật: ${utilities}.` : '',
    p.skus.length > 1 ? `Sản phẩm có ${p.skus.length} phiên bản để lựa chọn: ${p.skus.map((s) => s.label).join(', ')}.` : '',
  ].filter(Boolean).join('\n\n')

  const highlights = ['Đặc điểm nổi bật', '', ...lines].join('\n')
  return { description, highlights }
}

async function ensureCategory(pool: sql.ConnectionPool, slug: string, name: string) {
  const found = await pool.request().input('slug', sql.VarChar(200), slug)
    .query('SELECT CategoryId FROM dbo.Category WHERE Slug = @slug')
  if (found.recordset[0]) return Number(found.recordset[0].CategoryId)
  const ins = await pool.request()
    .input('name', sql.NVarChar(150), name)
    .input('slug', sql.VarChar(200), slug)
    .query(`INSERT INTO dbo.Category (ParentCategoryId, CategoryName, Slug, Status) OUTPUT INSERTED.CategoryId VALUES (NULL, @name, @slug, 'Active')`)
  console.log(`  + Danh mục mới: ${name}`)
  return Number(ins.recordset[0].CategoryId)
}

async function ensureBrand(pool: sql.ConnectionPool, name: string) {
  const found = await pool.request().input('name', sql.NVarChar(150), name)
    .query('SELECT BrandId FROM dbo.Brand WHERE BrandName = @name')
  if (found.recordset[0]) return Number(found.recordset[0].BrandId)
  const ins = await pool.request()
    .input('name', sql.NVarChar(150), name)
    .input('country', sql.NVarChar(100), BRAND_COUNTRY[name] ?? null)
    .query(`INSERT INTO dbo.Brand (BrandName, Country, Status) OUTPUT INSERTED.BrandId VALUES (@name, @country, 'Active')`)
  console.log(`  + Thương hiệu mới: ${name}`)
  return Number(ins.recordset[0].BrandId)
}

async function ensureAttributes(pool: sql.ConnectionPool, categoryId: number, attrs: AttrDef[]) {
  const map = new Map<string, { id: number; def: AttrDef }>()
  for (const a of attrs) {
    const found = await pool.request()
      .input('catId', sql.BigInt, categoryId)
      .input('name', sql.NVarChar(150), a.name)
      .query('SELECT AttributeId FROM dbo.CategoryAttribute WHERE CategoryId = @catId AND AttributeName = @name')
    let id = Number(found.recordset[0]?.AttributeId ?? 0)
    if (!id) {
      const ins = await pool.request()
        .input('catId', sql.BigInt, categoryId)
        .input('name', sql.NVarChar(150), a.name)
        .input('dataType', sql.VarChar(20), a.dataType)
        .input('unit', sql.NVarChar(50), a.unit ?? null)
        .input('f', sql.Bit, a.filterable ? 1 : 0)
        .input('s', sql.Bit, a.searchable ? 1 : 0)
        .query(`INSERT INTO dbo.CategoryAttribute (CategoryId, AttributeName, DataType, Unit, IsFilterable, IsSearchable)
                OUTPUT INSERTED.AttributeId VALUES (@catId, @name, @dataType, @unit, @f, @s)`)
      id = Number(ins.recordset[0].AttributeId)
    }
    map.set(a.name, { id, def: a })
  }
  return map
}

async function run() {
  const products: DmxProduct[] = JSON.parse(readFileSync(resolve(__dirname, 'data/dmxNewProducts.json'), 'utf8'))
  const pool = await getPool()
  const createdIds: number[] = []
  const now = new Date()
  const yymm = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}`

  console.log('--- 1. Danh mục, thuộc tính, thương hiệu ---')
  const catInfo = new Map<string, { id: number; attrs: Map<string, { id: number; def: AttrDef }> }>()
  for (const [slug, c] of Object.entries(CATEGORIES)) {
    const id = await ensureCategory(pool, slug, c.name)
    catInfo.set(slug, { id, attrs: await ensureAttributes(pool, id, c.attrs) })
  }

  console.log('--- 2. Sản phẩm, biến thể, hình ảnh, thông số, nhập kho ---')
  for (const p of products) {
    const cat = CATEGORIES[p.category]
    const ci = catInfo.get(p.category)
    if (!cat || !ci) continue

    const exists = await pool.request().input('slug', sql.VarChar(255), p.slug)
      .query('SELECT ProductId FROM dbo.Product WHERE Slug = @slug')
    if (exists.recordset[0]) {
      console.log(`  = Bỏ qua (đã có): ${p.name}`)
      continue
    }

    const brandId = await ensureBrand(pool, p.brand)
    const specMap = new Map(p.specs.map((s) => [s.name, s.value]))
    const spec = (n: string) => specMap.get(n) || undefined
    const { description, highlights } = buildTexts(p, spec, cat.name)
    const skus = p.skus.filter((s) => Number(s.price) > 0)
    const basePrice = Math.min(...skus.map((s) => Number(s.price)))
    const warrantyMonths = Math.max(12, Math.round(Number(p.warrantyDays ?? 365) / 30.4))
    const modelYear = num(spec('Dòng sản phẩm') ?? spec('Thời gian ra mắt')) ?? 2025
    const brandCode = ascii(p.brand).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3)

    const transaction = new sql.Transaction(pool)
    await transaction.begin()
    const tx = () => new sql.Request(transaction)
    try {
      const prod = await tx()
        .input('catId', sql.BigInt, ci.id)
        .input('brandId', sql.BigInt, brandId)
        .input('name', sql.NVarChar(255), p.name)
        .input('slug', sql.VarChar(255), p.slug)
        .input('desc', sql.NVarChar(sql.MAX), description)
        .input('hl', sql.NVarChar(sql.MAX), highlights)
        .input('price', sql.Decimal(18, 2), basePrice)
        .input('warranty', sql.Int, warrantyMonths)
        .input('install', sql.Bit, cat.installRequired ? 1 : 0)
        .query(`INSERT INTO dbo.Product (CategoryId, BrandId, ProductName, Slug, Description, Highlights, BasePrice, WarrantyMonths, InstallRequired, Status, CreatedAt, UpdatedAt)
                OUTPUT INSERTED.ProductId
                VALUES (@catId, @brandId, @name, @slug, @desc, @hl, @price, @warranty, @install, 'Active', SYSDATETIME(), SYSDATETIME())`)
      const productId = Number(prod.recordset[0].ProductId)

      // Hình ảnh (tối đa 8 ảnh, ảnh đầu là ảnh chính)
      const images = p.images.slice(0, 8)
      for (const [i, url] of images.entries()) {
        await tx()
          .input('pid', sql.BigInt, productId)
          .input('url', sql.NVarChar(500), url)
          .input('alt', sql.NVarChar(255), i === 0 ? p.name : `${p.name} - ảnh ${i + 1}`)
          .input('primary', sql.Bit, i === 0 ? 1 : 0)
          .input('sort', sql.Int, i + 1)
          .query('INSERT INTO dbo.ProductImage (ProductId, ImageUrl, AltText, IsPrimary, SortOrder) VALUES (@pid, @url, @alt, @primary, @sort)')
      }

      // Thông số kỹ thuật
      for (const { id: attributeId, def } of ci.attrs.values()) {
        const val = def.pick(spec)
        if (val === undefined || val === '' || (typeof val === 'number' && !Number.isFinite(val))) continue
        await tx()
          .input('pid', sql.BigInt, productId)
          .input('aid', sql.BigInt, attributeId)
          .input('t', sql.NVarChar(500), def.dataType === 'Text' ? String(val).slice(0, 500) : null)
          .input('n', sql.Decimal(18, 2), def.dataType === 'Number' ? Number(val) : null)
          .input('b', sql.Bit, def.dataType === 'Boolean' ? (val ? 1 : 0) : null)
          .query('INSERT INTO dbo.ProductAttributeValue (ProductId, AttributeId, ValueText, ValueNumber, ValueBoolean) VALUES (@pid, @aid, @t, @n, @b)')
      }

      // Biến thể + nhập kho
      const plan = STOCK_PLAN[p.slug] ?? []
      const skuLog: string[] = []
      for (const [i, s] of skus.entries()) {
        const model = extractModel(s.name ?? p.name)
        const isDefault = s.label === 'Phiên bản tiêu chuẩn'
        const variantName = isDefault ? 'Phiên bản tiêu chuẩn' : `${s.label} (${model})`
        const skuCode = `${cat.prefix}-${brandCode}-${model}`.slice(0, 100)
        const price = Number(s.price)
        const costPrice = roundTo(price * 0.85, 10_000)

        const skuIns = await tx()
          .input('pid', sql.BigInt, productId)
          .input('code', sql.VarChar(100), skuCode)
          .input('barcode', sql.VarChar(100), s.code)
          .input('variant', sql.NVarChar(150), variantName)
          .input('price', sql.Decimal(18, 2), price)
          .input('cost', sql.Decimal(18, 2), costPrice)
          .query(`INSERT INTO dbo.ProductSku (ProductId, SkuCode, Barcode, VariantName, Price, CostPrice, Status)
                  OUTPUT INSERTED.SkuId VALUES (@pid, @code, @barcode, @variant, @price, @cost, 'Active')`)
        const skuId = Number(skuIns.recordset[0].SkuId)

        const qty = plan[i] ?? 0
        if (qty <= 0) {
          skuLog.push(`${variantName} [${skuCode}] chưa nhập`)
          continue
        }

        const receiptCode = `IN${Date.now()}${String(i)}`.slice(0, 50)
        const supplierId = SUPPLIER_BY_BRAND[p.brand] ?? DEFAULT_SUPPLIER
        const note = `Nhập hàng đầu kỳ ${p.name} - ${variantName}`.slice(0, 500)
        const receipt = await tx()
          .input('code', sql.VarChar(50), receiptCode)
          .input('wh', sql.BigInt, WAREHOUSE_ID)
          .input('sup', sql.BigInt, supplierId)
          .input('uid', sql.BigInt, ADMIN_USER_ID)
          .input('note', sql.NVarChar(500), note)
          .query(`INSERT INTO dbo.StockInReceipt (ReceiptCode, WarehouseId, SupplierId, CreatedByUserId, ReceiptDate, Status, Note)
                  OUTPUT INSERTED.StockInReceiptId VALUES (@code, @wh, @sup, @uid, SYSDATETIME(), 'Confirmed', @note)`)
        const receiptId = Number(receipt.recordset[0].StockInReceiptId)

        const serials: string[] = []
        for (let k = 1; k <= qty; k++) {
          const serial = `${brandCode}${model.replace(/-/g, '')}${yymm}${String(k).padStart(3, '0')}`.slice(0, 100)
          serials.push(serial)
          await tx()
            .input('pid', sql.BigInt, productId)
            .input('sku', sql.BigInt, skuId)
            .input('wh', sql.BigInt, WAREHOUSE_ID)
            .input('sn', sql.NVarChar(100), serial)
            .input('cost', sql.Decimal(18, 2), costPrice)
            .input('rid', sql.BigInt, receiptId)
            .input('year', sql.Int, modelYear)
            .query(`INSERT INTO dbo.ProductSerial (ProductId, SkuId, WarehouseId, SerialNumber, CostPrice, Status, StockInReceiptId, ModelYear, CreatedAt, UpdatedAt)
                    VALUES (@pid, @sku, @wh, @sn, @cost, 'InStock', @rid, @year, SYSDATETIME(), SYSDATETIME())`)
        }

        await tx()
          .input('rid', sql.BigInt, receiptId)
          .input('sku', sql.BigInt, skuId)
          .input('qty', sql.Int, qty)
          .input('cost', sql.Decimal(18, 2), costPrice)
          .query('INSERT INTO dbo.StockInReceiptDetail (StockInReceiptId, SkuId, Quantity, UnitCost) VALUES (@rid, @sku, @qty, @cost)')

        await tx()
          .input('wh', sql.BigInt, WAREHOUSE_ID)
          .input('sku', sql.BigInt, skuId)
          .input('qty', sql.Int, qty)
          .input('cost', sql.Decimal(18, 2), costPrice)
          .query(`INSERT INTO dbo.Inventory (WarehouseId, SkuId, QuantityOnHand, QuantityReserved, ReorderLevel, AverageUnitCost, UpdatedAt)
                  VALUES (@wh, @sku, @qty, 0, 3, @cost, SYSDATETIME())`)

        await tx()
          .input('wh', sql.BigInt, WAREHOUSE_ID)
          .input('sku', sql.BigInt, skuId)
          .input('qty', sql.Int, qty)
          .input('cost', sql.Decimal(18, 2), costPrice)
          .input('rid', sql.BigInt, receiptId)
          .input('note', sql.NVarChar(500), note)
          .input('uid', sql.BigInt, ADMIN_USER_ID)
          .query(`INSERT INTO dbo.StockMovement (WarehouseId, SkuId, MovementType, QuantityChange, SourceType, StockInReceiptId, UnitCost, AdjustmentNote, CreatedByUserId, CreatedAt)
                  VALUES (@wh, @sku, 'IN', @qty, 'StockIn', @rid, @cost, @note, @uid, SYSDATETIME())`)

        skuLog.push(`${variantName} [${skuCode}] nhập ${qty} (S/N ${serials[0]}..)`)
        await new Promise((r) => setTimeout(r, 5)) // đảm bảo ReceiptCode khác nhau
      }

      await transaction.commit()
      createdIds.push(productId)
      console.log(`  + #${productId} ${p.name} | ${images.length} ảnh | ${skuLog.join(' ; ')}`)
    } catch (error) {
      await transaction.rollback().catch(() => undefined)
      console.error(`  ! Lỗi khi thêm ${p.name}:`, error)
    }
  }

  console.log(`--- 3. Đồng bộ Qdrant cho ${createdIds.length} sản phẩm mới ---`)
  for (const id of createdIds) {
    try {
      await indexProduct(id)
      const img = await indexProductImages(id)
      console.log(`  ✓ #${id} text + ảnh`, JSON.stringify(img))
    } catch (error) {
      console.error(`  ! Lỗi index Qdrant #${id}:`, error instanceof Error ? error.message : error)
    }
  }

  await pool.close()
  console.log('HOÀN TẤT')
}

run().catch((err) => {
  console.error('Seed thất bại:', err)
  process.exit(1)
})
