import { auth as driveAuth, drive } from '@googleapis/drive'
import type { Config } from '../../../config.js'
import { GOOGLE_SCOPES, type GoogleCredentials } from './google.js'

/** What the check needs from Google; tests replace it with a fake. Nothing here sends email. */
export interface GoogleProbe {
  accessToken(): Promise<string>
  scopes(accessToken: string): Promise<string[]>
  /** The Google account the refresh token belongs to, which is the account Gmail sends as. */
  account(): Promise<string | undefined>
  folderExists(folderId: string): Promise<boolean>
}

export function googleProbe(credentials: GoogleCredentials): GoogleProbe {
  const client = new driveAuth.OAuth2(credentials.clientId, credentials.clientSecret)
  client.setCredentials({ refresh_token: credentials.refreshToken })
  const api = drive({ version: 'v3', auth: client })
  return {
    accessToken: async () => {
      const { token } = await client.getAccessToken()
      if (!token) throw new Error('Google returned no access token.')
      return token
    },
    scopes: async (accessToken) => (await client.getTokenInfo(accessToken)).scopes,
    account: async () => (await api.about.get({ fields: 'user(emailAddress)' })).data.user?.emailAddress ?? undefined,
    folderExists: async (folderId) => {
      try { await api.files.get({ fileId: folderId, fields: 'id' }); return true } catch (error) {
        const status = (error as { code?: number; status?: number }).code ?? (error as { status?: number }).status
        if (status === 404) return false
        throw error
      }
    },
  }
}

export interface MailCheck { ok: boolean; account?: string; problems: string[]; warnings: string[] }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Verifies the Gmail/Drive credentials and reports who actually sends and where mail goes. */
type MailSettings = Pick<Config['mail'], 'mode' | 'fromAddress' | 'redirectTo' | 'google'>
type CheckLabels = { tokenKey?: string; addressKey?: string; authCommand?: string }

export async function checkGoogleMail(mail: MailSettings, probe = mail.google && googleProbe(mail.google), labels: CheckLabels = {}): Promise<MailCheck> {
  const problems: string[] = []
  const warnings: string[] = []
  const tokenKey = labels.tokenKey ?? 'GOOGLE_REFRESH_TOKEN'
  const addressKey = labels.addressKey ?? 'MAIL_FROM_ADDRESS'
  const authCommand = labels.authCommand ?? 'pnpm google:auth'
  if (mail.mode !== 'google') return { ok: true, problems, warnings: [`Mail mode is ${mail.mode}: nothing is delivered to vendors.`] }
  if (!probe) return { ok: false, problems: [`MAIL_MODE=google needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ${tokenKey}.`], warnings }
  let token: string
  try { token = await probe.accessToken() } catch (error) {
    const reason = message(error)
    problems.push(/invalid_grant/i.test(reason)
      ? `The refresh token was revoked or has expired (invalid_grant). Run ${authCommand} as the sending account and update ${tokenKey}.`
      : `Google sign-in failed: ${reason}`)
    return { ok: false, problems, warnings }
  }
  try {
    const granted = await probe.scopes(token)
    const missing = GOOGLE_SCOPES.filter((scope) => !granted.includes(scope))
    if (missing.length) problems.push(`The token is missing permission for ${missing.join(' and ')}. Run ${authCommand} again and allow every requested permission.`)
  } catch (error) { warnings.push(`Could not read the token's permissions: ${message(error)}`) }
  let account: string | undefined
  try { account = await probe.account() } catch (error) { warnings.push(`Could not read the sending account: ${message(error)}`) }
  if (account && mail.fromAddress && account.toLowerCase() !== mail.fromAddress.toLowerCase()) {
    warnings.push(`${addressKey} is ${mail.fromAddress}, but the token belongs to ${account}, so Gmail sends as ${account}. Run ${authCommand} signed in as ${mail.fromAddress}.`)
  }
  if (mail.google?.folderId) {
    try {
      if (!await probe.folderExists(mail.google.folderId)) problems.push('GOOGLE_DRIVE_FOLDER_ID is not visible to this app. The app can only use folders it created; leave it blank to upload to My Drive.')
    } catch (error) { warnings.push(`Could not check the Drive folder: ${message(error)}`) }
  }
  if (mail.redirectTo) warnings.push(`Test mode: every email and drawing share goes to ${mail.redirectTo} instead of the vendor. Clear MAIL_REDIRECT_TO to email vendors.`)
  return { ok: !problems.length, account, problems, warnings }
}

/** Human-readable lines for the CLI checks. */
export function describeMailCheck(mail: MailSettings, result: MailCheck): string[] {
  return [
    `Mail mode: ${mail.mode}`,
    ...(mail.mode === 'google' ? [`Sending as: ${result.account ?? 'unknown'}`, `Test redirect: ${mail.redirectTo ? `ON → every email goes to ${mail.redirectTo}` : 'off (emails go to each vendor)'}`] : []),
    ...result.problems.map((problem) => `✗ ${problem}`),
    ...result.warnings.map((warning) => `! ${warning}`),
    result.ok ? 'Mail check passed. No email was sent.' : 'Mail check failed. No email was sent.',
  ]
}

/** Both sending accounts must be identifiable, distinct, and match any configured From address. */
export async function checkMailAccounts(config: Pick<Config, 'mail' | 'purchaseMail'>, probes: { ppc?: GoogleProbe; purchase?: GoogleProbe } = {}) {
  const purchaseLabels = { tokenKey: 'PURCHASE_GOOGLE_REFRESH_TOKEN', addressKey: 'PURCHASE_MAIL_FROM_ADDRESS', authCommand: 'pnpm google:auth --purchase' }
  const [ppc, purchase] = await Promise.all([
    checkGoogleMail(config.mail, probes.ppc ?? (config.mail.google && googleProbe(config.mail.google))),
    checkGoogleMail(config.purchaseMail, probes.purchase ?? (config.purchaseMail.google && googleProbe(config.purchaseMail.google)), purchaseLabels),
  ])
  if (config.mail.mode === 'google') {
    for (const [label, settings, result] of [['PPC', config.mail, ppc], ['Purchase', config.purchaseMail, purchase]] as const) {
      if (!result.account) result.problems.push(`${label} sending account could not be confirmed.`)
      else if (settings.fromAddress && result.account.toLowerCase() !== settings.fromAddress.toLowerCase()) result.problems.push(`${label} token sends as ${result.account}, not ${settings.fromAddress}.`)
      result.ok = !result.problems.length
    }
    if (ppc.account && purchase.account && ppc.account.toLowerCase() === purchase.account.toLowerCase()) {
      const problem = `PPC and Purchase tokens both send as ${ppc.account}. Authorize a separate Purchase account.`
      ppc.problems.push(problem); purchase.problems.push(problem)
      ppc.ok = false; purchase.ok = false
    }
  }
  return { ppc, purchase, ok: ppc.ok && purchase.ok }
}

/** The sending account for the status endpoint, looked up once an hour (five minutes after a failure). */
export function senderLookup(credentials: GoogleCredentials, probe = googleProbe(credentials)) {
  let cached: { value: string | null; until: number } | undefined
  return async (): Promise<string | null> => {
    if (cached && cached.until > Date.now()) return cached.value
    try {
      const value = await probe.account() ?? null
      cached = { value, until: Date.now() + 60 * 60_000 }
    } catch {
      cached = { value: null, until: Date.now() + 5 * 60_000 }
    }
    return cached.value
  }
}
