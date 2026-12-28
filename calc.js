'use strict';
// The measuring itself, without anything from the screen, so that test.js can run it.
// A picture is { w, h, data (one number per pixel), top (highest number the file format can hold, or null), step (smallest difference), od }.
// A row of bands is { kind: 'band' | 'total', bg, dark, w, h, boxes: [{ x, y }] }; x and y are the middle of a box, and all boxes in a row have the same size.
const Calc = {
  RIM: 0.15,        // part of the box on each side that is used for the background
  TOLERANCE: 0.2,   // how far signal per µg may differ from the mean of a proportional range

  // ---------- pictures ----------
  // Raw numbers of a decoded file to one number per pixel. Colours are averaged, as ImageJ does.
  picture({ w, h, channels, data, bits, float }, squareRoot = null) {
    let grey = data;
    if (channels === 3) { grey = new Float32Array(w * h); for (let i = 0, p = 0; i < grey.length; i++, p += 3) grey[i] = (data[p] + data[p + 1] + data[p + 2]) / 3; }
    let top = float ? null : 2 ** bits - 1, step = float ? 0 : 1;
    if (squareRoot) { grey = Float64Array.from(grey, (v) => v * v * squareRoot); top = top * top * squareRoot; step = 0; } // .gel files of GE/Molecular Dynamics store the square root
    return { w, h, data: grey, top, step, od: false };
  },
  // Pixel to signal: more is always more protein. od: optical density of a scanned film or stained gel.
  signal(pic, dark) {
    const { data, top } = pic;
    if (pic.od && top) return (i) => -Math.log10((Math.max(0, data[i]) + 1) / (top + 1));
    return dark ? (i) => -data[i] : (i) => data[i];
  },
  sort: (a) => Float64Array.from(a).sort(),
  median(a) { if (!a.length) return NaN; const s = Calc.sort(a), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  // Mean of the middle 60%: as robust as a median, without its rounding to whole grey values.
  middle(a) { const s = Calc.sort(a), k = Math.floor(s.length * 0.2); let t = 0; for (let i = k; i < s.length - k; i++) t += s[i]; return t / (s.length - 2 * k); },
  mean: (a) => a.reduce((x, y) => x + y, 0) / a.length,
  sd(a) { if (a.length < 2) return null; const m = Calc.mean(a); return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1)); },
  // Are the bands darker than what is around them? Compares how far the extremes in a rectangle are from its median.
  isDark(pic, r) {
    const v = [], skip = Math.max(1, Math.floor(Math.sqrt(r.w * r.h / 2e5)));
    for (let y = r.y; y < r.y + r.h; y += skip) for (let x = r.x; x < r.x + r.w; x += skip) v.push(pic.data[y * pic.w + x]);
    const s = Calc.sort(v), at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return at(0.5) - at(0.01) > at(0.99) - at(0.5);
  },
  smooth(a, r) {
    if (r < 1) return Float64Array.from(a);
    const out = new Float64Array(a.length), sum = [0];
    for (let i = 0; i < a.length; i++) sum.push(sum[i] + a[i]);
    for (let i = 0; i < a.length; i++) { const p = Math.max(0, i - r), q = Math.min(a.length, i + r + 1); out[i] = (sum[q] - sum[p]) / (q - p); }
    return out;
  },

  // ---------- finding the lanes in a rectangle that the user has drawn ----------
  // count: the number of lanes, or null to estimate it. Returns { w, h, boxes, dark }.
  findLanes(pic, rect, count = null, kind = 'band', dark = pic.od || Calc.isDark(pic, rect)) {
    const sig = Calc.signal(pic, dark), { x: X, y: Y, w: W, h: H } = rect, plain = (x, y) => sig((Y + y) * pic.w + X + x);
    // A background that runs from top to bottom would look like a band, so that slope is taken out first.
    const end = Math.max(1, Math.round(H * 0.06)), level = (from) => { const v = []; for (let y = from; y < from + end; y++) for (let x = 0; x < W; x++) v.push(plain(x, y)); return Calc.median(v); };
    const slope = kind === 'total' || H <= end ? 0 : (level(H - end) - level(0)) / (H - end), at = (x, y) => plain(x, y) - slope * y;
    // Strength per column: for bands the highest part of the column, for total protein its mean; each above the level between lanes.
    const col = new Float64Array(W), v = Math.max(1, Math.round(H / 40));
    for (let x = 0; x < W; x++) {
      const c = new Float64Array(H);
      for (let y = 0; y < H; y++) c[y] = at(x, y);
      if (kind === 'total') col[x] = Calc.mean(c);
      else { const s = Calc.smooth(c, v); col[x] = s.reduce((a, b) => Math.max(a, b), -Infinity) - Calc.median(s); }
    }
    const strength = Calc.smooth(col, Math.max(1, Math.round(W / 200)));
    const sorted = Calc.sort(strength), low = sorted[Math.floor(W * 0.05)], high = sorted[W - 1 - Math.floor(W * 0.01)];
    const s = strength.map((x) => x - low);
    let runs = [];
    const jumps = Calc.median(Array.from(s.slice(1), (x, i) => Math.abs(x - s[i])));
    const limit = Math.max((high - low) * 0.025, jumps * 6);
    for (let x = 0, from = -1; x <= W; x++) {
      if (x < W && s[x] > limit) { if (from < 0) from = x; } else if (from >= 0) { runs.push({ from, to: x }); from = -1; }
    }
    // Neighbours that touch: split where the signal drops clearly between two tops.
    runs = runs.flatMap(({ from, to }) => {
      const cuts = [from];
      for (let x = from + 1, top = s[from], dip = from; x < to; x++) {
        if (s[x] < s[dip]) dip = x;
        if (s[dip] < top * 0.6 && s[x] > s[dip] * 1.7) { cuts.push(dip); top = s[x]; dip = x; }
        if (s[x] > top) { top = s[x]; dip = x; }
      }
      return cuts.map((c, i) => {
        // Each run ends where its own signal falls to an eighth, so that a halo does not make it wider.
        let a = c, b = cuts[i + 1] ?? to, most = 0;
        for (let x = a; x < b; x++) most = Math.max(most, s[x]);
        while (s[a] < most * 0.12) a++;
        while (s[b - 1] < most * 0.12) b--;
        return { from: a, to: b };
      });
    });
    // An air bubble or a speck can cut one band in two: join pieces that together are no wider than an ordinary band.
    const widths = Calc.sort(runs.map((r) => r.to - r.from)), ordinary = widths[Math.floor((widths.length - 1) * 0.75)];
    runs = runs.reduce((out, r) => { const last = out.at(-1); if (last && r.to - last.from <= ordinary * 1.45) last.to = r.to; else out.push({ ...r }); return out; }, []);
    const usual = Calc.median(runs.map((r) => r.to - r.from));
    runs = usual < W * 0.012 ? [] : runs.filter((r) => r.to - r.from > usual * 0.35); // many tiny peaks are only noise
    const heart = (a, b) => { let m = 0, t = 0; for (let x = a; x < b; x++) { const z = Math.max(0, s[x] - limit / 2); m += z; t += z * (x + 0.5); } return m ? t / m : null; };
    let centres = runs.map((r) => heart(r.from, r.to));
    const gaps = centres.slice(1).map((c, i) => c - centres[i]);
    const least = Math.min(...gaps), steps = gaps.every((g) => Math.abs(g / least - Math.round(g / least)) < 0.22);
    let pitch = !gaps.length ? W : steps ? least : Math.min(Calc.median(gaps), 1.4 * least);
    if (count === null) { // an open place of two or more steps holds lanes without a visible band
      const all = [];
      centres.forEach((c, i) => {
        if (i) { const n = Math.round((c - centres[i - 1]) / pitch); for (let k = 1; k < n; k++) all.push(centres[i - 1] + (k * (c - centres[i - 1])) / n); }
        all.push(c);
      });
      centres = all.length ? all : [W / 2];
    } else if (centres.length !== count) {
      // An even grid, moved to where most signal lies on the lanes and least between them; then each lane to its own middle.
      const sum = [0];
      for (const x of s) sum.push(sum.at(-1) + x);
      const part = (a, b) => { a = Math.max(0, Math.round(a)); b = Math.min(W, Math.round(b)); return b > a ? sum[b] - sum[a] : 0; };
      let best = { score: -Infinity };
      for (let p = W / count * 0.6; p <= W / count * 1.12; p += Math.max(0.25, W / count / 150)) {
        for (let first = p * 0.35; first + (count - 1) * p <= W - p * 0.35; first += Math.max(1, p / 30)) {
          let score = 0;
          for (let k = 0; k < count; k++) { const c = first + k * p; score += 2 * part(c - p / 4, c + p / 4) - part(c - p / 2, c + p / 2); }
          if (score > best.score) best = { score, first, p };
        }
      }
      if (best.p === undefined) best = { first: W / count / 2, p: W / count };
      pitch = best.p;
      centres = Array.from({ length: count }, (_, k) => {
        const c = best.first + k * pitch, a = Math.max(0, Math.round(c - pitch / 2)), b = Math.min(W, Math.round(c + pitch / 2));
        return Math.max(c - pitch / 4, Math.min(c + pitch / 4, heart(a, b) ?? c));
      });
    }
    const n = centres.length;
    if (n > 1) pitch = (centres[n - 1] - centres[0]) / (n - 1);
    const nearest = n > 1 ? Math.min(...centres.slice(1).map((c, i) => c - centres[i])) : W;
    const wide = Calc.sort(runs.map((r) => r.to - r.from))[Math.floor((runs.length - 1) * 0.8)] ?? pitch;
    const w = Math.max(3, Math.floor(Math.min(kind === 'total' ? pitch * 0.96 : wide * 1.1 + 2, nearest, W)));
    if (kind === 'total') return { w, h: H, dark, boxes: centres.map((c) => ({ x: X + c, y: Y + H / 2 })) };

    // Height: find the band in each lane, then one height that holds the tallest band plus room for the background.
    const lanes = centres.map((c) => {
      const row = new Float64Array(H), a = Math.max(0, Math.round(c - w * 0.3)), b = Math.min(W, Math.round(c + w * 0.3) + 1);
      for (let y = 0; y < H; y++) { let t = 0; for (let x = a; x < b; x++) t += at(x, y); row[y] = t / (b - a); }
      const p = Calc.smooth(row, Math.max(1, Math.round(H / 60))), base = Calc.median(p);
      let top = 0;
      for (let y = 1; y < H; y++) if (p[y] > p[top]) top = y;
      const peak = p[top] - base;
      let up = top, down = top;
      while (up > 0 && p[up] - base > peak * 0.08) up--;
      while (down < H - 1 && p[down] - base > peak * 0.08) down++;
      return { peak, y: (up + down + 1) / 2, tall: down - up };
    });
    const strongest = Math.max(...lanes.map((l) => l.peak)), clear = lanes.filter((l) => l.peak > strongest * 0.05);
    const tall = Calc.sort(clear.map((l) => l.tall))[Math.floor((clear.length - 1) * 0.8)] ?? H / 2;
    const h = Math.max(5, Math.min(H, Math.ceil(tall / (1 - 2 * Calc.RIM - 0.08))));
    const boxes = centres.map((c, i) => {
      let { peak, y } = lanes[i];
      if (peak <= strongest * 0.05) { // no clear band: the height of the neighbours
        const near = lanes.map((l, k) => ({ l, d: Math.abs(k - i) })).filter((q) => q.l.peak > strongest * 0.05).sort((a, b) => a.d - b.d).slice(0, 2);
        y = near.length ? Calc.mean(near.map((q) => q.l.y)) : H / 2;
      }
      return { x: X + c, y: Y + Math.max(h / 2, Math.min(H - h / 2, y)) };
    });
    return { w, h, dark, boxes };
  },

  // ---------- measuring ----------
  edges(pic, row, box) { // whole pixels, inside the picture
    const w = Math.min(Math.round(row.w), pic.w), h = Math.min(Math.round(row.h), pic.h);
    return { w, h, x: Math.max(0, Math.min(pic.w - w, Math.round(box.x - w / 2))), y: Math.max(0, Math.min(pic.h - h, Math.round(box.y - h / 2))) };
  },
  // The signal from which pixels count as saturated, or null. Either the end of the file format,
  // or a pile of pixels at exactly the highest value, which a camera with fewer bits or a contrast change leaves behind.
  ceiling(pic, row) {
    const sig = Calc.signal(pic, row.dark), all = [];
    for (const b of row.boxes) { const e = Calc.edges(pic, row, b); for (let y = e.y; y < e.y + e.h; y++) for (let x = e.x; x < e.x + e.w; x++) all.push(sig(y * pic.w + x)); }
    if (!all.length) return null;
    const s = Calc.sort(all), max = s.at(-1), usual = s[s.length >> 1];
    const one = (value) => Calc.signal({ ...pic, data: [value] }, row.dark)(0);
    if (pic.top !== null) {
      const end = one(row.dark || pic.od ? 0 : pic.top), near = pic.top === 255 ? one(row.dark || pic.od ? 1 : 254) : end;
      if (max >= near) return near;
    }
    if (pic.od) return null;
    const bin = Math.max(pic.step, (max - usual) * 0.002);
    if (!(bin > 0)) return null;
    const count = (a, b) => { let n = 0; for (let i = s.length - 1; i >= 0 && s[i] > a; i--) if (s[i] <= b) n++; return n; };
    const pile = count(max - bin * 0.999, max), next = count(max - bin * 4.999, max - bin * 0.999) / 4;
    return pile >= 12 && pile > 6 * next ? max - bin * 0.999 : null;
  },
  // One box: volume = sum of all pixels above the background.
  box(pic, row, box, ceiling = Calc.ceiling(pic, row)) {
    const sig = Calc.signal(pic, row.dark), e = Calc.edges(pic, row, box), { w, h } = e;
    const at = (x, y) => sig((e.y + y) * pic.w + e.x + x), sides = row.bg === 'sides';
    const long = sides ? w : h, across = sides ? h : w, get = sides ? (i, j) => at(i, j) : (i, j) => at(j, i); // i runs from rim to rim
    const rim = Math.max(1, Math.round(long * Calc.RIM)), A = [], B = [];
    for (let i = 0; i < rim; i++) for (let j = 0; j < across; j++) { A.push(get(i, j)); B.push(get(long - 1 - i, j)); }
    const a = Calc.middle(A), b = Calc.middle(B);
    const [from, to] = row.bg === 'none' ? [Calc.zero(pic, row), Calc.zero(pic, row)] : row.bg === 'low' ? [Math.min(a, b), Math.min(a, b)] : [a, b];
    const middleA = (rim - 1) / 2, reach = Math.max(1, long - 1 - 2 * middleA);
    const under = (i) => from + ((to - from) * (i - middleA)) / reach;
    let volume = 0, raw = 0, saturated = 0, peak = -Infinity;
    const profile = [], zero = Calc.zero(pic, row);
    for (let i = 0; i < long; i++) {
      let t = 0;
      for (let j = 0; j < across; j++) { const v = get(i, j); t += v; if (ceiling !== null && v >= ceiling) saturated++; }
      raw += t - zero * across;
      volume += t - under(i) * across;
      profile.push({ signal: t / across, under: under(i) });
      peak = Math.max(peak, t / across - under(i));
    }
    // How much the volume of an empty box would vary, from the noise in the rims.
    const sdOf = (r) => { const s = Calc.sort(r); return (s[Math.floor(s.length * 0.84)] - s[Math.floor(s.length * 0.16)]) / 2; };
    const noise = Math.max((sdOf(A) + sdOf(B)) / 2, pic.step / Math.sqrt(12)) * Math.sqrt(w * h + (w * h) ** 2 / (A.length + B.length));
    const flags = [];
    if (saturated >= 3) flags.push('saturated');
    if (row.bg !== 'none' && volume < 3 * noise) flags.push('faint');
    else if (!sides && row.bg !== 'none' && rim > 1) {
      // Signal that still rises inside a rim belongs to a band that does not fit, or to a neighbour.
      const half = rim >> 1, part = (r, p, q) => Calc.middle(r.slice(p * across, q * across));
      const rise = Math.max(part(A, rim - half, rim) - part(A, 0, half), part(B, rim - half, rim) - part(B, 0, half), part(A, 0, half) - part(A, rim - half, rim), part(B, 0, half) - part(B, rim - half, rim));
      if (rise > 0.12 * peak) flags.push('edge');
    }
    return { ...e, volume, raw, background: raw - volume, saturated: saturated / (w * h), noise, flags, profile };
  },
  // What "no signal" is without a background: black for light bands, white for dark ones.
  zero: (pic, row) => (pic.od || !row.dark ? 0 : -(pic.top ?? 0)),
  row(pic, row) {
    const ceiling = Calc.ceiling(pic, row), out = row.boxes.map((b) => Calc.box(pic, row, b, ceiling));
    out.forEach((m, i) => { if (row.boxes.some((b, k) => k !== i && Math.abs(b.x - row.boxes[i].x) < row.w - 1 && Math.abs(b.y - row.boxes[i].y) < row.h - 1)) m.flags.push('overlap'); });
    return out;
  },

  // ---------- comparing lanes ----------
  // volumes and reference: one number per lane, or null for a lane that does not take part. groups: a name per lane, or ''.
  // Returns per lane the ratio and the value relative to the mean of the base group, and per group mean and SD.
  compare(volumes, reference, groups, base) {
    const ratio = volumes.map((v, i) => (v === null || !groups[i] ? null : !reference ? v : reference[i] > 0 ? v / reference[i] : null));
    const names = [...new Set(groups.filter((g, i) => g && ratio[i] !== null))];
    const inBase = ratio.filter((r, i) => r !== null && groups[i] === base), one = inBase.length ? Calc.mean(inBase) : NaN;
    const relative = ratio.map((r) => (r === null || !(one > 0) ? null : r / one));
    return { ratio, relative, groups: names.map((name) => {
      const v = relative.filter((r, i) => r !== null && groups[i] === name);
      return { name, n: v.length, mean: v.length ? Calc.mean(v) : null, sd: Calc.sd(v), values: v };
    }) };
  },
  cv(a) { const v = a.filter((x) => x !== null); return v.length > 1 ? (Calc.sd(v) / Calc.mean(v)) * 100 : null; },
  // Dilution series: over which loads is the signal proportional to the load? Dividing by a loading control is only right there.
  // Takes the longest run of at least three successive loads whose signal per µg stays within TOLERANCE of its mean.
  // broken: true for a lane that cannot be right, such as a saturated one; its load never belongs to the range.
  linear(loads, volumes, broken = []) {
    const by = new Map(), wrong = new Set(loads.filter((_, i) => broken[i]));
    loads.forEach((l, i) => { if (l > 0 && volumes[i] !== null) by.set(l, [...(by.get(l) ?? []), volumes[i]]); });
    const points = [...by].sort((a, b) => a[0] - b[0]).map(([load, v]) => ({ load, volume: Calc.mean(v), per: Calc.mean(v) / load }));
    if (points.length < 3) return null;
    let best = null;
    for (let i = 0; i < points.length; i++) for (let j = i + 3; j <= points.length; j++) {
      const run = points.slice(i, j), per = Calc.mean(run.map((p) => p.per)), off = Math.max(...run.map((p) => Math.abs(p.per / per - 1)));
      if (per > 0 && !run.some((p) => wrong.has(p.load)) && off <= Calc.TOLERANCE && (!best || run.length > best.run.length || (run.length === best.run.length && off < best.off))) best = { run, per, off };
    }
    points.forEach((p) => { p.ok = !!best && best.run.includes(p); });
    return { points, range: best && { from: best.run[0], to: best.run.at(-1), per: best.per } };
  },
};
globalThis.Calc = Calc;
