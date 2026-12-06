// A small ZIP writer for the already-compressed, bounded sandbox delivery files.
export function buildSandboxDeliveryArchive(entries) {
  const encoder = new TextEncoder();
  const local = [], central = [];
  let offset = 0, directoryLength = 0;
  for (const [name, bytes] of entries) {
    const filename = encoder.encode(name);
    let crc = 0xffffffff;
    for (const value of bytes) {
      crc ^= value;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = new Uint8Array(30 + filename.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(12, 33, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, bytes.length, true);
    h.setUint32(22, bytes.length, true);
    h.setUint16(26, filename.length, true);
    header.set(filename, 30);
    local.push(header, bytes);
    const record = new Uint8Array(46 + filename.length);
    const c = new DataView(record.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(14, 33, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, bytes.length, true);
    c.setUint32(24, bytes.length, true);
    c.setUint16(28, filename.length, true);
    c.setUint32(42, offset, true);
    record.set(filename, 46);
    central.push(record);
    offset += header.length + bytes.length;
    directoryLength += record.length;
  }
  const footer = new Uint8Array(22);
  const end = new DataView(footer.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directoryLength, true);
  end.setUint32(16, offset, true);
  const archive = new Uint8Array(offset + directoryLength + footer.length);
  let current = 0;
  for (const part of [...local, ...central, footer]) {
    archive.set(part, current);
    current += part.length;
  }
  return archive;
}
