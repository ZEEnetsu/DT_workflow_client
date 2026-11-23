/** A picture shown inside the HTML body, referenced there as `cid:<cid>`. */
export interface InlineImage {
  cid: string
  filename: string
  content: Buffer
  contentType: 'image/png' | 'image/jpeg'
}

export interface OutgoingMail {
  to: string
  subject: string
  html: string
  text: string
  images?: InlineImage[]
}

export interface Mailer {
  send(mail: OutgoingMail): Promise<{ messageId: string }>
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
