// G8L-244 duration measured from the uploaded bytes (never from a header the
// client sends). Pure JS container walkers for the recorder's MIME types:
// audio/webm (Matroska blocks), audio/ogg (Opus/Vorbis granule positions),
// audio/mp4 (moov mvhd/mdhd, or moof/trun for fragmented files), audio/aac
// (ADTS frames). Returns whole milliseconds, or null when it cannot be measured.

const OPUS_FRAME_MS = 20; // a block's own length is not stored; Opus recorder frames are 20 ms
const MAX_STEPS = 200000;

function ebmlVint(data, pos, keepMarker) {
  const first = data[pos];
  if (!first) return null;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length += 1;
  if (length > 8 || pos + length > data.length) return null;
  const mask = 0xff >> length;
  let value = keepMarker ? first : first & mask;
  let unknown = (first & mask) === mask;
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + data[pos + i];
    if (data[pos + i] !== 0xff) unknown = false;
  }
  return { value, length, unknown };
}

const EBML_DESCEND = new Set([0x18538067, 0x1f43b675, 0xa0, 0x1549a966]); // Segment, Cluster, BlockGroup, Info
function measureWebm(data) {
  let pos = 0, steps = 0, scale = 1000000, cluster = 0, end = 0, blocks = 0;
  while (pos < data.length && steps++ < MAX_STEPS) {
    const id = ebmlVint(data, pos, true);
    const size = id && ebmlVint(data, pos + id.length, false);
    if (!id || !size) break;
    const body = pos + id.length + size.length;
    if (EBML_DESCEND.has(id.value)) { pos = body; continue; }
    const next = size.unknown ? data.length : body + size.value;
    if (id.value === 0x2ad7b1 && size.value <= 6 && body + size.value <= data.length) scale = data.readUIntBE(body, size.value);
    else if (id.value === 0xe7 && size.value <= 6 && body + size.value <= data.length) cluster = data.readUIntBE(body, size.value);
    else if ((id.value === 0xa3 || id.value === 0xa1) && next <= data.length) {
      const track = ebmlVint(data, body, false);
      if (track && body + track.length + 2 <= next) {
        const relative = data.readInt16BE(body + track.length);
        end = Math.max(end, ((cluster + relative) * scale) / 1000000 + OPUS_FRAME_MS);
        blocks += 1;
      }
    }
    pos = next;
  }
  return blocks > 0 && Number.isFinite(end) && end > 0 ? Math.round(end) : null;
}

function measureOgg(data) {
  let pos = 0, rate = 0, preSkip = 0, serial = null, last = null, pages = 0;
  while (pos + 27 <= data.length && pages < MAX_STEPS) {
    if (data.toString('latin1', pos, pos + 4) !== 'OggS' || data[pos + 4] !== 0) return null;
    const segments = data[pos + 26];
    if (pos + 27 + segments > data.length) return null;
    let body = 0;
    for (let i = 0; i < segments; i += 1) body += data[pos + 27 + i];
    const start = pos + 27 + segments, granule = data.readBigUInt64LE(pos + 6), pageSerial = data.readUInt32LE(pos + 14);
    if (pages === 0) {
      if (data.toString('latin1', start, start + 8) === 'OpusHead' && body >= 19) { rate = 48000; preSkip = data.readUInt16LE(start + 10); }
      else if (data.toString('latin1', start, start + 7) === '\x01vorbis' && body >= 16) rate = data.readUInt32LE(start + 12);
      else return null;
      serial = pageSerial;
    }
    if (pageSerial === serial && granule !== 0xffffffffffffffffn && granule < (1n << 53n)) last = Number(granule);
    pos = start + body;
    pages += 1;
  }
  if (!rate || last === null || last <= preSkip) return null;
  return Math.round(((last - preSkip) * 1000) / rate);
}

function mp4Boxes(data, from, to) {
  const boxes = [];
  let pos = from;
  while (pos + 8 <= to && boxes.length < MAX_STEPS) {
    let size = data.readUInt32BE(pos), head = 8;
    const type = data.toString('latin1', pos + 4, pos + 8);
    if (size === 1) {
      if (pos + 16 > to) break;
      size = Number(data.readBigUInt64BE(pos + 8));
      head = 16;
    } else if (size === 0) size = to - pos;
    if (size < head || pos + size > to) break;
    boxes.push({ type, start: pos + head, end: pos + size });
    pos += size;
  }
  return boxes;
}
const mp4Find = (data, box, type) => mp4Boxes(data, box.start, box.end).filter((child) => child.type === type);

