import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { spawnSync, type ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { preparePdf } from '../../src/shared/files/pdf-optimization.js'
import { pdfFixture } from '../support/pdf-fixture.js'

const spawnWorker = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (actual) => {
  const module = await actual<typeof import('node:child_process')>()
  spawnWorker.mockImplementation(module.spawn)
  return { ...module, spawn: spawnWorker }
})

afterEach(() => { vi.useRealTimers(); spawnWorker.mockClear() })

function encode(objects: string[]): Buffer {
  let pdf = '%PDF-1.7\n'; const offsets = [0]
  for (const [n, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${n + 1} 0 obj\n${object}\nendobj\n` }
  const xref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

function precisionDrawing(signed = false, corrupt = false, entropy = false): Buffer {
  const content = corrupt ? 'not-zlib-data' : [
    '0.015 w 0 0 0 RG 10.00001 10.00002 m 280.123456 10.00002 l S',
    '0.05 w 100.123456 10.00002 m 100.123456 180.654321 l S',
    'BT /F1 3 Tf 15.012345 20.654321 Td (Dia \\33012.000 \\2610.005 mm) Tj ET',
    'BT /F1 8 Tf 20 150 Td (Precision drawing - page 1) Tj ET',
    'q 10 0 0 10 200 100 cm /Im1 Do Q',
    entropy ? Array.from({ length: 2000 }, (_, n) => `%${createHash('sha256').update(String(n)).digest('hex')}\n`).join('')
      : '% repeated PDF producer padding; no drawing operators changed\n'.repeat(1200),
  ].join('\n')
  const second = '0.025 w 20 20 m 180.456789 220.123456 l S BT /F1 4 Tf 20 100 Td (Second sheet 123.456789 mm) Tj ET'
  const resources = '/Resources << /Font << /F1 7 0 R >> /XObject << /Im1 8 0 R >> >>'
  return encode([
    `<< /Type /Catalog /Pages 2 0 R ${signed ? '/AcroForm << /Fields [9 0 R] /SigFlags 3 >>' : ''} >>`,
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300.1234 200.5678] ${resources} /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(content, 'latin1')} ${corrupt ? '/Filter /FlateDecode' : ''} >>\nstream\n${content}\nendstream`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 250.9876 300.1234] /Rotate 90 ${resources} /Contents 6 0 R >>`,
    `<< /Length ${Buffer.byteLength(second, 'latin1')} >>\nstream\n${second}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /Name /FontA >>',
    '<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Intent /RelativeColorimetric /Length 12 >>\nstream\n\xFF\0\0\0\xFF\0\0\0\xFF\xFF\xFF\xFF\nendstream',
    ...(signed ? ['<< /FT /Sig /T (Approval) /V 10 0 R >>', '<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 100 200 300] /Contents <00000000> >>'] : []),
  ])
}

const qpdfHelper = String.raw`
let logs='';console.log=()=>{};console.error=(...v)=>{logs+=v.join(' ')};
const {default:create}=await import('@neslinesli93/qpdf-wasm');
const q=await create({noInitialRun:true});
const chunks=[];for await(const c of process.stdin)chunks.push(c);
q.FS.writeFile('/in.pdf',Buffer.concat(chunks));
const code=q.callMain(['/in.pdf',...JSON.parse(process.argv[1]),'/out.pdf']);
if(code!==0)throw Error(logs||String(code));
process.stdout.write(Buffer.from(q.FS.readFile('/out.pdf')));`

function qpdfTransform(input: Buffer, args: string[]): Buffer {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', qpdfHelper, JSON.stringify(args)], {
    input, windowsHide: true, timeout: 12_000, maxBuffer: 2 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(result.stderr.toString() || String(result.error))
  return result.stdout
}

