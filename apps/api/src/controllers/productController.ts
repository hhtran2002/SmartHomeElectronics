import type { NextFunction, Request, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import { getProductBySlug, getProductList } from '../services/productService.js'
import {
  getCartRecommendations,
  getPersonalizedRecommendations,
  getSimilarProducts,
} from '../services/recommendationService.js'

function readPositiveNumber(value: unknown, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseAttributesFilter(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const cleaned: Record<string, string> = {}
    for (const [key, val] of Object.entries(parsed)) {
      if (Number.isInteger(Number(key)) && Number(key) > 0 && val !== null && val !== undefined) {
        const strVal = String(val).trim()
        if (strVal) cleaned[key] = strVal
      }
    }
    return cleaned
  } catch {
    return {}
  }
}

export async function listProducts(request: Request, response: Response, next: NextFunction) {
  try {
    const search = String(request.query.search ?? '').trim()
    const category = String(request.query.category ?? '').trim()
    const brand = String(request.query.brand ?? '').trim()
    const minPrice = request.query.minPrice === undefined ? null : Number(request.query.minPrice)
    const maxPrice = request.query.maxPrice === undefined ? null : Number(request.query.maxPrice)
    const page = Math.max(1, readPositiveNumber(request.query.page, 1))
    const pageSize = Math.min(48, Math.max(6, readPositiveNumber(request.query.pageSize, 12)))
    const onSale = request.query.onSale === '1' || request.query.onSale === 'true'
    const attributes = parseAttributesFilter(request.query.attrs)

    const payload = await getProductList({
      search,
      category,
      brand,
      minPrice: Number.isFinite(minPrice) ? minPrice : null,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : null,
      page,
      pageSize,
      onSale,
      attributes,
    })

    response.json(payload)
  } catch (error) {
    next(error)
  }
}

export async function getProductDetail(request: Request, response: Response, next: NextFunction) {
  try {
    const slug = String(request.params.slug ?? '')
    const product = await getProductBySlug(slug)

    if (!product) {
      response.status(404).json({ message: 'Không tìm thấy sản phẩm.' })
      return
    }

    response.json({ data: product })
  } catch (error) {
    next(error)
  }
}

export async function listSimilarProducts(request: Request, response: Response, next: NextFunction) {
  try {
    const slug = String(request.params.slug ?? '')
    const product = await getProductBySlug(slug)

    if (!product) {
      response.status(404).json({ message: 'Không tìm thấy sản phẩm.' })
      return
    }

    const limit = Math.min(12, Math.max(2, readPositiveNumber(request.query.limit, 4)))
    const similar = await getSimilarProducts(product.id, limit)

    response.json({ data: similar })
  } catch (error) {
    next(error)
  }
}

export async function listPersonalizedRecommendations(
  request: AuthRequest,
  response: Response,
  next: NextFunction,
) {
  try {
    const limit = Math.min(12, Math.max(2, readPositiveNumber(request.query.limit, 4)))
    const data = await getPersonalizedRecommendations(request.user?.userId, limit)
    response.json({ data })
  } catch (error) {
    next(error)
  }
}

export async function listCartRecommendations(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  try {
    const skuIds = Array.isArray(request.body?.skuIds)
      ? request.body.skuIds
          .map(Number)
          .filter((id: number) => Number.isInteger(id) && id > 0)
          .slice(0, 20)
      : []
    const limit = Math.min(8, Math.max(2, readPositiveNumber(request.body?.limit, 4)))
    const data = await getCartRecommendations(skuIds, limit)
    response.json({ data })
  } catch (error) {
    next(error)
  }
}
