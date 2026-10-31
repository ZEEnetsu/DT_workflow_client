/**
 * pnpm user:create --login <id> --name "<name>" --role <role>[,<role>] [--email <address>] [--password-stdin]
 * Without --password the account uses DEFAULT_USER_PASSWORD from server/.env.
 */
import { parseArgs } from 'node:util'
import { ROLES } from '../domain/access.js'
import { cliIdentity } from './context.js'
import { readPassword } from '../../../shared/infrastructure/password-input.js'

const { values } = parseArgs({
  options: { login: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, email: { type: 'string' }, password: { type: 'string' }, 'password-stdin': { type: 'boolean' } },
})
if (!values.login || !values.name || !values.role) {
  console.error(`Usage: pnpm user:create --login <id> --name "<name>" --role <role>[,<role>] [--email <address>] [--password-stdin]\nRoles: ${ROLES.join(', ')}`)
  process.exit(1)
}

const { identity, close } = cliIdentity()
try {
  if (values.password && values['password-stdin']) throw new Error('Choose --password or --password-stdin, not both.')
  const password = values['password-stdin'] ? await readPassword(process.stdin) : values.password
  const user = await identity.createUser({ loginId: values.login, displayName: values.name, email: values.email, roles: values.role.split(',').map((role) => role.trim()), password }, { ip: 'cli' }, { cli: true })
  console.log(`Created ${user.loginId} (${user.displayName}) with roles: ${user.roles.join(', ')}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await close()
}
