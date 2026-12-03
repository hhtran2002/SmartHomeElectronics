import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import {
  createAdminCategoryAttribute,
  createCategory,
  deleteAdminCategoryAttribute,
  listAdminCategories,
  listAdminCategoryAttributes,
  updateAdminCategory,
  updateAdminCategoryAttribute,
} from '../controllers/categoryController.js'

export const adminCategoriesRouter = Router()

adminCategoriesRouter.use(requireAuth, requireRoles(['SystemAdmin']))
adminCategoriesRouter.get('/', listAdminCategories)
adminCategoriesRouter.post('/', createCategory)
adminCategoriesRouter.put('/:categoryId', updateAdminCategory)
adminCategoriesRouter.get('/:categoryId/attributes', listAdminCategoryAttributes)
adminCategoriesRouter.post('/:categoryId/attributes', createAdminCategoryAttribute)
adminCategoriesRouter.put('/:categoryId/attributes/:attributeId', updateAdminCategoryAttribute)
adminCategoriesRouter.delete('/:categoryId/attributes/:attributeId', deleteAdminCategoryAttribute)
