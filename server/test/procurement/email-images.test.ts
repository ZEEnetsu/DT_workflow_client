import { describe, expect, it } from 'vitest'
import { PNG } from 'pngjs'
import { composeMime } from '../../src/modules/procurement/infrastructure/compose.js'
import { logoImage, partImage, partThumbnail, placeholderImage, referencedImages } from '../../src/modules/procurement/infrastructure/email-images.js'

const png = (width: number, height: number) => {
  const image = new PNG({ width, height })
  image.data.fill(200)
  return PNG.sync.write(image)
}

describe('email pictures', () => {
  it('scales a large PNG preview down to fit 240 × 180', () => {
    const thumb = partThumbnail(png(960, 540))!
    expect(thumb.contentType).toBe('image/png')
    const decoded = PNG.sync.read(thumb.content)
    expect(decoded.width).toBe(240)
    expect(decoded.height).toBe(135)
  })

  it('keeps small pictures as they are and rejects unusable ones', () => {
    const small = png(120, 90)
    expect(partThumbnail(small)?.content).toBe(small)
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400 * 1024)])
    expect(partThumbnail(jpeg)).toBeUndefined()
    expect(partThumbnail(Buffer.from('%PDF-1.4'))).toBeUndefined()
    const huge = png(1, 1)
    huge.writeUInt32BE(100_000, 16)
    huge.writeUInt32BE(100_000, 20)
    expect(partThumbnail(huge)).toBeUndefined()
    expect(partImage('a.png', Buffer.from('broken'))).toBeUndefined()
  })

  it('sends only referenced pictures as inline MIME parts', async () => {
    const images = referencedImages('<img src="cid:logo@densotech">', [logoImage(), placeholderImage('part-x@densotech'), logoImage()])
    expect(images.map((image) => image.cid)).toEqual(['logo@densotech'])
    const mime = (await composeMime({ to: 'a@b.test', subject: 'S', html: '<img src="cid:logo@densotech">', text: 'T', images })).toString()
    expect(mime).toContain('multipart/related')
    expect(mime).toContain('Content-ID: <logo@densotech>')
    expect(mime).toContain('Content-Disposition: inline')
  })
})
