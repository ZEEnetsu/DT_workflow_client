import path from 'node:path'
import { isIP } from 'node:net'
import { z } from 'zod'
import { loadStorageConfig, type StorageConfig } from './shared/storage/config.js'
import { isLoopbackOrigin } from './shared/http/origins.js'

const blankToUndefined = (value: unknown) => typeof value === 'string' && value.trim() === '' ? undefined : value
const optionalText = z.preprocess(blankToUndefined, z.string().trim().optional())
const flag = (fallback: boolean) => z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional()).transform((value) => value === undefined ? fallback : value === 'true')

const schema = z.object({
  APP_ENV: z.enum(['demo', 'staging', 'production']).default('demo'),
  // Mail (procurement module)
  MAIL_MODE: z.enum(['preview', 'google', 'simulated']).default('preview'),
  MAIL_FROM_NAME: z.preprocess(blankToUndefined, z.string().trim().default('Denso Tech PPC')),
  MAIL_FROM_ADDRESS: z.preprocess(blankToUndefined, z.email().optional()),
  PURCHASE_MAIL_FROM_NAME: z.preprocess(blankToUndefined, z.string().trim().default('Denso Tech Purchase')),
  PURCHASE_MAIL_FROM_ADDRESS: z.preprocess(blankToUndefined, z.email().optional()),
  MAIL_REDIRECT_TO: z.preprocess(blankToUndefined, z.email().optional()),
  MAIL_REQUIRES_AUTH: flag(true),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  GOOGLE_REFRESH_TOKEN: optionalText,
  PURCHASE_GOOGLE_REFRESH_TOKEN: optionalText,
  GOOGLE_DRIVE_FOLDER_ID: optionalText,
  // Accounts (identity module)
  DATABASE_URL: optionalText,
  DEFAULT_USER_PASSWORD: z.preprocess(blankToUndefined, z.string().min(8, 'DEFAULT_USER_PASSWORD must be at least 8 characters').optional()),
  SESSION_TTL_HOURS: z.coerce.number().positive().max(24 * 30).default(12),
  COOKIE_SECURE: flag(false),
  ALLOWED_ORIGINS: z.preprocess(blankToUndefined, z.string().default('http://localhost:5173')),
  // Server
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('127.0.0.1'),
  TRUST_PROXY: optionalText,
  API_DOCS_ENABLED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional()),
  PUBLIC_URL: optionalText,
  // Notifications: reminders every 15 minutes and one digest email per person per day
  NOTIFY_ENABLED: flag(true),
  NOTIFY_DIGEST_HOUR: z.coerce.number().int().min(0).max(23).default(9),
})

