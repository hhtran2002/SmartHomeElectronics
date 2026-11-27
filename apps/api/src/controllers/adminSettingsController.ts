import type { NextFunction, Request, Response } from 'express'
import type { AuthRequest } from '../auth.js'
import {
  getPublicStoreSettings,
  getSystemSettings,
  updateSystemSettings,
} from '../services/systemSettingsService.js'

export async function getPublicSettings(_request: Request, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getPublicStoreSettings() })
  } catch (error) {
    next(error)
  }
}

export async function getAdminSettings(_request: AuthRequest, response: Response, next: NextFunction) {
  try {
    response.json({ data: await getSystemSettings() })
  } catch (error) {
    next(error)
  }
}

export async function patchAdminSettings(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const updated = await updateSystemSettings(request.body ?? {}, request.user!.userId)
    response.json({ data: updated })
  } catch (error) {
    if (error instanceof Error && (
      error.message.includes('không hợp lệ')
      || error.message.includes('phải là số nguyên')
    )) {
      response.status(400).json({ message: error.message })
      return
    }
    next(error)
  }
}
