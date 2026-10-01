import path from 'node:path'
import { z } from 'zod'

const blankToUndefined = (value: unknown) => typeof value === 'string' && value.trim() === '' ? undefined : value
const optionalText = z.preprocess(blankToUndefined, z.string().trim().optional())

const schema = z.object({
  MAIL_MODE: z.enum(['preview', 'google']).default('preview'),
  MAIL_FROM_NAME: z.preprocess(blankToUndefined, z.string().trim().default('Denso Tech PPC')),
  MAIL_FROM_ADDRESS: z.preprocess(blankToUndefined, z.string().trim().email().optional()),
  MAIL_REDIRECT_TO: z.preprocess(blankToUndefined, z.string().trim().email().optional()),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  GOOGLE_REFRESH_TOKEN: optionalText,
  GOOGLE_DRIVE_FOLDER_ID: optionalText,
  PORT: z.coerce.number().int().positive().default(4000),
  PUBLIC_URL: optionalText,
})

export interface Config {
  mode: 'preview' | 'google'
  port: number
  fromName: string
  fromAddress?: string
  /** Test switch: every email and Drive share goes here instead of the vendor. */
  redirectTo?: string
  google?: { clientId: string; clientSecret: string; refreshToken: string; folderId?: string }
  /** Where preview emails and files are written. */
  outboxDir: string
  publicUrl: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, rootDir = process.cwd()): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Invalid server/.env: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`)
  }
  const values = parsed.data
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REFRESH_TOKEN: refreshToken } = values
  if (values.MAIL_MODE === 'google' && !(clientId && clientSecret && refreshToken)) {
    throw new Error('MAIL_MODE=google needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN. Run `pnpm google:auth` after adding the client ID and secret.')
  }
  return {
    mode: values.MAIL_MODE,
    port: values.PORT,
    fromName: values.MAIL_FROM_NAME,
    fromAddress: values.MAIL_FROM_ADDRESS,
    redirectTo: values.MAIL_REDIRECT_TO,
    google: clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken, folderId: values.GOOGLE_DRIVE_FOLDER_ID } : undefined,
    outboxDir: path.join(rootDir, 'outbox'),
    publicUrl: (values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).replace(/\/$/, ''),
  }
}
