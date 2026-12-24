import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import * as XLSX from 'xlsx'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertStorageKey, storageExtension, type PrivateFileStorage } from '../../src/shared/storage/ports.js'
import { cloudinaryStorage } from '../../src/shared/storage/cloudinary.js'
import { localStorage } from '../../src/shared/storage/local.js'
import { loadStorageConfig } from '../../src/shared/storage/config.js'
// Import before env loading, matching ordinary server startup.
import { getPrivate, privateFiles, putPrivate } from '../../src/modules/workflow/infrastructure/private-files.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { workflowPool } from '../support/workflow-pool.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { sampleWorkbook } from '../../src/modules/workflow/application/sample-workbooks.js'
import { pdfFixture } from '../support/pdf-fixture.js'

const { upload, destroy, ping } = vi.hoisted(() => ({ upload: vi.fn(), destroy: vi.fn(), ping: vi.fn() }))
vi.mock('cloudinary', async () => {
  const sdk = await vi.importActual<typeof import('cloudinary')>('cloudinary')
  return { ...sdk, v2: { ...sdk.v2, uploader: { ...sdk.v2.uploader, upload_stream: upload, destroy }, api: { ...sdk.v2.api, ping } } }
})

const config = { cloudName: 'test-cloud', apiKey: 'test-api-key', apiSecret: 'private-test-secret', prefix: 'denso-test' }
const legacyKey = 'attachments/00000000-0000-4000-8000-000000000001'
const key = `${legacyKey}.pdf`
const bytes = pdfFixture(1)
let roots: string[] = []
async function temporaryRoot() { const root = await mkdtemp(path.join(tmpdir(), 'denso-storage-')); roots.push(root); return root }

beforeEach(() => {
  upload.mockImplementation((options, callback) => new Writable({ write(chunk, _encoding, done) {
    callback(undefined, { public_id: options.public_id, type: 'authenticated', resource_type: 'raw', bytes: chunk.length }); done()
  } }))
  destroy.mockResolvedValue({ result: 'ok' })
  ping.mockResolvedValue({ status: 'ok' })
})
afterEach(async () => {
  vi.unstubAllEnvs(); vi.restoreAllMocks(); upload.mockReset(); destroy.mockReset(); ping.mockReset()
  for (const root of roots) {
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('denso-storage-')) throw new Error('Unsafe test cleanup path')
    await rm(root, { recursive: true, force: true })
  }
  roots = []
})
function activateCloudinary() {
  vi.stubEnv('STORAGE_PROVIDER', 'cloudinary')
  vi.stubEnv('CLOUDINARY_CLOUD_NAME', config.cloudName); vi.stubEnv('CLOUDINARY_API_KEY', config.apiKey)
  vi.stubEnv('CLOUDINARY_API_SECRET', config.apiSecret); vi.stubEnv('CLOUDINARY_PREFIX', config.prefix)
}

