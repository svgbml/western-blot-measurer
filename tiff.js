'use strict';
// Reads and writes TIFF, the format most microscope software exports and browsers cannot open.
// Follows the TIFF 6.0 specification, plus the ways ImageJ and OME store the pixel size.
const Tiff = {
  isTiff: (b) => b.length > 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42)),
  isBigTiff: (b) => b.length > 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 43) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 43)),

  // Returns { layers, scale }. A layer is one picture in the file: a page, or one sample of a page with loose channels.
  open(buffer) {
    const v = new DataView(buffer), bytes = new Uint8Array(buffer);
    if (Tiff.isBigTiff(bytes)) throw new TiffError('bigtiff');
    if (!Tiff.isTiff(bytes)) throw new TiffError('broken');
    const le = bytes[0] === 0x49, ifds = [], seen = new Set();
    try {
      for (let at = v.getUint32(4, le); at && !seen.has(at) && ifds.length < 5000;) {
        seen.add(at);
        const n = v.getUint16(at, le), tags = {};
        for (let i = 0; i < n; i++) {
          const p = at + 2 + i * 12, type = v.getUint16(p + 2, le), count = v.getUint32(p + 4, le);
          const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 }[type];
          if (!size) continue;
          const from = size * count <= 4 ? p + 8 : v.getUint32(p + 8, le);
          if (from + size * count > buffer.byteLength) continue; // a damaged tag; a needed one is reported in read()
          tags[v.getUint16(p, le)] = { type, count, from };
        }
        ifds.push(tags);
        at = v.getUint32(at + 2 + n * 12, le);
      }
    } catch { if (!ifds.length) throw new TiffError('broken'); }
    const file = { v, bytes, le };
    const pages = ifds.filter((d) => !(Tiff.tag(file, d, 254, [0])[0] & 5)); // skip thumbnails and masks
    if (!pages.length) throw new TiffError('broken');
    const layers = pages.flatMap((d) => {
      const spp = Tiff.tag(file, d, 277, [1])[0], photo = Tiff.tag(file, d, 262, [1])[0];
      return photo <= 1 && spp > 1 && !d[338] ? Array.from({ length: spp }, (_, sample) => ({ d, sample })) : [{ d, sample: 0 }];
    });
    return { file, layers, scale: Tiff.scale(file, pages[0]) };
  },

  tag({ v, le }, d, id, fallback) {
    const e = d[id];
    if (!e) return fallback;
    const { type, count, from } = e, out = [];
    for (let i = 0; i < count; i++) {
      if (type === 3) out.push(v.getUint16(from + i * 2, le));
      else if (type === 4 || type === 13) out.push(v.getUint32(from + i * 4, le));
      else if (type === 5) out.push(v.getUint32(from + i * 8, le) / v.getUint32(from + i * 8 + 4, le));
      else out.push(v.getUint8(from + i));
    }
    return out;
  },
  text({ bytes }, d, id) {
    const e = d[id];
    if (!e) return '';
    const raw = bytes.subarray(e.from, e.from + e.count);
    let s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { s = new TextDecoder('windows-1252').decode(raw); }
    return s.replace(/\0+$/, '');
  },

  // Micrometres per pixel, and where that number came from. Null if the file does not say.
  scale(file, d) {
    const text = Tiff.text(file, d, 270), [x] = Tiff.tag(file, d, 282, [0]), [y] = Tiff.tag(file, d, 283, [x]), unit = Tiff.tag(file, d, 296, [2])[0];
    const same = (a, b) => Math.abs(a - b) <= 0.005 * a;
    const ok = (um, from) => (um > 0 && Number.isFinite(um) ? { um, from } : null);
    if (/<OME[\s>]/.test(text)) {
      const pixels = text.match(/<(?:\w+:)?Pixels\b[^>]*>/)?.[0] ?? '';
      const at = (k) => pixels.match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`))?.[1];
      const size = (k) => Number(at(k)) * (Tiff.micrometres(at(k + 'Unit') ?? 'µm') ?? NaN);
      const [sx, sy] = [size('PhysicalSizeX'), size('PhysicalSizeY')];
      return at('PhysicalSizeX') && (at('PhysicalSizeY') === undefined || same(sx, sy)) ? ok(sx, 'ome') : null;
    }
    if (/^ImageJ=/.test(text)) {
      const u = Tiff.micrometres(text.match(/^unit=(.*)$/m)?.[1] ?? '');
      return u && x && same(x, y) ? ok(u / x, 'imagej') : null;
    }
    // Without a known program, the resolution is usually a printing setting such as 72 or 300 dpi.
    // Above 2540 dpi (10 µm per pixel) it can hardly be that, so then it is offered, with the request to check it.
    const um = unit === 3 ? 1e4 / x : unit === 2 ? 25400 / x : NaN;
    return um < 10 && same(x, y) ? ok(um, 'resolution') : null;
  },
  micrometres(unit) {
    const u = unit.trim().replace(/\\u00[bB]5/g, 'µ').replace(/&#(?:181|x0*b5|956|x0*3bc);/gi, 'µ').replace(/μ/g, 'µ').toLowerCase();
    return { µm: 1, um: 1, micron: 1, microns: 1, micrometer: 1, micrometre: 1, nm: 1e-3, nanometer: 1e-3, mm: 1e3, millimeter: 1e3, cm: 1e4, m: 1e6, inch: 25400, in: 25400, å: 1e-4 }[u] ?? null;
  },

  // Returns { w, h, channels: 1 or 3, data, bits, float }. White is always the highest number.
  async read({ file, layers }, index) {
    const { d, sample } = layers[index], tag = (id, f) => Tiff.tag(file, d, id, f), { le } = file;
    const [w] = tag(256, [0]), [h] = tag(257, [0]), bitsAll = tag(258, [1]), bits = bitsAll[0], compression = tag(259, [1])[0], photo = tag(262, [1])[0];
    const spp = tag(277, [1])[0], planar = tag(284, [1])[0] === 2, predictor = tag(317, [1])[0], format = tag(339, [1])[0];
    if (!w || !h) throw new TiffError('broken');
    if (![1, 5, 8, 32773, 32946].includes(compression)) throw new TiffError('compression');
    if (![0, 1, 2, 3].includes(photo) || (photo === 2 && spp < 3) || bitsAll.some((b) => b !== bits) || (format === 2)) throw new TiffError('kind');
    const float = format === 3;
    if (!(float ? bits === 32 : bits === 8 || bits === 16 || bits === 32) || (photo === 3 && bits > 16)) throw new TiffError('bits');
    if (![1, 2].includes(predictor) || (predictor === 2 && float) || (predictor === 2 && bits === 32)) throw new TiffError('compression');
    if (w > 16384 || h > 16384 || w * h > 2e8) throw new TiffError('large');

    const tiled = !!d[322], tw = tiled ? tag(322)[0] : w, th = tiled ? tag(323)[0] : Math.min(tag(278, [h])[0], h);
    const starts = tag(tiled ? 324 : 273), counts = tag(tiled ? 325 : 279, null);
    if (!starts || !tw || !th) throw new TiffError('broken');
    const across = Math.ceil(w / tw), down = Math.ceil(h / th), each = planar ? 1 : spp, B = bits / 8;
    const channels = photo === 2 ? 3 : 1, picks = channels === 3 ? [0, 1, 2] : [sample];
    const Type = float ? Float32Array : bits === 8 ? Uint8Array : bits === 16 ? Uint16Array : Uint32Array;
    const data = new Type(w * h * channels);
    for (let plane = 0; plane < (planar ? spp : 1); plane++) {
      if (planar && !picks.includes(plane)) continue;
      for (let k = 0; k < across * down; k++) {
        const i = plane * across * down + k, x0 = (k % across) * tw, y0 = Math.floor(k / across) * th;
        const rows = tiled ? th : Math.min(th, h - y0), rowBytes = tw * each * B, need = rows * rowBytes;
        const size = counts ? counts[i] : need;
        if (starts[i] === undefined || starts[i] + (compression === 1 ? Math.max(size, need) : 0) > file.bytes.length) throw new TiffError('broken');
        let raw = file.bytes.subarray(starts[i], starts[i] + size);
        if (compression === 1) raw = file.bytes.subarray(starts[i], starts[i] + need);
        else if (compression === 5) raw = Tiff.lzw(raw, need);
        else if (compression === 32773) raw = Tiff.packBits(raw, need);
        else raw = await Tiff.inflate(raw, need);
        const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const at = float ? (p) => view.getFloat32(p, le) : bits === 8 ? (p) => raw[p] : bits === 16 ? (p) => view.getUint16(p, le) : (p) => view.getUint32(p, le);
        const row = new Type(tw * each), mask = 2 ** bits - 1;
        for (let y = 0; y < rows && y0 + y < h; y++) {
          for (let n = 0; n < row.length; n++) row[n] = at(y * rowBytes + n * B);
          if (predictor === 2) for (let n = each; n < row.length; n++) row[n] = (row[n] + row[n - each]) & mask;
          for (let x = 0; x < tw && x0 + x < w; x++) {
            const to = ((y0 + y) * w + x0 + x) * channels;
            if (planar) data[to + (channels === 3 ? plane : 0)] = row[x];
            else for (let c = 0; c < channels; c++) data[to + c] = row[x * each + picks[c]];
          }
        }
      }
    }
    if (photo === 3) return Tiff.palette(data, w, h, tag(320, []));
    if (photo === 0) { const top = float ? data.reduce((a, b) => Math.max(a, b), -Infinity) : 2 ** bits - 1; for (let i = 0; i < data.length; i++) data[i] = top - data[i]; }
    return { w, h, channels, data, bits, float };
  },
  palette(index, w, h, map) {
    const n = map.length / 3, data = new Uint8Array(w * h * 3);
    if (!n) throw new TiffError('broken');
    // Some programs store the colours as 0 to 255 instead of 0 to 65535.
    const shift = map.some((x) => x > 255) ? 8 : 0;
    for (let i = 0; i < index.length; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = map[index[i] + c * n] >> shift;
    return { w, h, channels: 3, data, bits: 8, float: false };
  },

  async inflate(raw, need) {
    const out = new Uint8Array(need);
    let at = 0;
    try {
      const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      for (let r; at < need && !(r = await reader.read()).done;) { const part = r.value.subarray(0, need - at); out.set(part, at); at += part.length; }
      reader.cancel().catch(() => {});
    } catch { /* bytes after the picture data give an error too; only a shortage is a problem */ }
    if (at < need) throw new TiffError('broken');
    return out;
  },
  packBits(raw, need) {
    const out = new Uint8Array(need);
    let at = 0;
    for (let i = 0; i < raw.length && at < need;) {
      const n = (raw[i++] << 24) >> 24;
      if (n >= 0) { out.set(raw.subarray(i, i + Math.min(n + 1, need - at)), at); i += n + 1; at += n + 1; }
      else if (n !== -128) { out.fill(raw[i++], at, Math.min(at + 1 - n, need)); at += 1 - n; }
    }
    if (at < need) throw new TiffError('broken');
    return out;
  },
  lzw(raw, need) {
    const out = new Uint8Array(need), prefix = new Uint16Array(4097), last = new Uint8Array(4097), length = new Uint16Array(4097);
    for (let i = 0; i < 256; i++) { last[i] = i; length[i] = 1; }
    let at = 0, next = 258, width = 9, old = -1, bits = 0, have = 0;
    const write = (code) => { // writes the bytes of a code and returns the first one
      const n = length[code];
      let c = code;
      for (let i = n - 1; i >= 0; i--) { if (at + i < need) out[at + i] = last[c]; if (i) c = prefix[c]; }
      at += n;
      return last[c];
    };
    for (let i = 0; at < need;) {
      while (have < width && i < raw.length) { bits = ((bits << 8) | raw[i++]) & 0xffffff; have += 8; }
      if (have < width) break;
      const code = (bits >> (have - width)) & ((1 << width) - 1);
      have -= width;
      if (code === 257) break;
      if (code === 256) { next = 258; width = 9; old = -1; continue; }
      if (old < 0) { if (code > 255) throw new TiffError('broken'); write(code); }
      else {
        if (code > next || next > 4096) throw new TiffError('broken');
        prefix[next] = old;
        length[next] = length[old] + 1;
        if (code < next) last[next] = write(code);
        else { let c = old; while (length[c] > 1) c = prefix[c]; last[next] = last[c]; write(code); }
        next++;
      }
      old = code;
      width = next >= 2047 ? 12 : next >= 1023 ? 11 : next >= 511 ? 10 : 9;
    }
    if (at < need) throw new TiffError('broken');
    return out;
  },

  // An uncompressed RGB file with its resolution, from RGBA pixels.
  write(rgba, w, h, dpi) {
    const head = 8 + 2 + 12 * 12 + 4 + 6 + 16, size = w * h * 3, buffer = new ArrayBuffer(head + size), v = new DataView(buffer), out = new Uint8Array(buffer);
    const extra = 8 + 2 + 12 * 12 + 4;
    v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, 12, true);
    [[256, 4, 1, w], [257, 4, 1, h], [258, 3, 3, extra], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, head], [277, 3, 1, 3], [278, 4, 1, h], [279, 4, 1, size], [282, 5, 1, extra + 6], [283, 5, 1, extra + 14], [296, 3, 1, 2]]
      .forEach(([id, type, count, value], i) => { const p = 10 + i * 12; v.setUint16(p, id, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, count, true); v.setUint32(p + 8, value, true); });
    for (let i = 0; i < 3; i++) v.setUint16(extra + i * 2, 8, true);
    for (const p of [extra + 6, extra + 14]) { v.setUint32(p, dpi, true); v.setUint32(p + 4, 1, true); }
    for (let i = 0, p = head; i < w * h * 4; i += 4) { out[p++] = rgba[i]; out[p++] = rgba[i + 1]; out[p++] = rgba[i + 2]; }
    return buffer;
  },
};
class TiffError extends Error { constructor(code) { super(code); this.code = code; } }
globalThis.Tiff = Tiff;
globalThis.TiffError = TiffError;
