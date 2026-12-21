import { QdrantClient } from '@qdrant/js-client-rest'
import { getPool, sql } from '../config/database.js'

const collectionName = 'products'
const SIMILAR_SCORE_THRESHOLD = Number(process.env.AI_SIMILAR_SCORE_THRESHOLD ?? 0.5)

function getQdrantClient(): QdrantClient | null {
  const url = process.env.QDRANT_URL?.trim()
  const apiKey = process.env.QDRANT_API_KEY?.trim()
  if (!url) return null
  return new QdrantClient({ url, apiKey })
}

export type RecommendedProduct = {
  id: number
  productId: number
  name: string
  slug: string
  basePrice: number
  skuId: number | null
  skuCode: string | null
  price: number | null
  originalPrice?: number | null
  finalPrice?: number | null
  promotionName?: string | null
  categoryName: string
  categorySlug: string
  brandName: string
  imageUrl: string | null
  availableQuantity: number
  warrantyMonths: number
  installRequired: boolean
  similarityScore?: number
  recommendationReason?: string
}

async function loadProductsByIds(
  productIds: number[],
  metaMap?: Map<number, { score?: number; reason?: string }>,
): Promise<RecommendedProduct[]> {
  const uniqueIds = [...new Set(productIds.filter((id) => Number.isInteger(id) && id > 0))]
  if (uniqueIds.length === 0) return []
  const pool = await getPool()
  const request = pool.request()
  const paramNames = uniqueIds.map((id, idx) => {
    const param = `pid_${idx}`
    request.input(param, sql.BigInt, id)
    return `@${param}`
  })

  const result = await request.query(`
    SELECT
      p.ProductId AS id,
      p.ProductId AS productId,
      p.ProductName AS name,
      p.Slug AS slug,
      p.BasePrice AS basePrice,
      p.WarrantyMonths AS warrantyMonths,
      p.InstallRequired AS installRequired,
      c.CategoryName AS categoryName,
      c.Slug AS categorySlug,
      b.BrandName AS brandName,
      image.ImageUrl AS imageUrl,
      sku.SkuId AS skuId,
      sku.SkuCode AS skuCode,
      sku.Price AS price,
      sku.Price AS originalPrice,
      promotion.PromotionName AS promotionName,
      CASE
        WHEN promotion.PromotionId IS NULL THEN sku.Price
        WHEN promotion.DiscountType = 'Percent' THEN
          CASE WHEN sku.Price - (sku.Price * promotion.DiscountValue / 100) < 0 THEN 0 ELSE sku.Price - (sku.Price * promotion.DiscountValue / 100) END
        WHEN promotion.DiscountType = 'FixedAmount' THEN
          CASE WHEN sku.Price - promotion.DiscountValue < 0 THEN 0 ELSE sku.Price - promotion.DiscountValue END
        WHEN promotion.DiscountType = 'FixedPrice' THEN
          CASE WHEN promotion.DiscountValue < 0 THEN sku.Price ELSE promotion.DiscountValue END
        ELSE sku.Price
      END AS finalPrice,
      ISNULL(inventory.AvailableQuantity, 0) AS availableQuantity
    FROM dbo.Product p
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    INNER JOIN dbo.Brand b ON b.BrandId = p.BrandId
    OUTER APPLY (
      SELECT TOP (1) pi.ImageUrl
      FROM dbo.ProductImage pi
      WHERE pi.ProductId = p.ProductId
      ORDER BY pi.IsPrimary DESC, pi.SortOrder, pi.ImageId
    ) image
    OUTER APPLY (
      SELECT TOP (1) ps.*
      FROM dbo.ProductSku ps
      WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active'
      ORDER BY ps.Price, ps.SkuId
    ) sku
    OUTER APPLY (
      SELECT SUM(i.QuantityOnHand - i.QuantityReserved) AS AvailableQuantity
      FROM dbo.Inventory i
      WHERE i.SkuId = sku.SkuId
    ) inventory
    OUTER APPLY (
      SELECT TOP (1)
        promo.PromotionId,
        promo.PromotionName,
        promo.DiscountType,
        promo.DiscountValue
      FROM dbo.Promotion promo
      WHERE promo.Status = 'Active'
        AND promo.StartAt <= SYSDATETIME()
        AND promo.EndAt > SYSDATETIME()
        AND (
          EXISTS (
            SELECT 1 FROM dbo.PromotionSku psPromo
            WHERE psPromo.PromotionId = promo.PromotionId AND psPromo.SkuId = sku.SkuId
          )
          OR EXISTS (
            SELECT 1 FROM dbo.PromotionProduct pp
            WHERE pp.PromotionId = promo.PromotionId AND pp.ProductId = p.ProductId
          )
        )
      ORDER BY
        CASE promo.DiscountType
          WHEN 'FixedPrice' THEN sku.Price - promo.DiscountValue
          WHEN 'FixedAmount' THEN promo.DiscountValue
          WHEN 'Percent' THEN sku.Price * promo.DiscountValue / 100
          ELSE 0
        END DESC,
        promo.EndAt ASC,
        promo.PromotionId DESC
    ) promotion
    WHERE p.ProductId IN (${paramNames.join(',')}) AND p.Status = 'Active'
  `)

  const map = new Map<number, RecommendedProduct>()
  for (const row of result.recordset) {
    const id = Number(row.id)
    const meta = metaMap?.get(id)
    map.set(id, {
      id,
      productId: Number(row.productId),
      name: String(row.name),
      slug: String(row.slug),
      basePrice: Number(row.basePrice),
      skuId: row.skuId !== null ? Number(row.skuId) : null,
      skuCode: row.skuCode ? String(row.skuCode) : null,
      price: row.price !== null ? Number(row.price) : null,
      originalPrice: row.originalPrice !== null ? Number(row.originalPrice) : null,
      finalPrice: row.finalPrice !== null ? Number(row.finalPrice) : null,
      promotionName: row.promotionName ? String(row.promotionName) : null,
      categoryName: String(row.categoryName),
      categorySlug: String(row.categorySlug),
      brandName: String(row.brandName),
      imageUrl: row.imageUrl ? String(row.imageUrl) : null,
      availableQuantity: Number(row.availableQuantity),
      warrantyMonths: Number(row.warrantyMonths),
      installRequired: Boolean(row.installRequired),
      similarityScore: meta?.score !== undefined ? Number(meta.score.toFixed(4)) : undefined,
      recommendationReason: meta?.reason,
    })
  }

  return uniqueIds.map((id) => map.get(id)).filter((item): item is RecommendedProduct => Boolean(item))
}