const qpdfCheckHelper = String.raw`
let logs=[];console.log=()=>{};console.error=(...v)=>{logs.push(v.join(' '))};
const {default:create}=await import('@neslinesli93/qpdf-wasm');
const q=await create({noInitialRun:true});
const chunks=[];for await(const c of process.stdin)chunks.push(c);
q.FS.writeFile('/in.pdf',Buffer.concat(chunks));
const code=q.callMain(['/in.pdf','--suppress-recovery','--check']);
process.stdout.write(JSON.stringify({code,warnings:logs}));`

function qpdfCheck(input: Buffer): { code: number; warnings: string[] } {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', qpdfCheckHelper], { input, windowsHide: true, timeout: 12_000 })
  return JSON.parse(result.stdout.toString())
}

/** Like SolidWorks exports: a valid linearized file whose Fast Web View hint table is wrong. */
function brokenFastWebView(source: Buffer): Buffer {
  const linear = qpdfTransform(source, ['--linearize', '--stream-data=uncompress'])
  const [, offset] = /\/H \[ (\d+) \d+ \]/.exec(linear.toString('latin1'))!
  const hint = linear.indexOf('stream\n', Number(offset)) + 'stream\n'.length
  // The page offset hint table starts with the least object count per page (4 bytes, big-endian).
  const broken = Buffer.from(linear); broken[hint + 3] ^= 1
  return broken
}

async function snapshots(data: Buffer) {
  const library = await PDFiumLibrary.init(), document = await library.loadDocument(data)
  try {
    const result = []
    for (const page of document.pages()) {
      const size = page.getOriginalSize(), text = page.getText()
      const image = await page.render({ scale: Math.min(3, 3000 / Math.max(size.originalWidth, size.originalHeight)), transparent: false })
      result.push({ size, text, width: image.width, height: image.height, data: Buffer.from(image.data) })
    }
    return result
  } finally { document.destroy(); library.destroy() }
}

function simulatedWorker(validated: boolean, action: 'timeout' | 'failure' | 'overflow' | 'larger', rewritten = false) {
  spawnWorker.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() })
    child.stdin.resume()
    child.kill.mockImplementation(() => { child.emit('close', null); return true })
    child.stdin.on('finish', () => queueMicrotask(() => {
      if (validated) child.emit('message', { validated: true, rewritten, note: rewritten ? 'hint table' : '' })
      if (action === 'failure') { child.stdout.write('%PDF-partial'); child.emit('close', 2) }
      if (action === 'overflow') child.stdout.write(Buffer.alloc(1024 * 1024 + 1))
      if (action === 'larger') { child.stdout.write(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(128 * 1024)])); child.emit('close', 0) }
    }))
    return child as unknown as ChildProcess
  })
}

