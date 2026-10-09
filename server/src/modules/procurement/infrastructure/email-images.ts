import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import type { InlineImage } from '../application/ports.js'
import { LOGO_CID } from '../domain/email-templates.js'

// Pictures embedded in vendor emails (Content-ID references), kept small so a combined
// email with many parts stays well inside provider size limits.

const THUMB_WIDTH = 240
const THUMB_HEIGHT = 180
const MAX_PASSTHROUGH_BYTES = 300 * 1024
// Larger pictures are not decoded at all, so a crafted workbook picture cannot exhaust memory.
const MAX_DECODE_PIXELS = 2400 * 2400
/** Combined budget for part pictures in one email; later parts fall back to the placeholder. */
export const PREVIEW_BUDGET_BYTES = 3 * 1024 * 1024

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const isPng = (data: Buffer) => data.subarray(0, 8).equals(PNG_SIGNATURE)
const isJpeg = (data: Buffer) => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff

let logo: Buffer | undefined
/** The Denso Tech logo, converted from client/public/logo.webp because many mail clients cannot show WebP. */
export function logoImage(): InlineImage {
  // src/ and dist/ sit at the same depth, so this resolves in development and in the built image.
  logo ??= readFileSync(new URL('../../../../assets/email/denso-logo.png', import.meta.url))
  return { cid: LOGO_CID, filename: 'denso-tech.png', content: logo, contentType: 'image/png' }
}

/** Content-ID for a part picture, derived from its stored attachment ID so every render agrees. */
export const previewCid = (attachmentId: string) => `part-${attachmentId.replace(/[^A-Za-z0-9.-]/g, '')}@densotech`

/** A picture small enough for email: PNGs are scaled to fit 240 × 180; small JPEGs pass through. */
export function partThumbnail(data: Buffer): { content: Buffer; contentType: InlineImage['contentType'] } | undefined {
  if (isJpeg(data)) return data.length <= MAX_PASSTHROUGH_BYTES ? { content: data, contentType: 'image/jpeg' } : undefined
  if (!isPng(data) || data.length < 24) return undefined
  const width = data.readUInt32BE(16)
  const height = data.readUInt32BE(20)
  if (!width || !height || width * height > MAX_DECODE_PIXELS) return undefined
  if (width <= THUMB_WIDTH && height <= THUMB_HEIGHT && data.length <= MAX_PASSTHROUGH_BYTES) return { content: data, contentType: 'image/png' }
  try {
    return { content: PNG.sync.write(downscale(PNG.sync.read(data)), { colorType: 6 }), contentType: 'image/png' }
  } catch {
    return undefined
  }
}

// Area-average scaling with premultiplied alpha, so transparent edges do not turn dark.
function downscale(source: { width: number; height: number; data: Buffer }) {
  const scale = Math.max(source.width / THUMB_WIDTH, source.height / THUMB_HEIGHT, 1)
  const width = Math.max(1, Math.round(source.width / scale))
  const height = Math.max(1, Math.round(source.height / scale))
  const target = new PNG({ width, height })
  for (let y = 0; y < height; y++) {
    const top = Math.floor(y * scale); const bottom = Math.min(source.height, Math.max(top + 1, Math.floor((y + 1) * scale)))
    for (let x = 0; x < width; x++) {
      const left = Math.floor(x * scale); const right = Math.min(source.width, Math.max(left + 1, Math.floor((x + 1) * scale)))
      let r = 0; let g = 0; let b = 0; let a = 0; let count = 0
      for (let sy = top; sy < bottom; sy++) {
        for (let sx = left; sx < right; sx++) {
          const at = (sy * source.width + sx) * 4
          const alpha = source.data[at + 3]
          r += source.data[at] * alpha; g += source.data[at + 1] * alpha; b += source.data[at + 2] * alpha; a += alpha; count++
        }
      }
      const out = (y * width + x) * 4
      target.data[out] = a ? Math.round(r / a) : 0
      target.data[out + 1] = a ? Math.round(g / a) : 0
      target.data[out + 2] = a ? Math.round(b / a) : 0
      target.data[out + 3] = Math.round(a / count)
    }
  }
  return target
}

let placeholder: Buffer | undefined
/** Neutral tile used when a part picture referenced by an already prepared email cannot be loaded. */
export function placeholderImage(cid: string): InlineImage {
  if (!placeholder) {
    const tile = new PNG({ width: 4, height: 3 })
    for (let at = 0; at < tile.data.length; at += 4) tile.data.set([238, 241, 246, 255], at)
    placeholder = PNG.sync.write(tile, { colorType: 6 })
  }
  return { cid, filename: 'preview.png', content: placeholder, contentType: 'image/png' }
}

/** Builds the inline picture for one part, or undefined when it cannot be shown. */
export function partImage(attachmentId: string, data: Buffer | undefined): InlineImage | undefined {
  const thumb = data && partThumbnail(data)
  return thumb && { cid: previewCid(attachmentId), filename: `${previewCid(attachmentId).split('@')[0]}.${thumb.contentType === 'image/png' ? 'png' : 'jpg'}`, ...thumb }
}

/** Keeps only pictures the HTML actually references; unreferenced inline parts show up as attachments. */
export const referencedImages = (html: string, images: InlineImage[]) => {
  const seen = new Set<string>()
  return images.filter((image) => html.includes(`cid:${image.cid}`) && !seen.has(image.cid) && seen.add(image.cid))
}
