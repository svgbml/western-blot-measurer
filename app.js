'use strict';
// The screen. kit.js supplies $, el, t, num, lang, download, onFiles and start; its Clear button loads the page again.
const MAX_LAYERS = 8, COLOURS = 5;
const SOURCES = ['https://doi.org/10.1007/s12033-013-9672-6', 'https://doi.org/10.1155/2019/5214821', 'https://doi.org/10.1371/journal.pone.0328136'];
let images = [], rows = [], lanes = [], current = 0, message = null;
let refer = null, base = '', selected = null, mode = null, zoom = null, nextColour = 0; // refer: the row to divide by; zoom: null = fit
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, at = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); e.append(...kids); return e; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const colour = (name) => { $('probe').style.color = `var(--${name})`; return getComputedStyle($('probe')).color; };
const nameOf = (row) => row.name || (row.kind === 'total' ? t('total') : t('protein', { n: row.number }));
const laneList = (list) => list.join(', ');

// ---------- opening files ----------
async function decode(file) {
  const buffer = await file.arrayBuffer(), bytes = new Uint8Array(buffer);
  if (Tiff.isTiff(bytes) || Tiff.isBigTiff(bytes)) {
    const tiff = Tiff.open(buffer), out = [], n = Math.min(tiff.layers.length, MAX_LAYERS);
    for (let i = 0; i < n; i++) {
      const { d } = tiff.layers[i];
      const root = Tiff.tag(tiff.file, d, 33445, [0])[0] === 2 ? Tiff.tag(tiff.file, d, 33446, [1])[0] : null;
      out.push({ name: file.name + (n > 1 ? ` (${i + 1})` : ''), pic: Calc.picture(await Tiff.read(tiff, i), root), notes: [] });
    }
    out.forEach((x) => { if (x.pic.top === 255) x.notes.push('note8'); });
    return { list: out, more: tiff.layers.length > n };
  }
  const bitmap = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = el('canvas', { width: bitmap.width, height: bitmap.height }), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0);
  const { data } = g.getImageData(0, 0, c.width, c.height), rgb = new Uint8Array((data.length / 4) * 3);
  for (let i = 0, p = 0; i < data.length; i += 4) { rgb[p++] = data[i]; rgb[p++] = data[i + 1]; rgb[p++] = data[i + 2]; }
  const png = bytes[0] === 0x89 && bytes[1] === 0x50, lossy = (bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes[8] === 0x57 && bytes[9] === 0x45);
  return { list: [{ name: file.name, pic: Calc.picture({ w: c.width, h: c.height, channels: 3, data: rgb, bits: 8, float: false }), notes: [lossy ? 'noteLossy' : png && bytes[24] === 16 ? 'notePng16' : 'note8'] }] };
}
function addImage({ name, pic, notes }) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < pic.data.length; i++) { const v = pic.data[i]; if (v < min) min = v; if (v > max) max = v; }
  const step = Math.max(1, Math.floor(pic.data.length / 2e5)), some = [];
  for (let i = 0; i < pic.data.length; i += step) some.push(pic.data[i]);
  const s = Calc.sort(some), spot = (v) => (max > min ? Math.round(Math.cbrt((v - min) / (max - min)) * 1000) : 0);
  images.push({ name, pic, notes, min, max, black: spot(s[Math.floor(s.length * 0.005)]), white: Math.max(1, spot(s[Math.floor(s.length * 0.998)])), polarity: 'auto', scale: 'linear' });
}
async function open(files) {
  const bad = [], before = images.length;
  let extra = null;
  for (const file of files) {
    try {
      const { list, more } = await decode(file);
      list.forEach(addImage);
      if (more) extra = file.name;
    } catch (e) { bad.push(`${file.name} (${t('e_' + (e.code && TEXT.nl['e_' + e.code] ? e.code : 'broken'))})`); }
  }
  if (images.length > before) { current = before; zoom = null; }
  message = () => { const count = images.length - before, n = t(count === 1 ? 'imageCount' : 'imagesCount', { n: count }); return bad.length ? t('openedBad', { n, bad: bad.join(', ') }) : extra ? t('tooMany', { n: MAX_LAYERS, name: extra }) : t('opened', { n }); };
  render();
}
function openExample() {
  for (const p of Example.pictures()) {
    addImage({ name: p.name, pic: Calc.picture(p), notes: [] });
    addRow('band', p.rect, images.length - 1, Example.loads.length);
  }
  const en = lang === 'en';
  rows[0].name = en ? 'Target protein' : 'Doeleiwit';
  rows[1].name = en ? 'Loading control' : 'Laadcontrole';
  lanes.forEach((l, i) => { l.group = en ? { Controle: 'Control', Behandeld: 'Treated' }[Example.groups[i]] ?? '' : Example.groups[i]; l.load = Example.loads[i]; });
  refer = rows[1];
  base = lanes[0].group;
  current = 0;
  render();
}

