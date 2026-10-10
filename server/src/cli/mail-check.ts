/**
 * pnpm mail:check (or node dist/cli/mail-check.js)
 * Confirms the Gmail/Drive token works and shows which account sends and where mail goes. Sends nothing.
 */
import { existsSync } from 'node:fs'
import { loadConfig } from '../config.js'
import { checkGoogleMail, describeMailCheck } from '../modules/procurement/infrastructure/google-check.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
const result = await checkGoogleMail(config.mail)
for (const line of describeMailCheck(config.mail, result)) console.log(line)
if (!result.ok) process.exitCode = 1
