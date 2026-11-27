import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import {
  createCategory,
  listCategories,
  listCategoryFilterAttributes,
} from '../controllers/categoryController.js'

export const categoriesRouter = Router()

categoriesRouter.get('/', listCategories)
categoriesRouter.get('/:slug/filter-attributes', listCategoryFilterAttributes)
categoriesRouter.post('/', requireAuth, requireRoles(['SystemAdmin']), createCategory)