// ---------- rows of bands ----------
function find(row, count) {
  const image = images[row.image], forced = image.pic.od || image.polarity === 'dark' ? true : image.polarity === 'light' ? false : undefined;
  Object.assign(row, Calc.findLanes(image.pic, row.rect, count, row.kind, forced));
  row.dirty = true;
}
function addRow(kind, rect, image = current, count = rows.length ? lanes.length : null) {
  const number = rows.filter((r) => r.kind === 'band').reduce((m, r) => Math.max(m, r.number), 0) + 1;
  const row = { kind, rect, image, name: '', number, colour: nextColour++ % COLOURS, bg: kind === 'total' ? 'sides' : 'line' };
  find(row, count);
  if (!rows.length) setLanes(row.boxes.length);
  rows.push(row);
  if (kind === 'total' && !refer) refer = row;
  selected = { row, lane: 0 };
}
const setLanes = (n) => { lanes = Array.from({ length: n }, (_, i) => lanes[i] ?? { skip: false, group: '', load: null }); };
function measure() {
  for (const row of rows) if (row.dirty) { row.m = Calc.row(images[row.image].pic, row); row.dirty = false; }
  const groups = lanes.map((l) => (l.skip ? '' : l.group.trim())), names = [...new Set(groups.filter(Boolean))];
  if (!names.includes(base)) base = names[0] ?? '';
  if (!rows.includes(refer)) refer = null;
  const loads = lanes.map((l) => (l.skip ? null : l.load));
  for (const row of rows) {
    row.volumes = row.m.map((m, i) => (lanes[i].skip ? null : m.volume));
    row.linear = Calc.linear(loads, row.volumes, row.m.map((m) => m.flags.includes('saturated') || m.flags.includes('faint')));
    const range = row.linear?.range;
    row.flags = row.m.map((m, i) => {
      if (lanes[i].skip) return [];
      const outside = range && groups[i] && (m.volume < range.from.volume * (1 - Calc.TOLERANCE) || m.volume > range.to.volume * (1 + Calc.TOLERANCE));
      return outside ? [...m.flags, 'outside'] : m.flags;
    });
  }
  // A lane of the dilution series without a group still gets a ratio, but does not join a group.
  for (const row of rows) row.result = row === refer ? null : Calc.compare(row.volumes, refer?.volumes, groups, base);
  return { groups, names };
}