export interface Config {
  storage: StorageConfig
  appEnv: 'demo' | 'staging' | 'production'
  port: number
  host: string
  trustProxy: false | string[]
  apiDocsEnabled: boolean
  publicUrl: string
  notifications: {
    enabled: boolean
    /** India-time hour from which each day's digest email is sent. */
    digestHour: number
  }
  mail: {
    mode: 'preview' | 'google' | 'simulated'
    fromName: string
    fromAddress?: string
    /** Test switch: every email and Drive share goes here instead of the vendor. */
    redirectTo?: string
    /** When true, sending needs the rfq:send / orders:send permission (on once the app has a login screen). */
    requiresAuth: boolean
    google?: { clientId: string; clientSecret: string; refreshToken: string; folderId?: string }
    /** Where preview emails and files are written. */
    outboxDir: string
  }
  purchaseMail: {
    mode: 'preview' | 'google' | 'simulated'
    fromName: string
    fromAddress?: string
    redirectTo?: string
    google?: { clientId: string; clientSecret: string; refreshToken: string }
    outboxDir: string
  }
  identity: {
    /** Accounts are off (503) until a database is configured. */
    databaseUrl?: string
    defaultPassword?: string
    sessionTtlHours: number
    cookieSecure: boolean
    /** Browser origins allowed to make state-changing requests with the session cookie. */
    allowedOrigins: string[]
    /** Outside production, with a local origin configured: any localhost port is allowed too. */
    allowLoopbackOrigins: boolean
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, rootDir = process.cwd()): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Invalid server/.env: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`)
  }
  const values = parsed.data
  if (values.APP_ENV === 'production') {
    if (values.MAIL_MODE === 'simulated') throw new Error('Simulated mail is restricted to demo/staging.')
    if (values.DEFAULT_USER_PASSWORD) throw new Error('Production must use individual account passwords; remove DEFAULT_USER_PASSWORD.')
    if (!values.MAIL_REQUIRES_AUTH) throw new Error('Production requires MAIL_REQUIRES_AUTH=true.')
  }
  const storage = loadStorageConfig(env, rootDir)
  const proxies = values.TRUST_PROXY?.split(',').map((value) => value.trim()).filter(Boolean) ?? []
  if (proxies.some((value) => {
    const [address, prefix, extra] = value.split('/')
    const family = isIP(address)
    return !family || extra !== undefined || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > (family === 4 ? 32 : 128)))
  })) throw new Error('TRUST_PROXY must contain explicit proxy IP addresses or CIDR ranges, never true or a wildcard.')
  const publicUrl = (values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).replace(/\/$/, '')
  let publicOrigin: string
  try {
    const url = new URL(publicUrl)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error()
    publicOrigin = url.origin
  } catch { throw new Error('PUBLIC_URL must be an HTTP(S) origin without credentials or a path.') }
  if (values.APP_ENV === 'production') {
    if (!values.DATABASE_URL || storage.provider !== 'cloudinary' || !values.COOKIE_SECURE) throw new Error('Production requires DATABASE_URL, STORAGE_PROVIDER=cloudinary, and COOKIE_SECURE=true.')
    const origins = values.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim().replace(/\/$/, ''))
    if (origins.some((origin) => {
      try { const url = new URL(origin); return url.protocol !== 'https:' || url.origin !== origin } catch { return true }
    })) throw new Error('Production ALLOWED_ORIGINS must use HTTPS origins.')
    if (!publicUrl.startsWith('https://') || !origins.includes(publicOrigin)) throw new Error('Production PUBLIC_URL must use HTTPS and match an ALLOWED_ORIGINS entry.')
  }
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REFRESH_TOKEN: refreshToken } = values
  if (values.MAIL_MODE === 'google' && !(clientId && clientSecret && refreshToken)) {
    throw new Error('MAIL_MODE=google needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN. Run `pnpm google:auth` after adding the client ID and secret.')
  }
  if (values.MAIL_MODE === 'google' && !(values.PURCHASE_MAIL_FROM_ADDRESS && values.PURCHASE_GOOGLE_REFRESH_TOKEN)) {
    throw new Error('MAIL_MODE=google needs PURCHASE_MAIL_FROM_ADDRESS and PURCHASE_GOOGLE_REFRESH_TOKEN. Run `pnpm google:auth --purchase` signed in as the Purchase account.')
  }
  if (values.MAIL_MODE === 'google' && values.MAIL_FROM_ADDRESS?.toLowerCase() === values.PURCHASE_MAIL_FROM_ADDRESS?.toLowerCase()) {
    throw new Error('MAIL_FROM_ADDRESS and PURCHASE_MAIL_FROM_ADDRESS must be different accounts.')
  }
  const allowedOrigins = [...new Set(values.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean))]
  return {
    storage,
    appEnv: values.APP_ENV,
    port: values.PORT,
    host: values.HOST,
    trustProxy: proxies.length ? proxies : false,
    apiDocsEnabled: values.API_DOCS_ENABLED === undefined ? values.APP_ENV !== 'production' : values.API_DOCS_ENABLED === 'true',
    publicUrl,
    notifications: { enabled: values.NOTIFY_ENABLED, digestHour: values.NOTIFY_DIGEST_HOUR },
    mail: {
      mode: values.MAIL_MODE,
      fromName: values.MAIL_FROM_NAME,
      fromAddress: values.MAIL_FROM_ADDRESS,
      redirectTo: values.MAIL_MODE === 'simulated' ? undefined : values.MAIL_REDIRECT_TO,
      requiresAuth: values.MAIL_REQUIRES_AUTH,
      google: clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken, folderId: values.GOOGLE_DRIVE_FOLDER_ID } : undefined,
      outboxDir: path.join(rootDir, 'outbox'),
    },
    purchaseMail: {
      mode: values.MAIL_MODE,
      fromName: values.PURCHASE_MAIL_FROM_NAME,
      fromAddress: values.PURCHASE_MAIL_FROM_ADDRESS,
      redirectTo: values.MAIL_MODE === 'simulated' ? undefined : values.MAIL_REDIRECT_TO,
      google: clientId && clientSecret && values.PURCHASE_GOOGLE_REFRESH_TOKEN ? { clientId, clientSecret, refreshToken: values.PURCHASE_GOOGLE_REFRESH_TOKEN } : undefined,
      outboxDir: path.join(rootDir, 'outbox', 'purchase'),
    },
    identity: {
      databaseUrl: values.DATABASE_URL,
      defaultPassword: values.DEFAULT_USER_PASSWORD,
      sessionTtlHours: values.SESSION_TTL_HOURS,
      cookieSecure: values.COOKIE_SECURE,
      allowedOrigins,
      allowLoopbackOrigins: values.APP_ENV !== 'production' && allowedOrigins.some(isLoopbackOrigin),
    },
  }
}
