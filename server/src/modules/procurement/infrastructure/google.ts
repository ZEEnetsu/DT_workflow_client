import { Readable } from 'node:stream'
import { auth as driveAuth, drive } from '@googleapis/drive'
import { auth as gmailAuth, gmail } from '@googleapis/gmail'
import { composeMime, fromHeader } from './compose.js'
import type { DriveStore, FileInput, Mailer, OutgoingMail, StoredFile } from '../application/ports.js'

export interface GoogleCredentials {
  clientId: string
  clientSecret: string
  refreshToken: string
  folderId?: string
}

/** Least privilege: send mail, and see only the Drive files this app created. */
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/drive.file']

const statusOf = (error: unknown) => (error as { code?: number; status?: number })?.code ?? (error as { status?: number })?.status

/** Sends through the Gmail API as the signed-in Google account. */
export class GmailMailer implements Mailer {
  private api

  constructor(credentials: GoogleCredentials, private fromName: string, private fromAddress?: string) {
    const client = new gmailAuth.OAuth2(credentials.clientId, credentials.clientSecret)
    client.setCredentials({ refresh_token: credentials.refreshToken })
    this.api = gmail({ version: 'v1', auth: client })
  }

  async send(mail: OutgoingMail) {
    const raw = (await composeMime(mail, fromHeader(this.fromName, this.fromAddress))).toString('base64url')
    const response = await this.api.users.messages.send({ userId: 'me', requestBody: { raw } })
    return { messageId: response.data.id ?? '' }
  }
}

/** Stores drawings in Google Drive and shares each one with the vendors it is emailed to. */
export class GoogleDrive implements DriveStore {
  private api

  constructor(private credentials: GoogleCredentials) {
    const client = new driveAuth.OAuth2(credentials.clientId, credentials.clientSecret)
    client.setCredentials({ refresh_token: credentials.refreshToken })
    this.api = drive({ version: 'v3', auth: client })
  }

  async ensureFile(file: FileInput): Promise<StoredFile> {
    if (file.fileId && !/^(preview|simulated)-/.test(file.fileId)) {
      try {
        const existing = await this.api.files.get({ fileId: file.fileId, fields: 'id,webViewLink,trashed' })
        if (existing.data.id && existing.data.webViewLink && !existing.data.trashed) return { fileId: existing.data.id, url: existing.data.webViewLink }
      } catch (error) {
        if (statusOf(error) !== 404) throw error
      }
    }
    if (!file.buffer) throw new Error(`${file.name} is not in Google Drive yet; send the file itself.`)
    const created = await this.api.files.create({
      requestBody: { name: file.name, parents: this.credentials.folderId ? [this.credentials.folderId] : undefined },
      media: { mimeType: file.mimeType, body: Readable.from(file.buffer) },
      fields: 'id,webViewLink',
    })
    if (!created.data.id || !created.data.webViewLink) throw new Error(`Google Drive did not return a link for ${file.name}.`)
    return { fileId: created.data.id, url: created.data.webViewLink }
  }

  async shareWith(fileId: string, email: string) {
    const permission = { type: 'user', role: 'reader', emailAddress: email }
    try {
      await this.api.permissions.create({ fileId, requestBody: permission, sendNotificationEmail: false })
      return { invited: false }
    } catch (error) {
      // Addresses without a Google account can only be shared with through a Drive invitation email.
      if (statusOf(error) !== 400) throw error
      await this.api.permissions.create({
        fileId,
        requestBody: permission,
        sendNotificationEmail: true,
        emailMessage: 'Denso Tech has shared a drawing with you for a quotation or purchase order.',
      })
      return { invited: true }
    }
  }
}