// ---------- the image ----------
function drawPhoto() {
  const { pic, min, max, black, white } = images[current], c = $('photo'), g = c.getContext('2d');
  c.width = pic.w; c.height = pic.h;
  const out = g.createImageData(pic.w, pic.h), px = new Uint32Array(out.data.buffer);
  const lo = min + (max - min) * (black / 1000) ** 3, hi = min + (max - min) * (white / 1000) ** 3, k = 255 / (hi - lo || 1);
  for (let i = 0; i < px.length; i++) { const v = clamp((pic.data[i] - lo) * k, 0, 255) | 0; px[i] = 0xff000000 | (v << 16) | (v << 8) | v; }
  g.putImageData(out, 0, 0);
}
function layout() {
  if (!images.length) return;
  const { pic } = images[current], fit = Math.min(($('stage').clientWidth || 600) / pic.w, Math.max(320, innerHeight * 0.55) / pic.h), z = zoom ?? fit;
  $('sheet').style.width = `${pic.w * z}px`;
  $('sheet').style.height = `${pic.h * z}px`;
  return z;
}
function setZoom(z) { // keeps the middle of the view in place
  const s = $('stage'), old = layout(), x = (s.scrollLeft + s.clientWidth / 2) / old, y = (s.scrollTop + s.clientHeight / 2) / old;
  zoom = z === null ? null : clamp(z, 0.05, 12);
  const now = layout();
  s.scrollLeft = x * now - s.clientWidth / 2;
  s.scrollTop = y * now - s.clientHeight / 2;
  drawBoxes();
}
function drawBoxes() {
  const { pic } = images[current], z = layout(), root = $('overlay'), focus = document.activeElement?.dataset?.box;
  root.setAttribute('viewBox', `0 0 ${pic.w} ${pic.h}`);
  const px = (n) => n / z;
  root.replaceChildren();
  rows.forEach((row, r) => {
    if (row.image !== current) return;
    const g = svg('g', { class: `c${row.colour}` });
    row.boxes.forEach((b, i) => {
      const e = Calc.edges(pic, row, b), at = { x: e.x, y: e.y, width: e.w, height: e.h }, on = selected?.row === row && selected.lane === i;
      g.append(svg('rect', { ...at, class: 'halo' }));
      const box = svg('rect', { ...at, class: `box${on ? ' on' : ''}${lanes[i].skip ? ' skip' : ''}`, tabindex: 0, role: 'button', 'aria-label': t('boxLabel', { name: nameOf(row), n: i + 1 }), 'data-box': `${r}:${i}` });
      g.append(box, svg('text', { x: e.x + e.w / 2, y: e.y - px(4), 'font-size': px(14), 'stroke-width': px(3), 'text-anchor': 'middle' }, String(i + 1)));
      if (on) g.append(svg('rect', { x: e.x + e.w - px(6), y: e.y + e.h - px(6), width: px(12), height: px(12), class: 'grip', 'data-grip': `${r}:${i}` }));
    });
    root.append(g);
  });
  if (focus) root.querySelector(`[data-box="${focus}"]`)?.focus({ preventScroll: true });
}
function changed(row) { row.dirty = true; drawBoxes(); values(); }
function place(e) { const r = $('overlay').getBoundingClientRect(), { pic } = images[current]; return { x: ((e.clientX - r.left) / r.width) * pic.w, y: ((e.clientY - r.top) / r.height) * pic.h }; }
function setMode(m) {
  mode = m;
  $('addBand').setAttribute('aria-pressed', m === 'band');
  $('addTotal').setAttribute('aria-pressed', m === 'total');
  $('sheet').classList.toggle('draw', !!m);
  $('tip').textContent = t(m === 'band' ? 'tipDraw' : m === 'total' ? 'tipTotal' : rows.length ? 'tipMove' : 'tipFirst');
}
$('overlay').addEventListener('pointerdown', (e) => {
  if (e.button) return;
  const from = place(e), root = $('overlay'), { pic } = images[current], d = e.target.dataset, key = d.box ?? d.grip;
  let move, up = () => {};
  if (mode) {
    const kind = mode, rubber = svg('rect', { class: 'rubber' });
    let rect = null;
    root.append(rubber);
    move = (p) => {
      const x = Math.round(clamp(Math.min(p.x, from.x), 0, pic.w)), y = Math.round(clamp(Math.min(p.y, from.y), 0, pic.h));
      rect = { x, y, w: Math.round(clamp(Math.max(p.x, from.x), 0, pic.w)) - x, h: Math.round(clamp(Math.max(p.y, from.y), 0, pic.h)) - y };
      for (const [k, v] of [['x', rect.x], ['y', rect.y], ['width', rect.w], ['height', rect.h]]) rubber.setAttribute(k, v);
    };
    up = () => {
      message = null;
      setMode(null);
      if (rect && rect.w >= 12 && rect.h >= 8) addRow(kind, rect); else message = () => t('small');
      render();
    };
  } else if (key) {
    const [r, i] = key.split(':').map(Number), row = rows[r], old = row.boxes.map((b) => ({ ...b })), { w, h } = row, b = row.boxes[i];
    selected = { row, lane: i };
    drawBoxes();
    root.querySelector(`[data-box="${key}"]`).focus({ preventScroll: true });
    move = (p) => {
      if (d.grip) { row.w = Math.round(clamp(2 * (p.x - b.x), 3, pic.w)); row.h = Math.round(clamp(2 * (p.y - b.y), 5, pic.h)); }
      else old.forEach((o, k) => { if (k === i || e.shiftKey) row.boxes[k] = { x: clamp(o.x + p.x - from.x, w / 2, pic.w - w / 2), y: clamp(o.y + p.y - from.y, h / 2, pic.h - h / 2) }; });
      changed(row);
    };
  } else {
    const s = $('stage'), start = { x: e.clientX + s.scrollLeft, y: e.clientY + s.scrollTop };
    move = (_, q) => { s.scrollLeft = start.x - q.clientX; s.scrollTop = start.y - q.clientY; };
  }
  e.preventDefault();
  let last = null, frame = 0;
  const run = () => { frame = 0; if (last) move(place(last), last); };
  const onMove = (q) => { if (q.pointerId === e.pointerId) { last = q; frame ||= requestAnimationFrame(run); } };
  const done = (q) => {
    if (q.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', onMove); removeEventListener('pointerup', done); removeEventListener('pointercancel', done);
    cancelAnimationFrame(frame);
    if (last) run();
    up();
  };
  addEventListener('pointermove', onMove); addEventListener('pointerup', done); addEventListener('pointercancel', done);
});
$('overlay').addEventListener('focusin', (e) => {
  const key = e.target.dataset.box;
  if (!key) return;
  const [r, i] = key.split(':').map(Number);
  if (selected?.row === rows[r] && selected.lane === i) return;
  selected = { row: rows[r], lane: i };
  drawBoxes();
});
$('overlay').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || !e.target.dataset.box) return;
  e.preventDefault();
  const [r, i] = e.target.dataset.box.split(':').map(Number), row = rows[r], { pic } = images[current];
  row.boxes = row.boxes.map((b, k) => (k === i || e.shiftKey ? { x: clamp(b.x + step[0], row.w / 2, pic.w - row.w / 2), y: clamp(b.y + step[1], row.h / 2, pic.h - row.h / 2) } : b));
  changed(row);
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode && !$('about').open) setMode(null); });