/**
 * Item-to-Item Content-based Recommendation (Qdrant Cosine Similarity cùng danh mục có ngưỡng cắt + SQL price proximity fallback cùng danh mục).
 * Chỉ trả sản phẩm CÙNG DANH MỤC để tránh gắn nhãn "Sản phẩm tương tự" cho sản phẩm khác loại khi danh mục mới chỉ có 1 sản phẩm.
 */
export async function getSimilarProducts(rawProductId: number | string, limit = 4): Promise<RecommendedProduct[]> {
  // SQL Server BIGINT arrives as a string; Qdrant point IDs must be numbers.
  const productId = Number(rawProductId)
  if (!Number.isInteger(productId) || productId <= 0) return []
  const pool = await getPool()
  const currentProdRes = await pool.request()
    .input('productId', sql.BigInt, productId)
    .query(`
      SELECT p.CategoryId, p.BasePrice, c.Slug AS CategorySlug
      FROM dbo.Product p
      INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
      WHERE p.ProductId = @productId
    `)

  if (!currentProdRes.recordset.length) return []
  const currentCategory = Number(currentProdRes.recordset[0].CategoryId)
  const currentPrice = Number(currentProdRes.recordset[0].BasePrice)
  const currentCategorySlug = String(currentProdRes.recordset[0].CategorySlug)

  const rankedIds: number[] = []
  const metaMap = new Map<number, { score?: number; reason?: string }>()

  const qdrant = getQdrantClient()
  if (qdrant) {
    try {
      const exists = await qdrant.collectionExists(collectionName)
      if (exists.exists) {
        const recResults = await qdrant.recommend(collectionName, {
          positive: [productId],
          limit: Math.max(limit * 6, 24),
          score_threshold: SIMILAR_SCORE_THRESHOLD,
          with_payload: ['productId', 'category'],
        })

        // Chỉ giữ các sản phẩm CÙNG danh mục có Cosine Similarity đạt ngưỡng (không tràn sang danh mục khác)
        const sameCategory = recResults
          .filter((r) => Number(r.id) !== productId && String(r.payload?.category ?? '') === currentCategorySlug)

        for (const item of sameCategory) {
          const id = Number(item.id)
          if (rankedIds.length >= limit) break
          if (!metaMap.has(id)) {
            rankedIds.push(id)
            metaMap.set(id, {
              score: item.score,
              reason: 'Tương đồng thông số & cùng danh mục',
            })
          }
        }
      }
    } catch (err) {
      console.warn('Qdrant recommend fallback to SQL:', err instanceof Error ? err.message : String(err))
    }
  }

  // Bổ sung từ SQL Content-based nếu thiếu
  if (rankedIds.length < limit) {
    const fallbackRes = await pool.request()
      .input('curId', sql.BigInt, productId)
      .input('catId', sql.BigInt, currentCategory)
      .input('curPrice', sql.Decimal(18, 2), currentPrice)
      .input('limit', sql.Int, limit + rankedIds.length)
      .query(`
        SELECT TOP (@limit) p.ProductId AS id
        FROM dbo.Product p
        WHERE p.ProductId <> @curId
          AND p.CategoryId = @catId
          AND p.Status = 'Active'
        ORDER BY ABS(p.BasePrice - @curPrice) ASC, p.ProductId DESC
      `)

    for (const row of fallbackRes.recordset) {
      const id = Number(row.id)
      if (rankedIds.length >= limit) break
      if (!metaMap.has(id)) {
        rankedIds.push(id)
        metaMap.set(id, { reason: 'Cùng phân khúc giá & danh mục' })
      }
    }
  }

  return loadProductsByIds(rankedIds, metaMap)
}

