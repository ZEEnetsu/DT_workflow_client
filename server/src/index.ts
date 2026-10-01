import { existsSync } from 'node:fs'
import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { GmailMailer, GoogleDrive } from './mail/google.js'
import { PreviewDrive, PreviewMailer } from './mail/preview.js'
import type { MailDeps } from './mail/service.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()

const deps: MailDeps = config.mode === 'google' && config.google
  ? { mode: 'google', redirectTo: config.redirectTo, mailer: new GmailMailer(config.google, config.fromName, config.fromAddress), drive: new GoogleDrive(config.google) }
  : { mode: 'preview', redirectTo: config.redirectTo, mailer: new PreviewMailer(config.outboxDir, config.fromName), drive: new PreviewDrive(config.outboxDir, config.publicUrl) }

createApp(deps, config).listen(config.port, '127.0.0.1', () => {
  console.log(`Mail server on http://127.0.0.1:${config.port} · mode: ${config.mode}${config.redirectTo ? ` · test redirect to ${config.redirectTo}` : ''}`)
  if (config.mode === 'preview') console.log(`Preview emails are written to ${config.outboxDir}; nothing is delivered.`)
})
