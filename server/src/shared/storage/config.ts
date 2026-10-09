import path from 'node:path'

export interface StorageConfig {
  provider: 'local' | 'cloudinary'
  localRoot: string
  cloudinary?: { cloudName: string; apiKey: string; apiSecret: string; prefix: string }
}

export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env, root = process.cwd()): StorageConfig {
  const provider = env.STORAGE_PROVIDER?.trim() || (env.APP_ENV === 'production' ? 'cloudinary' : 'local')
  if (provider !== 'local' && provider !== 'cloudinary') throw new Error('STORAGE_PROVIDER must be local or cloudinary.')
  const config: StorageConfig = { provider, localRoot: path.resolve(root, '.data', 'objects') }
  if (provider === 'cloudinary') {
    const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim()
    const apiKey = env.CLOUDINARY_API_KEY?.trim()
    const apiSecret = env.CLOUDINARY_API_SECRET?.trim()
    const prefix = env.CLOUDINARY_PREFIX?.trim() || 'denso-workflow'
    if (!cloudName || !apiKey || !apiSecret) throw new Error('Cloudinary requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.')
    if (!/^[a-zA-Z0-9_-]+$/.test(cloudName)) throw new Error('CLOUDINARY_CLOUD_NAME is invalid.')
    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(prefix) || prefix.length > 120) throw new Error('CLOUDINARY_PREFIX must contain safe folder names separated by slashes.')
    config.cloudinary = { cloudName, apiKey, apiSecret, prefix }
  }
  return config
}
