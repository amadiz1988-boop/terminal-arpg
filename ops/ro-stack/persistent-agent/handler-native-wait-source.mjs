// Shared by offline generation and the runtime guard. Normalize CR/CRLF in one
// pass: CR + CRLF is two line endings, never a newly formed CRLF to fold again.
// Unicode separators keep their source identity. Coordinates refer to the raw
// UTF-16 source, including CRLF width; no absolute positions enter the manifest.
export function normalizeHandlerNativeWaitSource(source) {
  if (typeof source !== 'string') throw new TypeError('invalid Native wait source');
  const canonicalStarts = [0], rawStarts = [0];
  let removed = 0;
  const text = source.replace(/\r\n|[\r\n\u{2028}\u{2029}]/gu, (ending, offset) => {
    const replacement = ending[0] === '\r' ? '\n' : ending;
    removed += ending.length - replacement.length;
    canonicalStarts.push(offset + ending.length - removed);
    rawStarts.push(offset + ending.length);
    return replacement;
  });
  function positionAt(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset > text.length)
      throw new RangeError('invalid Native wait source offset');
    let low = 0, high = canonicalStarts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (canonicalStarts[middle] <= offset) low = middle;
      else high = middle;
    }
    const column = offset - canonicalStarts[low] + 1;
    return { offset: rawStarts[low] + column - 1, line: low + 1, column };
  }
  return { text, positionAt };
}
