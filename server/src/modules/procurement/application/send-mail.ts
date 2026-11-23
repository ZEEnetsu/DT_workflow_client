import { z } from 'zod'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { orderEmail, rfqEmail, type EmailContent, type FileLink } from '../domain/email-templates.js'
import { logoImage, partImage, referencedImages } from '../infrastructure/email-images.js'
import type { DriveStore, InlineImage, Mailer, StoredFile } from './ports.js'

/** A request the caller got wrong (HTTP 400), as opposed to a Google or disk failure. */
export const invalidRequest = (message: string) => new DomainError('invalid', message)

/**
 * What a person sees when a step of sending fails: never a provider's raw reply or a server path. The details
 * go to the server log instead.
 */
export const MAIL_FAILURE = {
  store: 'Could not store the drawing for the email. Try again.',
  share: 'Could not share the drawings with the vendor. Try again.',
  linkShare: 'Could not make the drawing links available to anyone with the link. Check Google Drive sharing settings, then retry.',
  rejected: "The mail service refused this email. Check the vendor's email address, then try again.",
  send: 'The email could not be sent. Try again.',
} as const
/** Logs a mail failure for the server's operators; quiet under the test runner. */
export function logMailFailure(context: string, error: unknown) {
  if (process.env.VITEST) return
  console.error(`Mail: ${context}:`, error instanceof Error ? error.stack ?? error.message : error)
}

const text = z.string().trim().min(1)
const partSchema = z.object({
  machineCode: text,
  partNo: text,
  partName: text,
  assemblyName: text,
  quantity: z.number().int().positive(),
  material: text,
  hardening: z.string().optional(),
  surfaceTreatment: z.string().optional(),
})
const recipientSchema = z.object({ vendorCode: text, name: text, email: z.string().trim().email() })
const fileRefSchema = z.object({ name: text, fileId: z.string().optional() })
const baseSchema = z.object({
  part: partSchema,
  files: z.object({ drawing: fileRefSchema, step: fileRefSchema.optional(), dxf: fileRefSchema.optional() }),
  sender: z.object({ name: text, role: text }),
})
export const rfqSchema = baseSchema.extend({ recipients: z.array(recipientSchema).min(1).max(5) })
export const orderSchema = baseSchema.extend({
  recipient: recipientSchema,
  // Without a price the purchase order lists quantities only.
  order: z.object({ poNumber: text, price: z.string().trim().optional(), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), quantity: z.number().int().positive() }),
})
export type RfqInput = z.infer<typeof rfqSchema>
export type OrderInput = z.infer<typeof orderSchema>
type Recipient = z.infer<typeof recipientSchema>

export interface Uploads {
  drawing?: Buffer
  /** Produced by upload preparation; never read from the request payload. */
  drawingSizes?: { originalBytes: number; storedBytes: number }
  step?: Buffer
  dxf?: Buffer
  /** The part's preview picture, shown in the email when it can be made small enough. */
  preview?: Buffer
}

export interface MailDeps {
  mailer: Mailer
  drive: DriveStore
  mode: 'preview' | 'google' | 'simulated'
  redirectTo?: string
  /** The From address configured in MAIL_FROM_ADDRESS (Gmail still sends as the token's account). */
  fromAddress?: string
  /** Looks up the Google account that actually sends, for the status endpoint. */
  sender?: () => Promise<string | null>
}

/** STD and internal messages need a sender, but never access PPC's drawing store. */
export type PurchaseMailDeps = Omit<MailDeps, 'drive'>

export interface SendResult {
  vendorCode: string
  to: string
  ok: boolean
  sentAt: string
  subject: string
  text: string
  messageId?: string
  /** Drive had to email the vendor an invitation to view the drawings. */
  invited?: boolean
  error?: string
}

export interface SendResponse {
  /** The purchase-order number, for order sends. */
  poNumber?: string
  mode: 'preview' | 'google' | 'simulated'
  redirectedTo?: string
  links: { drawing: StoredFile; step?: StoredFile; dxf?: StoredFile }
  results: SendResult[]
}