describe('lossless drawing preparation', () => {
  it('compresses real precision drawings while preserving every rendered pixel, text, geometry, image and page', async () => {
    const source = precisionDrawing(), result = await preparePdf(source)
    expect(source.length).toBeGreaterThan(50 * 1024)
    expect(result.originalBytes).toBe(source.length)
    expect(result.storedBytes).toBe(result.data.length)
    expect(result.data.length).toBeLessThan(50 * 1024)
    expect(result.data.equals(source)).toBe(false)
    const before = await snapshots(source), after = await snapshots(result.data)
    expect(after).toHaveLength(before.length)
    for (const [n, page] of after.entries()) {
      const { data: pixels, ...details } = page, { data: originalPixels, ...originalDetails } = before[n]
      expect(details).toEqual(originalDetails)
      expect(pixels.equals(originalPixels)).toBe(true)
    }
    const originalDecoded = qpdfTransform(source, ['--qdf', '--object-streams=disable', '--stream-data=uncompress'])
    const storedDecoded = qpdfTransform(result.data, ['--qdf', '--object-streams=disable', '--stream-data=uncompress'])
    for (const operator of ['0.015 w', '280.123456 10.00002 l', '100.123456 180.654321 l', '123.456789 mm', '3 Tf']) {
      expect(originalDecoded.toString('latin1')).toContain(operator)
      expect(storedDecoded.toString('latin1')).toContain(operator)
    }
  })

  it('keeps valid files at/below the target byte-for-byte, including the exact 50 KiB boundary', async () => {
    const small = pdfFixture()
    for (const source of [small, pdfFixture(1, 50 * 1024)]) {
      const result = await preparePdf(source)
      expect(result.data.equals(source)).toBe(true)
      expect(result.originalBytes).toBe(result.storedBytes)
    }
  })

  it('accepts exactly 1 MiB, rejects larger/empty/malformed sources, and still validates small PDFs', async () => {
    const exact = pdfFixture(1, 1024 * 1024)
    expect((await preparePdf(exact)).originalBytes).toBe(1024 * 1024)
    for (const source of [Buffer.alloc(0), Buffer.concat([exact, Buffer.from(' ')]), Buffer.from('%PDF-1.7 broken'), Buffer.from('not pdf')]) {
      await expect(preparePdf(source)).rejects.toMatchObject({ code: 'invalid' })
    }
    await expect(preparePdf(pdfFixture(41))).rejects.toMatchObject({ code: 'invalid' })
  })

  it('preserves signed PDFs including signature fields in compressed object streams', async () => {
    const signed = precisionDrawing(true)
    expect((await preparePdf(signed)).data.equals(signed)).toBe(true)
    const compressed = qpdfTransform(precisionDrawing(true, false, true), ['--object-streams=generate', '--stream-data=compress'])
    expect(compressed.toString('latin1')).toContain('/Type /ObjStm')
    expect(compressed.toString('latin1')).not.toContain('/FT /Sig')
    const library = await PDFiumLibrary.init(), document = await library.loadDocument(compressed)
    try {
      const native = document as unknown as { module: { _FPDF_GetSignatureCount: (handle: number) => number }; documentIdx: number }
      expect(native.module._FPDF_GetSignatureCount(native.documentIdx)).toBe(1)
    } finally { document.destroy(); library.destroy() }
    expect(compressed.length).toBeGreaterThan(50 * 1024)
    expect((await preparePdf(compressed)).data.equals(compressed)).toBe(true)
  })

  it('rejects damaged xrefs instead of treating a renderer repair as a valid source', async () => {
    const source = Buffer.from(precisionDrawing().toString('latin1').replace(/startxref\n\d+/, 'startxref\n0'), 'latin1')
    await expect(preparePdf(source)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('drops a wrong Fast Web View hint table (SolidWorks exports) without changing the drawing', async () => {
    const plain = precisionDrawing(), broken = brokenFastWebView(plain)
    const before = qpdfCheck(broken)
    expect(before.code).toBe(3)
    expect(before.warnings.join('\n')).toMatch(/hint table/)
    const result = await preparePdf(broken)
    expect(result.originalBytes).toBe(broken.length)
    expect(result.data.toString('latin1')).not.toContain('/Linearized')
    expect(qpdfCheck(result.data)).toEqual({ code: 0, warnings: [] })
    const original = await snapshots(broken), stored = await snapshots(result.data)
    expect(stored).toHaveLength(original.length)
    for (const [n, page] of stored.entries()) {
      const { data: pixels, ...details } = page, { data: originalPixels, ...originalDetails } = original[n]
      expect(details).toEqual(originalDetails)
      expect(pixels.equals(originalPixels)).toBe(true)
    }
  })

  it('keeps rejecting signed files whose hint table is wrong, because a rewrite breaks the signature', async () => {
    await expect(preparePdf(brokenFastWebView(precisionDrawing(true)))).rejects.toMatchObject({ code: 'invalid' })
  })

  it('never stores the original of a rewritten file when the worker fails or times out', async () => {
    const source = precisionDrawing()
    simulatedWorker(true, 'failure', true)
    await expect(preparePdf(source)).rejects.toMatchObject({ code: 'unavailable' })
    vi.useFakeTimers()
    simulatedWorker(true, 'timeout', true)
    const pending = preparePdf(source)
    const outcome = expect(pending).rejects.toMatchObject({ code: 'unavailable' })
    await vi.advanceTimersByTimeAsync(12_000)
    await outcome
  })

  it('rejects corrupt compressed streams before small-file or signature bypasses can accept them', async () => {
    for (const source of [precisionDrawing(false, true), precisionDrawing(true, true)]) {
      expect(source.length).toBeLessThan(50 * 1024)
      // PDFium loads these pages and ignores the damaged Flate contents; strict QPDF must reject them.
      const library = await PDFiumLibrary.init(), document = await library.loadDocument(source)
      expect(document.getPageCount()).toBe(2)
      document.destroy(); library.destroy()
      await expect(preparePdf(source)).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('falls back if an optimizer candidate changes drawing content, dimensions, rotation or page count', async () => {
    const source = precisionDrawing(), actual = await vi.importActual<typeof import('node:child_process')>('node:child_process')
    const candidates = [
      // Keep fixtures valid while changing a dimension, page box, or page rotation.
      source.toString('latin1').replace('Dia \\33012.000', 'Dia \\33099.000'),
      source.toString('latin1').replace('300.1234 200.5678', '301.1234 200.5678'),
      source.toString('latin1').replace('/Rotate 90', '/Rotate 00'),
    ].map((pdf) => Buffer.from(pdf, 'latin1'))
    candidates.push(pdfFixture(1))
    for (const changed of candidates) {
      const candidate = qpdfTransform(changed, ['--object-streams=generate', '--stream-data=compress'])
      // Simulate faulty optimizer output at the subprocess boundary; exercise the real PDFium checks.
      spawnWorker.mockImplementationOnce((command, args: string[], options) => actual.spawn(command,
        args.map((arg) => arg.includes('output=Buffer.from(result);')
          ? arg.replace('output=Buffer.from(result);', `output=Buffer.from('${candidate.toString('base64')}','base64');`) : arg), options))
      expect((await preparePdf(source)).data.equals(source)).toBe(true)
    }
  })

  it('preserves exact subpixel coordinates and non-visible font/image resource values even when renders match', async () => {
    const source = precisionDrawing(), before = await snapshots(source)
    const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process')
    const changes = [
      ['100.123456', '100.123457'],
      ['/Name /FontA', '/Name /FontB'],
      ['/Intent /RelativeColorimetric', '/Intent /AbsoluteColorimetric'],
    ]
    for (const [from, to] of changes) {
      const changed = Buffer.from(source.toString('latin1').replaceAll(from, to), 'latin1')
      const candidate = qpdfTransform(changed, ['--object-streams=generate', '--stream-data=compress'])
      const after = await snapshots(candidate)
      expect(after).toHaveLength(before.length)
      for (const [n, page] of after.entries()) {
        expect(page.text).toBe(before[n].text)
        expect(page.data.equals(before[n].data)).toBe(true)
      }
      spawnWorker.mockImplementationOnce((command, args: string[], options) => actual.spawn(command,
        args.map((arg) => arg.includes('output=Buffer.from(result);')
          ? arg.replace('output=Buffer.from(result);', `output=Buffer.from('${candidate.toString('base64')}','base64');`) : arg), options))
      expect((await preparePdf(source)).data.equals(source)).toBe(true)
    }
  })

  it('keeps the original after optimizer errors, oversized/partial output, and timeouts once validation succeeded', async () => {
    const source = precisionDrawing()
    for (const action of ['failure', 'overflow', 'larger'] as const) {
      simulatedWorker(true, action)
      expect((await preparePdf(source)).data.equals(source)).toBe(true)
    }
    vi.useFakeTimers()
    simulatedWorker(true, 'timeout')
    const pending = preparePdf(source)
    await vi.advanceTimersByTimeAsync(12_000)
    expect((await pending).data.equals(source)).toBe(true)
  })

  it('never stores an unvalidated original after a worker failure', async () => {
    simulatedWorker(false, 'failure')
    await expect(preparePdf(precisionDrawing())).rejects.toMatchObject({ code: 'invalid' })
  })
})
