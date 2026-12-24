import { DomainError } from '../../../shared/domain/errors.js'
import type { MailAttachment } from './ports.js'

export type AttachedKind = 'PDF' | 'STEP' | 'DXF'

/** One stored file of a part, to go out attached to its RFQ or purchase order. */
export interface PartFile { id: string; partNo: string; kind: AttachedKind; name: string }
/** A file placed in one email of the thread, under the name the vendor sees. */
export interface PlannedFile { id: string; partNo: string; kind: AttachedKind; filename: string; bytes: number }
/** One email of the thread and the files it carries; the first is the document itself. */
export interface AttachmentEmail { files: PlannedFile[]; messageId?: string; sentAt?: string; error?: string }

const MB = 1024 * 1024
/**
 * Raw bytes of attached files per email. Base64 grows them by a third (17 MB → about 23 MB), which leaves room for
 * the body and pictures under Gmail's 25 MB message limit.
 */
export const EMAIL_FILE_BUDGET_BYTES = 17 * MB

const KIND_ORDER: Record<AttachedKind, number> = { PDF: 0, STEP: 1, DXF: 2 }
const KIND_WORD: Record<AttachedKind, string> = { PDF: 'PDF drawing', STEP: 'STEP file', DXF: 'DXF file' }
const megabytes = (bytes: number) => `${Math.ceil(bytes / MB)} MB`
const safe = (name: string) => name.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim() || 'file'

export const CONTENT_TYPES: Record<AttachedKind, string> = { PDF: 'application/pdf', STEP: 'model/step', DXF: 'image/vnd.dxf' }

/**
 * The vendor sees each file under its part number, so a folder of attachments sorts by part; a name that already
 * starts with the part number keeps it. Two files that end up with the same name are told apart by a counter.
 */
export function attachmentNames(files: readonly PartFile[]): Map<string, string> {
  const names = new Map<string, string>()
  const used = new Set<string>()
  for (const file of files) {
    if (names.has(file.id)) continue
    const base = safe(file.name)
    let name = base.toLowerCase().startsWith(file.partNo.toLowerCase()) ? base : `${file.partNo} ${base}`
    const dot = name.lastIndexOf('.')
    for (let count = 2; used.has(name.toLowerCase()); count++) name = dot > 0 ? `${name.slice(0, dot).replace(/ \(\d+\)$/, '')} (${count})${name.slice(dot)}` : `${name.replace(/ \(\d+\)$/, '')} (${count})`
    used.add(name.toLowerCase())
    names.set(file.id, name)
  }
  return names
}

/**
 * Places the files in as few emails as their sizes allow, in part-number order (PDF, STEP, DXF per part). A file
 * used by two lines is attached once. `firstBudget` is what the first email has left after its pictures. A single
 * file larger than one email can carry stops the send, naming the file.
 */
export function packAttachments(files: readonly PartFile[], sizes: ReadonlyMap<string, number>, { budget = EMAIL_FILE_BUDGET_BYTES, firstBudget = budget }: { budget?: number; firstBudget?: number } = {}): AttachmentEmail[] {
  const unique = [...new Map(files.map((file) => [file.id, file])).values()]
    .sort((a, b) => a.partNo.localeCompare(b.partNo) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  const names = attachmentNames(unique)
  const emails: AttachmentEmail[] = [{ files: [] }]
  let room = firstBudget
  for (const file of unique) {
    const bytes = sizes.get(file.id) ?? 0
    if (bytes > budget) throw new DomainError('invalid', `${KIND_WORD[file.kind]} of ${file.partNo} is ${megabytes(bytes)}; an email carries at most ${megabytes(budget)} per file. Ask the Designer for a smaller file.`)
    // A file that does not fit starts the next email; a fresh email always has room for one file.
    if (bytes > room) {
      emails.push({ files: [] })
      room = budget
    }
    emails.at(-1)!.files.push({ id: file.id, partNo: file.partNo, kind: file.kind, filename: names.get(file.id)!, bytes })
    room -= bytes
  }
  return emails
}

/** The files of one email, read back from storage at send time. */
export async function loadAttachments(email: AttachmentEmail, read: (id: string) => Promise<Buffer>): Promise<MailAttachment[]> {
  const loaded: MailAttachment[] = []
  for (const file of email.files) loaded.push({ filename: file.filename, content: await read(file.id), contentType: CONTENT_TYPES[file.kind] })
  return loaded
}
