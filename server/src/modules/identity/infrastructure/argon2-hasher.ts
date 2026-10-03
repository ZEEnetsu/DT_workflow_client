import { hash, verify } from '@node-rs/argon2'
import type { PasswordHasher } from '../domain/ports.js'

/** argon2id with the library's defaults (memory-hard; OWASP-recommended for passwords). */
export const argon2Hasher: PasswordHasher = {
  hash: (password) => hash(password),
  verify: async (stored, password) => {
    try {
      return await verify(stored, password)
    } catch {
      return false
    }
  },
}
