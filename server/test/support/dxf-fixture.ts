/** Synthetic CAD fixtures only; coordinates must be delivered without conversion or rounding. */
export function dxfFixture(): Buffer {
  return Buffer.from('0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1027\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nDimensions\n10\n0.000000123456789\n20\n10.1234567890123\n30\n0\n11\n55.1234567890123\n21\n10.1234567890123\n31\n0\n0\nENDSEC\n0\nEOF\n')
}

export function binaryDxfFixture(legacy = false): Buffer {
  const group = (code: number, value: string | number | Buffer): Buffer => {
    const head = Buffer.alloc(legacy ? code < 255 ? 1 : 3 : 2)
    if (!legacy) head.writeUInt16LE(code)
    else if (code < 255) head[0] = code
    else { head[0] = 255; head.writeUInt16LE(code, 1) }
    if (typeof value === 'string') return Buffer.concat([head, Buffer.from(`${value}\0`)])
    if (Buffer.isBuffer(value)) return Buffer.concat([head, Buffer.from([value.length]), value])
    const data = Buffer.alloc(code === 290 ? 1 : 8)
    if (code === 290) data[0] = value
    else data.writeDoubleLE(value)
    return Buffer.concat([head, data])
  }
  return Buffer.concat([
    Buffer.from('AutoCAD Binary DXF\r\n\x1a\0'),
    group(0, 'SECTION'), group(2, 'ENTITIES'), group(0, 'LINE'), group(8, 'Dimensions'),
    group(10, 0.000000123456789), group(20, 10.1234567890123), group(11, 55.1234567890123), group(21, 10.1234567890123),
    group(290, 1), group(310, Buffer.from([0, 10, 13, 255])),
    group(0, 'ENDSEC'), group(0, 'EOF'),
  ])
}