async function getPopularFallbackIds(limit: number, excludeIds: Set<number>): Promise<number[]> {
  const pool = await getPool()
  const result = await pool.request()
    .input('limit', sql.Int, limit + excludeIds.size + 6)
    .query(`
      SELECT TOP (@limit)
        p.ProductId AS id,
        ISNULL(sales.qtySold, 0) AS qtySold,
        ISNULL(rev.avgRating, 0) AS avgRating
      FROM dbo.Product p
      OUTER APPLY (
        SELECT SUM(sod.Quantity) AS qtySold
        FROM dbo.SalesOrderDetail sod
        INNER JOIN dbo.ProductSku ps ON ps.SkuId = sod.SkuId
        INNER JOIN dbo.SalesOrder so ON so.OrderId = sod.OrderId
        INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
        WHERE ps.ProductId = p.ProductId AND os.StatusCode <> 'Cancelled'
      ) sales
      OUTER APPLY (
        SELECT AVG(CAST(r.Rating AS FLOAT)) AS avgRating
        FROM dbo.Review r
        WHERE r.ProductId = p.ProductId AND r.Status = 'Approved' AND r.ContentType = 'Review' AND r.ParentReviewId IS NULL
      ) rev
      OUTER APPLY (
        SELECT SUM(i.QuantityOnHand - i.QuantityReserved) AS avail
        FROM dbo.Inventory i
        INNER JOIN dbo.ProductSku ps ON ps.SkuId = i.SkuId
        WHERE ps.ProductId = p.ProductId AND ps.Status = 'Active'
      ) inv
      WHERE p.Status = 'Active' AND ISNULL(inv.avail, 0) > 0
      ORDER BY ISNULL(sales.qtySold, 0) DESC, ISNULL(rev.avgRating, 0) DESC, p.ProductId DESC
    `)

  const ids: number[] = []
  for (const row of result.recordset) {
    const id = Number(row.id)
    if (!excludeIds.has(id)) ids.push(id)
    if (ids.length >= limit) break
  }
  return ids
}

