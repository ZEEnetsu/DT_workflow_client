import { v2 as cloudinary } from 'cloudinary'
import { DomainError } from '../domain/errors.js'
import type { StorageConfig } from './config.js'
import { assertStorageKey, type PrivateFileStorage } from './ports.js'

const TIMEOUT_MS = 30_000
const MAX_STORED_BYTES = 25 * 1024 * 1024

/** Raw authenticated assets retain original bytes; no image/PDF transformations or public URLs. */
export function cloudinaryStorage(config: NonNullable<StorageConfig['cloudinary']>, download: typeof fetch = fetch): PrivateFileStorage {
  const credentials = { cloud_name: config.cloudName, api_key: config.apiKey, api_secret: config.apiSecret, signature_algorithm: 'sha256', timeout: TIMEOUT_MS }
  const publicId = (key: string) => { assertStorageKey(key); return `${config.prefix}/${key}` }
  const failed = (action: string) => new DomainError('upstream', `Cloudinary ${action} failed. Check credentials, account delivery settings, and storage limits.`)
  const uploadFailure = (error: unknown) => {
    const status = error && typeof error === 'object' && 'http_code' in error ? error.http_code : undefined
    if (status === 401 || status === 403) return new DomainError('upstream', 'Cloudinary denied the upload. Check that the configured API key is active and has permission to create assets in this product environment.')
    return failed('upload')
  }
  return {
    provider: 'cloudinary',
    async put(key, data) {
      const id = publicId(key)
      if (!key.includes('.')) throw new Error('An original file extension is required for new Cloudinary uploads.')
      await new Promise<void>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          ...credentials, resource_type: 'raw', type: 'authenticated', public_id: id,
          filename: key.split('/')[1],
          overwrite: false, use_filename: false, unique_filename: false,
        }, (error, result) => {
          if (error) reject(uploadFailure(error))
          else if (!result || result.public_id !== id || result.resource_type !== 'raw' || result.type !== 'authenticated' || result.bytes !== data.length) reject(failed('upload'))
          else resolve()
        })
        stream.on('error', (error) => reject(uploadFailure(error)))
        stream.end(data)
      }).catch((error) => { throw error instanceof DomainError ? error : uploadFailure(error) })
    },
    async get(key) {
      // New keys carry the actual extension. Existing opaque keys retain their exact .dat/.bin IDs.
      // Only an actual 404 permits a legacy lookup; denied access never tries another asset.
      const id = publicId(key)
      const ids = key.includes('.') ? [id] : [`${id}.dat`, `${id}.bin`]
      try {
        let response: Response | undefined
        for (const id of ids) {
          // An empty format avoids any conversion/transformation of original bytes.
          const url = cloudinary.utils.private_download_url(id, '', {
            ...credentials, resource_type: 'raw', type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 60,
          })
          response = await download(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
          if (response.status !== 404) break
          await response.body?.cancel()
        }
        if (!response || response.status === 404) throw new DomainError('not_found', 'Private file is missing.')
        if (!response.ok || !response.body) throw failed('download')
        if (Number(response.headers.get('content-length')) > MAX_STORED_BYTES) { await response.body.cancel(); throw failed('download') }
        const reader = response.body.getReader()
        const chunks: Buffer[] = []
        let size = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > MAX_STORED_BYTES) { await reader.cancel(); throw failed('download') }
            chunks.push(Buffer.from(value))
          }
        } finally { reader.releaseLock() }
        return Buffer.concat(chunks, size)
      } catch (error) {
        if (error instanceof DomainError) throw error
        // Never propagate request URLs, signatures, provider bodies or API credentials into logs/errors.
        throw failed('download')
      }
    },
    async remove(key) {
      const id = publicId(key)
      // Passed as a variable: the SDK's destroy type lists no credentials, though it accepts them like upload.
      const options = { ...credentials, resource_type: 'raw', type: 'authenticated', invalidate: true } as const
      const result: { result?: string } | undefined = await cloudinary.uploader.destroy(id, options).catch(() => { throw failed('delete') })
      // 'not found' means it is already gone.
      if (result?.result !== 'ok' && result?.result !== 'not found') throw failed('delete')
    },
    async check() {
      try { await cloudinary.api.ping(credentials) }
      catch { throw failed('connection check') }
    },
  }
}
