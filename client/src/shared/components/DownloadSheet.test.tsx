// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListHeader } from './ListHeader'
import { fileNameOf } from '../../lib/export-api'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))

const saveBlob = vi.hoisted(() => vi.fn())
vi.mock('../../lib/storage', () => ({ saveBlob }))
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
const download = () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Download'))!

function Sheet({ blocked }: { blocked?: string }) {
  return <section>
    <ListHeader title="Receipt tracking" download={{ name: 'Receiving 1-BPM5069', blocked }} />
    <table><thead><tr><th>Part no.</th><th data-export="skip">Open</th></tr></thead><tbody><tr><td>5069-001-001</td><td>Open</td></tr></tbody></table>
  </section>
}

beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  fetchMock = vi.fn(async () => new Response('xlsx', { headers: { 'Content-Disposition': `attachment; filename="Receiving 1-BPM5069 2026-11-12 1405.xlsx"; filename*=UTF-8''Receiving%201-BPM5069%202026-11-12%201405.xlsx` } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('sheet Download button', () => {
  it('is unavailable while the sheet has unsaved edits, and says why', async () => {
    await act(async () => root.render(<Sheet blocked="Save or discard your changes first" />))
    expect(download().disabled).toBe(true)
    expect(download().title).toBe('Save or discard your changes first')
  })

  it('sends the table below it as shown and saves the file under the server name', async () => {
    await act(async () => root.render(<Sheet />))
    await act(async () => { download().click() })
    expect(fetchMock).toHaveBeenCalledWith('/api/exports/sheet', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: 'Receiving 1-BPM5069', columns: ['Part no.'], rows: [{ cells: ['5069-001-001'] }] })
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'Receiving 1-BPM5069 2026-11-12 1405.xlsx')
    expect(saveBlob.mock.calls[0][0].size).toBe(4)
  })

  it('tells the server refusal in the bottom pop-up', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'A download can hold at most 20,000 rows.' }), { status: 400 }))
    await act(async () => root.render(<Sheet />))
    await act(async () => { download().click() })
    expect(notify).toHaveBeenCalledWith('error', 'A download can hold at most 20,000 rows.')
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it('reads the file name from either form of Content-Disposition', () => {
    expect(fileNameOf(`attachment; filename="a_b.xlsx"; filename*=UTF-8''a%E2%80%93b.xlsx`, 'x.xlsx')).toBe('a–b.xlsx')
    expect(fileNameOf('attachment; filename="plain.xlsx"', 'x.xlsx')).toBe('plain.xlsx')
    expect(fileNameOf(null, 'x.xlsx')).toBe('x.xlsx')
  })
})
