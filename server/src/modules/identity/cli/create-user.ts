/**
 * pnpm user:create --login <id> --name "<name>" --role <role>[,<role>] [--password <pw>]
 * Without --password the account uses DEFAULT_USER_PASSWORD from server/.env.
 */
import { parseArgs } from 'node:util'
import { ROLES } from '../domain/access.js'
import { cliIdentity } from './context.js'

const { values } = parseArgs({
  options: { login: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, password: { type: 'string' } },
})
if (!values.login || !values.name || !values.role) {
  console.error(`Usage: pnpm user:create --login <id> --name "<name>" --role <role>[,<role>] [--password <pw>]\nRoles: ${ROLES.join(', ')}`)
  process.exit(1)
}

const { identity, close } = cliIdentity()
try {
  const user = await identity.createUser({ loginId: values.login, displayName: values.name, roles: values.role.split(',').map((role) => role.trim()), password: values.password }, { ip: 'cli' })
  console.log(`Created ${user.loginId} (${user.displayName}) with roles: ${user.roles.join(', ')}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await close()
}
