/** Real, small, text/vector PDF with valid xref offsets; no external fixture dependencies. */
export function pdfFixture(pages = 2) {
  const font = 3 + pages * 2
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, n) => `${3 + n * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
  ]
  for (let n = 0; n < pages; n++) {
    const stream = `1 0 0 rg 25 25 50 50 re f 0 0 0 rg BT /F1 16 Tf 25 150 Td (Drawing page ${n + 1}) Tj ET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + n * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let content = '%PDF-1.4\n'; const offsets = [0]
  for (let n = 0; n < objects.length; n++) { offsets.push(Buffer.byteLength(content)); content += `${n + 1} 0 obj\n${objects[n]}\nendobj\n` }
  const xref = Buffer.byteLength(content)
  content += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(content)
}
