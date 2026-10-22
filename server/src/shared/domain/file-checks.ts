import { fileNameIssue } from './input-rules.js'

/**
 * What an uploaded drawing (PDF), model (STEP) or part picture (PNG/JPEG) must be, checked from its bytes.
 * The server enforces it; the client runs the same checks before it uploads. This file is kept identical in
 * server/src/shared/domain/file-checks.ts and client/src/domain/file-checks.ts. Each check returns a message
 * for the person, or undefined when the file is acceptable.
 */

export type FileKind = 'PDF' | 'STEP' | 'IMAGE'
export const FILE_EXTENSIONS: Record<FileKind, readonly string[]> = { PDF: ['pdf'], STEP: ['step', 'stp'], IMAGE: ['png', 'jpg', 'jpeg'] }
/** Each side of a part picture, in pixels. */
export const PICTURE_SIDE = { min: 16, max: 8000 } as const

const text = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)
const at = (bytes: Uint8Array, offset: number, ascii: string) => ascii.split('').every((char, index) => bytes[offset + index] === char.charCodeAt(0))
const word = (bytes: Uint8Array, offset: number) => (bytes[offset] << 8) | bytes[offset + 1]
const long = (bytes: Uint8Array, offset: number) => ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]

/** A PNG (signature, then its IHDR header) or a JPEG (start marker, then a frame header) with its size. */
export function pictureSize(bytes: Uint8Array): { format: 'PNG' | 'JPEG'; width: number; height: number } | undefined {
  if (bytes.length >= 24 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) {
    return long(bytes, 8) === 13 && at(bytes, 12, 'IHDR') ? { format: 'PNG', width: long(bytes, 16), height: long(bytes, 20) } : undefined
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined
  // Walk the segments to the first start-of-frame marker (C0–CF, except C4 DHT, C8 JPG and CC DAC).
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return undefined
    const marker = bytes[offset + 1]
    if (marker === 0xff) { offset += 1; continue }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    if (marker === 0xd9 || marker === 0xda) return undefined
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return offset + 8 < bytes.length ? { format: 'JPEG', width: word(bytes, offset + 7), height: word(bytes, offset + 5) } : undefined
    }
    offset += 2 + word(bytes, offset + 2)
  }
  return undefined
}

/** A real PNG or JPEG of a sensible size whose extension (when given) matches its content. */
export function pictureIssue(bytes: Uint8Array, extension?: string): string | undefined {
  const size = pictureSize(bytes)
  if (!size) return 'This file is not a PNG or JPEG picture.'
  if ([size.width, size.height].some((side) => side < PICTURE_SIDE.min || side > PICTURE_SIDE.max)) return `Pictures must be ${PICTURE_SIDE.min} to ${PICTURE_SIDE.max.toLocaleString('en-IN')} pixels on each side; this one is ${size.width} × ${size.height}.`
  const named = extension?.toLowerCase()
  if (named && (named === 'png') !== (size.format === 'PNG')) return `This picture is a ${size.format} file named .${named}. Rename it to .${size.format === 'PNG' ? 'png' : 'jpg'}, then upload it.`
  return undefined
}

// Names that make a PDF run code, open other programs or carry other files. PDF names may hide letters as #xx.
const ACTIVE = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)(?![A-Za-z0-9])/
const ENCRYPTED = /\/Encrypt(?![A-Za-z0-9])/
const unescapeNames = (value: string) => value.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))

/**
 * A complete, unprotected PDF without scripts, launch actions, attached files or XFA forms. Dictionaries may sit
 * compressed in object streams; `inflate` (the server's) decodes those so they are checked too.
 */
export function pdfIssue(bytes: Uint8Array, inflate?: (stream: Uint8Array) => Uint8Array): string | undefined {
  if (!/^%PDF-(?:1\.[0-7]|2\.0)/.test(text(bytes.subarray(0, 8)))) return 'This file is not a PDF. Export the drawing as a PDF, then upload it.'
  if (!text(bytes.subarray(-1024)).includes('%%EOF')) return 'This PDF is incomplete. Export it again, then upload it.'
  const raw = text(bytes)
  const parts = [raw]
  if (inflate) {
    const unchecked = 'This PDF could not be checked. Export it again as a standard PDF, then upload it.'
    for (const match of raw.matchAll(/(?<!end)stream\r?\n/g)) {
      const index = match.index ?? 0
      const head = raw.slice(Math.max(0, index - 1024), index)
      const dictionary = head.slice(head.lastIndexOf(' obj'))
      if (!/\/Type\s*\/ObjStm/.test(dictionary)) continue
      // An uncompressed object stream is plain text and already read; only Flate is decoded.
      const filter = /\/Filter\s*(\[\s*)?\/(\w+)\s*(\])?/.exec(dictionary)
      if (!filter) continue
      if (filter[2] !== 'FlateDecode' || (filter[1] && !filter[3])) return unchecked
      const start = index + match[0].length
      const end = raw.indexOf('endstream', start)
      try { parts.push(text(inflate(bytes.subarray(start, end < 0 ? bytes.length : end)))) } catch { return unchecked }
    }
  }
  const content = unescapeNames(parts.join('\n'))
  if (ENCRYPTED.test(content)) return 'This PDF is password-protected. Save a copy without a password, then upload it.'
  if (ACTIVE.test(content)) return 'This PDF contains scripts, attached files or interactive forms. Print it to a plain PDF, then upload it.'
  return undefined
}

/** A STEP (ISO 10303-21) text file from its first line to its END-ISO-10303-21 line. */
export function stepIssue(bytes: Uint8Array): string | undefined {
  const content = text(bytes)
  if (!content.replace(/^ï»¿/, '').trimStart().startsWith('ISO-10303-21;') || content.includes('\u0000')) return 'This file is not a STEP model. Export the model as .step, then upload it.'
  if (!content.slice(-1024).includes('END-ISO-10303-21;')) return 'This STEP file is incomplete. Export it again, then upload it.'
  return undefined
}

/** The file name, then the content, of a drawing, STEP model or picture upload. */
export function uploadIssue(kind: FileKind, name: string, bytes: Uint8Array, inflate?: (stream: Uint8Array) => Uint8Array): string | undefined {
  const nameIssue = fileNameIssue(name, FILE_EXTENSIONS[kind])
  if (nameIssue) return nameIssue
  if (kind === 'PDF') return pdfIssue(bytes, inflate)
  if (kind === 'STEP') return stepIssue(bytes)
  return pictureIssue(bytes, name.trim().split('.').pop())
}
