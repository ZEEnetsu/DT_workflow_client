import { existsSync } from 'node:fs'
import { createFileStorage } from '../shared/storage/index.js'
import { loadConfig } from '../config.js'
import { createDatabase } from '../shared/infrastructure/db/client.js'
import { checkMailAccounts, describeMailCheck } from '../modules/procurement/infrastructure/google-check.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
if (config.appEnv !== 'production') throw new Error('Deployment check expects APP_ENV=production.')
console.log('Production configuration valid; private storage, secure cookies, and HTTPS origin configured.')
if (process.argv.includes('--services')) {
  const database = createDatabase(config.identity.databaseUrl!)
  try {
    const query = {
      text: "select to_regclass('public.users') is not null and to_regclass('public.workflow_state') is not null and to_regclass('public.workflow_mail_dispatches') is not null as ready", query_timeout: 5000,
    }
    const result = await database.pool.query<{ ready: boolean }>(query)
    if (!result.rows[0]?.ready) throw new Error('Apply database migrations before deployment.')
    console.log('Database reachable and required tables present.')
  } finally { await database.pool.end() }
  await createFileStorage(config.storage).check()
  console.log('Cloudinary reachable with server credentials. Verify private upload/download using an authorized part before go-live.')
  if (config.mail.mode === 'google') {
    const mail = await checkMailAccounts(config)
    for (const line of ['PPC sender', ...describeMailCheck(config.mail, mail.ppc), '', 'Purchase sender', ...describeMailCheck(config.purchaseMail, mail.purchase)]) console.log(line)
    if (!mail.ok) throw new Error('Fix both Google sending accounts before deployment.')
  }
}
console.log(`Mail mode: ${config.mail.mode}. No emails were sent by this check.`)
