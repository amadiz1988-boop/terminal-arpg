// One reveal time (seconds from media start) per Unicode code point.
export function validCaptionStarts(text, starts) {
  return Array.isArray(starts) && starts.length === [...text].length &&
    starts.every((at, i) => Number.isFinite(at) && at >= 0 && (i === 0 || at >= starts[i - 1]));
}
