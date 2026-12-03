import { Router } from 'express'
import { requireAuth, requireRoles } from '../auth.js'
import { getAdminSettings, patchAdminSettings } from '../controllers/adminSettingsController.js'

export const adminSettingsRouter = Router()

adminSettingsRouter.use(requireAuth, requireRoles(['SystemAdmin']))
adminSettingsRouter.get('/', getAdminSettings)
adminSettingsRouter.patch('/', patchAdminSettings)
