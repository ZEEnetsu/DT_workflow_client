/** A picture shown inside the HTML body, referenced there as `cid:<cid>`. */
export interface InlineImage {
  cid: string
  filename: string
  content: Buffer
  contentType: 'image/png' | 'image/jpeg'
}

/** A file attached to the email (a drawing, STEP or DXF), not shown inside the body. */
export interface MailAttachment {
  filename: string
  content: Buffer
  contentType: string
}

export interface OutgoingMail {
  to: string
  subject: string
  html: string
  text: string
  images?: InlineImage[]
  attachments?: MailAttachment[]
  thread?: MailThread
}

/**
 * Keeps a vendor's mail about one RFQ or purchase order together. Every email of the conversation names the same
 * `root` in its References header, so the vendor's mailbox groups them; `gmailThreadId` puts a reply into the
 * thread of the first email in our own mailbox.
 */
export interface MailThread { root: string; reply?: boolean; gmailThreadId?: string }

export interface Mailer {
  /** `threadId` is the provider's conversation id (Gmail), when it reports one. */
  send(mail: OutgoingMail): Promise<{ messageId: string; threadId?: string }>
}

export interface StoredFile {
  fileId: string
  url: string
  /** Server-measured sizes for a newly uploaded PDF; absent on existing file references. */
  originalBytes?: number
  storedBytes?: number
}

export interface FileInput {
  name: string
  mimeType: string
  /** Previously stored file; reused when it still exists. */
  fileId?: string
  buffer?: Buffer
}

export interface DriveStore {
  /** Reuses `fileId` when it still exists, otherwise uploads `buffer`. */
  ensureFile(file: FileInput): Promise<StoredFile>
  /** Gives anyone holding the unlisted link read access, including forwarded recipients. */
  shareByLink(fileId: string): Promise<void>
  /** Grants one email address view access. `invited` is true when Drive had to email an invite. */
  shareWith(fileId: string, email: string): Promise<{ invited: boolean }>
}
