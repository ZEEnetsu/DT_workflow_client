import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine } from '../../../shared/domain/input-rules.js'
import { requireAuth } from '../../identity/http/auth-plugin.js'
import { attachmentFor } from '../application/attachment-access.js'
import { buildSheetWorkbook, EXPORT_LIMITS, pictureIds, type SheetExport } from '../application/sheet-export.js'
import { readState } from '../application/state.js'
import { getPrivate } from '../infrastructure/private-files.js'

// Characters XML 1.0 cannot hold would corrupt the workbook; line breaks and tabs stay.
const unsafe = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g
const text = (max: number) => z.string().max(max, `Cells can be at most ${max} characters.`).transform((value) => value.replace(unsafe, ''))
const cell = z.union([text(EXPORT_LIMITS.cellText), z.number().finite(), z.object({ picture: z.string().regex(/^[\w-]{1,100}(?:\.[a-z0-9]{1,8})?$/i, 'Unknown picture.') }).strict(), z.null()])
const payload = z.object({
  name: z.string().min(1, 'Name the sheet.').max(120, 'Sheet names can be at most 120 characters.'),
  columns: z.array(text(500)).min(1, 'The sheet has no columns.').max(EXPORT_LIMITS.columns, `A sheet can have at most ${EXPORT_LIMITS.columns} columns.`),
  rows: z.array(z.union([z.object({ group: text(EXPORT_LIMITS.cellText) }).strict(), z.object({ cells: z.array(cell).max(EXPORT_LIMITS.columns) }).strict()])).max(EXPORT_LIMITS.rows, `A download can hold at most ${EXPORT_LIMITS.rows.toLocaleString('en-IN')} rows. Narrow the filters, then download again.`),
}).strict()

const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** "PPC production planning 2026-11-12 1405.xlsx": the sheet's name and when (IST) it was downloaded. */
export function downloadName(name: string, at: Date) {
  const parts = Object.fromEntries(stamp.formatToParts(at).map((part) => [part.type, part.value]))
  const base = cleanLine(name.replace(/[\u0000-\u001F\u007F/\\:*?"<>|]/g, ' ')).replace(/^\.+/, '').slice(0, 120).trim() || 'Sheet'
  return `${base} ${parts.year}-${parts.month}-${parts.day} ${parts.hour}${parts.minute}.xlsx`
}

/** Pictures read a few at a time, so a large sheet cannot open hundreds of storage reads at once. */
async function readPictures(ids: string[]) {
  const found = new Map<string, Buffer>()
  for (let start = 0; start < ids.length; start += 8) {
    await Promise.all(ids.slice(start, start + 8).map(async (id) => {
      // A preview missing from storage leaves its cell blank rather than failing the whole download.
      try { found.set(id, await getPrivate(`attachments/${id}`)) } catch { /* left blank */ }
    }))
  }
  return found
}

/**
 * Any sheet in the app, downloaded as Excel exactly as the person sees it. The text is what their screen already
 * shows; previews are checked against the same rule as GET /api/attachments/:id before they are read.
 */
export const exportRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.post('/exports/sheet', { bodyLimit: 10 * 1024 * 1024 }, async (request, reply) => {
    const auth = requireAuth(request)
    const parsed = payload.safeParse(request.body ?? {})
    if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'This sheet cannot be downloaded.')
    const sheet: SheetExport = parsed.data
    const ids = pictureIds(sheet)
    if (ids.length > EXPORT_LIMITS.pictures) throw new DomainError('invalid', `A download can hold at most ${EXPORT_LIMITS.pictures.toLocaleString('en-IN')} pictures. Narrow the filters, then download again.`)
    if (ids.length) {
      if (!auth.permissions.includes('drawings:read')) throw new DomainError('forbidden', 'Attachment is not available.')
      const { state } = await readState(pool)
      for (const id of ids) if (attachmentFor(state, auth.permissions, id).file.type !== 'IMAGE') throw new DomainError('forbidden', 'Attachment is not available.')
    }
    const buffer = buildSheetWorkbook(sheet, await readPictures(ids))
    const filename = downloadName(sheet.name, new Date())
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })
}
