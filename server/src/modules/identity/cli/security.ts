/**
 * Server-side security commands: the only way to approve the first Developer device and to recover when every
 * Developer device or password is lost.
 *
 *   pnpm security device:list
 *   pnpm security device:approve --code K7P-4QX --login zee.dev[,other] [--name "Zee laptop"]
 *   pnpm security mode --set off|watch|enforce
 *   pnpm security password --login zee.dev --password-stdin     (reset; the next sign-in must choose a new one)
 *   pnpm security status --login zee.dev --set active|disabled
 *   pnpm security rules --login zee.dev --clear                    (any network, any time again)
 *
 * In production: docker compose exec api node dist/modules/identity/cli/security.js <command> ...
 */
import { parseArgs } from 'node:util'
import { formatRequestCode, normalizeRequestCode } from '../../../shared/domain/device-proof.js'
import { readPassword } from '../../../shared/infrastructure/password-input.js'
import { SECURITY_MODES, type SecurityMode } from '../domain/security-settings.js'
import { normalizeLoginId } from '../domain/user.js'
import { cliIdentity } from './context.js'

const USAGE = `Usage:
  security device:list
  security device:approve --code <code> --login <id>[,<id>] [--name "<device name>"]
  security mode --set ${SECURITY_MODES.join('|')}
  security password --login <id> --password-stdin
  security status --login <id> --set active|disabled
  security rules --login <id> --clear`

const [command, ...rest] = process.argv.slice(2)
const { values } = parseArgs({
  args: rest,
  options: { code: { type: 'string' }, login: { type: 'string' }, name: { type: 'string' }, set: { type: 'string' }, 'password-stdin': { type: 'boolean' }, clear: { type: 'boolean' } },
})
const fail = (message: string) => {
  console.error(message)
  process.exit(1)
}
if (!command) fail(USAGE)

const { identity, close } = cliIdentity()
const userOf = async (loginId: string | undefined) => {
  if (!loginId) throw new Error(`--login is required.\n${USAGE}`)
  const user = (await identity.listUsers()).find((item) => item.loginId === normalizeLoginId(loginId))
  if (!user) throw new Error(`No account "${loginId}".`)
  return user
}
try {
  if (command === 'device:list') {
    const devices = await identity.developer.overview({ userId: '', loginId: 'cli', displayName: 'CLI', roles: [], permissions: [], sessionId: '' })
    const logins = new Map(devices.accounts.map((account) => [account.id, account.loginId]))
    console.log(`Mode: ${devices.mode}`)
    for (const device of devices.devices) {
      const accounts = device.accountIds.map((id) => logins.get(id) ?? id).join(', ') || '—'
      console.log(`${device.status.padEnd(9)} ${(device.requestCode ?? '').padEnd(8)} ${(device.name ?? device.requesterName ?? 'unnamed').padEnd(28)} ${device.summary.padEnd(28)} ${(device.lastIp ?? '').padEnd(16)} accounts: ${accounts}`)
    }
    if (!devices.devices.length) console.log('No devices yet.')
  } else if (command === 'device:approve') {
    if (!values.code || !values.login) throw new Error(`--code and --login are required.\n${USAGE}`)
    const code = normalizeRequestCode(values.code)
    const result = await identity.developer.approveFromServer(code, values.login.split(',').map((login) => normalizeLoginId(login)), values.name)
    console.log(`Approved ${formatRequestCode(code)} as "${result.name}" for ${result.accounts.join(', ')}.`)
  } else if (command === 'mode') {
    if (!SECURITY_MODES.includes(values.set as SecurityMode)) throw new Error(`--set must be ${SECURITY_MODES.join(', ')}.`)
    const settings = await identity.developer.setModeFromServer(values.set as SecurityMode)
    console.log(`Device lock mode is now ${settings.mode}.`)
  } else if (command === 'password') {
    if (!values['password-stdin']) throw new Error('Pass the new password on standard input with --password-stdin.')
    const user = await userOf(values.login)
    await identity.resetPassword(user.id, await readPassword(process.stdin), { ip: 'cli' }, { cli: true })
    console.log(`Password reset for ${user.loginId}; the account is unlocked and must choose a new password at its next sign-in.`)
  } else if (command === 'status') {
    if (values.set !== 'active' && values.set !== 'disabled') throw new Error('--set must be active or disabled.')
    const user = await userOf(values.login)
    await identity.setStatus(user.id, values.set, { ip: 'cli' }, { cli: true })
    console.log(`${user.loginId} is now ${values.set}.`)
  } else if (command === 'rules') {
    if (!values.clear) throw new Error('Pass --clear to remove the account\'s network and hours rules.')
    const user = await userOf(values.login)
    await identity.developer.clearRulesFromServer(user.loginId)
    console.log(`${user.loginId} may sign in from any network at any time again.`)
  } else {
    throw new Error(`Unknown command "${command}".\n${USAGE}`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await close()
}
