// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { exportValue, readTable, readText } from './sheet-export'

const table = (html: string) => {
  document.body.innerHTML = `<table>${html}</table>`
  return document.querySelector('table')!
}

describe('reading a sheet for download', () => {
  it('reads titles, group rows and cells as shown, leaving out skipped columns and controls', () => {
    const read = readTable(table(`
      <thead><tr><th>Part no.</th><th>Preview</th><th>Part name</th><th>Qty</th><th>Drawing</th><th data-export="skip">Open</th></tr></thead>
      <tbody>
        <tr><td colspan="6"><span>5069-001</span> <strong>Main frame</strong> <span>2 parts</span></td></tr>
        <tr>
          <td>5069-001-001<button data-export="skip">Edit</button></td>
          <td><button aria-label="Enlarge preview"><img data-export-picture="pic-1" alt=""></button></td>
          <td><span style="display:inline-flex"><strong>Base plate</strong><span>Re-order · 3 pcs</span></span></td>
          <td>1,250</td>
          <td><button data-export-value="5069-001-001.pdf">View PDF</button></td>
          <td><a href="/x">Open</a></td>
        </tr>
        <tr><td><span>5072</span><span>#1</span></td><td><span>—</span></td><td>Pin<span class="sr-only">hidden</span><svg aria-hidden="true"><text>x</text></svg></td><td>12</td><td>Not attached</td><td></td></tr>
      </tbody>`))
    expect(read).toEqual({
      columns: ['Part no.', 'Preview', 'Part name', 'Qty', 'Drawing'],
      rows: [
        { group: '5069-001 Main frame 2 parts' },
        { cells: ['5069-001-001', { picture: 'pic-1' }, 'Base plate · Re-order · 3 pcs', 1250, '5069-001-001.pdf'] },
        { cells: ['5072 #1', null, 'Pin', 12, 'Not attached'] },
      ],
    })
  })

  it('joins two-row titles and keeps spanned body cells in their columns', () => {
    const read = readTable(table(`
      <thead>
        <tr><th rowspan="2">Part no.</th><th colspan="2">Vendor 1</th><th rowspan="2">Status</th></tr>
        <tr><th>Vendor</th><th>Unit price ₹</th></tr>
      </thead>
      <tbody>
        <tr><td colspan="2">5069 Frame</td><td>Total</td><td>Done</td></tr>
        <tr><td>5069-001-001</td><td>Acme</td><td>₹ 4,500.50</td><td>Ordered</td></tr>
      </tbody>`))
    expect(read.columns).toEqual(['Part no.', 'Vendor 1 · Vendor', 'Vendor 1 · Unit price ₹', 'Status'])
    expect(read.rows).toEqual([
      { cells: ['5069 Frame', null, 'Total', 'Done'] },
      { cells: ['5069-001-001', 'Acme', 4500.5, 'Ordered'] },
    ])
  })

  it('gives merged cells their own columns, hidden parts included', () => {
    const read = readTable(table(`
      <thead><tr><th data-export-columns="Part no.|Preview|Part name|Assembly">Part</th><th>Qty</th></tr></thead>
      <tbody>
        <tr><td colspan="2">Main frame</td></tr>
        <tr><td><div><span data-export-part="Preview"><img data-export-picture="pic-1" alt=""></span><button><span data-export-part="Part name">Base plate</span></button><small><span data-export-part="Part no.">5069-001-001</span><span hidden>, <span data-export-part="Assembly">Main frame</span></span></small></div></td><td>4</td></tr>
        <tr><td><span data-export-part="Part no.">5069-001-002</span></td><td>1</td></tr>
      </tbody>`))
    expect(read).toEqual({
      columns: ['Part no.', 'Preview', 'Part name', 'Assembly', 'Qty'],
      rows: [
        { group: 'Main frame' },
        { cells: ['5069-001-001', { picture: 'pic-1' }, 'Base plate', 'Main frame', 4] },
        { cells: ['5069-001-002', null, null, null, 1] },
      ],
    })
  })

  it('reads form values, role="img" labels and line breaks', () => {
    document.body.innerHTML = `<div><input value="  Draft  "><br><select><option>A</option><option selected>B</option></select><span role="img" aria-label="3 OK · 2 left"></span><input type="checkbox" checked></div>`
    expect(readText(document.querySelector('div')!)).toBe('Draft · B 3 OK · 2 left Yes')
    document.body.innerHTML = `<div><div>Sent 12 Nov</div><div>·</div><div>PO-7</div></div>`
    expect(readText(document.querySelector('div')!)).toBe('Sent 12 Nov · PO-7')
  })

  it('turns counts and money into numbers but keeps codes, phones and dates as text', () => {
    expect([exportValue('12'), exportValue('1,00,000'), exportValue('₹ 4,500.50'), exportValue('0'), exportValue('-3')]).toEqual([12, 100000, 4500.5, 0, -3])
    expect([exportValue('007'), exportValue('9876543210'), exportValue('5069-001-001'), exportValue('12 Nov 2026'), exportValue('85%'), exportValue('1,2')]).toEqual(['007', '9876543210', '5069-001-001', '12 Nov 2026', '85%', '1,2'])
    expect([exportValue(''), exportValue('—')]).toEqual([null, null])
  })
})
