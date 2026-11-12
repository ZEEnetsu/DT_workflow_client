import * as XLSX from 'xlsx'

/** Raw workbook parts the isolated parser returns so pictures can be matched to rows. */
export interface WorkbookPackage {
  /** The only worksheet's path, e.g. xl/worksheets/sheet1.xml. */
  sheetPath: string | null
  /** Small XML parts: worksheet rels, drawings, cell metadata and rich data. */
  parts: Record<string, string>
  /** Cells that carry value metadata (Excel's "Place in Cell" pictures). r and c are zero-based. */
  cells: { r: number; c: number; vm: number }[]
}

/** A picture's zero-based anchor cell and its media part, e.g. xl/media/image1.png. */
export interface LocatedPicture { row: number; col: number; media: string }

// Namespace prefixes differ between Excel, LibreOffice and exporters, so tags match by local name.
const tagPattern = (name: string) => new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>`, 'g')
const blockPattern = (name: string) => new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*)>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}>`, 'g')
const firstTag = (text: string, name: string) => text.match(tagPattern(name))?.[0] ?? ''

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [, name, value] of tag.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) out[name.slice(name.indexOf(':') + 1)] = value
  return out
}

function resolve(source: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const parts = source.split('/').slice(0, -1)
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop()
    else if (piece && piece !== '.') parts.push(piece)
  }
  return parts.join('/')
}

function relationships(book: WorkbookPackage, source: string) {
  const slash = source.lastIndexOf('/')
  const xml = book.parts[`${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`] ?? ''
  const map = new Map<string, { type: string; target: string }>()
  for (const [tag] of xml.matchAll(tagPattern('Relationship'))) {
    const rel = attrs(tag)
    if (rel.Id && rel.Target && rel.TargetMode !== 'External') map.set(rel.Id, { type: rel.Type ?? '', target: resolve(source, rel.Target) })
  }
  return map
}

const EMU_PER_PX = 9525

/** True when a two-cell anchor's box is under one pixel tall or wide (same row or column, offsets almost equal). */
function collapsed(from: string, to: string) {
  const read = (block: string, name: string) => Number([...block.matchAll(blockPattern(name))][0]?.[2])
  const flat = (cell: string, offset: string) => {
    const [a, b, c, d] = [read(from, cell), read(to, cell), read(from, offset), read(to, offset)]
    return [a, b, c, d].every(Number.isFinite) && a === b && d - c < EMU_PER_PX
  }
  return flat('row', 'rowOff') || flat('col', 'colOff')
}

