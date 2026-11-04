// Manual evidence only: sharp decodes original pixels; no resizing, asset writes or inferred PASS.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import sharp from 'sharp';

export const detector = Object.freeze({threshold: 10, alphaThreshold: 32, radius: 2, support: 0.5});
export const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export async function json(file, value) { await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n'); }
export async function csv(file, rows) {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  await fs.writeFile(file, [keys.map(cell).join(','), ...rows.map(row => keys.map(key => cell(row[key])).join(','))].join('\n') + '\n');
}

// Scan EVERY row/column. Compare the means of the two adjacent 2px strips.
// A candidate needs strictly >50% of the entire orthogonal dimension above threshold.
// Support must have the SAME step polarity (otherwise textured art is not a straight edge).
// Support may be interrupted by the cutout/UI; extent and support are both reported.
// Adjacent detections (one physical anti-aliased edge) are grouped, strongest support wins.
export function straightEdges(values, width, height, threshold = detector.threshold) {
  const result = [], r = detector.radius;
  for (const axis of ['horizontal', 'vertical']) {
    const length = axis === 'horizontal' ? width : height, across = axis === 'horizontal' ? height : width;
    const at = (a, b) => values[axis === 'horizontal' ? a * width + b : b * width + a];
    const candidates = [];
    for (let p = r; p <= across - r; p++) {
      const signs = [{polarity: 1, count: 0, total: 0, start: length, end: -1}, {polarity: -1, count: 0, total: 0, start: length, end: -1}];
      for (let q = 0; q < length; q++) {
        let before = 0, after = 0;
        for (let k = 0; k < r; k++) { before += at(p - 1 - k, q); after += at(p + k, q); }
        const delta = (after - before) / r;
        if (Math.abs(delta) > threshold) {
          const sign = signs[delta > 0 ? 0 : 1]; sign.count++; sign.total += Math.abs(delta); sign.start = Math.min(sign.start, q); sign.end = q;
        }
      }
      const best = signs[0].count >= signs[1].count ? signs[0] : signs[1];
      if (best.count / length > detector.support) candidates.push({axis, coordinate: p, start: best.start, end: best.end, span: best.end - best.start + 1, supportPixels: best.count, supportRatio: best.count / length, meanStep: best.total / best.count, polarity: best.polarity});
    }
    let group = [];
    const finish = () => {
      if (!group.length) return;
      const best = [...group].sort((a, b) => b.supportPixels - a.supportPixels || b.meanStep - a.meanStep)[0];
      result.push({...best, bandStart: group[0].coordinate, bandEnd: group.at(-1).coordinate}); group = [];
    };
    for (const candidate of candidates) { if (group.length && candidate.coordinate - group.at(-1).coordinate > r * 2) finish(); group.push(candidate); }
    finish();
  }
  return result;
}

export async function scanImage(file) {
  const bytes = await fs.readFile(file);
  const {data, info} = await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const luma = new Float32Array(info.width * info.height), alpha = new Uint8Array(luma.length);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]; alpha[i] = data[i * 4 + 3];
  }
  return {file, sha256: sha(bytes), width: info.width, height: info.height, bytes: bytes.length,
    edges: straightEdges(luma, info.width, info.height), alphaEdges: straightEdges(alpha, info.width, info.height, detector.alphaThreshold), alpha};
}

export async function alphaScan(entries, out) {
  const rows = [], issues = [];
  for (const entry of entries) {
    const image = await scanImage(entry.absoluteCutout), {alpha, width, height, alphaEdges} = image;
    const bands = {top: [0, 0, width, 2], bottom: [0, height - 2, width, height], left: [0, 0, 2, height], right: [width - 2, 0, width, height]};
    const row = {id: entry.id, group: entry.group, path: entry.cutout, absolutePath: entry.absoluteCutout, width, height, sha256: image.sha256, bytes: image.bytes, alphaLineCount: alphaEdges.length};
    for (const [side, [x0, y0, x1, y1]] of Object.entries(bands)) {
      let opaque = 0, nonzero = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const a = alpha[y * width + x]; opaque += Number(a >= 250); nonzero += Number(a > 0); }
      row[side + 'Opaque250Ratio'] = opaque / ((x1 - x0) * (y1 - y0)); row[side + 'NonzeroRatio'] = nonzero / ((x1 - x0) * (y1 - y0));
    }
    rows.push(row);
    if (alphaEdges.length || Object.keys(bands).some(side => row[side + 'Opaque250Ratio'] > 0)) issues.push({...row, alphaEdges, note: 'Review required, not automatically a bad matte: a real subject can touch a border or contain straight alpha boundaries.'});
    console.log(JSON.stringify({alpha: entry.id, size: [width, height], alphaLines: alphaEdges.length}));
  }
  await csv(out + '/alpha-scan.csv', rows); await json(out + '/alpha-issues.json', issues);
  return {count: rows.length, flagged: issues.length, alphaLines: rows.reduce((n, row) => n + row.alphaLineCount, 0)};
}

export async function originalScan(file, out) {
  const {alpha: _alpha, ...image} = await scanImage(file);
  const vertical = image.edges.filter(edge => edge.axis === 'vertical');
  const pairs = vertical.flatMap(left => vertical.filter(right => right.coordinate > left.coordinate && right.coordinate - left.coordinate > image.width * 0.8 && Math.abs(left.coordinate + right.coordinate - image.width) < image.width * 0.02)
    .map(right => ({left: left.coordinate, right: right.coordinate, inferredScale: (right.coordinate - left.coordinate) / image.width, expectedInsetAt097: image.width * (1 - 0.97) / 2})));
  const symmetricHorizontalSpans = image.edges.filter(edge => edge.axis === 'horizontal' && edge.start > 0 && edge.end < image.width - 1 && edge.span > image.width * 0.8 && Math.abs(edge.start - (image.width - 1 - edge.end)) < image.width * 0.02)
    .map(edge => ({y: edge.coordinate, left: edge.start, rightExclusive: edge.end + 1, inferredScale: edge.span / image.width, expectedInsetAt097: image.width * (1 - 0.97) / 2}));
  const result = {...image, detector, symmetricOuterPairs: pairs, symmetricHorizontalSpans, displayedEstimateConverted: {displayWidth: 924, factor: image.width / 924, top: 140 * image.width / 924, left: 15 * image.width / 924, right: 910 * image.width / 924}, interpretation: 'Detected pixels are FACT; symmetric-pair scale is geometric INFERENCE, not proof of CSS causation. Native status/UI boundaries also remain in edges.'};
  await json(out + '/original-scan.json', result); await csv(out + '/original-lines.csv', image.edges);
  console.log(JSON.stringify(result)); return result;
}
