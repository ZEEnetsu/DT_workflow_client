import { Readable } from 'node:stream'
import { expect, it } from 'vitest'
import { readPassword } from '../../src/shared/infrastructure/password-input.js'

it('reads one password without trimming intentional spaces or interpreting shell characters', async () => {
  expect(await readPassword(Readable.from(['  secret$`value  \n']))).toBe('  secret$`value  ')
})
it('rejects empty, multiline, and excessively large stdin', async () => {
  await expect(readPassword(Readable.from(['\n']))).rejects.toThrow('one non-empty')
  await expect(readPassword(Readable.from(['first\nsecond\n']))).rejects.toThrow('one non-empty')
  await expect(readPassword(Readable.from(['x'.repeat(1025)]))).rejects.toThrow('too long')
})
