import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import type { OutgoingMail } from '../application/ports.js'

/**
 * Builds a complete MIME message (HTML with a plain-text alternative).
 * Without `from`, Gmail fills in the signed-in account's address.
 */
export function composeMime(mail: OutgoingMail, from?: string): Promise<Buffer> {
  return new MailComposer({ from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text }).compile().build()
}

export const fromHeader = (name: string, address?: string) => address ? `"${name.replace(/"/g, '')}" <${address}>` : undefined
