// node --test    (only invented data)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
for (const f of ['kit-text', 'kit', 'tiff', 'calc', 'example', 'text']) require(`./${f}.js`);
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');

// ---------- measuring ----------
const near = (a, b, part, note) => assert.ok(Math.abs(a / b - 1) <= part, `${note ?? ''} ${a} is not within ${part * 100}% of ${b}`);
const LANES = Array.from({ length: 8 }, (_, i) => 80 + i * 100), RECT = { x: 20, y: 60, w: 820, h: 90 };
const blot = (volumes, options = {}, band = {}) => Calc.picture(Example.draw(volumes.map((volume, i) => ({ x: LANES[i], y: 105, volume, ...band })), { w: 860, h: 220, ...options }));
const flip = (pic) => ({ ...pic, data: pic.data.map((v) => 65535 - v) });
const row = (pic, rect = RECT, count = null, more = {}) => ({ kind: 'band', bg: 'line', ...Calc.findLanes(pic, rect, count, more.kind), ...more });

test('volumes follow the amount that was drawn, for light and for dark bands', () => {
  const amounts = [4e6, 8e6, 2e6, 1e6, 16e6, 3e6, 5e6, 6e6], light = blot(amounts);
  for (const pic of [light, flip(light)]) {
    const r = row(pic), m = Calc.row(pic, r);
    assert.equal(r.boxes.length, 8);
    assert.equal(r.dark, pic !== light);
    r.boxes.forEach((b, i) => assert.ok(Math.abs(b.x - LANES[i]) < 4 && Math.abs(b.y - 106) < 4, `lane ${i + 1}`));
    const share = m.map((x, i) => x.volume / amounts[i]), mean = Calc.mean(share);
    share.forEach((x, i) => near(x, mean, 0.03, `lane ${i + 1}`));
    near(mean, 1, 0.05);
    assert.ok(m.every((x) => !x.flags.length));
  }
});
test('the background may slope, and differ between lanes', () => {
  const pic = blot([4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6], { base: 3000, slope: 9000 }), m = Calc.row(pic, row(pic)), mean = Calc.mean(m.map((x) => x.volume));
  m.forEach((x) => near(x.volume, mean, 0.03));
  near(mean, 4e6, 0.06);
});
test('without subtraction the sum is that of the plain pixel values', () => {
  const pic = blot([4e6, 0, 0, 0, 0, 0, 0, 0]), m = Calc.box(pic, { kind: 'band', bg: 'none', dark: false, w: 40, h: 20, boxes: [] }, { x: 80, y: 105 }, null);
  let sum = 0;
  for (let y = 95; y < 115; y++) for (let x = 60; x < 100; x++) sum += pic.data[y * pic.w + x];
  assert.deepEqual([m.x, m.y, m.w, m.h], [60, 95, 40, 20]);
  near(m.volume, sum, 1e-9);
});
test('empty lanes get a box and a remark, also when the number of lanes is given', () => {
  const pic = blot([4e6, 4e6, 0, 4e6, 0, 0, 4e6, 4e6]);
  for (const count of [null, 8]) {
    const r = row(pic, RECT, count), m = Calc.row(pic, r);
    assert.equal(r.boxes.length, 8);
    r.boxes.forEach((b, i) => assert.ok(Math.abs(b.x - LANES[i]) < 14, `lane ${i + 1}: ${b.x}`));
    assert.deepEqual(m.map((x) => x.flags.includes('faint')), [false, false, true, false, true, true, false, false]);
  }
});
test('an air bubble in a band does not make two lanes', () => {
  const pic = blot([4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6]);
  for (let y = 80; y < 130; y++) for (let x = 176; x < 183; x++) pic.data[y * pic.w + x] = 1000;
  const r = row(pic);
  assert.equal(r.boxes.length, 8);
  assert.ok(r.w > 60);
});
test('a rectangle without bands gives one lane, not dozens', () => {
  const pic = blot([]);
  assert.equal(Calc.findLanes(pic, RECT).boxes.length, 1);
  assert.equal(Calc.findLanes(pic, RECT, 5).boxes.length, 5);
});
test('saturation: at the end of the format, at a lower ceiling, and not for a strong band that fits', () => {
  const amounts = [4e6, 8e6, 2e6, 12e6, 4e6, 90e6, 4e6, 4e6], sat = (pic) => Calc.row(pic, row(pic)).map((m) => m.flags.includes('saturated'));
  const only6 = amounts.map((_, i) => i === 5);
  assert.deepEqual(sat(blot(amounts)), only6);
  assert.deepEqual(sat(flip(blot(amounts))), only6);
  assert.deepEqual(sat(blot(amounts, { top: 40000 })), only6);
  assert.ok(sat(blot(amounts.map((x) => Math.min(x, 30e6)))).every((x) => !x));
  assert.ok(sat(blot(amounts.map((x) => Math.min(x, 30e6)), { noise: 0 })).every((x) => !x));
});
test('a band that does not fit its box, and boxes over each other', () => {
  const pic = blot([4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6]), r = row(pic);
  assert.ok(Calc.row(pic, { ...r, h: 18 }).every((m) => m.flags.includes('edge')));
  const boxes = r.boxes.map((b) => ({ ...b }));
  boxes[1].x = boxes[0].x + 20;
  assert.deepEqual(Calc.row(pic, { ...r, boxes }).map((m) => m.flags.includes('overlap')), [true, true, false, false, false, false, false, false]);
});
test('boxes stay inside the picture', () => {
  const pic = blot([4e6]), e = Calc.edges(pic, { w: 60, h: 40 }, { x: 2, y: 219 });
  assert.deepEqual([e.x, e.y, e.w, e.h], [0, 180, 60, 40]);
  assert.deepEqual(Object.values(Calc.edges(pic, { w: 9999, h: 40 }, { x: 5, y: 50 })), [860, 40, 0, 30]);
});
test('total protein: many bands per lane, with the background from the sides', () => {
  const load = [1, 2, 1.5, 0.5, 1, 3, 1, 1], bands = [];
  load.forEach((l, i) => { for (let k = 0; k < 9; k++) bands.push({ x: LANES[i], y: 40 + k * 17, volume: l * 1e6 * (1 + (k % 3)), wide: 30 }); });
  const pic = Calc.picture(Example.draw(bands, { w: 860, h: 220, base: 2000, slope: 2000 })), r = row(pic, { x: 30, y: 15, w: 800, h: 190 }, null, { kind: 'total', bg: 'sides' });
  assert.equal(r.boxes.length, 8);
  const share = Calc.row(pic, r).map((m, i) => m.volume / load[i]), mean = Calc.mean(share);
  share.forEach((x, i) => near(x, mean, 0.05, `lane ${i + 1}`));
});
test('optical density of a film scan, and colour pictures', () => {
  const w = 30, h = 30, data = new Uint8Array(w * h).fill(229);
  for (let y = 12; y < 18; y++) for (let x = 5; x < 25; x++) data[y * w + x] = 22;
  const pic = { ...Calc.picture({ w, h, channels: 1, data, bits: 8, float: false }), od: true };
  near(Calc.box(pic, { bg: 'line', dark: true, w: 30, h: 30, boxes: [] }, { x: 15, y: 15 }, null).volume, 120, 1e-6); // 120 pixels, one density step darker
  assert.deepEqual([...Calc.picture({ w: 2, h: 1, channels: 3, data: Uint8Array.of(10, 20, 30, 0, 0, 255), bits: 8, float: false }).data], [20, 85]);
  assert.deepEqual([...Calc.picture({ w: 2, h: 1, channels: 1, data: Uint16Array.of(10, 100), bits: 16, float: false }, 0.5).data], [50, 5000]);
});

