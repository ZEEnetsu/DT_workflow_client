import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DomainError } from '../../../shared/domain/errors.js'

export const MAX_PDF_PAGES = 40
// Legacy drawings may predate the current 50 KiB upload limit.
export const MAX_VIEW_PDF_BYTES = 10 * 1024 * 1024
const MAX_PNG_BYTES = 32 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
type LoadPdf = () => Promise<Buffer>
export interface PdfPages {
  manifest(id: string, load: LoadPdf): Promise<{ pageCount: number }>
  page(id: string, page: number, load: LoadPdf): Promise<Buffer>
}

// Rendering stays in a short-lived process: no browser PDF bytes, scripts, credentials or remote fetches.
// One page at a time, bounded dimensions, WASM/JS heaps, input/output sizes and runtime.
const worker = String.raw`
const chunks=[];let size=0;
process.stdin.on('data',c=>{size+=c.length;if(size>${MAX_VIEW_PDF_BYTES})process.exit(2);chunks.push(c)});
process.stdin.on('end',async()=>{
 let library,doc;
 try {
  const {PDFiumLibrary}=await import('@hyzyla/pdfium');
  library=await PDFiumLibrary.init();doc=await library.loadDocument(Buffer.concat(chunks));
  const count=doc.getPageCount(),n=Number(process.argv[1]);
  if(!Number.isInteger(count)||count<1||count>${MAX_PDF_PAGES})throw Error('pages');
  if(n===0){process.stdout.write(JSON.stringify({pageCount:count}));return}
  if(!Number.isInteger(n)||n<1||n>count)throw Error('page');
  const page=doc.getPage(n-1),{originalWidth:w,originalHeight:h}=page.getOriginalSize();
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1||w>100000||h>100000)throw Error('size');
  const scale=Math.min(3,3000/Math.max(w,h));
  const {PNG}=await import('pngjs');
  const image=await page.render({scale,transparent:false,render:({data,width,height})=>{
   if(width<1||height<1||width>3000||height>3000)throw Error('pixels');
   const rgba=Buffer.from(data);
   return PNG.sync.write({width,height,data:rgba});
  }});
  if(image.data.length>${MAX_PNG_BYTES})throw Error('output');
  process.stdout.write(Buffer.from(image.data));
 }catch{process.exitCode=2}finally{doc?.destroy();library?.destroy()}
});`

function render(buffer: Buffer, page: number): Promise<Buffer> {
  if (!buffer.length || buffer.length > MAX_VIEW_PDF_BYTES || !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new DomainError('invalid', 'This drawing cannot be previewed. Ask Designer to upload a valid PDF of at most 10 MiB.')
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=192', '--wasm-max-mem-pages=4096', '--input-type=module', '-e', worker, String(page)], {
      cwd: fileURLToPath(new URL('../../../../', import.meta.url)), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
    })
    const output: Buffer[] = []; let size = 0; let stopped = false
    const timer = setTimeout(() => { stopped = true; child.kill() }, 12_000)
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_PNG_BYTES) { stopped = true; child.kill() } else output.push(chunk)
    })
    child.stdin.on('error', () => { /* A parser rejection can close stdin early. */ })
    child.on('error', () => { clearTimeout(timer); reject(new DomainError('unavailable', 'Drawing preview is unavailable. Please try again.')) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (stopped || code !== 0) return reject(new DomainError('invalid', `Drawing preview failed. Use an unencrypted PDF with at most ${MAX_PDF_PAGES} pages; ask Designer to check the file.`))
      resolve(Buffer.concat(output))
    })
    child.stdin.end(buffer)
  })
}

/** Bounded private RAM cache; authorization is checked by the HTTP layer on EVERY request. */
export function createPdfPages(): PdfPages {
  const cache = new Map<string, { data: Buffer; expires: number }>()
  const inFlight = new Map<string, Promise<Buffer>>()
  let cachedBytes = 0; let pending = 0; let tail = Promise.resolve()
  const get = (id: string, page: number, load: LoadPdf) => {
    const key = `${id}:${page}`
    const found = cache.get(key)
    if (found && found.expires > Date.now()) return Promise.resolve(found.data)
    if (found) { cachedBytes -= found.data.length; cache.delete(key) }
    const existing = inFlight.get(key)
    if (existing) return existing
    if (pending >= 4) return Promise.reject(new DomainError('unavailable', 'Drawing preview is busy. Please try again shortly.'))
    pending++
    const job = tail.then(async () => {
      const data = await render(await load(), page)
      if (page === 0) {
        const result = JSON.parse(data.toString()) as { pageCount: number }
        if (!Number.isInteger(result.pageCount) || result.pageCount < 1 || result.pageCount > MAX_PDF_PAGES) throw new DomainError('invalid', 'Invalid drawing preview.')
      } else if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new DomainError('invalid', 'Invalid drawing preview.')
      while (cache.size >= 100 || (cachedBytes + data.length > MAX_PNG_BYTES && cache.size)) {
        const first = cache.keys().next().value!
        cachedBytes -= cache.get(first)!.data.length; cache.delete(first)
      }
      cache.set(key, { data, expires: Date.now() + 5 * 60_000 }); cachedBytes += data.length
      return data
    }).finally(() => { pending--; inFlight.delete(key) })
    tail = job.then(() => {}, () => {})
    inFlight.set(key, job)
    return job
  }
  return {
    manifest: async (id, load) => JSON.parse((await get(id, 0, load)).toString()) as { pageCount: number },
    page: async (id, page, load) => {
      if (!Number.isInteger(page) || page < 1 || page > MAX_PDF_PAGES) throw new DomainError('invalid', 'Invalid drawing page.')
      const info = await get(id, 0, load)
      if (page > (JSON.parse(info.toString()) as { pageCount: number }).pageCount) throw new DomainError('not_found', 'Drawing page not found.')
      return get(id, page, load)
    },
  }
}