describe('private storage adapters', () => {
  it.each(['pdf', 'step', 'stp', 'dxf', 'xlsx', 'xls', 'png', 'jpg', 'jpeg', 'json'] as const)('preserves .%s on Cloudinary and local object keys', async (extension) => {
    const files = privateFiles(cloudinaryStorage(config))
    const saved = await files.putPrivate(bytes, extension === 'xls' || extension === 'xlsx' || extension === 'json' ? 'imports' : 'attachments', extension)
    expect(saved).toMatch(new RegExp(`/[0-9a-f-]{36}\\.${extension}$`))
    const options = upload.mock.calls[0][0]
    expect(options.public_id).toBe(`${config.prefix}/${saved}`)
    expect(options.filename).toBe(saved.split('/')[1])
    expect(options).toMatchObject({ type: 'authenticated', resource_type: 'raw', overwrite: false })
    const local = localStorage(await temporaryRoot())
    await local.put(saved, bytes)
    expect(await local.get(saved)).toEqual(bytes)
  })
  it('normalizes original extensions and rejects unsafe or generic new names', async () => {
    expect(storageExtension('drawing.PDF')).toBe('pdf')
    expect(storageExtension('list.XLSX')).toBe('xlsx')
    for (const filename of ['file', 'file.exe', 'file.dat', 'file.bin']) expect(() => storageExtension(filename)).toThrow('Invalid private file extension')
    for (const value of [`${legacyKey}.exe`, `${legacyKey}.pdf/other`, `${legacyKey}.xlsx.exe`, `${legacyKey}.dat`]) expect(() => assertStorageKey(value)).toThrow('Invalid private file key')
    await expect(cloudinaryStorage(config).put(legacyKey, bytes)).rejects.toThrow('original file extension is required')
    expect(upload).not.toHaveBeenCalled()
  })
  it('continues reading existing authenticated .dat assets under their stored IDs', async () => {
    const download = vi.fn().mockResolvedValue(new Response(bytes))
    expect(await cloudinaryStorage(config, download).get(legacyKey)).toEqual(bytes)
    expect(download).toHaveBeenCalledTimes(1)
    expect(new URL(download.mock.calls[0][0]).searchParams.get('public_id')).toBe(`${config.prefix}/${legacyKey}.dat`)
  })
  it('never substitutes an old .dat asset for a missing new typed object', async () => {
    const download = vi.fn().mockResolvedValue(new Response('missing', { status: 404 }))
    await expect(cloudinaryStorage(config, download).get(key)).rejects.toMatchObject({ code: 'not_found' })
    expect(download).toHaveBeenCalledTimes(1)
  })
  it('uploads unchanged bytes as a non-overwritable authenticated raw asset', async () => {
    await cloudinaryStorage(config).put(key, bytes)
    expect(upload.mock.calls[0][0]).toMatchObject({
      cloud_name: config.cloudName, api_key: config.apiKey, api_secret: config.apiSecret,
      public_id: `${config.prefix}/${key}`, filename: key.split('/')[1], resource_type: 'raw', type: 'authenticated', overwrite: false,
    })
  })
  it('fetches an expiring signed API URL only on the server and preserves original bytes', async () => {
    const download = vi.fn().mockResolvedValue(new Response(bytes))
    expect(await cloudinaryStorage(config, download).get(key)).toEqual(bytes)
    const url = new URL(download.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('https://api.cloudinary.com/v1_1/test-cloud/raw/download')
    expect(url.searchParams.get('public_id')).toBe(`${config.prefix}/${key}`)
    expect(url.searchParams.get('type')).toBe('authenticated')
    expect(url.searchParams.has('format')).toBe(false)
    expect(Number(url.searchParams.get('expires_at')) - Number(url.searchParams.get('timestamp'))).toBe(60)
    const signed = [...url.searchParams].filter(([name]) => name !== 'signature' && name !== 'api_key').sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => `${name}=${value}`).join('&')
    expect(url.searchParams.get('signature')).toBe(createHash('sha256').update(signed + config.apiSecret).digest('hex'))
    expect(url.toString()).not.toContain(config.apiSecret)
    expect(download.mock.calls[0][1]).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) })
  })
  it('resolves Cloudinary selected after module import and makes a read-only credential check', async () => {
    activateCloudinary()
    const saved = await putPrivate(bytes, 'attachments', 'pdf')
    expect(saved).toMatch(/^attachments\/[0-9a-f-]{36}\.pdf$/)
    expect(upload.mock.calls[0][0].public_id).toBe(`${config.prefix}/${saved}`)
    const download = vi.fn().mockResolvedValue(new Response(bytes)); vi.stubGlobal('fetch', download)
    try { expect(await getPrivate(saved)).toEqual(bytes) } finally { vi.unstubAllGlobals() }
    await cloudinaryStorage(config).check()
    expect(ping).toHaveBeenCalledWith(expect.objectContaining({ cloud_name: config.cloudName, api_secret: config.apiSecret }))
  })
  it('works with local storage and an independent injected test provider', async () => {
    const root = await temporaryRoot()
    const local = localStorage(root)
    await local.put(key, bytes)
    expect(await local.get(key)).toEqual(bytes)
    await expect(local.put(key, bytes)).rejects.toMatchObject({ code: 'EEXIST' })
    const files = new Map<string, Buffer>()
    const provider: PrivateFileStorage = { provider: 'test-memory', put: async (id, value) => { files.set(id, value) }, get: async (id) => files.get(id)!, remove: async (id) => { files.delete(id) }, check: async () => {} }
    const service = privateFiles(provider)
    const id = await service.putPrivate(bytes, 'imports', 'pdf')
    expect(await service.getPrivate(id)).toEqual(bytes)
    await service.deletePrivate(id)
    expect(files.has(id)).toBe(false)
  })
  it('deletes unreferenced objects, treating an already missing one as deleted', async () => {
    const local = localStorage(await temporaryRoot())
    await local.put(key, bytes)
    await local.remove(key)
    await expect(local.get(key)).rejects.toMatchObject({ code: 'not_found' })
    await expect(local.remove(key)).resolves.toBeUndefined()
    await expect(local.remove('attachments/../outside')).rejects.toThrow('Invalid private file key')

    await cloudinaryStorage(config).remove(key)
    expect(destroy).toHaveBeenCalledWith(`${config.prefix}/${key}`, expect.objectContaining({ resource_type: 'raw', type: 'authenticated', api_key: config.apiKey, api_secret: config.apiSecret }))
    destroy.mockResolvedValueOnce({ result: 'not found' })
    await expect(cloudinaryStorage(config).remove(key)).resolves.toBeUndefined()
    destroy.mockRejectedValueOnce(new Error(config.apiSecret))
    await expect(cloudinaryStorage(config).remove(key)).rejects.toMatchObject({ code: 'upstream', message: expect.not.stringContaining(config.apiSecret) })
    destroy.mockResolvedValueOnce({ result: 'error' })
    await expect(cloudinaryStorage(config).remove(key)).rejects.toMatchObject({ code: 'upstream' })
  })
  it('rejects escaping keys and missing credentials before calling any provider', async () => {
    await expect(cloudinaryStorage(config).get('../outside')).rejects.toThrow('Invalid private file key')
    await expect(localStorage(await temporaryRoot()).put('attachments/../outside', bytes)).rejects.toThrow('Invalid private file key')
    expect(() => loadStorageConfig({ STORAGE_PROVIDER: 'cloudinary' })).toThrow('CLOUDINARY_API_SECRET')
    expect(upload).not.toHaveBeenCalled()
  })
  it('reports quota/auth/network failures without disclosing secret provider errors', async () => {
    upload.mockImplementation((_options, callback) => new Writable({ write(_chunk, _encoding, done) { callback({ message: config.apiSecret }); done() } }))
    await expect(cloudinaryStorage(config).put(key, bytes)).rejects.toMatchObject({ code: 'upstream', message: expect.not.stringContaining(config.apiSecret) })
    const download = vi.fn().mockRejectedValue(new Error(config.apiSecret))
    await expect(cloudinaryStorage(config, download).get(key)).rejects.toMatchObject({ code: 'upstream', message: expect.not.stringContaining(config.apiSecret) })
    download.mockResolvedValue(new Response('forbidden', { status: 403 }))
    await expect(cloudinaryStorage(config, download).get(key)).rejects.toMatchObject({ code: 'upstream' })
    download.mockResolvedValue(new Response('missing', { status: 404 }))
    await expect(cloudinaryStorage(config, download).get(key)).rejects.toMatchObject({ code: 'not_found' })
  })
  it('identifies denied upload permissions without exposing provider messages', async () => {
    upload.mockImplementation((_options, callback) => new Writable({ write(_chunk, _encoding, done) { callback({ http_code: 403, message: config.apiSecret }); done() } }))
    await expect(cloudinaryStorage(config).put(key, bytes)).rejects.toMatchObject({ code: 'upstream', message: expect.stringContaining('permission to create assets') })
    await expect(cloudinaryStorage(config).put(key, bytes)).rejects.toMatchObject({ message: expect.not.stringContaining(config.apiSecret) })
  })
  it('reads former .bin objects only after a confirmed .dat 404', async () => {
    const download = vi.fn().mockResolvedValueOnce(new Response('missing', { status: 404 })).mockResolvedValueOnce(new Response(bytes))
    expect(await cloudinaryStorage(config, download).get(legacyKey)).toEqual(bytes)
    expect(new URL(download.mock.calls[0][0]).searchParams.get('public_id')).toBe(`${config.prefix}/${legacyKey}.dat`)
    expect(new URL(download.mock.calls[1][0]).searchParams.get('public_id')).toBe(`${config.prefix}/${legacyKey}.bin`)
    download.mockReset().mockResolvedValue(new Response('forbidden', { status: 403 }))
    await expect(cloudinaryStorage(config, download).get(legacyKey)).rejects.toMatchObject({ code: 'upstream' })
    expect(download).toHaveBeenCalledTimes(1)
  })
  it.each(['xlsx', 'xls'] as const)('previews MFG .%s workbooks using their original extensions', async (extension) => {
    activateCloudinary()
    const db = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Test machine', status: 'Active' }] })
    const query = db.pool.query.bind(db.pool)
    vi.spyOn(db.pool, 'query').mockImplementation((async (sql: string, values?: unknown[]) => {
      if (sql.startsWith('insert into workflow_imports')) return { rows: [], rowCount: 1 }
      return query(sql, values)
    }) as typeof db.pool.query)
    const { app } = await testApp({ pool: db.pool })
    try {
      const sample = sampleWorkbook('5069', 'MFG')!
      const workbook = extension === 'xlsx' ? sample : XLSX.write(XLSX.read(sample, { type: 'buffer' }), { type: 'buffer', bookType: 'xls' }) as Buffer
      const form = await multipart({}, [{ field: 'file', name: `MFG-5069.${extension}`, content: workbook }])
      const result = await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', ...form, headers: { ...form.headers, ...await signIn(app, 'designer') } })
      expect(result.statusCode).toBe(200)
      expect(upload).toHaveBeenCalled()
      for (const [options] of upload.mock.calls) expect(options).toMatchObject({ public_id: expect.stringMatching(new RegExp(`/(${extension === 'xlsx' ? 'imports/[0-9a-f-]+\\.xlsx|attachments/[0-9a-f-]+\\.png' : 'imports/[0-9a-f-]+\\.xls'})$`)), resource_type: 'raw', type: 'authenticated', overwrite: false })
      expect(upload.mock.calls.some(([options]) => options.public_id.includes('/imports/'))).toBe(true)
    } finally { await app.close() }
  })
  it('returns an actionable storage error and does not create an import when MFG upload is denied', async () => {
    activateCloudinary()
    upload.mockImplementation((_options, callback) => new Writable({ write(_chunk, _encoding, done) { callback({ http_code: 403, message: config.apiSecret }); done() } }))
    const db = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Test machine', status: 'Active' }] })
    const query = vi.spyOn(db.pool, 'query')
    const { app } = await testApp({ pool: db.pool })
    try {
      const form = await multipart({}, [{ field: 'file', name: 'MFG-5069.xlsx', content: sampleWorkbook('5069', 'MFG')! }])
      const result = await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', ...form, headers: { ...form.headers, ...await signIn(app, 'designer') } })
      expect(result.statusCode).toBe(502)
      expect(result.json().error).toContain('permission to create assets')
      expect(result.body).not.toContain(config.apiSecret)
      expect(query.mock.calls.some(([sql]) => String(sql).startsWith('insert into workflow_imports'))).toBe(false)
      expect(db.getState().parts).toHaveLength(0)
    } finally { await app.close() }
  })
  it('rejects a provider response that would publish the file publicly', async () => {
    upload.mockImplementation((options, callback) => new Writable({ write(chunk, _encoding, done) { callback(undefined, { public_id: options.public_id, type: 'upload', resource_type: 'raw', bytes: chunk.length }); done() } }))
    await expect(cloudinaryStorage(config).put(key, bytes)).rejects.toMatchObject({ code: 'upstream' })
  })
  it('bounds downloads and sanitizes failed connection checks', async () => {
    const download = vi.fn().mockResolvedValue(new Response('oversized', { headers: { 'content-length': String(25 * 1024 * 1024 + 1) } }))
    await expect(cloudinaryStorage(config, download).get(key)).rejects.toMatchObject({ code: 'upstream' })
    ping.mockRejectedValue(new Error(config.apiSecret))
    await expect(cloudinaryStorage(config).check()).rejects.toMatchObject({ code: 'upstream', message: expect.not.stringContaining(config.apiSecret) })
  })
  it('allows legacy local reads only when Cloudinary confirms the asset is missing', async () => {
    const root = await temporaryRoot()
    await localStorage(path.join(root, '.data/objects')).put(legacyKey, bytes)
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    activateCloudinary()
    const download = vi.fn().mockResolvedValue(new Response('missing', { status: 404 })); vi.stubGlobal('fetch', download)
    try {
      expect(await getPrivate(legacyKey)).toEqual(bytes)
      download.mockResolvedValue(new Response('forbidden', { status: 403 }))
      await expect(getPrivate(legacyKey)).rejects.toMatchObject({ code: 'upstream' })
    } finally { vi.unstubAllGlobals() }
  })
  it('preserves authenticated API upload and file-download role boundaries with Cloudinary', async () => {
    activateCloudinary()
    const part: PartRecord = { id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'High', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 0, ppc: { route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], quotes: [], deliveryStatus: 'Not ordered', orderDate: '' } } }
    const db = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Test machine', status: 'Active' }], parts: [part] })
    const { app, drive, mailer } = await testApp({ pool: db.pool })
    const download = vi.fn().mockImplementation(async () => new Response(bytes)); vi.stubGlobal('fetch', download)
    try {
      const form = await multipart({}, [{ field: 'file', name: '5069-001-001.pdf', content: bytes }])
      const url = '/api/parts/part-1/attachments?type=PDF&reason=New+drawing&revision=0'
      expect((await app.inject({ method: 'POST', url, ...form })).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url, ...form, headers: { ...form.headers, ...await signIn(app, 'ppc') } })).statusCode).toBe(403)
      expect(upload).not.toHaveBeenCalled()
      const designer = await signIn(app, 'designer')
      const uploaded = await app.inject({ method: 'POST', url, ...form, headers: { ...form.headers, ...designer } })
      expect(uploaded.statusCode).toBe(200)
      const fileUrl = `/api/attachments/${uploaded.json().attachment.id}`
      expect((await app.inject(fileUrl)).statusCode).toBe(401)
      expect((await app.inject({ url: fileUrl, headers: await signIn(app, 'mechanist') })).statusCode).toBe(403)
      expect(download).not.toHaveBeenCalled()
      const opened = await app.inject({ url: fileUrl, headers: designer })
      expect(opened.statusCode).toBe(200)
      expect(opened.rawPayload).toEqual(bytes)
      expect(opened.headers['cache-control']).toContain('private')
      expect(opened.headers.location).toBeUndefined()
      const sent = await app.inject({ method: 'POST', url: '/api/mail/rfq/batch', headers: await signIn(app, 'ppc'), payload: { machineCode: '5069', requestId: randomUUID() } })
      expect(sent.statusCode).toBe(200)
      expect(drive.files).toEqual([])
      expect(mailer.sent).toHaveLength(1)
      expect(mailer.sent[0].attachments?.map((file) => file.content)).toEqual([bytes])
    } finally { await app.close(); vi.unstubAllGlobals() }
  })
})
