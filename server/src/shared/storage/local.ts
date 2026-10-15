import { constants } from 'node:fs'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DomainError } from '../domain/errors.js'
import { assertStorageKey, type PrivateFileStorage } from './ports.js'

export function localStorage(root: string): PrivateFileStorage {
  return {
    provider: 'local',
    async put(key, data) {
      assertStorageKey(key)
      const filename = path.join(root, key)
      await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 })
      await writeFile(filename, data, { flag: 'wx', mode: 0o600 })
    },
    async get(key) {
      assertStorageKey(key)
      try { return await readFile(path.join(root, key)) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new DomainError('not_found', 'Private file is missing.')
        throw error
      }
    },
    async remove(key) {
      assertStorageKey(key)
      await rm(path.join(root, key), { force: true })
    },
    async check() {
      await mkdir(root, { recursive: true, mode: 0o700 })
      await access(root, constants.R_OK | constants.W_OK)
    },
  }
}