/** Floating pictures: worksheet → drawing → anchor `from` cell → blip → media. */
function floatingPictures(book: WorkbookPackage, sheet: string): LocatedPicture[] {
  const found: LocatedPicture[] = []
  for (const rel of relationships(book, sheet).values()) {
    if (!rel.type.endsWith('/drawing')) continue
    // Alternate-content fallbacks repeat the same picture for old readers.
    const xml = (book.parts[rel.target] ?? '').replace(blockPattern('Fallback'), '')
    const media = relationships(book, rel.target)
    for (const [anchor, kind] of xml.matchAll(/<(?:[\w-]+:)?(twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/(?:[\w-]+:)?\1>/g)) {
      const from = [...anchor.matchAll(blockPattern('from'))][0]?.[2] ?? ''
      const row = Number([...from.matchAll(blockPattern('row'))][0]?.[2])
      const col = Number([...from.matchAll(blockPattern('col'))][0]?.[2])
      if (!Number.isInteger(row) || !Number.isInteger(col)) continue
      // Deleting a row in Excel squashes its picture to nothing at the row boundary; Excel shows none, so neither do we.
      if (kind === 'twoCellAnchor' && collapsed(from, [...anchor.matchAll(blockPattern('to'))][0]?.[2] ?? '')) continue
      for (const [blip] of anchor.matchAll(tagPattern('blip'))) {
        const target = media.get(attrs(blip).embed ?? '')?.target
        if (target) found.push({ row, col, media: target })
      }
    }
  }
  return found
}

/** In-cell pictures: cell vm → value metadata → rich value → rich value rel → media. */
function cellPictures(book: WorkbookPackage): LocatedPicture[] {
  const metadata = book.parts['xl/metadata.xml']
  if (!metadata || !book.cells.length) return []
  const types = [...metadata.matchAll(tagPattern('metadataType'))].map(([tag]) => attrs(tag).name)
  const futures = new Map<string, string[]>()
  for (const [, attrText, inner] of metadata.matchAll(blockPattern('futureMetadata'))) futures.set(attrs(attrText).name, [...inner.matchAll(blockPattern('bk'))].map((bk) => bk[2]))
  const valueBlock = [...metadata.matchAll(blockPattern('valueMetadata'))][0]?.[2] ?? ''
  const values = [...valueBlock.matchAll(blockPattern('bk'))].map((bk) => attrs(firstTag(bk[2], 'rc')))
  const structures = [...(book.parts['xl/richData/rdrichvaluestructure.xml'] ?? '').matchAll(blockPattern('s'))].map(([, , inner]) => [...inner.matchAll(tagPattern('k'))].map(([tag]) => attrs(tag).n))
  const richValues = [...(book.parts['xl/richData/rdrichvalue.xml'] ?? '').matchAll(blockPattern('rv'))].map(([, attrText, inner]) => ({ structure: Number(attrs(attrText).s), values: [...inner.matchAll(blockPattern('v'))].map((value) => value[2].trim()) }))
  const relIds = [...(book.parts['xl/richData/richValueRel.xml'] ?? '').matchAll(tagPattern('rel'))].map(([tag]) => attrs(tag).id)
  const rels = relationships(book, 'xl/richData/richValueRel.xml')
  return book.cells.flatMap(({ r, c, vm }) => {
    const rc = values[vm - 1]
    if (!rc || types[Number(rc.t) - 1] !== 'XLRICHVALUE') return []
    const index = attrs(firstTag(futures.get('XLRICHVALUE')?.[Number(rc.v)] ?? '', 'rvb')).i
    const rich = index === undefined ? undefined : richValues[Number(index)]
    const at = rich ? (structures[rich.structure] ?? []).indexOf('_rvRel:LocalImageIdentifier') : -1
    const media = at >= 0 ? rels.get(relIds[Number(rich!.values[at])] ?? '')?.target : undefined
    return media ? [{ row: r, col: c, media }] : []
  })
}

/** Every picture in the worksheet with the cell its top-left corner sits in. */
export function locatePictures(book: WorkbookPackage): LocatedPicture[] {
  if (!book.sheetPath) return []
  return [...floatingPictures(book, book.sheetPath), ...cellPictures(book)]
}

export function imageType(data: Buffer): { mime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg' } | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' }
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: 'image/jpeg', ext: 'jpg' }
  return null
}

export interface EmbeddedPicture { row: number; col: number; data: Buffer; width: number; height: number }

/** Adds PNG or JPEG pictures anchored to cells (zero-based) to a single-sheet .xlsx written by SheetJS. */
export function embedPictures(workbook: Buffer, pictures: EmbeddedPicture[]): Buffer {
  if (!pictures.length) return workbook
  const zip = XLSX.CFB.read(workbook, { type: 'buffer' })
  const read = (path: string) => {
    const entry = XLSX.CFB.find(zip, `/${path}`)
    if (!entry?.content) throw new Error(`Workbook part ${path} is missing.`)
    return Buffer.from(entry.content).toString('utf8')
  }
  const write = (path: string, content: string | Buffer) => XLSX.CFB.utils.cfb_add(zip, `/${path}`, typeof content === 'string' ? Buffer.from(content, 'utf8') : content)
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const rels = (items: string[]) => `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`
  const anchors = pictures.map((picture, index) => {
    const size = `cx="${picture.width * EMU_PER_PX}" cy="${picture.height * EMU_PER_PX}"`
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${picture.col}</xdr:col><xdr:colOff>${4 * EMU_PER_PX}</xdr:colOff><xdr:row>${picture.row}</xdr:row><xdr:rowOff>${3 * EMU_PER_PX}</xdr:rowOff></xdr:from><xdr:ext ${size}/>`
      + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${index + 2}" name="Picture ${index + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
      + `<xdr:blipFill><a:blip r:embed="rId${index + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
      + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`
  })
  // SheetJS's content types already cover .png and .jpg media.
  const files = pictures.map((picture, index) => `image${index + 1}.${imageType(picture.data)?.ext ?? 'png'}`)
  pictures.forEach((picture, index) => write(`xl/media/${files[index]}`, picture.data))
  write('xl/drawings/drawing1.xml', `${xml}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors.join('')}</xdr:wsDr>`)
  write('xl/drawings/_rels/drawing1.xml.rels', rels(pictures.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${files[index]}"/>`)))
  write('xl/worksheets/_rels/sheet1.xml.rels', rels(['<Relationship Id="rIdPictures" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>']))
  write('xl/worksheets/sheet1.xml', read('xl/worksheets/sheet1.xml').replace('</worksheet>', '<drawing r:id="rIdPictures"/></worksheet>'))
  write('[Content_Types].xml', read('[Content_Types].xml').replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'))
  return Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true }))
}
