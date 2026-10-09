import type { StorageConfig } from './config.js'
import { cloudinaryStorage } from './cloudinary.js'
import { localStorage } from './local.js'
import type { PrivateFileStorage } from './ports.js'

/** Add a provider adapter here; workflow and mail callers depend only on the storage port. */
export function createFileStorage(config: StorageConfig): PrivateFileStorage {
  if (config.provider === 'local') return localStorage(config.localRoot)
  if (!config.cloudinary) throw new Error('Cloudinary configuration is required.')
  return cloudinaryStorage(config.cloudinary)
}
