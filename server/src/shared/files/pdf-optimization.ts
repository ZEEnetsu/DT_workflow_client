import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DomainError } from '../domain/errors.js'

const MAX_PDF_BYTES = 1024 * 1024
const TARGET_PDF_BYTES = 50 * 1024
const MAX_PDF_PAGES = 40
const TIMEOUT_MS = 12_000

export interface PreparedPdf {
  data: Buffer
  originalBytes: number
  storedBytes: number
}

// Both parsers run outside the HTTP process. Only RAM-backed Emscripten files are used.
// PDFium 2.1.13 exposes the native signature/rotation functions on its JS handles; these
// also see dictionaries in compressed object streams. If those hooks change, keep the original.
const worker = String.raw`
import {createHash} from 'node:crypto';
const chunks=[];let size=0,validated=false,rewritten=false,stage='unavailable',note='';
process.stdin.on('data',c=>{size+=c.length;if(size>${MAX_PDF_BYTES})process.exit(2);chunks.push(c)});
process.stdin.on('end',async()=>{
 const input=Buffer.concat(chunks);let library,doc,source=input;
 const previousLog=console.log,previousError=console.error;let warnings=0,logBytes=0;
 // After a linearization-only rewrite, the unchanged-content fallback is the rewritten file.
 const original=()=>process.stdout.write(source);
 try {
  // This pinned build binds console directly. Never allow diagnostics into binary stdout.
  console.log=(...v)=>{logBytes+=v.join(' ').length;if(logBytes>65536)throw Error('log limit')};
  console.error=(...v)=>{warnings++;const line=v.join(' ');if(!note)note=line.slice(0,300);logBytes+=line.length;if(logBytes>65536)throw Error('log limit')};
  const {default:createModule}=await import('@neslinesli93/qpdf-wasm');
  const qpdf=await createModule({noInitialRun:true});
  const run=(args)=>{const before=warnings,code=qpdf.callMain(args);if(code!==0||warnings!==before)throw Error('qpdf warning/error')};
  const graph=(path,jsonPath)=>{
   run([path,'--suppress-recovery','--json-output','--json-stream-data=inline','--decode-level=generalized',jsonPath]);
   if(qpdf.FS.stat(jsonPath).size>16*1024*1024)throw Error('json limit');
   const bytes=qpdf.FS.readFile(jsonPath);qpdf.FS.unlink(jsonPath);
   const json=Buffer.from(bytes).toString('utf8');
   // JSON.parse rounds real/integer literals. Preserve their exact QPDF lexical values,
   // so geometry in dictionaries is checked as strictly as drawing stream bytes.
   let exact='',at=0;
   while(at<json.length){
    if(json[at]==='"'){
     const start=at++;
     while(at<json.length){if(json[at]==='\\'){at+=2;continue}if(json[at++]==='"')break}
     exact+=json.slice(start,at);
    }else if(json[at]==='-'||(json[at]>='0'&&json[at]<='9')){
     const match=/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(json.slice(at));
     if(!match)throw Error('json number');
     exact+='{"$number":'+JSON.stringify(match[0])+'}';at+=match[0].length;
    }else{exact+=json[at++]}
   }
   const parsed=JSON.parse(exact),objects=parsed.qpdf?.[1],trailer=objects?.trailer?.value;
   if(!objects||!trailer||!trailer['/Root'])throw Error('json structure');
   const ids=new Map(),nodes=[];
   const walk=(value)=>{
    if(typeof value==='string'&&/^\d+ \d+ R$/.test(value)){
     if(ids.has(value))return ['ref',ids.get(value)];
     if(nodes.length>=100000)throw Error('object limit');
     const id=nodes.length;ids.set(value,id);nodes.push(null);
     const object=objects['obj:'+value];if(!object)throw Error('missing object');
     if(object.stream){
      if(typeof object.stream.data!=='string')throw Error('missing stream');
      const dict={...object.stream.dict};delete dict['/Length'];
      nodes[id]=['stream',walk(dict),object.stream.data];
     }else if(Object.hasOwn(object,'value'))nodes[id]=['value',walk(object.value)];
     else throw Error('unknown object');
     return ['ref',id];
    }
    if(Array.isArray(value))return value.map(walk);
    if(value&&typeof value==='object')return Object.keys(value).sort().map(key=>[key,walk(value[key])]);
    return value;
   };
   const roots={...trailer};
   for(const key of ['/ID','/Size','/Prev','/XRefStm'])delete roots[key];
   // An xref stream is a trailer plus storage-only encoding/index fields.
   if(roots['/Type']==='/XRef')for(const key of ['/Type','/W','/Index','/Length','/Filter','/DecodeParms'])delete roots[key];
   const root=walk(roots);
   return createHash('sha256').update(JSON.stringify({root,nodes})).digest('hex');
  };
  stage='damaged';
  qpdf.FS.writeFile('/input.pdf',input);
  // PDFium can repair a malformed file or ignore corrupt streams. Check every source stream
  // strictly before allowing any original-file fallback, including small and signed PDFs.
  try{run(['/input.pdf','--suppress-recovery','--check'])}
  catch(checkError){
   // SolidWorks and other exporters write wrong linearization (Fast Web View) hint tables, which
   // only --check reads. Rewrite without recovery, unlinearized and with stream bytes preserved,
   // then require the identical object graph and a clean strict check. Real damage still fails.
   // A rewrite would break signature byte ranges, so signed files keep the strict rejection.
   if(/\/(?:ByteRange|SigFlags)\b|\/FT\s*\/Sig\b/.test(input.toString('latin1')))throw checkError;
   run(['/input.pdf','--suppress-recovery','--stream-data=preserve','--object-streams=preserve','/clean.pdf']);
   run(['/clean.pdf','--suppress-recovery','--check']);
   if(graph('/input.pdf','/input.json')!==graph('/clean.pdf','/clean.json'))throw Error('rewrite changed content');
   source=Buffer.from(qpdf.FS.readFile('/clean.pdf'));qpdf.FS.unlink('/clean.pdf');
   qpdf.FS.writeFile('/input.pdf',source);rewritten=true;
  }
  const {PDFiumLibrary}=await import('@hyzyla/pdfium');
  stage='unavailable';library=await PDFiumLibrary.init();
  stage='damaged';doc=await library.loadDocument(source);
  const count=doc.getPageCount();
  if(!Number.isInteger(count)||count<1||count>${MAX_PDF_PAGES}){stage='pages';note=String(count);throw Error('pages')}
  stage='page';
  const native=doc.module;
  const rotationAvailable=typeof native?._FPDFPage_GetRotation==='function';
  const signatureAvailable=typeof native?._FPDF_GetSignatureCount==='function';
  const signatures=signatureAvailable?native._FPDF_GetSignatureCount(doc.documentIdx):-1;
  const geometry=[];
  for(let n=0;n<count;n++){
   const page=doc.getPage(n),{originalWidth:w,originalHeight:h}=page.getOriginalSize();
   try {
    if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1||w>100000||h>100000)throw Error('size');
    const rotation=rotationAvailable?native._FPDFPage_GetRotation(page.pageIdx):-1;
    if(rotationAvailable&&(!Number.isInteger(rotation)||rotation<0||rotation>3))throw Error('rotation');
    page.getText();
    geometry.push([w,h,rotation]);
   } finally {native._FPDF_ClosePage(page.pageIdx)}
  }
  validated=true;process.send?.({validated:true,rewritten,note:rewritten?note:''});
  // The token check is deliberately conservative; PDFium detects actual compressed signatures.
  if(source.length<=${TARGET_PDF_BYTES}||signatures!==0||!rotationAvailable||/\/(?:ByteRange|SigFlags)\b|\/FT\s*\/Sig\b/.test(source.toString('latin1'))){original();return}
  doc.destroy();doc=undefined;
  const sourceGraph=graph('/input.pdf','/source.json');
  // No image optimization, normalization, rasterization, font or coordinate changes.
  run(['/input.pdf','--suppress-recovery','--object-streams=generate','--stream-data=compress','--recompress-flate','--compression-level=9','--decode-level=generalized','--normalize-content=n','--preserve-unreferenced','/output.pdf']);
  const result=qpdf.FS.readFile('/output.pdf');
  if(!result.length||result.length>=source.length)throw Error('not smaller');
  let output=Buffer.from(result);
  qpdf.FS.writeFile('/candidate.pdf',output);
  run(['/candidate.pdf','--suppress-recovery','--check']);
  // Exact decoded operators and reachable resources catch subpixel changes that renders
  // cannot detect. IDs may change, but values, bytes and reference topology must match.
  if(sourceGraph!==graph('/candidate.pdf','/candidate.json'))throw Error('content/resources changed');
  const snapshot=async(buffer)=>{
   let document;
   try {
    document=await library.loadDocument(buffer);
    if(document.getPageCount()!==count)throw Error('page count');
    const pages=[];
    for(let n=0;n<count;n++){
     const page=document.getPage(n),{originalWidth:w,originalHeight:h}=page.getOriginalSize();
     const rotation=document.module._FPDFPage_GetRotation(page.pageIdx);
     if(w!==geometry[n][0]||h!==geometry[n][1]||rotation!==geometry[n][2])throw Error('geometry');
     const text=page.getText(),scale=Math.min(3,3000/Math.max(w,h));
     let digest;
     await page.render({scale,transparent:false,render:({data,width,height})=>{
      if(width<1||height<1||width>3000||height>3000)throw Error('pixels');
      digest=createHash('sha256').update(data).digest('hex');
      return new Uint8Array(0);
     }});
     pages.push([text,digest]);
    }
    return JSON.stringify(pages);
   }finally{document?.destroy()}
  };
  // Every page is checked, including tiny text, annotations, geometry, and page rotation.
  if(await snapshot(source)!==await snapshot(output))throw Error('drawing changed');
  process.stdout.write(output);
 }catch(e){
  if(validated)original();
  else{
   process.exitCode=2;
   // Encryption metadata is never compressed (trailer or xref-stream dictionary).
   if(stage==='damaged'&&/\/Encrypt\b/.test(input.toString('latin1')))stage='encrypted';
   if(!note)note=String(e?.message||e).slice(0,300);
   process.stderr.write(JSON.stringify({stage,note}));
  }
 }
 finally{console.log=previousLog;console.error=previousError;doc?.destroy();library?.destroy();if(process.connected)process.disconnect()}
});`