export function parsePayload<T>(schema: z.ZodType<T>, raw: unknown): T {
  let value: unknown
  try {
    value = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    throw invalidRequest('The payload field must be JSON.')
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw invalidRequest(issuesText(parsed.error))
  return parsed.data
}

// The PDF drawing is mandatory; CAD files are linked only when the part has them.
export async function storeDrawings(deps: MailDeps, files: RfqInput['files'], uploads: Uploads) {
  if (!files.drawing.fileId && !uploads.drawing) throw invalidRequest('The PDF drawing is required.')
  if (files.step && !files.step.fileId && !uploads.step) throw invalidRequest('The STEP file was named but not sent.')
  if (files.dxf && !files.dxf.fileId && !uploads.dxf) throw invalidRequest('The DXF file was named but not sent.')
  const store = async (name: string, mimeType: string, fileId?: string, buffer?: Buffer) => {
    try {
      return await deps.drive.ensureFile({ name, mimeType, fileId, buffer })
    } catch (error) {
      logMailFailure(`storing ${name}`, error)
      throw new DomainError('upstream', mimeType === 'application/pdf' ? MAIL_FAILURE.store : 'Could not store the CAD file for the email. Try again.')
    }
  }
  const storedDrawing = await store(files.drawing.name, 'application/pdf', files.drawing.fileId, uploads.drawing)
  // An existing provider object may be reused even when the form also supplies bytes. Only a newly stored
  // drawing can truthfully report the uploaded file's sizes; references retain the provider's metadata.
  const drawing = uploads.drawingSizes && (!files.drawing.fileId || storedDrawing.fileId !== files.drawing.fileId)
    ? { ...storedDrawing, ...uploads.drawingSizes }
    : storedDrawing
  const step = files.step ? await store(files.step.name, 'model/step', files.step.fileId, uploads.step) : undefined
  const dxf = files.dxf ? await store(files.dxf.name, 'image/vnd.dxf', files.dxf.fileId, uploads.dxf) : undefined
  const links: FileLink[] = [
    { label: 'Drawing (PDF)', name: files.drawing.name, url: drawing.url },
    ...(files.step && step ? [{ label: '3D model (STEP)', name: files.step.name, url: step.url }] : []),
    ...(files.dxf && dxf ? [{ label: 'CAD drawing (DXF)', name: files.dxf.name, url: dxf.url }] : []),
  ]
  return { stored: { drawing, step, dxf }, links }
}

/** Prepares each drawing link before mail is sent. Redirected tests add only test-inbox access. */
export async function shareDrawings(deps: MailDeps, fileIds: Iterable<string>, to: string): Promise<boolean> {
  let invited = false
  for (const fileId of new Set(fileIds)) {
    if (deps.redirectTo) invited = (await deps.drive.shareWith(fileId, to)).invited || invited
    else await deps.drive.shareByLink(fileId)
  }
  return invited
}

// Shares the drawings before sending; a failure is reported for that vendor only.
async function deliver(deps: MailDeps, recipient: Recipient, fileIds: string[], content: EmailContent, images: InlineImage[]): Promise<SendResult> {
  const to = deps.redirectTo ?? recipient.email
  const subject = deps.redirectTo ? `[TEST for ${recipient.email}] ${content.subject}` : content.subject
  const base = { vendorCode: recipient.vendorCode, to, sentAt: new Date().toISOString(), subject, text: content.text }
  let step: 'share' | 'send' = 'share'
  try {
    const invited = await shareDrawings(deps, fileIds, to)
    step = 'send'
    const { messageId } = await deps.mailer.send({ to, subject, html: content.html, text: content.text, images: referencedImages(content.html, images) })
    return { ...base, ok: true, messageId, invited, sentAt: new Date().toISOString() }
  } catch (error) {
    logMailFailure(`${step === 'share' ? 'sharing drawings with' : 'sending to'} ${recipient.vendorCode}`, error)
    return { ...base, ok: false, error: step === 'share' && !deps.redirectTo ? MAIL_FAILURE.linkShare : MAIL_FAILURE[step] }
  }
}

// The logo, plus the part picture when it can be shown; the template only references what exists.
function inlineImages(uploads: Uploads): { images: InlineImage[]; previewCid?: string } {
  const preview = uploads.preview && partImage('preview', uploads.preview)
  return { images: [logoImage(), ...(preview ? [preview] : [])], previewCid: preview?.cid }
}

// An RFQ carries the PDF drawing only; CAD files go out with the purchase order.
export async function sendRfqEmails(deps: MailDeps, input: RfqInput, uploads: Uploads): Promise<SendResponse> {
  const { stored, links } = await storeDrawings(deps, { drawing: input.files.drawing }, { drawing: uploads.drawing, drawingSizes: uploads.drawingSizes })
  const fileIds = [stored.drawing.fileId]
  const { images, previewCid } = inlineImages(uploads)
  const results: SendResult[] = []
  // One at a time keeps within Gmail's sending rate and gives each vendor its own message.
  for (const recipient of input.recipients) {
    const content = rfqEmail({ part: input.part, vendorName: recipient.name, links, sender: input.sender, previewCid })
    results.push(await deliver(deps, recipient, fileIds, content, images))
  }
  return { mode: deps.mode, redirectedTo: deps.redirectTo, links: stored, results }
}

export async function sendOrderEmail(deps: MailDeps, input: OrderInput, uploads: Uploads): Promise<SendResponse> {
  const { stored, links } = await storeDrawings(deps, input.files, uploads)
  const fileIds = [stored.drawing.fileId, ...(stored.step ? [stored.step.fileId] : []), ...(stored.dxf ? [stored.dxf.fileId] : [])]
  const { images, previewCid } = inlineImages(uploads)
  const content = orderEmail({ part: input.part, vendorName: input.recipient.name, links, sender: input.sender, order: input.order, previewCid })
  return { mode: deps.mode, redirectedTo: deps.redirectTo, links: stored, results: [await deliver(deps, input.recipient, fileIds, content, images)] }
}
