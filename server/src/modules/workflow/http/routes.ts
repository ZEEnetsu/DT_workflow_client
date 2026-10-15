import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import type pg from 'pg'
import * as XLSX from 'xlsx'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { MAX_DRAWING_BYTES, readAttachment } from '../../../shared/http/attachment-upload.js'
import { storageExtension } from '../../../shared/storage/ports.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { HEADERS, MAX_PICTURE_BYTES, MAX_WORKBOOK_BYTES, PREVIEW_HEADER, parseWorkbook, type Kind } from '../application/import-workbook.js'
import { sampleWorkbook } from '../application/sample-workbooks.js'
import { readState, saveParts, validatePart, withLockedState, type AttachmentRecord, type PartRecord } from '../application/state.js'
import { imageType } from '../application/workbook-pictures.js'
import { getPrivate, putPrivate } from '../infrastructure/private-files.js'
import type { PdfPages } from '../infrastructure/pdf-pages.js'
import { partCorrections } from '../application/reason-policy.js'
import { addPart, assembliesOf } from '../application/add-part.js'
import { pieceLedger } from '../application/quality.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'

const kindOf = (value: unknown): Kind => value === 'MFG' || value === 'STD' ? value : (() => { throw new DomainError('invalid', 'Choose MFG or STD.') })()
const machineOf = (value: unknown) => typeof value === 'string' && /^\d{4}$/.test(value) ? value : (() => { throw new DomainError('invalid', 'Machine code must contain four digits.') })()
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const legacyAttachment = z.object({ id: z.string().max(120), name: z.string().max(255), type: z.enum(['PDF', 'STEP', 'IMAGE']), attachedAt: z.string().max(40), driveFileId: z.string().max(255).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional() })
const legacyPart = z.object({
  id: z.string().min(1).max(120), machineCode: z.string().regex(/^\d{4}$/), kind: z.enum(['MFG', 'STD']),
  partNo: z.string().max(40), partName: z.string().max(250), assemblyName: z.string().max(250),
  priority: z.enum(['Urgent', 'High', 'Normal']), quantity: z.number().int().positive().max(1_000_000),
  material: z.string().max(250), hardening: z.string().max(250), surfaceTreatment: z.string().max(250), drawnBy: z.string().max(250),
  drawing: legacyAttachment.optional(), step: legacyAttachment.optional(), preview: legacyAttachment.optional(), ppc: z.record(z.string(), z.unknown()), revision: z.number().int().nonnegative().optional(),
})
const legacyPayload = z.object({
  parts: z.array(legacyPart).min(1).max(500),
  machines: z.array(z.object({ code: z.string().regex(/^\d{4}$/), name: z.string().min(1).max(120), status: z.enum(['Active', 'Completed']) })).max(500),
  vendors: z.array(z.object({ code: z.string().max(40), name: z.string().max(160), email: z.email(), phone: z.string().max(80), gstNumber: z.string().max(40), city: z.string().max(120), address: z.string().max(500) })).max(500),
  audit: z.array(z.object({ id: z.string().max(120), batchId: z.string().max(120).optional(), partId: z.string().max(120), actor: z.string().max(120), role: z.enum(['Designer', 'PPC', 'System']), at: z.string().max(40), reason: z.string().max(1000), changes: z.array(z.object({ field: z.string().max(120), before: z.string().max(2000), after: z.string().max(2000), note: z.string().max(1000).optional() })).max(50) })).max(5000),
})
const MAX_ATTACHMENT_BYTES = MAX_DRAWING_BYTES
const attachmentRules = {
  PDF: { field: 'drawing', pattern: /\.pdf$/i, limit: MAX_ATTACHMENT_BYTES },
  STEP: { field: 'step', pattern: /\.(step|stp)$/i, limit: MAX_ATTACHMENT_BYTES },
  IMAGE: { field: 'preview', pattern: /\.(png|jpe?g)$/i, limit: MAX_PICTURE_BYTES },
} as const
const fileOf = (part: PartRecord, id: string) => [part.drawing, part.step, part.preview].find((file) => file?.id === id)
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
/** History shows file names for file fields rather than stored attachment records. */
const historyValue = (field: string, value: unknown) => ['drawing', 'step', 'preview'].includes(field) ? (value as AttachmentRecord | undefined)?.name ?? null : value
const batchSavePayload = z.object({ sheet: z.enum(['Designer', 'PPC', 'Quotation']), parts: z.array(legacyPart).min(1).max(500), reason: z.string().trim().max(1000).default('') })
/** PPC sees inspection progress with its server-computed piece ledger; the Designer never sees quality data. */
const withLedger = (part: PartRecord) => part.quality ? { ...part, quality: { ...part.quality, ledger: pieceLedger(part) } } : part
const withoutQuality = ({ quality: _quality, ...part }: PartRecord) => part