/**
 * Hybrid Personalized Recommendation:
 * Kết hợp Collaborative Filtering (đồng mua từ lịch sử đơn hàng) + Content-based Vector (Qdrant) + Popularity fallback (cold-start)
 */
export async function getPersonalizedRecommendations(
  userId?: number,
  limit = 4,
): Promise<{
  strategy: 'hybrid_personalized' | 'popular_fallback'
  reason: string
  seedCount: number
  products: RecommendedProduct[]
}> {
  const pool = await getPool()
  const seedIds: number[] = []
  const purchasedIds = new Set<number>()

  if (userId && Number.isInteger(userId) && userId > 0) {
    const historyRes = await pool.request()
      .input('userId', sql.BigInt, userId)
      .query(`
        SELECT DISTINCT ps.ProductId AS productId, 'order' AS source
        FROM dbo.SalesOrder so
        INNER JOIN dbo.CustomerProfile cp ON cp.CustomerId = so.CustomerId
        INNER JOIN dbo.SalesOrderDetail sod ON sod.OrderId = so.OrderId
        INNER JOIN dbo.ProductSku ps ON ps.SkuId = sod.SkuId
        INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
        WHERE cp.UserId = @userId AND os.StatusCode <> 'Cancelled'
        UNION
        SELECT DISTINCT ps.ProductId AS productId, 'cart' AS source
        FROM dbo.Cart c
        INNER JOIN dbo.CartItem ci ON ci.CartId = c.CartId
        INNER JOIN dbo.ProductSku ps ON ps.SkuId = ci.SkuId
        WHERE c.UserId = @userId AND c.Status = 'Active'
        UNION
        SELECT DISTINCT r.ProductId AS productId, 'review' AS source
        FROM dbo.Review r
        WHERE r.UserId = @userId AND r.Rating >= 4 AND r.ContentType = 'Review'
      `)

    for (const row of historyRes.recordset) {
      const pid = Number(row.productId)
      if (!seedIds.includes(pid)) seedIds.push(pid)
      if (row.source === 'order' || row.source === 'cart') purchasedIds.add(pid)
    }
  }

  if (seedIds.length === 0) {
    const popularIds = await getPopularFallbackIds(limit, new Set())
    const metaMap = new Map<number, { reason?: string }>(
      popularIds.map((id) => [id, { reason: 'Sản phẩm nổi bật được nhiều khách hàng chọn' }]),
    )
    return {
      strategy: 'popular_fallback',
      reason: 'Gợi ý những thiết bị gia dụng bán chạy & đánh giá cao tại AA Smart',
      seedCount: 0,
      products: await loadProductsByIds(popularIds, metaMap),
    }
  }

  const scoreMap = new Map<number, { vectorScore: number; cfScore: number; reason: string }>()

  // 1. Collaborative Filtering (Co-purchase: khách hàng khác mua cùng sản phẩm cũng đã mua)
  try {
    const cfReq = pool.request()
    const seedParams = seedIds.slice(0, 15).map((id, idx) => {
      const p = `seed_${idx}`
      cfReq.input(p, sql.BigInt, id)
      return `@${p}`
    })

    const cfRes = await cfReq.query(`
      WITH SimilarCustomers AS (
        SELECT DISTINCT so.CustomerId
        FROM dbo.SalesOrder so
        INNER JOIN dbo.SalesOrderDetail sod ON sod.OrderId = so.OrderId
        INNER JOIN dbo.ProductSku ps ON ps.SkuId = sod.SkuId
        INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
        WHERE ps.ProductId IN (${seedParams.join(',')})
          AND os.StatusCode <> 'Cancelled'
      )
      SELECT TOP (20)
        ps.ProductId AS productId,
        COUNT(DISTINCT so.CustomerId) AS coBuyers
      FROM dbo.SalesOrder so
      INNER JOIN SimilarCustomers sc ON sc.CustomerId = so.CustomerId
      INNER JOIN dbo.SalesOrderDetail sod ON sod.OrderId = so.OrderId
      INNER JOIN dbo.ProductSku ps ON ps.SkuId = sod.SkuId
      INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
      WHERE os.StatusCode <> 'Cancelled'
        AND ps.ProductId NOT IN (${seedParams.join(',')})
      GROUP BY ps.ProductId
      ORDER BY coBuyers DESC
    `)

    const maxCoBuyers = Math.max(1, ...cfRes.recordset.map((r) => Number(r.coBuyers)))
    for (const row of cfRes.recordset) {
      const pid = Number(row.productId)
      if (purchasedIds.has(pid)) continue
      scoreMap.set(pid, {
        vectorScore: 0,
        cfScore: Number(row.coBuyers) / maxCoBuyers,
        reason: 'Khách hàng có cùng nhu cầu cũng thường chọn',
      })
    }
  } catch (err) {
    console.warn('CF personalized query warning:', err instanceof Error ? err.message : String(err))
  }

  // 2. Content-based Vector Recommendation (Qdrant multi-positive)
  const qdrant = getQdrantClient()
  if (qdrant) {
    try {
      const exists = await qdrant.collectionExists(collectionName)
      if (exists.exists) {
        const recResults = await qdrant.recommend(collectionName, {
          positive: seedIds.slice(0, 10),
          limit: limit * 4,
          with_payload: ['productId'],
        })

        for (const item of recResults) {
          const pid = Number(item.id)
          if (purchasedIds.has(pid)) continue
          const existing = scoreMap.get(pid)
          scoreMap.set(pid, {
            vectorScore: item.score,
            cfScore: existing?.cfScore ?? 0,
            reason: existing
              ? 'Phù hợp sở thích & thường được mua cùng'
              : 'Phù hợp với các sản phẩm bạn đã quan tâm',
          })
        }
      }
    } catch (err) {
      console.warn('Qdrant personalized fallback:', err instanceof Error ? err.message : String(err))
    }
  }

  // 3. Hybrid Fusion: 0.6 * Content Vector + 0.4 * Collaborative Filtering
  const ranked = [...scoreMap.entries()]
    .map(([productId, s]) => ({
      productId,
      score: 0.6 * s.vectorScore + 0.4 * s.cfScore,
      reason: s.reason,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  const finalIds = ranked.map((r) => r.productId)
  const metaMap = new Map<number, { score?: number; reason?: string }>(
    ranked.map((r) => [r.productId, { score: r.score, reason: r.reason }]),
  )

  if (finalIds.length < limit) {
    const exclude = new Set([...purchasedIds, ...finalIds])
    const extras = await getPopularFallbackIds(limit - finalIds.length, exclude)
    for (const id of extras) {
      finalIds.push(id)
      metaMap.set(id, { reason: 'Sản phẩm được yêu thích tại cửa hàng' })
    }
  }

  return {
    strategy: 'hybrid_personalized',
    reason: 'Cá nhân hóa dựa trên lịch sử mua sắm, giỏ hàng và độ tương đồng sản phẩm',
    seedCount: seedIds.length,
    products: await loadProductsByIds(finalIds, metaMap),
  }
}

/**
 * Gợi ý mua kèm trong giỏ hàng (Co-purchase Collaborative Filtering + Complementary Vector Recommendation)
 */
export async function getCartRecommendations(
  skuIds: number[],
  limit = 4,
): Promise<RecommendedProduct[]> {
  if (skuIds.length === 0) return []
  const pool = await getPool()

  const req = pool.request()
  const skuParams = skuIds.map((id, idx) => {
    const p = `sku_${idx}`
    req.input(p, sql.BigInt, id)
    return `@${p}`
  })

  const cartProductsRes = await req.query(`
    SELECT DISTINCT p.ProductId AS productId, c.Slug AS categorySlug
    FROM dbo.ProductSku ps
    INNER JOIN dbo.Product p ON p.ProductId = ps.ProductId
    INNER JOIN dbo.Category c ON c.CategoryId = p.CategoryId
    WHERE ps.SkuId IN (${skuParams.join(',')})
  `)

  const cartProductIds = cartProductsRes.recordset.map((r) => Number(r.productId))
  const cartCategories = new Set(cartProductsRes.recordset.map((r) => String(r.categorySlug)))
  const excludeIds = new Set(cartProductIds)
  if (cartProductIds.length === 0) return []

  const rankedIds: number[] = []
  const metaMap = new Map<number, { score?: number; reason?: string }>()

  // 1. Co-purchase (được mua chung trong cùng đơn hàng)
  const coReq = pool.request()
  const pidParams = cartProductIds.map((id, idx) => {
    const p = `cpid_${idx}`
    coReq.input(p, sql.BigInt, id)
    return `@${p}`
  })
  const coRes = await coReq.query(`
    SELECT TOP (12)
      ps2.ProductId AS productId,
      COUNT(DISTINCT sod1.OrderId) AS coOrders
    FROM dbo.SalesOrderDetail sod1
    INNER JOIN dbo.ProductSku ps1 ON ps1.SkuId = sod1.SkuId
    INNER JOIN dbo.SalesOrderDetail sod2 ON sod2.OrderId = sod1.OrderId
    INNER JOIN dbo.ProductSku ps2 ON ps2.SkuId = sod2.SkuId
    INNER JOIN dbo.SalesOrder so ON so.OrderId = sod1.OrderId
    INNER JOIN dbo.OrderStatus os ON os.OrderStatusId = so.OrderStatusId
    WHERE ps1.ProductId IN (${pidParams.join(',')})
      AND ps2.ProductId NOT IN (${pidParams.join(',')})
      AND os.StatusCode <> 'Cancelled'
    GROUP BY ps2.ProductId
    ORDER BY coOrders DESC
  `)

  for (const row of coRes.recordset) {
    const id = Number(row.productId)
    if (rankedIds.length >= limit) break
    if (!excludeIds.has(id) && !metaMap.has(id)) {
      rankedIds.push(id)
      metaMap.set(id, { reason: 'Thường được mua cùng trong giỏ hàng' })
    }
  }

  // 2. Vector recommendation ưu tiên danh mục bổ trợ (cross-category)
  if (rankedIds.length < limit) {
    const qdrant = getQdrantClient()
    if (qdrant) {
      try {
        const exists = await qdrant.collectionExists(collectionName)
        if (exists.exists) {
          const recResults = await qdrant.recommend(collectionName, {
            positive: cartProductIds.slice(0, 6),
            limit: 18,
            with_payload: ['productId', 'category'],
          })

          const complementary = recResults.filter(
            (r) => !excludeIds.has(Number(r.id)) && !cartCategories.has(String(r.payload?.category ?? '')),
          )
          const remaining = recResults.filter(
            (r) => !excludeIds.has(Number(r.id)) && cartCategories.has(String(r.payload?.category ?? '')),
          )

          for (const item of [...complementary, ...remaining]) {
            const id = Number(item.id)
            if (rankedIds.length >= limit) break
            if (!metaMap.has(id)) {
              rankedIds.push(id)
              metaMap.set(id, {
                score: item.score,
                reason: !cartCategories.has(String(item.payload?.category ?? ''))
                  ? 'Gợi ý bổ trợ cho ngôi nhà thông minh'
                  : 'Sản phẩm tương tự để so sánh thêm',
              })
            }
          }
        }
      } catch (err) {
        console.warn('Qdrant cart recommendation fallback:', err instanceof Error ? err.message : String(err))
      }
    }
  }

  // 3. Fallback phổ biến
  if (rankedIds.length < limit) {
    const extras = await getPopularFallbackIds(limit - rankedIds.length, new Set([...excludeIds, ...rankedIds]))
    for (const id of extras) {
      rankedIds.push(id)
      metaMap.set(id, { reason: 'Gợi ý bán chạy nên tham khảo' })
    }
  }

  return loadProductsByIds(rankedIds, metaMap)
}
