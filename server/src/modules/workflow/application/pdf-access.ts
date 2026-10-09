import type { AuthContext } from '../../identity/application/identity-service.js'

/** HTTP projection only: immutable mail snapshots and server-side vendor delivery stay complete. */
export function withoutPdfDownloads<T>(value: T, auth: AuthContext): T {
  if (auth.permissions.includes('drawings:download')) return value
  const visit = (item: unknown): unknown => {
    // Withhold all file-sharing URLs, including legacy/custom mail wording. They can alias a PDF.
    if (typeof item === 'string') {
      // Older audit entries stored attachment objects as JSON strings.
      if (/^\s*[\[{]/.test(item)) {
        try { const parsed: unknown = JSON.parse(item); if (parsed && typeof parsed === 'object') return JSON.stringify(visit(parsed)) } catch { /* Plain mail text. */ }
      }
      return item.replace(/https?:\/\/[^\s<>"']+|\/api\/preview-files\/[^\s<>"']+/gi, '[File link withheld]')
    }
    if (Array.isArray(item)) return item.map(visit)
    if (!item || typeof item !== 'object') return item
    return Object.fromEntries(Object.entries(item).flatMap(([key, content]) => {
      if (key === 'driveFileId' || key === 'html') return []
      if (key === 'url' || key === 'fileId') return [[key, '']]
      if (key === 'links' && Array.isArray(content)) return [[key, []]]
      return [[key, visit(content)]]
    }))
  }
  return visit(value) as T
}
