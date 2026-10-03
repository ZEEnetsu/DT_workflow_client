import { deflateSync } from 'node:zlib'

// Stand-in part pictures for the sample workbooks, drawn like a shaded CAD thumbnail.
// Real workbooks carry the previews exported from SolidWorks.

// Shapes are laid out on a 160 × 120 grid and rendered SCALE times larger, so the picture stays sharp when enlarged.
const GRID_WIDTH = 160
const GRID_HEIGHT = 120
const SCALE = 3
const PREVIEW_WIDTH = GRID_WIDTH * SCALE
const PREVIEW_HEIGHT = GRID_HEIGHT * SCALE

type Rgb = [number, number, number]
/** `box` is the shape's bounding box [left, top, right, bottom], checked before the exact test. */
interface Shape { box: [number, number, number, number]; contains: (x: number, y: number) => boolean; color: (x: number, y: number) => Rgb }

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(data: Buffer) {
  let c = 0xffffffff
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** Encodes 8-bit RGB pixels as a PNG. */
export function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolour RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const steel = { top: [206, 213, 223] as Rgb, left: [158, 170, 187] as Rgb, right: [116, 129, 149] as Rgb, hole: [64, 74, 90] as Rgb, shadow: [214, 220, 229] as Rgb }
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

function polygon(points: [number, number][], fill: Rgb): Shape {
  const xs = points.map(([x]) => x); const ys = points.map(([, y]) => y)
  return {
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    contains: (x, y) => {
      let sign = 0
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i]; const [bx, by] = points[(i + 1) % points.length]
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
        if (cross === 0) continue
        if (sign && Math.sign(cross) !== sign) return false
        sign = Math.sign(cross)
      }
      return true
    },
    color: () => fill,
  }
}
const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: Rgb): Shape => ({ box: [cx - rx, cy - ry, cx + rx, cy + ry], contains: (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1, color: () => fill })

// Isometric projection around the picture centre: x runs down-right, y down-left, z up.
const CX = GRID_WIDTH / 2
const CY = GRID_HEIGHT / 2 + 6
const project = (x: number, y: number, z: number): [number, number] => [CX + (x - y) * 0.866, CY + (x + y) * 0.5 - z]
const circle = (r: number) => ({ rx: r * 1.2247, ry: r * 0.7071 })

function box(x0: number, y0: number, z0: number, w: number, d: number, h: number, holes: [number, number, number][] = []): Shape[] {
  const [x1, y1, z1] = [x0 + w, y0 + d, z0 + h]
  return [
    polygon([project(x0, y0, z1), project(x1, y0, z1), project(x1, y1, z1), project(x0, y1, z1)], steel.top),
    polygon([project(x0, y1, z1), project(x1, y1, z1), project(x1, y1, z0), project(x0, y1, z0)], steel.left),
    polygon([project(x1, y0, z1), project(x1, y1, z1), project(x1, y1, z0), project(x1, y0, z0)], steel.right),
    ...holes.map(([hx, hy, r]) => { const [ex, ey] = project(hx, hy, z1); const { rx, ry } = circle(r); return ellipse(ex, ey, rx, ry, steel.hole) }),
  ]
}

/** Upright cylinder standing on z0, optionally with a bore. */
function cylinder(z0: number, radius: number, height: number, bore = 0): Shape[] {
  const [cx, bottom] = project(0, 0, z0)
  const top = bottom - height
  const { rx, ry } = circle(radius)
  const body: Shape = {
    box: [cx - rx, top, cx + rx, bottom + ry],
    contains: (x, y) => Math.abs(x - cx) <= rx && ((y >= top && y <= bottom) || ((x - cx) / rx) ** 2 + ((y - bottom) / ry) ** 2 <= 1),
    color: (x) => mix(steel.top, steel.right, Math.min(1, Math.abs((x - cx) / rx + 0.35) / 1.35)),
  }
  const shapes = [body, ellipse(cx, top, rx, ry, steel.top)]
  if (bore) { const inner = circle(bore); shapes.push(ellipse(cx, top, inner.rx, inner.ry, steel.hole)) }
  return shapes
}

function shapesFor(partName: string): Shape[] {
  const name = partName.toLowerCase()
  if (name.includes('bolt')) return [...cylinder(-26, 7, 50), ...cylinder(24, 12, 14)]
  if (name.includes('bearing')) return cylinder(-10, 34, 20, 15)
  if (name.includes('cylinder')) return [...cylinder(-30, 20, 46), ...cylinder(16, 5, 20)]
  if (name.includes('spacer')) return cylinder(-12, 28, 24, 11)
  if (name.includes('table')) return cylinder(-8, 40, 14, 9)
  if (name.includes('panel') || name.includes('guard')) return box(-42, -4, -26, 84, 8, 52)
  if (name.includes('bracket') || name.includes('mount')) return [...box(-34, -24, -16, 68, 48, 12, [[-18, 10, 5], [18, 10, 5]]), ...box(-34, -24, -4, 68, 12, 28)]
  if (name.includes('rail') || name.includes('support')) return box(-56, -12, -12, 112, 24, 24, [[-36, 0, 5], [0, 0, 5], [36, 0, 5]])
  if (name.includes('block')) return box(-30, -26, -22, 60, 52, 42, [[0, 0, 9]])
  return box(-46, -30, -6, 92, 60, 12, [[-32, -18, 5], [32, -18, 5], [-32, 18, 5], [32, 18, 5], [0, 0, 11]])
}

const rendered = new Map<string, Buffer>()

/** A 480 × 360 PNG preview for a sample part, supersampled 2 × 2 for smooth edges. */
export function samplePreview(partName: string): Buffer {
  const cached = rendered.get(partName)
  if (cached) return cached
  const shadow = ellipse(CX, CY + 34, 62, 10, steel.shadow)
  const shapes = [shadow, ...shapesFor(partName)]
  const background = (y: number) => mix([255, 255, 255], [228, 234, 242], y / GRID_HEIGHT)
  const paint = (x: number, y: number) => {
    let color = background(y)
    for (const shape of shapes) {
      const [left, top, right, bottom] = shape.box
      if (x < left || x > right || y < top || y > bottom || !shape.contains(x, y)) continue
      color = shape === shadow ? mix(color, steel.shadow, 0.8) : shape.color(x, y)
    }
    return color
  }
  const pixels = new Uint8Array(PREVIEW_WIDTH * PREVIEW_HEIGHT * 3)
  const samples = 2
  for (let py = 0; py < PREVIEW_HEIGHT; py++) {
    for (let px = 0; px < PREVIEW_WIDTH; px++) {
      const at = (py * PREVIEW_WIDTH + px) * 3
      const [x0, y0, x1, y1] = [px / SCALE, py / SCALE, (px + 1) / SCALE, (py + 1) / SCALE]
      // Only pixels that touch a shape need supersampling; the rest are plain background.
      if (!shapes.some(({ box }) => x1 >= box[0] && x0 <= box[2] && y1 >= box[1] && y0 <= box[3])) {
        background((y0 + y1) / 2).forEach((value, k) => { pixels[at + k] = Math.round(value) })
        continue
      }
      const sum = [0, 0, 0]
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const color = paint((px + (sx + 0.5) / samples) / SCALE, (py + (sy + 0.5) / samples) / SCALE)
          sum[0] += color[0]; sum[1] += color[1]; sum[2] += color[2]
        }
      }
      for (let k = 0; k < 3; k++) pixels[at + k] = Math.round(sum[k] / samples ** 2)
    }
  }
  const png = encodePng(PREVIEW_WIDTH, PREVIEW_HEIGHT, pixels)
  rendered.set(partName, png)
  return png
}