export const workflowRoutes: FastifyPluginAsync<{ pool: pg.Pool; pdfPages: PdfPages }> = async (app, { pool, pdfPages }) => {
  app.get('/workspace', { preHandler: requirePermission('parts:read') }, async (request) => {
    const { state: stored } = await readState(pool)
    const machines = stored.machines.filter((machine) => machine.status !== 'Draft').map(({ code, name, status }) => ({ code, name, status }))
    const published = new Set(machines.map((machine) => machine.code))
    const state = { ...stored, machinists: stored.machinists ?? [], machines, selectedMachineCode: published.has(stored.selectedMachineCode) ? stored.selectedMachineCode : machines[0]?.code ?? '', parts: stored.parts.filter((part) => published.has(part.machineCode)) }
    const auth = requireAuth(request)
    if (auth.permissions.includes('parts.design:write')) {
      if (auth.permissions.includes('parts.planning:write')) return state
      return { ...state, parts: state.parts.map((part) => ({ ...withoutQuality(part), ppc: { route: 'Unassigned' } })), vendors: [], machinists: [], emails: [], audit: state.audit.filter((event) => event.role === 'Designer' || (event.role === 'Director' && !!event.partId)) }
    }
    const parts = state.parts.filter((part) => part.kind === 'MFG' && part.drawing).map(withLedger)
    const ids = new Set(parts.map((part) => part.id))
    // PPC works only on drawing-ready parts but still sees how many per machine wait for a Designer PDF.
    const awaitingDrawings: Record<string, number> = {}
    for (const part of state.parts) if (part.kind === 'MFG' && !part.drawing) awaitingDrawings[part.machineCode] = (awaitingDrawings[part.machineCode] ?? 0) + 1
    return { ...state, parts, awaitingDrawings, audit: state.audit.filter((event) => ids.has(String(event.partId))), emails: state.emails.filter((event) => {
      const partIds = Array.isArray(event.partIds) ? event.partIds.map(String) : [String(event.partId)]
      return partIds.every((id) => ids.has(id))
    }) }
  })

  app.get('/machines/:code/assemblies', { preHandler: requirePermission('parts:create') }, async (request) => {
    const machineCode = machineOf((request.params as { code: string }).code)
    const { state } = await readState(pool)
    if (!state.machines.some((machine) => machine.code === machineCode && machine.status !== 'Draft')) throw new DomainError('not_found', 'Publish the project before adding parts.')
    return assembliesOf(state, machineCode)
  })

  app.post('/machines/:code/parts', { preHandler: requirePermission('parts:create') }, async (request) =>
    addPart(pool, requireAuth(request), machineOf((request.params as { code: string }).code), request.body))

  app.post('/parts/batch', async (request) => {
    const auth = requireAuth(request)
    const parsed = batchSavePayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', `Invalid sheet save: ${parsed.error.issues[0]?.message ?? 'unknown issue'}`)
    const saved = await saveParts(pool, auth, { sheet: parsed.data.sheet, parts: parsed.data.parts as PartRecord[], reason: parsed.data.reason })
    const view = parsed.data.sheet === 'Designer' ? withoutQuality : withLedger
    return { ...saved, parts: saved.parts.map((part) => part && view(part)) }
  })

  app.post('/parts/:id/attachments', { preHandler: requirePermission('drawings:upload') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const type = request.query && (request.query as { type?: string }).type
    if (type !== 'PDF' && type !== 'STEP' && type !== 'IMAGE') throw new DomainError('invalid', 'Choose PDF, STEP or IMAGE.')
    const rule = attachmentRules[type]
    const reason = text((request.query as { reason?: string }).reason)
    if (reason.length > 1000) throw new DomainError('invalid', 'Reason must be at most 1000 characters.')
    const revision = Number((request.query as { revision?: string }).revision)
    if (!Number.isInteger(revision) || revision < 0) throw new DomainError('invalid', 'A current part revision is required.')
    const upload = await request.file({ limits: { fileSize: rule.limit, files: 1 } })
    if (!upload) throw new DomainError('invalid', 'Choose a file.')
    const filename = upload.filename
    if (!filename || /[\\/:\0]/.test(filename) || !rule.pattern.test(filename)) throw new DomainError('invalid', `Invalid ${type} filename.`)
    const buffer = await readAttachment(upload, rule.limit)
    if (type === 'PDF' && !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new DomainError('invalid', 'The file is not a PDF.')
    if (type === 'STEP' && !buffer.subarray(0, 2048).toString('utf8').includes('ISO-10303-21')) throw new DomainError('invalid', 'The file is not a STEP model.')
    if (type === 'IMAGE' && !imageType(buffer)) throw new DomainError('invalid', 'The file is not a PNG or JPEG picture.')
    return withLockedState(pool, async (state, _, client) => {
      const index = state.parts.findIndex((part) => part.id === id)
      if (index < 0) throw new DomainError('not_found', 'Part not found.')
      const before = state.parts[index]
      if (type !== 'IMAGE' && before.kind !== 'MFG') throw new DomainError('invalid', 'Only MFG parts accept drawings.')
      if ((before.revision ?? 0) !== revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      if (before[rule.field] && !reason) throw new DomainError('invalid', 'Enter a reason before replacing this file.')
      const key = await putPrivate(buffer, 'attachments', storageExtension(filename))
      const attachment: AttachmentRecord = { id: key.split('/')[1], name: filename, type, attachedAt: new Date().toISOString(), ...(type === 'IMAGE' ? { sha256: sha256(buffer) } : {}) }
      const field = rule.field
      const after = { ...before, [field]: attachment, revision: (before.revision ?? 0) + 1 }
      const parts = [...state.parts]; parts[index] = after
      const changes = [{ field, before: before[field]?.name ?? '', after: filename }]
      const event = { id: randomUUID(), partId: id, actor: auth.displayName, role: 'Designer', at: new Date().toISOString(), reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      const machine = state.machines.find((item) => item.code === after.machineCode)
      if (type === 'PDF' && machine) {
        const today = istDay(new Date())
        const ready = parts.filter((part) => part.machineCode === machine.code && part.kind === 'MFG' && dayOf(part.drawing?.attachedAt) === today).length
        await notify(client, handoffs.drawingsReady(machine, ready, today), { refresh: true })
      }
      return { state: { ...state, parts, audit: [event, ...state.audit] }, result: { attachment, revision: after.revision } }
    })
  })

  app.get('/attachments/:id', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { state } = await readState(pool)
    const part = state.parts.find((item) => fileOf(item, id))
    if (!part) throw new DomainError('not_found', 'Attachment not found.')
    const auth = requireAuth(request)
    if (!auth.permissions.includes('parts.design:write') && (part.kind !== 'MFG' || !part.drawing)) throw new DomainError('forbidden', 'Attachment is not available.')
    const file = fileOf(part, id)!
    if ((file === part.drawing || file.type === 'PDF') && !auth.permissions.includes('drawings:download')) throw new DomainError('forbidden', 'Original PDF downloads are restricted to Designer. Use the drawing viewer.')
    const buffer = await getPrivate(`attachments/${id}`)
    reply.header('Cache-Control', 'private, no-store')
    const filename = `filename="${file.name.replace(/["\r\n]/g, '')}"`
    if (file.type === 'IMAGE') {
      // Previews render in sheet rows; an attachment id never changes content, so browsers may cache it.
      reply.header('Content-Type', imageType(buffer)?.mime ?? 'application/octet-stream')
      reply.header('Content-Disposition', `inline; ${filename}`)
      reply.header('Cache-Control', 'private, max-age=31536000, immutable')
    } else {
      reply.header('Content-Type', file.type === 'PDF' ? 'application/pdf' : 'application/octet-stream')
      reply.header('Content-Disposition', `attachment; ${filename}`)
    }
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  const drawingForView = async (id: string, request: Parameters<typeof requireAuth>[0]) => {
    const auth = requireAuth(request)
    const { state } = await readState(pool)
    const part = state.parts.find((item) => item.drawing?.id === id)
    if (!part || !part.drawing || part.drawing.type !== 'PDF') throw new DomainError('not_found', 'Drawing not found.')
    if (!auth.permissions.includes('parts.design:write') && (part.kind !== 'MFG' || !state.machines.some((machine) => machine.code === part.machineCode && machine.status !== 'Draft'))) throw new DomainError('forbidden', 'Drawing is not available.')
    return part.drawing
  }
  const privateViewHeaders = (reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cross-Origin-Resource-Policy', 'same-origin')
    reply.header('Referrer-Policy', 'no-referrer')
  }
  app.get('/attachments/:id/pages', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id } = request.params as { id: string }
    await drawingForView(id, request)
    privateViewHeaders(reply)
    return pdfPages.manifest(id, () => getPrivate(`attachments/${id}`))
  })
  app.get('/attachments/:id/pages/:page', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id, page } = request.params as { id: string; page: string }
    await drawingForView(id, request)
    if (!/^[1-9]\d?$/.test(page)) throw new DomainError('invalid', 'Invalid drawing page.')
    const buffer = await pdfPages.page(id, Number(page), () => getPrivate(`attachments/${id}`))
    privateViewHeaders(reply)
    reply.type('image/png')
    return reply.send(buffer)
  })

  app.get('/preview-files/:id/:name', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id, name } = request.params as { id: string; name: string }
    if (!/^preview-[0-9a-f-]{36}$/.test(id)) throw new DomainError('not_found', 'Preview file not found.')
    const { state } = await readState(pool)
    const part = state.parts.find((item) => [item.drawing, item.step].some((file) => file?.driveFileId === id))
    const file = [part?.drawing, part?.step].find((item) => item?.driveFileId === id)
    if (!part || !file || (file.name.replace(/[^\w.\- ]+/g, '_') !== name)) throw new DomainError('not_found', 'Preview file not found.')
    const auth = requireAuth(request)
    if (!auth.permissions.includes('parts.design:write') && (part.kind !== 'MFG' || !part.drawing)) throw new DomainError('forbidden', 'Preview file is not available.')
    if ((file === part.drawing || file.type === 'PDF') && !auth.permissions.includes('drawings:download')) throw new DomainError('forbidden', 'Original PDF downloads are restricted to Designer. Use the drawing viewer.')
    reply.header('Cache-Control', 'private, no-store')
    const buffer = await readFile(path.resolve(process.cwd(), 'outbox', 'files', id, name))
    reply.header('Content-Type', file.type === 'PDF' ? 'application/pdf' : 'application/octet-stream')
    reply.header('Content-Disposition', `attachment; filename="${name.replace(/["\r\n]/g, '')}"`)
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  app.get('/imports/templates/:kind', { preHandler: requirePermission('parts:import') }, async (request, reply) => {
    const kind = kindOf((request.params as { kind: string }).kind)
    const [partNo, ...rest] = HEADERS[kind]
    const headers = [partNo, PREVIEW_HEADER, ...rest]
    const sheet = XLSX.utils.aoa_to_sheet([headers])
    sheet['!cols'] = headers.map((header) => ({ wch: header === 'Part no.' ? 22 : header === PREVIEW_HEADER ? 14 : Math.max(16, header.length + 3) }))
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, kind)
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="Denso-${kind}-template.xlsx"`)
    return reply.send(buffer)
  })

  app.get('/imports/samples/:machineCode/:kind', { preHandler: requirePermission('parts:import') }, async (request, reply) => {
    const params = request.params as { machineCode: string; kind: string }
    const machineCode = machineOf(params.machineCode)
    const kind = kindOf(params.kind)
    const buffer = sampleWorkbook(machineCode, kind)
    if (!buffer) throw new DomainError('not_found', 'Sample workbook not found.')
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="Denso-${machineCode}-${kind}-sample.xlsx"`)
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  app.post('/machines/:code/imports/preview', { preHandler: requirePermission('parts:import') }, async (request) => {
    const auth = requireAuth(request)
    const machineCode = machineOf((request.params as { code: string }).code)
    const kind = kindOf((request.query as { kind?: string }).kind)
    const upload = await request.file({ limits: { fileSize: MAX_WORKBOOK_BYTES, files: 1 } })
    if (!upload) throw new DomainError('invalid', 'Choose a workbook.')
    const buffer = await upload.toBuffer()
    const parsed = await parseWorkbook(buffer, upload.filename, kind, machineCode)
    const { state, version } = await readState(pool)
    if (!state.machines?.some((machine) => machine.code === machineCode && machine.status !== 'Draft')) throw new DomainError('not_found', 'Machine does not exist.')
    const issues = [...parsed.issues]
    const assemblies = new Map<string, string>()
    const names = new Map<string, string>()
    for (const part of [...state.parts.filter((item) => item.machineCode === machineCode), ...parsed.rows.map((item) => item.part)]) {
      const code = part.partNo.split('-')[1]
      const name = part.assemblyName.trim().toLowerCase()
      if (!code || !name) continue
      if (assemblies.has(code) && assemblies.get(code) !== name) issues.push({ row: parsed.rows.find((item) => item.part === part)?.row ?? 1, column: 'Assembly name', message: `Assembly ${code} has conflicting names.` })
      if (names.has(name) && names.get(name) !== code) issues.push({ row: parsed.rows.find((item) => item.part === part)?.row ?? 1, column: 'Part no.', message: `${part.assemblyName} has conflicting assembly numbers.` })
      assemblies.set(code, name); names.set(name, code)
    }
    const matches = parsed.rows.map(({ part }) => state.parts.find((existing) => existing.machineCode === machineCode && existing.partNo === part.partNo))
    const preview = parsed.rows.map(({ row, part, picture }, index) => {
      const match = matches[index]
      if (match && match.kind !== kind) issues.push({ row, column: 'Part no.', message: 'This number belongs to the other list.' })
      const fields = ['partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy'] as const
      const changes: { field: string; before: unknown; after: unknown }[] = match ? fields.filter((field) => part[field] !== match[field]).map((field) => ({ field, before: match[field], after: part[field] })) : []
      if (match && picture && picture.sha256 !== match.preview?.sha256) changes.push({ field: 'preview', before: match.preview?.name ?? '', after: `${part.partNo}.${picture.ext}` })
      return { row, partNo: part.partNo, action: match ? 'update' : 'add', picture: !!picture, changes }
    })
    if (issues.length) return { id: null, issues, preview, summary: { add: 0, update: 0, unchanged: 0, previews: 0 } }
    // Pictures are stored now so the commit only links them; an unchanged picture keeps its stored copy.
    for (const [index, item] of parsed.rows.entries()) {
      if (!item.picture) continue
      const current = matches[index]?.preview
      if (current?.sha256 === item.picture.sha256) { item.part.preview = current; continue }
      const key = await putPrivate(item.picture.data, 'attachments', item.picture.ext)
      item.part.preview = { id: key.split('/')[1], name: `${item.part.partNo}.${item.picture.ext}`, type: 'IMAGE', attachedAt: new Date().toISOString(), sha256: item.picture.sha256 }
    }
    const sourceKey = await putPrivate(buffer, 'imports', storageExtension(upload.filename))
    const id = randomUUID()
    const now = new Date()
    // node-postgres encodes JavaScript arrays as SQL arrays; JSONB needs JSON text here.
    await pool.query('insert into workflow_imports(id,machine_code,kind,actor_id,filename,sha256,source_key,rows,preview,state_version,status,created_at,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [id, machineCode, kind, auth.userId, upload.filename, parsed.sha256, sourceKey, JSON.stringify(parsed.rows.map(({ row, part }) => ({ row, part }))), JSON.stringify(preview), version, 'preview', now, new Date(now.getTime() + 30 * 60_000)])
    const requiresReason = parsed.rows.some(({ part }, index) => matches[index] && partCorrections(matches[index]!, { ...matches[index]!, ...part, ppc: matches[index]!.ppc, drawing: matches[index]!.drawing, step: matches[index]!.step, preview: part.preview ?? matches[index]!.preview }).length > 0)
    return { id, issues: [], preview, requiresReason, summary: { add: preview.filter((item) => item.action === 'add').length, update: preview.filter((item) => item.changes.length).length, unchanged: preview.filter((item) => item.action === 'update' && !item.changes.length).length, previews: preview.filter((item) => item.picture).length } }
  })

  app.post('/imports/:id/commit', { preHandler: requirePermission('parts:import') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const reason = text((request.body as { reason?: string })?.reason)
    if (reason.length > 1000) throw new DomainError('invalid', 'Reason must be at most 1000 characters.')
    return withLockedState(pool, async (state, version, client) => {
      const query = await client.query<{ machine_code: string; kind: Kind; actor_id: string; filename: string; rows: { row: number; part: PartRecord }[]; state_version: number; status: string; expires_at: Date }>('select * from workflow_imports where id=$1 for update', [id])
      const batch = query.rows[0]
      if (!batch) throw new DomainError('not_found', 'Import preview not found.')
      if (batch.actor_id !== auth.userId) throw new DomainError('forbidden', 'Only the previewing Designer may commit this import.')
      if (batch.status !== 'preview' || batch.expires_at < new Date()) throw new DomainError('conflict', 'Import preview expired or was already committed.')
      if (batch.state_version !== version) throw new DomainError('conflict', 'Parts changed after the preview. Upload the workbook again.')
      const parts = [...state.parts]; const events: Record<string, unknown>[] = []
      for (const { part } of batch.rows) {
        const index = parts.findIndex((old) => old.machineCode === batch.machine_code && old.partNo === part.partNo)
        const before = index >= 0 ? parts[index] : undefined
        if (before && before.kind !== batch.kind) throw new DomainError('conflict', `${part.partNo} belongs to the other list.`)
        // A row without a picture keeps the part's current preview.
        const after = before ? { ...before, ...Object.fromEntries(['partName','assemblyName','priority','quantity','material','hardening','surfaceTreatment','drawnBy'].map((key) => [key, part[key as keyof PartRecord]])), ...(part.preview ? { preview: part.preview } : {}), revision: (before.revision ?? 0) + 1 } as PartRecord : { ...part, id: randomUUID(), revision: 1 }
        validatePart(after, parts, before?.id)
        const changes = before ? Object.keys(after).filter((key) => !['revision','id'].includes(key) && JSON.stringify(before[key as keyof PartRecord]) !== JSON.stringify(after[key as keyof PartRecord])).map((field) => ({ field, before: historyValue(field, before[field as keyof PartRecord]), after: historyValue(field, after[field as keyof PartRecord]) })) : [{ field: 'Imported row', before: null, after: after.partNo }]
        if (!changes.length) continue
        if (before && partCorrections(before, after).length && !reason) throw new DomainError('invalid', `Enter a reason before overwriting saved values on ${after.partNo}.`)
        if (index >= 0) parts[index] = after; else parts.push(after)
        const event = { id: randomUUID(), partId: after.id, actor: auth.displayName, role: 'Designer', at: new Date().toISOString(), reason, changes, batchId: id }
        events.push(event)
        await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, after.id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      }
      await client.query('update workflow_imports set status=$2 where id=$1', [id, 'committed'])
      const machine = state.machines.find((item) => item.code === batch.machine_code)
      if (machine && events.length) {
        const added = events.filter((event) => (event.changes as { field: string }[])[0]?.field === 'Imported row').length
        await notify(client, handoffs.partsImported(machine, batch.kind, auth.displayName, added, events.length - added))
      }
      const machines = state.machines.map((machine) => machine.code === batch.machine_code ? { ...machine, codeLocked: true } : machine)
      const importedFiles = { ...state.importedFiles, [batch.machine_code]: { ...state.importedFiles[batch.machine_code], [batch.kind]: batch.filename } }
      return { state: { ...state, machines, parts, importedFiles, audit: [...events, ...state.audit] }, result: { addedOrUpdated: events.length, batchId: id } }
    })
  })

  app.post('/setup/migration/preview', { preHandler: requirePermission('legacy:migrate') }, async (request) => {
    const auth = requireAuth(request)
    if (!request.isMultipart()) throw new DomainError('invalid', 'Send selected records and files as multipart data.')
    let payload: { parts?: PartRecord[]; machines?: { code: string; name: string; status: 'Active' | 'Completed' }[]; vendors?: Record<string, unknown>[]; audit?: Record<string, unknown>[] } | null = null
    const files: Record<string, { id: string; name: string; type: 'PDF' | 'STEP' }> = {}
    for await (const item of request.parts({ limits: { files: 100, fileSize: MAX_DRAWING_BYTES, fields: 1, fieldSize: 10 * 1024 * 1024 } })) {
      if (item.type === 'field') {
        if (item.fieldname !== 'payload' || typeof item.value !== 'string') throw new DomainError('invalid', 'Invalid migration payload.')
        try { payload = JSON.parse(item.value) } catch { throw new DomainError('invalid', 'Migration payload is not valid JSON.') }
      } else {
        const match = /^file:([^:]+):(PDF|STEP)$/.exec(item.fieldname)
        if (!match) throw new DomainError('invalid', 'Unexpected migration file field.')
        const partId = match[1]
        const type = match[2] as 'PDF' | 'STEP'
        if (files[`${partId}:${type}`]) throw new DomainError('invalid', 'Duplicate migration attachment.')
        const data = await readAttachment(item)
        if (type === 'PDF' ? !data.subarray(0, 5).equals(Buffer.from('%PDF-')) : !data.subarray(0, 2048).toString('utf8').includes('ISO-10303-21')) throw new DomainError('invalid', `Invalid ${type} file for ${partId}.`)
        const key = await putPrivate(data, 'attachments', type === 'PDF' ? 'pdf' : /\.stp$/i.test(item.filename) ? 'stp' : 'step')
        files[`${partId}:${type}`] = { id: key.split('/')[1], name: item.filename, type }
      }
    }
    const verified = legacyPayload.safeParse(payload)
    if (!verified.success) throw new DomainError('invalid', `Invalid browser records: ${verified.error.issues[0]?.message ?? 'unknown issue'}`)
    const selected = verified.data
    if (!selected.parts.length || selected.parts.length > 500) throw new DomainError('invalid', 'Select between 1 and 500 parts per migration.')
    const { state, version } = await readState(pool)
    const issues: string[] = []
    for (const machine of selected.machines) if (!/^\d{4}$/.test(machine.code) || !machine.name || !['Active', 'Completed'].includes(machine.status)) issues.push('Invalid machine record.')
    const seen = new Set<string>()
    for (const part of selected.parts) {
      try { validatePart(part, [...state.parts, ...selected.parts.filter((other) => other !== part)], part.id) } catch (error) { issues.push(error instanceof Error ? error.message : 'Invalid part.') }
      const key = `${part.machineCode}:${part.partNo}`
      if (seen.has(key)) issues.push(`Duplicate selected part ${part.partNo}.`)
      seen.add(key)
      if (state.parts.some((existing) => existing.machineCode === part.machineCode && existing.partNo === part.partNo)) issues.push(`${part.partNo} already exists on the server.`)
      for (const type of ['PDF', 'STEP'] as const) {
        const attachment = type === 'PDF' ? part.drawing : part.step
        if (attachment && !files[`${part.id}:${type}`]) issues.push(`${part.partNo}: ${type} file could not be read from this browser.`)
      }
    }
    if (issues.length) return { id: null, issues, summary: { parts: selected.parts.length, files: Object.keys(files).length, vendors: selected.vendors.length, legacyEvents: selected.audit.length } }
    const source = { ...selected, files }
    const sourceKey = await putPrivate(Buffer.from(JSON.stringify(source)), 'imports', 'json')
    const id = randomUUID(); const now = new Date()
    await pool.query('insert into workflow_imports(id,machine_code,kind,actor_id,filename,sha256,source_key,rows,preview,state_version,status,created_at,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [id, 'legacy', 'LEGACY', auth.userId, 'browser-local', 'legacy', sourceKey, JSON.stringify(source), JSON.stringify({ selected: selected.parts.map((part) => part.partNo) }), version, 'preview', now, new Date(now.getTime() + 30 * 60_000)])
    return { id, issues: [], summary: { parts: selected.parts.length, files: Object.keys(files).length, vendors: selected.vendors.length, legacyEvents: selected.audit.length } }
  })

  app.post('/setup/migration/:id/commit', { preHandler: requirePermission('legacy:migrate') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const reason = text((request.body as { reason?: string })?.reason)
    if (!reason) throw new DomainError('invalid', 'Enter a reason for this migration.')
    return withLockedState(pool, async (state, version, client) => {
      const query = await client.query<{ actor_id: string; rows: { parts: PartRecord[]; machines: { code: string; name: string; status: 'Active' | 'Completed' }[]; vendors: Record<string, unknown>[]; audit: Record<string, unknown>[]; files: Record<string, { id: string; name: string; type: 'PDF' | 'STEP' }> }; state_version: number; status: string; expires_at: Date }>('select * from workflow_imports where id=$1 and kind=$2 for update', [id, 'LEGACY'])
      const batch = query.rows[0]
      if (!batch) throw new DomainError('not_found', 'Migration preview not found.')
      if (batch.actor_id !== auth.userId) throw new DomainError('forbidden', 'Only the reviewing Admin may commit this migration.')
      if (batch.status !== 'preview' || batch.expires_at < new Date() || batch.state_version !== version) throw new DomainError('conflict', 'Migration preview is stale. Review again.')
      const selected = batch.rows.parts.map((part) => {
        const drawing = batch.rows.files[`${part.id}:PDF`]
        const step = batch.rows.files[`${part.id}:STEP`]
        return { ...part, id: randomUUID(), revision: 1, drawing: drawing ? { ...drawing, attachedAt: new Date().toISOString() } : undefined, step: step ? { ...step, attachedAt: new Date().toISOString() } : undefined }
      })
      const legacyAudit = batch.rows.audit.map((event) => ({ ...event, id: randomUUID(), legacy: true, verified: false, source: 'browser-local', partId: selected[batch.rows.parts.findIndex((part) => part.id === event.partId)]?.id ?? null }))
      const vendors = [...state.vendors]
      for (const vendor of batch.rows.vendors) {
        const index = vendors.findIndex((existing) => existing.code === vendor.code)
        // An imported copy never brings back a vendor deleted on the server.
        if (index >= 0) vendors[index] = vendors[index].deletedAt ? vendors[index] : vendor; else vendors.push(vendor)
      }
      const machines = [...state.machines]
      for (const machine of batch.rows.machines) if (!machines.some((existing) => existing.code === machine.code)) machines.push(machine)
      const changes = [{ field: 'Legacy migration', before: 'none', after: `${selected.length} parts, ${batch.rows.vendors.length} vendors, ${legacyAudit.length} legacy events` }]
      const event = { id: randomUUID(), partId: null, actor: auth.displayName, role: 'Admin', at: new Date().toISOString(), reason, changes }
      await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      await client.query('update workflow_imports set status=$2 where id=$1', [id, 'committed'])
      return { state: { ...state, machines, parts: [...state.parts, ...selected], vendors, audit: [event, ...legacyAudit, ...state.audit] }, result: { imported: selected.length } }
    })
  })
}
