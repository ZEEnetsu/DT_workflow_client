import type { Config } from '../../../config.js'
import type { MailDeps } from '../application/send-mail.js'
import { GmailMailer, GoogleDrive } from './google.js'
import { PreviewDrive, PreviewMailer } from './preview.js'

/** Gmail + Google Drive when configured, otherwise the preview adapters that write to server/outbox. */
export function createMailDeps(mail: Config['mail'], publicUrl: string): MailDeps {
  if (mail.mode === 'google' && mail.google) {
    return { mode: 'google', redirectTo: mail.redirectTo, mailer: new GmailMailer(mail.google, mail.fromName, mail.fromAddress), drive: new GoogleDrive(mail.google) }
  }
  return { mode: mail.mode === 'simulated' ? 'simulated' : 'preview', redirectTo: mail.mode === 'simulated' ? undefined : mail.redirectTo, mailer: new PreviewMailer(mail.outboxDir, mail.fromName, mail.mode === 'simulated' ? 'simulated' : 'preview'), drive: new PreviewDrive(mail.outboxDir, publicUrl) }
}
