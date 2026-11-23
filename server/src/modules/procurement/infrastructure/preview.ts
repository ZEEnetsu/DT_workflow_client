import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { composeMime, fromHeader, withDataUris } from './compose.js'
import type { DriveStore, FileInput, Mailer, OutgoingMail, StoredFile } from '../application/ports.js'

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
const safeName = (value: string) => path.basename(value).replace(/[^\w.\- ]+/g, '_')

/** Development mailer: writes each message to outbox/ as .eml (openable in any mail app) and .html. */
export class PreviewMailer implements Mailer {
  constructor(private outboxDir: string, private fromName: string, private mode: 'preview' | 'simulated' = 'preview', private fromAddress = 'ppc@preview.local') {}

  async send(mail: OutgoingMail) {
    await mkdir(this.outboxDir, { recursive: true })
    const messageId = `${this.mode}-${randomUUID()}`
    const base = path.join(this.outboxDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${slug(`${mail.to}-${mail.subject}`)}`)
    const mime = await composeMime(mail, fromHeader(this.fromName, this.fromAddress))
    await writeFile(`${base}.eml`, mime)
    await writeFile(`${base}.html`, withDataUris(mail))
    return { messageId }
  }
}

/** Development file store: keeps drawings in outbox/files and links to them through this server. */
export class PreviewDrive implements DriveStore {
  readonly shares: { fileId: string; email: string }[] = []
  readonly linkShares: string[] = []

  constructor(private outboxDir: string, private publicUrl: string) {}

  async ensureFile(file: FileInput): Promise<StoredFile> {
    const name = safeName(file.name)
    if (file.fileId && existsSync(path.join(this.outboxDir, 'files', file.fileId, name))) return this.link(file.fileId, name)
    if (!file.buffer) throw new Error(`${file.name} is not stored yet; send the file itself.`)
    const fileId = `preview-${randomUUID()}`
    await mkdir(path.join(this.outboxDir, 'files', fileId), { recursive: true })
    await writeFile(path.join(this.outboxDir, 'files', fileId, name), file.buffer)
    return this.link(fileId, name)
  }

  async shareWith(fileId: string, email: string) {
    this.shares.push({ fileId, email })
    return { invited: false }
  }

  async shareByLink(fileId: string) {
    if (!this.linkShares.includes(fileId)) this.linkShares.push(fileId)
  }

  private link(fileId: string, name: string): StoredFile {
    return { fileId, url: `${this.publicUrl}/api/preview-files/${fileId}/${encodeURIComponent(name)}` }
  }
}