// ---------- the table with one column per lane ----------
const cell = {}; // the parts that change while a box moves
function drawTable() {
  const options = (keys, now, prefix) => keys.map((k) => el('option', { value: k, selected: k === now }, t(prefix + k)));
  const head = el('tr', {}, el('td', { className: 'corner' }), ...lanes.map((l, i) => {
    const b = el('button', { type: 'button', ariaLabel: t('lane', { n: i + 1 }), onclick: () => { l.skip = !l.skip; render(); $('lanes').querySelectorAll('thead button')[i].focus(); } }, String(i + 1));
    b.setAttribute('aria-pressed', !l.skip);
    return el('th', { scope: 'col' }, b);
  }));
  const input = (label, props, i, set) => { const e = el('input', { ariaLabel: label, disabled: lanes[i].skip, ...props }); e.oninput = () => { set(e.value); values(); }; return el('td', {}, e); };
  const list = el('datalist', { id: 'groupNames' });
  const group = el('tr', {}, el('th', { scope: 'row' }, t('group'), list), ...lanes.map((l, i) => { const c = input(t('groupOf', { n: i + 1 }), { type: 'text', value: l.group }, i, (v) => { l.group = v; }); c.firstChild.setAttribute('list', 'groupNames'); return c; }));
  const load = el('tr', {}, el('th', { scope: 'row' }, t('load')), ...lanes.map((l, i) => input(t('loadOf', { n: i + 1 }), { type: 'text', inputMode: 'decimal', value: l.load === null ? '' : String(l.load).replace('.', lang === 'nl' ? ',' : '.') }, i, (v) => { const n = Kit.number(v); l.load = n > 0 ? n : null; })));
  cell.list = list;
  const bodies = rows.map((row) => {
    const size = (key, label, least) => { const e = el('input', { type: 'number', min: least, value: Math.round(row[key]), ariaLabel: `${label}, ${nameOf(row)}` }); e.onchange = () => { row[key] = clamp(Math.round(Number(e.value)) || least, least, images[row.image].pic[key]); e.value = row[key]; changed(row); }; row[key + 'Input'] = e; return e; };
    const name = el('input', { type: 'text', value: row.name, placeholder: nameOf(row), ariaLabel: t('nameOf', { n: rows.indexOf(row) + 1 }) });
    name.oninput = () => { row.name = name.value.trim(); values(); drawBoxes(); };
    const bg = el('select', { onchange: (e) => { row.bg = e.target.value; changed(row); } }, ...options(['line', 'low', 'sides', 'none'], row.bg, 'bg_'));
    const id = el('div', { className: `id b${row.colour}` }, name, el('label', {}, t('background'), bg), el('label', {}, t('size'), el('span', {}, size('w', t('width'), 3), ' × ', size('h', t('height'), 5))),
      el('button', { type: 'button', onclick: () => { rows = rows.filter((x) => x !== row); selected = null; render(); } }, t('remove')));
    row.cells = lanes.map(() => ({ crop: el('canvas'), volume: el('td', { className: 'num' }), ratio: el('td', { className: 'num' }), relative: el('td', { className: 'num strong' }) }));
    row.ratioHead = el('th', { scope: 'row' });
    row.relativeHead = el('th', { scope: 'row' });
    row.ratioRow = el('tr', {}, row.ratioHead, ...row.cells.map((c) => c.ratio));
    row.relativeRow = el('tr', {}, row.relativeHead, ...row.cells.map((c) => c.relative));
    return el('tbody', { className: 'strip' }, el('tr', {}, el('th', { scope: 'row' }, id), ...row.cells.map((c) => el('td', {}, c.crop))),
      el('tr', {}, el('th', { scope: 'row' }, t('volume')), ...row.cells.map((c) => c.volume)), row.ratioRow, row.relativeRow);
  });
  $('lanes').replaceChildren(el('thead', {}, head), el('tbody', {}, group, load), ...bodies);
  $('laneCount').value = lanes.length;
}
// The band itself, with one contrast for the whole row, so that lanes can be compared by eye. Saturated pixels are magenta.
function drawCrops(row) {
  const { pic } = images[row.image], all = [], limit = Calc.ceiling(pic, row), sig = Calc.signal(pic, row.dark);
  const places = row.boxes.map((b) => Calc.edges(pic, row, b));
  for (const e of places) for (let y = e.y; y < e.y + e.h; y += 2) for (let x = e.x; x < e.x + e.w; x += 2) all.push(pic.data[y * pic.w + x]);
  const s = Calc.sort(all), lo = s[Math.floor(s.length * 0.002)], hi = s[Math.floor(s.length * 0.998)], k = 255 / (hi - lo || 1);
  places.forEach((e, i) => {
    const c = row.cells[i].crop, g = c.getContext('2d');
    c.width = e.w; c.height = e.h;
    const out = g.createImageData(e.w, e.h), px = new Uint32Array(out.data.buffer);
    for (let y = 0, p = 0; y < e.h; y++) for (let x = 0; x < e.w; x++, p++) {
      const at = (e.y + y) * pic.w + e.x + x, v = clamp((pic.data[at] - lo) * k, 0, 255) | 0;
      px[p] = limit !== null && sig(at) >= limit ? 0xffb000e0 : 0xff000000 | (v << 16) | (v << 8) | v;
    }
    g.putImageData(out, 0, 0);
    c.classList.toggle('off', lanes[i].skip);
  });
}
const two = (x) => x.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (x) => { const a = Math.abs(x); return num(x, a >= 100 ? 0 : a >= 1 ? 2 : 4); };
function values() {
  if (!rows.length) return;
  const { names } = measure();
  cell.list.replaceChildren(...names.map((n) => el('option', { value: n })));
  for (const row of rows) {
    drawCrops(row);
    if (document.activeElement !== row.wInput) row.wInput.value = Math.round(row.w);
    if (document.activeElement !== row.hInput) row.hInput.value = Math.round(row.h);
    row.ratioRow.hidden = !row.result || !refer;
    row.relativeRow.hidden = !row.result || !base;
    if (refer) row.ratioHead.textContent = t('per', { ref: nameOf(refer) });
    row.relativeHead.textContent = t('relative', { base });
    row.cells.forEach((c, i) => {
      const m = row.m[i], skip = lanes[i].skip;
      c.volume.replaceChildren(skip ? '–' : digits(m.volume), ...row.flags[i].map((f) => el('span', { className: 'flag' }, t('f_' + f))));
      const ratio = refer && row.volumes[i] !== null && refer.volumes[i] > 0 ? row.volumes[i] / refer.volumes[i] : null;
      c.ratio.textContent = ratio === null ? '–' : digits(ratio);
      const rel = row.result?.relative[i] ?? null;
      c.relative.textContent = rel === null ? '–' : two(rel);
    });
  }
  drawResults(names);
}

