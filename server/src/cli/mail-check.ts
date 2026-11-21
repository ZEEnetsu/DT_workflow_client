/**
 * pnpm mail:check (or node dist/cli/mail-check.js)
 * Confirms both Google tokens work and shows which account sends each route. Sends nothing.
 */
import { existsSync } from 'node:fs'
import { loadConfig } from '../config.js'
import { checkMailAccounts, describeMailCheck } from '../modules/procurement/infrastructure/google-check.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
const result = await checkMailAccounts(config)
for (const line of ['PPC sender', ...describeMailCheck(config.mail, result.ppc), '', 'Purchase sender', ...describeMailCheck(config.purchaseMail, result.purchase)]) console.log(line)
if (!result.ok) process.exitCode = 1
