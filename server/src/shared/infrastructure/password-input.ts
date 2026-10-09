import type { Readable } from 'node:stream'

/** One piped password, without exposing it in shell history or process arguments. */
export async function readPassword(input: Readable): Promise<string> {
  let value = ''
  for await (const chunk of input) {
    value += chunk.toString()
    if (value.length > 1024) throw new Error('Password input is too long.')
  }
  value = value.replace(/\r?\n$/, '')
  if (!value || /[\r\n]/.test(value)) throw new Error('Provide exactly one non-empty password line on stdin.')
  return value
}