// ---------- results ----------
function warnings(groups) {
  const out = [];
  for (const row of rows) {
    const name = nameOf(row);
    for (const f of ['saturated', 'faint', 'edge', 'overlap', 'outside']) {
      const hit = row.flags.flatMap((list, i) => (list.includes(f) ? [i + 1] : []));
      if (hit.length) out.push(t('c_' + f, { name, lanes: laneList(hit) }));
    }
    if (row.linear && !row.linear.range) out.push(t('c_none', { name }));
  }
  if (refer) { const cv = Calc.cv(refer.volumes.filter((_, i) => groups[i])); if (cv > 20) out.push(t('c_cv', { name: nameOf(refer), cv: num(cv, 0) })); }
  else if (base) out.push(t('c_alone'));
  return out;
}
function drawResults(names) {
  const groups = lanes.map((l) => (l.skip ? '' : l.group.trim())), list = warnings(groups);
  $('checks').className = list.length ? '' : 'fine';
  $('checks').replaceChildren(...(list.length ? list : [t('fine')]).map((x) => el('li', {}, x)));
  $('reference').replaceChildren(el('option', { value: -1 }, t('noReference')), ...rows.map((r, i) => el('option', { value: i, selected: r === refer }, nameOf(r))));
  $('base').replaceChildren(...names.map((n) => el('option', { value: n, selected: n === base }, n)));
  $('base').disabled = !names.length;
  const targets = base ? rows.filter((r) => r.result) : [];
  $('saveChart').disabled = !targets.length;
  $('charts').replaceChildren(...(targets.length ? targets.map((row) => {
    const c = el('canvas', { role: 'img', ariaLabel: `${nameOf(row)}: ${row.result.groups.map((g) => `${g.name} ${num(g.mean, 2)}`).join(', ')}` });
    drawChart(c, row, screenInk());
    const table = el('table', {}, el('tr', {}, ...['sample', 'n', 'mean', 'sd'].map((k) => el('th', { scope: 'col' }, t(k)))),
      ...row.result.groups.map((g) => el('tr', {}, el('td', {}, g.name), el('td', {}, String(g.n)), el('td', {}, two(g.mean)), el('td', {}, g.sd === null ? '–' : two(g.sd)))));
    return el('figure', {}, el('figcaption', {}, nameOf(row)), c, table);
  }) : [el('p', {}, t('needGroup'))]));
  $('lanesNote').hidden = !targets.length;
  const series = rows.filter((r) => r.linear);
  $('linear').hidden = !series.length;
  $('linearCharts').replaceChildren(...series.map((row) => {
    const c = el('canvas', { role: 'img', ariaLabel: nameOf(row) }), { range } = row.linear;
    drawSeries(c, row, screenInk());
    return el('figure', {}, el('figcaption', {}, nameOf(row)), c, el('p', {}, range ? t('range', { from: num(range.from.load, 3), to: num(range.to.load, 3) }) : t('noRange')));
  }));
  $('method').value = methodText();
}
const screenInk = () => ({ ink: colour('ink'), dim: colour('dim'), rule: colour('rule'), paper: colour('paper'), row: (r) => colour(`s${r.colour}`) });
const printInk = { ink: '#15191c', dim: '#50595e', rule: '#c3cacd', paper: '#fff', row: (r) => ['#0b5fbd', '#c02a3d', '#187a4b', '#94600a', '#7a3fa8'][r.colour] };
// Round steps for an axis from 0 to max.
function ticks(max, count = 4) {
  const raw = max / count, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw) * p;
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => i * step);
}
function canvasFor(c, w, h, scale) {
  c.width = w * scale; c.height = h * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  return g;
}
const FONT = '"Segoe UI",system-ui,sans-serif';
function frame(g, w, h, box, steps, top, label, ink) {
  g.fillStyle = ink.paper; g.fillRect(0, 0, w, h);
  g.font = `12px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'right'; g.lineWidth = 1;
  for (const v of steps) {
    const y = Math.round(box.b - (v / top) * (box.b - box.t)) + 0.5;
    g.strokeStyle = v ? ink.rule : ink.ink; g.beginPath(); g.moveTo(box.l, y); g.lineTo(box.r, y); g.stroke();
    g.fillStyle = ink.dim; g.fillText(top >= 1e5 && v ? v.toExponential(1).replace('.', lang === 'nl' ? ',' : '.').replace('e+', 'e') : num(v, 3), box.l - 7, y);
  }
  g.save(); g.translate(13, (box.t + box.b) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = ink.dim; g.fillText(label, 0, 0); g.restore();
}
function fitText(g, s, w) { if (g.measureText(s).width <= w) return s; while (s.length > 1 && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }
function drawChart(c, row, ink, scale = 2) { // every lane is a dot; the line is the mean
  const w = 460, h = 260, g = canvasFor(c, w, h, scale), box = { l: 62, r: w - 8, t: 14, b: h - 30 }, { groups } = row.result;
  const most = Math.max(1, ...groups.flatMap((q) => q.values)) * 1.08, steps = ticks(most), top = steps.at(-1), Y = (v) => box.b - (Math.max(0, v) / top) * (box.b - box.t);
  frame(g, w, h, box, steps, top, fitText(g, t('chartY', { base }), 200), ink);
  const each = (box.r - box.l) / groups.length;
  groups.forEach((q, i) => {
    const x = box.l + each * (i + 0.5), half = Math.min(each * 0.32, 46);
    g.fillStyle = ink.row(row); g.globalAlpha = 0.18; g.fillRect(x - half, Y(q.mean), half * 2, box.b - Y(q.mean)); g.globalAlpha = 1;
    g.fillRect(x - half, Y(q.mean) - 1.5, half * 2, 3);
    q.values.forEach((v, k) => {
      const dx = q.values.length > 1 ? (k / (q.values.length - 1) - 0.5) * half * 1.1 : 0;
      g.beginPath(); g.arc(x + dx, Y(v), 4.5, 0, 7); g.fillStyle = ink.row(row); g.fill(); g.lineWidth = 1.5; g.strokeStyle = ink.paper; g.stroke();
    });
    g.fillStyle = ink.ink; g.textAlign = 'center'; g.font = `13px ${FONT}`; g.fillText(fitText(g, q.name, each - 6), x, box.b + 15);
  });
}
function drawSeries(c, row, ink, scale = 2) {
  const w = 460, h = 240, g = canvasFor(c, w, h, scale), box = { l: 70, r: w - 14, t: 14, b: h - 40 }, { points, range } = row.linear;
  const per = range?.per ?? 0, last = points.at(-1).load * 1.05, xs = ticks(last, 8), right = xs.at(-1);
  const steps = ticks(Math.max(1e-9, ...points.map((p) => p.volume), per * points.at(-1).load) * 1.05), top = steps.at(-1);
  const X = (v) => box.l + (v / right) * (box.r - box.l), Y = (v) => box.b - (Math.max(0, v) / top) * (box.b - box.t);
  frame(g, w, h, box, steps, top, t('volume'), ink);
  g.fillStyle = ink.dim; g.textAlign = 'center';
  for (const v of xs) g.fillText(num(v, 3), X(v), box.b + 13);
  g.fillText(t('load'), (box.l + box.r) / 2, h - 9);
  g.strokeStyle = g.fillStyle = ink.row(row);
  if (range) {
    g.lineWidth = 2; g.beginPath(); g.moveTo(X(range.from.load), Y(per * range.from.load)); g.lineTo(X(range.to.load), Y(per * range.to.load)); g.stroke();
    g.setLineDash([3, 5]); g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(points.at(-1).load), Y(per * points.at(-1).load)); g.stroke(); g.setLineDash([]);
  }
  for (const p of points) { g.beginPath(); g.arc(X(p.load), Y(p.volume), 5, 0, 7); g.fillStyle = p.ok ? ink.row(row) : ink.paper; g.fill(); g.lineWidth = 2; g.stroke(); }
}
function methodText() {
  const used = [...new Set(rows.map((r) => r.image))], groups = lanes.map((l) => (l.skip ? '' : l.group.trim()));
  const sat = rows.flatMap((r) => { const hit = r.flags.flatMap((f, i) => (f.includes('saturated') ? [i + 1] : [])); return hit.length ? [`${nameOf(r)}, ${t('lane', { n: laneList(hit) }).toLowerCase()}`] : []; });
  return t('method', { v: TOOL.version, files: used.map((i) => images[i].name).join(', '), sizes: rows.map((r) => `${nameOf(r)} ${Math.round(r.w)} × ${Math.round(r.h)}`).join('; '), bg: [...new Set(rows.map((r) => t('bg_' + r.bg)))].join('; '),
    norm: (used.some((i) => images[i].pic.od) ? t('m_od') + ' ' : '') + (refer ? t('m_norm', { ref: nameOf(refer) }) : t('m_alone')), rel: base && groups.some(Boolean) ? t('m_rel', { base }) : '', sat: sat.length ? t('m_sat', { what: sat.join('; ') }) : t('m_nosat') }).replace(/  +/g, ' ');
}

// ---------- saving ----------
function table() {
  const round = (x, n = 6) => (x === null || x === undefined || !Number.isFinite(x) ? '' : Number(x.toPrecision(n)));
  const out = [TEXT[lang].csv];
  for (const row of rows) lanes.forEach((l, i) => {
    const m = row.m[i], ref = row !== refer && refer && !l.skip, ratio = ref && refer.volumes[i] > 0 ? m.volume / refer.volumes[i] : null;
    out.push([images[row.image].name, nameOf(row), i + 1, l.skip ? t('yes') : '', l.group.trim(), l.load ?? '', m.x, m.y, m.w, m.h, round(m.raw, 9), round(m.background, 9), round(m.volume, 9), round(m.saturated * 100, 3), row.flags[i].map((f) => t('f_' + f)).join(', '), ref ? nameOf(refer) : '', round(ratio), round(row.result?.relative[i]), row.result && base ? base : '']);
  });
  return out;
}
const toFile = (canvas, name) => canvas.toBlob((b) => download(name, b, 'image/png'));
function picture() { // every image with rows on it, as shown, with its boxes
  const used = [...new Set(rows.map((r) => r.image))], keep = current, parts = [];
  for (const i of used) {
    current = i;
    drawPhoto();
    const copy = el('canvas', { width: $('photo').width, height: $('photo').height });
    copy.getContext('2d').drawImage($('photo'), 0, 0);
    parts.push({ i, copy });
  }
  current = keep;
  drawPhoto();
  const width = Math.max(1200, ...parts.map((p) => p.copy.width)), pad = Math.round(width / 40), size = Math.round(width / 60);
  const scaled = parts.map((p) => ({ ...p, z: (width - 2 * pad) / p.copy.width })), names = (i) => rows.filter((r) => r.image === i);
  const out = el('canvas', { width, height: scaled.reduce((h, p) => h + p.copy.height * p.z + pad + size * 3.4, pad) }), g = out.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
  let y = pad;
  for (const { i, copy, z } of scaled) {
    g.font = `600 ${size}px ${FONT}`; g.textBaseline = 'top'; g.textAlign = 'left'; g.fillStyle = '#15191c'; g.fillText(fitText(g, images[i].name, width - 2 * pad), pad, y);
    let x = pad;
    for (const r of names(i)) { g.fillStyle = printInk.row(r); g.fillText(nameOf(r), x, y + size * 1.5); x += g.measureText(nameOf(r)).width + size * 1.5; }
    y += size * 3.4;
    g.drawImage(copy, pad, y, copy.width * z, copy.height * z);
    for (const r of names(i)) r.boxes.forEach((b, k) => {
      const e = Calc.edges(images[i].pic, r, b), at = [pad + e.x * z, y + e.y * z, e.w * z, e.h * z];
      g.setLineDash([]); g.lineWidth = size / 4; g.strokeStyle = '#fff'; g.strokeRect(...at);
      g.lineWidth = size / 9; g.strokeStyle = printInk.row(r); if (lanes[k].skip) g.setLineDash([size / 3, size / 3]); g.strokeRect(...at);
      g.setLineDash([]); g.textAlign = 'center'; g.textBaseline = 'bottom'; g.lineWidth = size / 4; g.strokeStyle = '#fff'; g.lineJoin = 'round';
      g.strokeText(String(k + 1), at[0] + at[2] / 2, at[1] - 2); g.fillStyle = printInk.row(r); g.fillText(String(k + 1), at[0] + at[2] / 2, at[1] - 2);
    });
    y += copy.height * z + pad;
  }
  return out;
}
function charts() { // all charts below each other, on white
  const list = rows.filter((r) => r.result).map((r) => { const c = el('canvas'); drawChart(c, r, printInk, 3); return { c, r }; }), head = 84;
  const out = el('canvas', { width: list[0].c.width, height: list.reduce((h, q) => h + q.c.height + head, 0) }), g = out.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
  let y = 0;
  for (const { c, r } of list) { g.fillStyle = '#15191c'; g.font = `600 45px ${FONT}`; g.textBaseline = 'middle'; g.fillText(fitText(g, nameOf(r), out.width - 60), 30, y + head / 2); g.drawImage(c, 0, y + head); y += c.height + head; }
  return out;
}

// ---------- everything ----------
function render() {
  const has = images.length > 0;
  $('start').hidden = has;
  $('work').hidden = !has;
  $('clear').disabled = !has;
  $('status').textContent = message ? message() : '';
  $('sources').replaceChildren(...TEXT[lang].sources.map((s, i) => el('li', {}, el('a', { href: SOURCES[i], target: '_blank', rel: 'noreferrer' }, s))));
  document.querySelector('.lanes').replaceChildren(...[0.9, 0.85, 0.95, 0.35, 0.3, 0.4, 0.1, 0.25, 0.5, 0.9].map((o) => { const i = el('i'); i.style.opacity = o; return i; }));
  if (!has) return;
  const image = images[current];
  $('tabs').hidden = images.length < 2;
  $('tabs').replaceChildren(...images.map((x, i) => { const b = el('button', { type: 'button', onclick: () => { current = i; zoom = null; setMode(null); render(); } }, x.name); b.setAttribute('aria-pressed', i === current); return b; }));
  $('zoomIn').ariaLabel = t('zoomIn');
  $('zoomOut').ariaLabel = t('zoomOut');
  $('black').value = image.black;
  $('white').value = image.white;
  $('polarity').replaceChildren(...['auto', 'dark', 'light'].map((k) => el('option', { value: k, selected: k === image.polarity }, t('pol_' + k))));
  $('polarity').disabled = image.pic.od;
  $('scale').replaceChildren(...['linear', 'od'].map((k) => el('option', { value: k, selected: k === image.scale }, t('scale_' + k))));
  $('scale').disabled = !image.pic.top;
  $('imageNote').textContent = image.notes.map((n) => t(n, { name: image.name })).join(' ');
  $('imageNote').hidden = !image.notes.length;
  setMode(mode);
  $('bench').hidden = $('results').hidden = !rows.length;
  drawPhoto();
  if (rows.length) { drawTable(); values(); }
  drawBoxes();
}
$('example').onclick = openExample;
$('addBand').onclick = () => setMode(mode === 'band' ? null : 'band');
$('addTotal').onclick = () => setMode(mode === 'total' ? null : 'total');
$('zoomIn').onclick = () => setZoom(layout() * 1.4);
$('zoomOut').onclick = () => setZoom(layout() / 1.4);
$('zoomFit').onclick = () => setZoom(null);
$('stage').addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); setZoom(layout() * (e.deltaY < 0 ? 1.2 : 1 / 1.2)); }, { passive: false });
for (const k of ['black', 'white']) $(k).oninput = () => {
  const image = images[current];
  image[k] = Number($(k).value);
  if (image.white <= image.black) { if (k === 'black') image.black = Math.max(0, image.white - 1); else image.white = Math.min(1000, image.black + 1); $(k).value = image[k]; }
  drawPhoto();
};
const redo = () => { rows.forEach((r) => { if (r.image === current) { const { pic, polarity } = images[current]; r.dark = pic.od || polarity === 'dark' ? true : polarity === 'light' ? false : Calc.isDark(pic, r.rect); r.dirty = true; } }); render(); };
$('polarity').onchange = () => { images[current].polarity = $('polarity').value; redo(); };
$('scale').onchange = () => { const image = images[current]; image.scale = $('scale').value; image.pic.od = image.scale === 'od'; redo(); };
$('laneCount').onchange = () => {
  const n = clamp(Math.round(Number($('laneCount').value)) || 1, 1, 60);
  if (n !== lanes.length) { setLanes(n); rows.forEach((r) => find(r, n)); selected = null; }
  render();
};
$('reference').onchange = () => { refer = rows[$('reference').value] ?? null; values(); };
$('base').onchange = () => { base = $('base').value; values(); };
$('save').onclick = () => download(t('outCsv'), Kit.toCsv(table(), lang));
$('savePicture').onclick = () => toFile(picture(), t('outPicture'));
$('saveChart').onclick = () => toFile(charts(), t('outChart'));
onFiles(open);
start();
$('theme').addEventListener('change', () => { if (rows.length) values(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (rows.length) values(); });
addEventListener('resize', () => { if (images.length) drawBoxes(); });