interface Diagnostics { stage: string; note: string }

function parseDiagnostics(text: string): Diagnostics {
  try {
    const value = JSON.parse(text) as Partial<Diagnostics>
    return { stage: String(value.stage ?? 'unknown'), note: String(value.note ?? '') }
  } catch { return { stage: 'unknown', note: text.slice(0, 300) } }
}

/** Says which check failed, so a file that cannot leave its source machine can still be diagnosed. */
function rejection({ stage, note }: Diagnostics, bytes: number): DomainError {
  console.warn(`[pdf-upload] rejected: stage=${stage} bytes=${bytes} note=${JSON.stringify(note)}`)
  const resave = 'Open it, choose Print → Save as PDF (or Microsoft Print to PDF), and upload the new copy.'
  switch (stage) {
    case 'encrypted': return new DomainError('invalid', `This PDF is password- or rights-protected, so it cannot be checked or previewed. ${resave} If printing is blocked too, ask for an unprotected export.`)
    case 'damaged': return new DomainError('invalid', `This PDF has internal structure errors that other viewers silently repair. ${resave}`)
    case 'pages': return new DomainError('invalid', `This PDF has ${note} pages; the limit is ${MAX_PDF_PAGES}. Upload only the drawing pages.`)
    case 'page': return new DomainError('invalid', `This PDF has a page with an invalid size or rotation. ${resave}`)
    case 'timeout': return new DomainError('unavailable', 'Checking this PDF took too long. Please try again; if it keeps failing, upload a simpler copy.')
    case 'unavailable': return new DomainError('unavailable', 'PDF validation is unavailable on the server. Please contact the administrator.')
    default: return new DomainError('invalid', 'Upload a valid, unencrypted PDF with at most 40 pages and a maximum size of 1 MiB.')
  }
}

