import path from 'node:path'
import { z } from 'zod'

const blankToUndefined = (value: unknown) => typeof value === 'string' && value.trim() === '' ? undefined : value
const optionalText = z.preprocess(blankToUndefined, z.string().trim().optional())
const flag = (fallback: boolean) => z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional()).transform((value) => value === undefined ? fallback : value === 'true')

const schema = z.object({
  APP_ENV: z.enum(['demo', 'staging', 'production']).default('demo'),
  // Mail (procurement module)
  MAIL_MODE: z.enum(['preview', 'google', 'simulated']).default('preview'),
  MAIL_FROM_NAME: z.preprocess(blankToUndefined, z.string().trim().default('Denso Tech PPC')),
  MAIL_FROM_ADDRESS: z.preprocess(blankToUndefined, z.email().optional()),
  MAIL_REDIRECT_TO: z.preprocess(blankToUndefined, z.email().optional()),
  MAIL_REQUIRES_AUTH: flag(true),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  GOOGLE_REFRESH_TOKEN: optionalText,
  GOOGLE_DRIVE_FOLDER_ID: optionalText,
  // Accounts (identity module)
  DATABASE_URL: optionalText,
  DEFAULT_USER_PASSWORD: z.preprocess(blankToUndefined, z.string().min(8, 'DEFAULT_USER_PASSWORD must be at least 8 characters').optional()),
  SESSION_TTL_HOURS: z.coerce.number().positive().max(24 * 30).default(12),
  COOKIE_SECURE: flag(false),
  ALLOWED_ORIGINS: z.preprocess(blankToUndefined, z.string().default('http://localhost:5173')),
  S3_BUCKET: optionalText,
  AWS_REGION: optionalText,
  // Server
  PORT: z.coerce.number().int().positive().default(4000),
  PUBLIC_URL: optionalText,
})

export interface Config {
  appEnv: 'demo' | 'staging' | 'production'
  port: number
  publicUrl: string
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
  identity: {
    /** Accounts are off (503) until a database is configured. */
    databaseUrl?: string
    defaultPassword?: string
    sessionTtlHours: number
    cookieSecure: boolean
    /** Browser origins allowed to make state-changing requests with the session cookie. */
    allowedOrigins: string[]
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, rootDir = process.cwd()): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Invalid server/.env: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`)
  }
  const values = parsed.data
  if (values.APP_ENV === 'production') {
    if (values.MAIL_MODE === 'simulated') throw new Error('Simulated mail is restricted to demo/staging.');
    if (values.DEFAULT_USER_PASSWORD) throw new Error('Production must use individual account passwords; remove DEFAULT_USER_PASSWORD.')
    if (!values.DATABASE_URL || !values.S3_BUCKET || !values.COOKIE_SECURE) throw new Error('Production requires DATABASE_URL, S3_BUCKET, and COOKIE_SECURE=true.')
    if (values.ALLOWED_ORIGINS.split(',').some((origin) => !origin.trim().startsWith('https://'))) throw new Error('Production ALLOWED_ORIGINS must use HTTPS.')
  }
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REFRESH_TOKEN: refreshToken } = values
  if (values.MAIL_MODE === 'google' && !(clientId && clientSecret && refreshToken)) {
    throw new Error('MAIL_MODE=google needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN. Run `pnpm google:auth` after adding the client ID and secret.')
  }
  return {
    appEnv: values.APP_ENV,
    port: values.PORT,
    publicUrl: (values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).replace(/\/$/, ''),
    mail: {
      mode: values.MAIL_MODE,
      fromName: values.MAIL_FROM_NAME,
      fromAddress: values.MAIL_FROM_ADDRESS,
      redirectTo: values.MAIL_MODE === 'simulated' ? undefined : values.MAIL_REDIRECT_TO,
      requiresAuth: values.MAIL_REQUIRES_AUTH,
      google: clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken, folderId: values.GOOGLE_DRIVE_FOLDER_ID } : undefined,
      outboxDir: path.join(rootDir, 'outbox'),
    },
    identity: {
      databaseUrl: values.DATABASE_URL,
      defaultPassword: values.DEFAULT_USER_PASSWORD,
      sessionTtlHours: values.SESSION_TTL_HOURS,
      cookieSecure: values.COOKIE_SECURE,
      allowedOrigins: [...new Set([
        ...values.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean),
        ...(values.APP_ENV !== 'production' && values.ALLOWED_ORIGINS.includes('http://localhost:5173') ? ['http://127.0.0.1:5173'] : []),
      ])],
    },
  }
}