// mvhd / mdhd share the timescale + duration layout after version/flags and the two times.
function mp4Header(data, box) {
  if (data[box.start] === 1) return box.end >= box.start + 32 && { timescale: data.readUInt32BE(box.start + 20), duration: Number(data.readBigUInt64BE(box.start + 24)) };
  return box.end >= box.start + 20 && { timescale: data.readUInt32BE(box.start + 12), duration: data.readUInt32BE(box.start + 16) };
}

function measureMp4(data) {
  const top = mp4Boxes(data, 0, data.length);
  if (top[0]?.type !== 'ftyp') return null;
  let best = 0, trackScale = 0;
  const note = (header) => {
    if (header?.timescale > 0) best = Math.max(best, (header.duration * 1000) / header.timescale);
  };
  for (const moov of top.filter((box) => box.type === 'moov')) {
    for (const mvhd of mp4Find(data, moov, 'mvhd')) note(mp4Header(data, mvhd));
    for (const trak of mp4Find(data, moov, 'trak'))
      for (const mdia of mp4Find(data, trak, 'mdia'))
        for (const mdhd of mp4Find(data, mdia, 'mdhd')) {
          const header = mp4Header(data, mdhd);
          if (header?.timescale > 0) trackScale ||= header.timescale;
          note(header);
        }
  }
  // Fragmented MP4 (MediaRecorder): the moov length is 0, the samples are in moof/trun.
  if (trackScale) {
    for (const moof of top.filter((box) => box.type === 'moof'))
      for (const traf of mp4Find(data, moof, 'traf')) {
        const tfhd = mp4Find(data, traf, 'tfhd')[0], tfdt = mp4Find(data, traf, 'tfdt')[0];
        let ticks = 0, defaultDuration = 0;
        if (tfhd) {
          const flags = data.readUIntBE(tfhd.start + 1, 3);
          let at = tfhd.start + 8;
          if (flags & 0x1) at += 8;
          if (flags & 0x2) at += 4;
          if (flags & 0x8) defaultDuration = data.readUInt32BE(at);
        }
        if (tfdt) ticks = data[tfdt.start] === 1 ? Number(data.readBigUInt64BE(tfdt.start + 4)) : data.readUInt32BE(tfdt.start + 4);
        for (const trun of mp4Find(data, traf, 'trun')) {
          const flags = data.readUIntBE(trun.start + 1, 3), count = data.readUInt32BE(trun.start + 4);
          let at = trun.start + 8;
          if (flags & 0x1) at += 4;
          if (flags & 0x4) at += 4;
          const stride = 4 * ((flags & 0x100 ? 1 : 0) + (flags & 0x200 ? 1 : 0) + (flags & 0x400 ? 1 : 0) + (flags & 0x800 ? 1 : 0));
          if (at + stride * count > trun.end) return null;
          for (let i = 0; i < count; i += 1) ticks += flags & 0x100 ? data.readUInt32BE(at + i * stride) : defaultDuration;
        }
        best = Math.max(best, (ticks * 1000) / trackScale);
      }
  }
  return best > 0 && Number.isFinite(best) ? Math.round(best) : null;
}

const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
function measureAac(data) {
  let pos = 0, samples = 0, rate = 0, frames = 0;
  while (pos + 7 <= data.length && frames < MAX_STEPS) {
    if (data[pos] !== 0xff || (data[pos + 1] & 0xf0) !== 0xf0) return null;
    const frameRate = ADTS_RATES[(data[pos + 2] >> 2) & 0xf];
    const length = ((data[pos + 3] & 3) << 11) | (data[pos + 4] << 3) | (data[pos + 5] >> 5);
    if (!frameRate || length < 7 || (rate && frameRate !== rate)) return null;
    rate = frameRate;
    samples += 1024 * ((data[pos + 6] & 3) + 1);
    pos += length;
    frames += 1;
  }
  return frames && rate ? Math.round((samples * 1000) / rate) : null;
}

export function measureVoiceDurationMs(mime, data) {
  if (!Buffer.isBuffer(data)) return null;
  try {
    if (mime === 'audio/webm') return measureWebm(data);
    if (mime === 'audio/ogg') return measureOgg(data);
    if (mime === 'audio/mp4') return measureMp4(data);
    if (mime === 'audio/aac') return measureAac(data);
  } catch { /* truncated or malformed container: unmeasurable */ }
  return null;
}