// ---------- comparing ----------
test('compare: divides per lane and sets the base group to 1', () => {
  const c = Calc.compare([10, 20, 60, 90, null, 5], [1, 2, 2, 3, 1, 0], ['a', 'a', 'b', 'b', 'b', 'a'], 'a');
  assert.deepEqual(c.ratio, [10, 10, 30, 30, null, null]);
  assert.deepEqual(c.relative, [1, 1, 3, 3, null, null]);
  assert.deepEqual(c.groups.map((g) => [g.name, g.n, g.mean, g.sd]), [['a', 2, 1, 0], ['b', 2, 3, 0]]);
  assert.deepEqual(Calc.compare([10, 30], null, ['a', 'b'], 'a').relative, [1, 3]);
  assert.equal(Calc.compare([10], null, ['a'], 'a').groups[0].sd, null);
});
test('dilution series: finds the proportional part', () => {
  const loads = [2.5, 5, 10, 20, 40], run = (v) => { const r = Calc.linear(loads, v)?.range; return r && [r.from.load, r.to.load]; };
  assert.deepEqual(run([25, 50, 100, 200, 400]), [2.5, 40]);
  assert.deepEqual(run([25, 50, 100, 140, 150]), [2.5, 10]);
  assert.deepEqual(run([2, 20, 100, 200, 410]), [10, 40]);
  assert.equal(run([100, 110, 120, 125, 130]), null); // rises, but far from proportional
  assert.equal(Calc.linear([5, 10], [1, 2]), null);
  assert.deepEqual(Calc.linear([10, 5, 10, 20], [90, 50, 110, 200]).points.map((p) => p.volume), [50, 100, 200]);
});
test('the example gives back what was put in', () => {
  const [a, b] = Example.pictures().map((p) => { const pic = Calc.picture(p), r = { bg: 'line', ...Calc.findLanes(pic, p.rect) }; assert.equal(r.boxes.length, 11); return Calc.row(pic, r); });
  const c = Calc.compare(a.map((m) => m.volume), b.map((m) => m.volume), Example.groups, 'Controle');
  const real = Example.target.slice(0, 6), one = Calc.mean(real.slice(0, 3));
  real.forEach((x, i) => near(c.relative[i], x / one, 0.02, `lane ${i + 1}`));
  assert.deepEqual(b.map((m) => m.flags.includes('saturated')), Example.loads.map((l) => l === 40));
  const { from, to } = Calc.linear(Example.loads, b.map((m) => m.volume), b.map((m) => m.flags.includes('saturated'))).range;
  assert.deepEqual([from.load, to.load], [2.5, 20]); // 40 µg is saturated
});

