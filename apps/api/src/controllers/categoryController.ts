import type { NextFunction, Request, Response } from 'express'
import {
  createCategoryService,
  deleteCategoryAttributeService,
  getActiveCategories,
  getAdminCategoryAttributes,
  getAllAdminCategories,
  getFilterableAttributesByCategorySlug,
  updateCategoryAttributeService,
  updateCategoryService,
} from '../services/categoryService.js'
import { createCategoryAttribute } from '../services/adminProductService.js'
import { invalidateAiCatalogMetaCache } from '../services/aiCatalogMetaService.js'

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export async function listCategories(_request: Request, response: Response, next: NextFunction) {
  try {
    const categories = await getActiveCategories()
    response.json({ data: categories })
  } catch (error) {
    next(error)
  }
}

export async function listCategoryFilterAttributes(request: Request, response: Response, next: NextFunction) {
  try {
    const slug = String(request.params.slug ?? '').trim()
    if (!slug) {
      response.json({ data: [] })
      return
    }
    const attributes = await getFilterableAttributesByCategorySlug(slug)
    response.json({ data: attributes })
  } catch (error) {
    next(error)
  }
}

export async function listAdminCategories(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getAllAdminCategories() })
  } catch (error) {
    next(error)
  }
}

export async function createCategory(request: Request, response: Response, next: NextFunction) {
  const { name } = request.body
  if (!name || typeof name !== 'string' || !name.trim()) {
    response.status(400).json({ message: 'Tên danh mục không hợp lệ.' })
    return
  }
  try {
    const rawSlug = typeof request.body.slug === 'string' && request.body.slug.trim()
      ? slugify(request.body.slug.trim())
      : slugify(name.trim())
    const slug = rawSlug || `cat-${Date.now()}`
    const categoryId = await createCategoryService(name.trim(), slug)
    invalidateAiCatalogMetaCache()
    response.status(201).json({ data: { id: categoryId, name: name.trim(), slug, status: 'Active' } })
  } catch (error) {
    next(error)
  }
}

export async function updateAdminCategory(request: Request, response: Response, next: NextFunction) {
  const categoryId = Number(request.params.categoryId)
  const name = String(request.body?.name ?? '').trim()
  const status = String(request.body?.status ?? 'Active') === 'Inactive' ? 'Inactive' : 'Active'
  const slug = slugify(String(request.body?.slug ?? '').trim() || name)

  if (!Number.isInteger(categoryId) || categoryId <= 0 || !name || !slug) {
    response.status(400).json({ message: 'Thông tin danh mục không hợp lệ.' })
    return
  }

  try {
    const updated = await updateCategoryService(categoryId, { name, slug, status })
    invalidateAiCatalogMetaCache()
    response.json({ data: updated })
  } catch (error) {
    if (error instanceof Error && (error.message.includes('đã tồn tại') || error.message.includes('Không tìm thấy'))) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}

export async function listAdminCategoryAttributes(request: Request, response: Response, next: NextFunction) {
  const categoryId = Number(request.params.categoryId)
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    response.status(400).json({ message: 'CategoryId không hợp lệ.' })
    return
  }
  try {
    response.json({ data: await getAdminCategoryAttributes(categoryId) })
  } catch (error) {
    next(error)
  }
}

export async function createAdminCategoryAttribute(request: Request, response: Response, next: NextFunction) {
  const categoryId = Number(request.params.categoryId)
  const attributeName = String(request.body?.attributeName ?? '').trim()
  const rawType = String(request.body?.dataType ?? 'Text')
  const dataType = ['Text', 'Number', 'Boolean'].includes(rawType) ? rawType : 'Text'
  const unit = request.body?.unit ? String(request.body.unit).trim() : null

  if (!Number.isInteger(categoryId) || categoryId <= 0 || !attributeName) {
    response.status(400).json({ message: 'Vui lòng nhập tên thuộc tính hợp lệ.' })
    return
  }

  try {
    const created = await createCategoryAttribute({
      categoryId,
      attributeName,
      dataType,
      unit,
      isFilterable: Boolean(request.body?.isFilterable ?? true),
      isSearchable: Boolean(request.body?.isSearchable ?? true),
    })
    invalidateAiCatalogMetaCache()
    response.status(201).json({ data: created })
  } catch (error) {
    next(error)
  }
}

export async function updateAdminCategoryAttribute(request: Request, response: Response, next: NextFunction) {
  const categoryId = Number(request.params.categoryId)
  const attributeId = Number(request.params.attributeId)
  const attributeName = String(request.body?.attributeName ?? '').trim()
  const rawType = String(request.body?.dataType ?? 'Text')
  const dataType = (['Text', 'Number', 'Boolean'].includes(rawType) ? rawType : 'Text') as 'Text' | 'Number' | 'Boolean'
  const unit = request.body?.unit ? String(request.body.unit).trim() : null

  if (!Number.isInteger(categoryId) || !Number.isInteger(attributeId) || !attributeName) {
    response.status(400).json({ message: 'Thông tin thuộc tính không hợp lệ.' })
    return
  }

  try {
    const updated = await updateCategoryAttributeService(categoryId, attributeId, {
      attributeName,
      dataType,
      unit,
      isFilterable: Boolean(request.body?.isFilterable ?? true),
      isSearchable: Boolean(request.body?.isSearchable ?? true),
    })
    invalidateAiCatalogMetaCache()
    response.json({ data: updated })
  } catch (error) {
    if (error instanceof Error && error.message.includes('Không tìm thấy')) {
      response.status(404).json({ message: error.message })
      return
    }
    next(error)
  }
}

export async function deleteAdminCategoryAttribute(request: Request, response: Response, next: NextFunction) {
  const categoryId = Number(request.params.categoryId)
  const attributeId = Number(request.params.attributeId)
  if (!Number.isInteger(categoryId) || !Number.isInteger(attributeId)) {
    response.status(400).json({ message: 'Tham số không hợp lệ.' })
    return
  }
  try {
    const deleted = await deleteCategoryAttributeService(categoryId, attributeId)
    invalidateAiCatalogMetaCache()
    response.json({ data: deleted })
  } catch (error) {
    if (error instanceof Error && error.message.includes('Không tìm thấy')) {
      response.status(404).json({ message: error.message })
      return
    }
    next(error)
  }
}
