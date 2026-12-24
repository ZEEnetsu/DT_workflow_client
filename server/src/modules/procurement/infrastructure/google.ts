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
    const mime = await composeMime(mail, fromHeader(this.fromName, this.fromAddress))
    const threadId = mail.thread?.gmailThreadId
    // The message goes as an upload, not as a raw field (capped near 5 MB), so drawings up to Gmail's 25 MB fit.
    const send = (requestBody: { threadId?: string }) => this.api.users.messages.send({ userId: 'me', requestBody, media: { mimeType: 'message/rfc822', body: Readable.from(mime) } })
    // A thread that was deleted, or belongs to another account, refuses the message: it then goes out on its own.
    const response = threadId
      ? await send({ threadId }).catch((error: unknown) => { if ([400, 404].includes(Number(statusOf(error)))) return send({}); throw error })
      : await send({})
    return { messageId: response.data.id ?? '', ...(response.data.threadId ? { threadId: response.data.threadId } : {}) }
  }
}

/** Stores drawings in Google Drive and prepares access before vendor mail is sent. */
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

  async shareByLink(fileId: string): Promise<void> {
    const findAnyone = async () => {
      let pageToken: string | undefined
      do {
        const response = await this.api.permissions.list({
          fileId,
          fields: 'nextPageToken,permissions(id,type,role,allowFileDiscovery)',
          pageSize: 100,
          pageToken,
          supportsAllDrives: true,
        })
        const permission = response.data.permissions?.find((item) => item.type === 'anyone')
        if (permission) return permission
        pageToken = response.data.nextPageToken ?? undefined
      } while (pageToken)
      return undefined
    }
    const ensureReader = async (permission: NonNullable<Awaited<ReturnType<typeof findAnyone>>>) => {
      if (permission.role === 'reader' && permission.allowFileDiscovery === false) return
      if (!permission.id) throw new Error(`Google Drive did not identify the link permission for ${fileId}.`)
      await this.api.permissions.update({
        fileId,
        permissionId: permission.id,
        requestBody: { role: 'reader', allowFileDiscovery: false },
        supportsAllDrives: true,
      })
    }
    const existing = await findAnyone()
    if (existing) return ensureReader(existing)
    try {
      await this.api.permissions.create({
        fileId,
        requestBody: { type: 'anyone', role: 'reader', allowFileDiscovery: false },
        supportsAllDrives: true,
      })
    } catch (error) {
      if (statusOf(error) !== 409 && statusOf(error) !== 400) throw error
      const concurrent = await findAnyone()
      if (!concurrent) throw error
      await ensureReader(concurrent)
    }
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
