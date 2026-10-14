// Pure binary readers for runtime terrain fields and rAthena map caches.
export function validFld2(bytes) {
  if (bytes.length < 4) return false;
  const width = bytes.readUInt16LE(0);
  const height = bytes.readUInt16LE(2);
  return width > 0 && height > 0 && bytes.length === width * height + 4;
}

export function parseRathenaMapCache(bytes) {
  const maps = new Map();
  if (bytes.length < 8) return maps;
  const mapCount = bytes.readUInt16LE(4);
  let offset = 8;
  for (let index = 0; index < mapCount; index += 1) {
    if (offset + 20 > bytes.length) break;
    const name = bytes
      .subarray(offset, offset + 12)
      .toString('ascii')
      .split('\0', 1)[0];
    const width = bytes.readInt16LE(offset + 12);
    const height = bytes.readInt16LE(offset + 14);
    const compressedLength = bytes.readInt32LE(offset + 16);
    const compressedStart = offset + 20;
    const compressedEnd = compressedStart + compressedLength;
    if (
      !name ||
      width <= 0 ||
      height <= 0 ||
      compressedLength <= 0 ||
      compressedEnd > bytes.length
    )
      break;
    maps.set(name, {
      width,
      height,
      compressed: bytes.subarray(compressedStart, compressedEnd),
    });
    offset = compressedEnd;
  }
  return maps;
}
