import { fileNameIssue } from './input-rules.js'

/**
 * What an uploaded drawing (PDF/DXF), model (STEP) or part picture (PNG/JPEG) must be, checked from its bytes.
 * The server enforces it; the client runs the same checks before it uploads. This file is kept identical in
 * server/src/shared/domain/file-checks.ts and client/src/domain/file-checks.ts. Each check returns a message
 * for the person, or undefined when the file is acceptable.
 */

export type FileKind = 'PDF' | 'STEP' | 'DXF' | 'IMAGE'
export const FILE_EXTENSIONS: Record<FileKind, readonly string[]> = { PDF: ['pdf'], STEP: ['step', 'stp'], DXF: ['dxf'], IMAGE: ['png', 'jpg', 'jpeg'] }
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

/** Binary DXF group sizes from Autodesk's group-code value types; strings/chunks are variable length. */
function dxfValueSize(code: number): number | 'string' | 'chunk' | undefined {
  if (code >= 0 && code <= 9 || code >= 100 && code <= 102 || code === 105 || code >= 300 && code <= 309 || code >= 320 && code <= 369 || code >= 390 && code <= 399 || code >= 410 && code <= 419 || code >= 430 && code <= 439 || code >= 470 && code <= 481 || code === 999 || code >= 1000 && code <= 1009 && code !== 1004) return 'string'
  if (code >= 310 && code <= 319 || code === 1004) return 'chunk'
  if (code >= 10 && code <= 59 || code >= 110 && code <= 149 || code >= 160 && code <= 169 || code >= 210 && code <= 239 || code >= 460 && code <= 469 || code >= 1010 && code <= 1059) return 8
  if (code >= 60 && code <= 79 || code >= 170 && code <= 179 || code >= 270 && code <= 289 || code >= 370 && code <= 389 || code >= 400 && code <= 409 || code >= 1060 && code <= 1070) return 2
  if (code >= 90 && code <= 99 || code >= 420 && code <= 429 || code >= 440 && code <= 459 || code === 1071) return 4
  if (code >= 290 && code <= 299) return 1
  return undefined
}

/** Identity/completeness checks only: never interpret or rewrite CAD geometry or numeric values. */
export function dxfIssue(bytes: Uint8Array): string | undefined {
  const invalid = 'This file is not a complete DXF drawing. Export it again as .dxf, then upload it.'
  let inSection = false, needsName = false, sawSection = false, ended = false
  const group = (code: number, value: string): boolean => {
    if (ended || !Number.isInteger(code) || dxfValueSize(code) === undefined) return false
    if (code === 999) return true
    if (needsName) { needsName = false; return code === 2 && !!value.trim() }
    if (code !== 0) return inSection
    if (value === 'SECTION') {
      if (inSection) return false
      inSection = true; needsName = true; sawSection = true
      return true
    }
    if (value === 'ENDSEC') {
      if (!inSection) return false
      inSection = false
      return true
    }
    if (value === 'EOF') { ended = sawSection && !inSection; return ended }
    return inSection
  }

  if (at(bytes, 0, 'AutoCAD Binary DXF\r\n\u001a\u0000')) {
    let offset = 22
    // R13+ uses two-byte group codes; older files use a byte with a 255 escape for extended codes.
    const modern = bytes[offset] === 0 && bytes[offset + 1] === 0
    while (offset < bytes.length) {
      if (offset + (modern ? 2 : 1) > bytes.length) return invalid
      let code = bytes[offset++]
      if (modern) code |= bytes[offset++] << 8
      else if (code === 255) {
        if (offset + 2 > bytes.length) return invalid
        code = bytes[offset] | bytes[offset + 1] << 8; offset += 2
      }
      const size = dxfValueSize(code)
      if (size === undefined) return invalid
      let value = ''
      if (size === 'string') {
        const end = bytes.indexOf(0, offset)
        if (end < 0) return invalid
        value = text(bytes.subarray(offset, end)); offset = end + 1
      } else if (size === 'chunk') {
        if (offset >= bytes.length) return invalid
        const length = bytes[offset++]; offset += length
      } else offset += size
      if (offset > bytes.length || !group(code, value)) return invalid
    }
  } else {
    const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
    const content = text(bytes.subarray(start))
    if (content.includes('\u0000')) return invalid
    const lines = content.split(/\r\n|\n|\r/)
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    if (lines.length % 2) return invalid
    for (let index = 0; index < lines.length; index += 2) {
      const code = lines[index].trim()
      if (!/^\d{1,4}$/.test(code) || !group(Number(code), lines[index + 1].trim())) return invalid
    }
  }
  return ended && !needsName ? undefined : invalid
}

/** The file name, then the content, of a drawing, CAD model or picture upload. */
export function uploadIssue(kind: FileKind, name: string, bytes: Uint8Array, inflate?: (stream: Uint8Array) => Uint8Array): string | undefined {
  const nameIssue = fileNameIssue(name, FILE_EXTENSIONS[kind])
  if (nameIssue) return nameIssue
  if (kind === 'PDF') return pdfIssue(bytes, inflate)
  if (kind === 'STEP') return stepIssue(bytes)
  if (kind === 'DXF') return dxfIssue(bytes)
  return pictureIssue(bytes, name.trim().split('.').pop())
}

/**
 * A part's drawing or CAD file (PDF, STEP, DXF) is named after the part: the name starts with its part number,
 * then anything after a break, e.g. "5069-001-001.pdf" or "5069-001-001 Rev B.pdf". "5069-001-0012.pdf" starts
 * another part number, so it is refused. Part pictures keep any name.
 */
export function partFileNameIssue(kind: FileKind, partNo: string, name: string): string | undefined {
  if (kind === 'IMAGE') return undefined
  const number = partNo.normalize('NFC').trim().toUpperCase()
  const file = name.normalize('NFC').trim()
  if (!number) return undefined
  const head = file.slice(0, number.length).toUpperCase()
  const next = file.charAt(number.length)
  if (head === number && !/[\p{L}\p{N}]/u.test(next)) return undefined
  return `The file name must start with the part number ${partNo.trim()}, e.g. ${partNo.trim()}.${FILE_EXTENSIONS[kind][0]}. This file is named "${file}".`
}