// ---------- files ----------
test('TIFF: 16 bits, white stored as 0, and nothing lost', async () => {
  const make = (photo) => { // the smallest valid file: 3 x 1 pixels, 16 bits
    const b = new ArrayBuffer(8 + 2 + 9 * 12 + 4 + 6), v = new DataView(b), at = 8 + 2 + 9 * 12 + 4;
    v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, 9, true);
    [[256, 3], [257, 1], [258, 16], [259, 1], [262, photo], [273, at], [277, 1], [278, 1], [279, 6]].forEach(([id, value], i) => { const p = 10 + i * 12; v.setUint16(p, id, true); v.setUint16(p + 2, 4, true); v.setUint32(p + 4, 1, true); v.setUint32(p + 8, value, true); });
    [0, 1234, 65535].forEach((x, i) => v.setUint16(at + i * 2, x, true));
    return b;
  };
  assert.deepEqual([...(await Tiff.read(Tiff.open(make(1)), 0)).data], [0, 1234, 65535]);
  assert.deepEqual([...(await Tiff.read(Tiff.open(make(0)), 0)).data], [65535, 64301, 0]);
  assert.throws(() => Tiff.open(new ArrayBuffer(20)), { code: 'broken' });
});

// ---------- the same in every tool: keep these ----------

test('tables: separators, quotes and numbers', () => {
  assert.deepEqual(Kit.parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(Kit.parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(['12,4', '1.234,5', '1,234.5', '1.234.567', '-0.5', '1e-3', 'A1', '', '1,2,3'].map(Kit.number), [12.4, 1234.5, 1234.5, 1234567, -0.5, 0.001, null, null, null]);
  assert.equal(Kit.toCsv([['a;b', 1.5, '=1+1', '-3', null]], 'nl'), `\uFEFF"a;b";1,5;'=1+1;-3;\r\n`);
  assert.ok(Kit.isNewer('1.10.0', '1.9.3') && !Kit.isNewer('1.0.0', '1.0.0') && !Kit.isNewer('0.9.9', '1.0.0'));
});

test('Dutch and English have the same texts, and every text that is used exists', () => {
  const gaps = (s) => [...JSON.stringify(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const T of [TEXT, KIT_TEXT]) {
    assert.deepEqual(Object.keys(T.nl).sort(), Object.keys(T.en).sort());
    for (const k of Object.keys(T.nl)) {
      assert.deepEqual(gaps(T.nl[k]), gaps(T.en[k]), k);
      assert.equal(Array.isArray(T.nl[k]) && T.nl[k].length, Array.isArray(T.en[k]) && T.en[k].length, k);
    }
  }
  const source = read('index.html') + read('app.js') + read('kit.js');
  for (const [, k] of source.matchAll(/(?:data-t="|\bt\(')(\w+)["']/g)) if (!k.endsWith('_')) assert.ok(k in TEXT.nl || k in KIT_TEXT.nl, k);
});

test('every element that the code asks for is on the page', () => {
  const html = read('index.html');
  for (const [, id] of (read('app.js') + read('kit.js')).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the build is one file that loads nothing from elsewhere', () => {
  execFileSync(process.execPath, [`${__dirname}/build.js`]);
  const html = read(`dist/${TOOL.file}`);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="(?!data:)|@import/);
});
