import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import type { OutgoingMail } from '../application/ports.js'

/**
 * Builds a complete MIME message (HTML with a plain-text alternative, inline pictures and attached files).
 * Without `from`, Gmail fills in the signed-in account's address.
 */
export function composeMime(mail: OutgoingMail, from?: string): Promise<Buffer> {
  const attachments = [
    ...(mail.images ?? []).map((image) => ({ ...image, contentDisposition: 'inline' as const })),
    ...(mail.attachments ?? []).map((file) => ({ ...file, contentDisposition: 'attachment' as const })),
  ]
  return new MailComposer({ from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text, attachments, ...(mail.thread ? { references: mail.thread.root, ...(mail.thread.reply ? { inReplyTo: mail.thread.root } : {}) } : {}) }).compile().build()
}

export const fromHeader = (name: string, address?: string) => address ? `"${name.replace(/"/g, '')}" <${address}>` : undefined

/** Replaces `cid:` references with data URIs so a saved HTML copy shows its pictures in a browser. */
export const withDataUris = (mail: OutgoingMail) => (mail.images ?? []).reduce(
  (html, image) => html.replaceAll(`cid:${image.cid}`, `data:${image.contentType};base64,${image.content.toString('base64')}`),
  mail.html,
)
