import { randomUUID } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import { loadStorageConfig } from '../../../shared/storage/config.js'
import { createFileStorage } from '../../../shared/storage/index.js'
import { localStorage } from '../../../shared/storage/local.js'
import { assertStorageKey, type PrivateFileStorage, type StorageExtension } from '../../../shared/storage/ports.js'

/** The same facade also accepts an isolated test adapter without changing process-wide configuration. */
export function privateFiles(storage: PrivateFileStorage) {
  return {
    async putPrivate(data: Buffer, group: 'imports' | 'attachments', extension: StorageExtension): Promise<string> {
      const key = `${group}/${randomUUID()}.${extension}`
      assertStorageKey(key)
      await storage.put(key, data)
      return key
    },
    async getPrivate(key: string): Promise<Buffer> { assertStorageKey(key); return storage.get(key) },
  }
}

export async function putPrivate(data: Buffer, group: 'imports' | 'attachments', extension: StorageExtension): Promise<string> {
  return privateFiles(createFileStorage(loadStorageConfig())).putPrivate(data, group, extension)
}

export async function getPrivate(key: string): Promise<Buffer> {
  assertStorageKey(key)
  const config = loadStorageConfig()
  try { return await createFileStorage(config).get(key) }
  catch (error) {
    // Read-only compatibility for existing local uploads after Cloudinary activation. Only a
    // genuine missing asset permits this; credentials/timeouts/quota errors never do.
    if (config.provider === 'cloudinary' && error instanceof DomainError && error.code === 'not_found') {
      return localStorage(config.localRoot).get(key)
    }
    throw error
  }
}
