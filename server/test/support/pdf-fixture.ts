/** Real text/vector PDF with valid xref offsets; optional exact size pads its first content stream. */
export function pdfFixture(pages = 2, targetBytes?: number): Buffer {
  const encode = (padding: number) => {
    const font = 3 + pages * 2
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, n) => `${3 + n * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    ]
    for (let n = 0; n < pages; n++) {
      const stream = `1 0 0 rg 25 25 50 50 re f 0 0 0 rg BT /F1 16 Tf 25 150 Td (Drawing page ${n + 1}) Tj ET${n === 0 ? ' '.repeat(padding) : ''}`
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + n * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
    }
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    let content = '%PDF-1.4\n'; const offsets = [0]
    for (let n = 0; n < objects.length; n++) { offsets.push(Buffer.byteLength(content)); content += `${n + 1} 0 obj\n${objects[n]}\nendobj\n` }
    const xref = Buffer.byteLength(content)
    content += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return Buffer.from(content)
  }
  let result = encode(0)
  if (targetBytes === undefined) return result
  if (!Number.isInteger(targetBytes) || targetBytes < result.length) throw new RangeError('PDF target size must fit the complete drawing.')
  let padding = targetBytes - result.length
  for (let attempt = 0; attempt < 8; attempt++) {
    if (padding < 0) break
    result = encode(padding)
    const difference = targetBytes - result.length
    if (!difference) return result
    padding += difference
  }
  throw new RangeError('Could not generate a PDF at the requested exact size.')
}
