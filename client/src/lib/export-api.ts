import type { ExportTable } from '../shared/sheet/sheet-export'

/** The server's file name from Content-Disposition (filename* first), or a plain fallback. */
export function fileNameOf(disposition: string | null, fallback: string) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) try { return decodeURIComponent(encoded) } catch { /* fall through */ }
  return disposition?.match(/filename="([^"]+)"/i)?.[1] ?? fallback
}

/** Builds the .xlsx of a sheet on the server (previews included) and returns it with its dated file name. */
export async function downloadSheet(name: string, table: ExportTable): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch('/api/exports/sheet', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, ...table }) })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? `Download failed (${response.status}).`)
  }
  return { blob: await response.blob(), filename: fileNameOf(response.headers.get('Content-Disposition'), `${name}.xlsx`) }
}