function runWorker(data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--max-old-space-size=192', '--wasm-max-mem-pages=4096', '--input-type=module', '-e', worker,
    ], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
    })
    let validated = false; let stopped = false; let size = 0
    // Set when the source only passed after its broken linearization data was dropped. The
    // original bytes then never reach storage: only the worker's complete output does.
    let rewritten = false; let rewriteNote = ''
    const output: Buffer[] = []
    let diagnostics = ''
    child.stderr?.on('data', (chunk: Buffer) => { if (diagnostics.length < 2048) diagnostics += chunk.toString('utf8') })
    const timer = setTimeout(() => { stopped = true; child.kill() }, TIMEOUT_MS)
    child.on('message', (message) => {
      if (!message || typeof message !== 'object' || !('validated' in message) || message.validated !== true) return
      validated = true
      if ('rewritten' in message && message.rewritten === true) {
        rewritten = true
        rewriteNote = 'note' in message ? String(message.note).slice(0, 300) : ''
      }
    })
    child.stdout!.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_PDF_BYTES) { stopped = true; child.kill() } else output.push(chunk)
    })
    child.stdin!.on('error', () => { /* Parser rejection may close stdin early. */ })
    child.on('error', () => {
      clearTimeout(timer)
      if (validated && !rewritten) resolve(data)
      else reject(new DomainError('unavailable', 'PDF validation is unavailable. Please try uploading again.'))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (!validated) {
        reject(rejection(stopped ? { stage: 'timeout', note: '' } : parseDiagnostics(diagnostics), data.length))
        return
      }
      const result = Buffer.concat(output)
      // A killed optimizer may have emitted partial bytes; never store those bytes.
      const complete = !stopped && code === 0 && result.length > 0 && result.subarray(0, 5).toString() === '%PDF-'
      if (rewritten) {
        // Dropping linearization may add a few bytes; the 1 MiB stdout cap still applies.
        if (!complete) {
          reject(new DomainError('unavailable', 'Checking this PDF took too long. Please try uploading again.'))
          return
        }
        console.info(`[pdf-upload] removed invalid linearization: bytes=${data.length}→${result.length} note=${JSON.stringify(rewriteNote)}`)
        resolve(result)
        return
      }
      resolve(complete && result.length <= data.length ? result : data)
    })
    child.stdin!.end(data)
  })
}

let pending = 0
let tail: Promise<unknown> = Promise.resolve()

/** New uploads only. The 50 KiB target never overrides preservation of drawing fidelity. */
export async function preparePdf(data: Buffer): Promise<PreparedPdf> {
  if (!data.length || data.length > MAX_PDF_BYTES || data.subarray(0, 5).toString() !== '%PDF-') {
    throw new DomainError('invalid', 'Upload a valid PDF with a maximum size of 1 MiB.')
  }
  if (pending >= 4) throw new DomainError('unavailable', 'PDF processing is busy. Please try uploading again shortly.')
  pending++
  const job = tail.then(() => runWorker(data)).finally(() => { pending-- })
  tail = job.then(() => {}, () => {})
  const stored = await job
  return { data: stored, originalBytes: data.length, storedBytes: stored.length }
}
