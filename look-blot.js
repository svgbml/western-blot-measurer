// node look-blot.js    (needs Playwright, which is not part of the tool)
// Works through the program in a real browser as a person would: opens a TIFF, draws a frame, moves boxes, fills in groups and saves.
// All pictures are invented. Pictures of the screen go to shots/.
const { chromium } = require('playwright');
const assert = require('node:assert');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
require('./example.js');
execFileSync(process.execPath, [`${__dirname}/build.js`]);
function tiff({ w, h, data }) { // 16 bits, one strip
  const head = 8 + 2 + 9 * 12 + 4, b = Buffer.alloc(head + w * h * 2);
  b.write('II'); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4); b.writeUInt16LE(9, 8);
  [[256, w], [257, h], [258, 16], [259, 1], [262, 1], [273, head], [277, 1], [278, h], [279, w * h * 2]].forEach(([id, v], i) => { const p = 10 + i * 12; b.writeUInt16LE(id, p); b.writeUInt16LE(4, p + 2); b.writeUInt32LE(1, p + 4); b.writeUInt32LE(v, p + 8); });
  Buffer.from(data.buffer).copy(b, head);
  return b;
}
(async () => {
  const browser = await chromium.launch(), context = await browser.newContext({ locale: 'nl-NL', viewport: { width: 1280, height: 900 }, acceptDownloads: true }), problems = [];
  await context.route(/^https?:/, (r) => r.abort());
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`file://${__dirname}/dist/${TOOL.file}`);
  const parts = Example.pictures();
  await page.setInputFiles('#files', parts.map((p) => ({ name: p.name, mimeType: 'image/tiff', buffer: tiff(p) })));
  await page.waitForSelector('#work:not([hidden])');
  const draw = async (r) => {
    const b = await page.locator('#overlay').boundingBox(), k = b.width / 1240;
    await page.mouse.move(b.x + r.x * k, b.y + r.y * k); await page.mouse.down();
    await page.mouse.move(b.x + (r.x + r.w / 2) * k, b.y + (r.y + r.h) * k); await page.mouse.move(b.x + (r.x + r.w) * k, b.y + (r.y + r.h) * k); await page.mouse.up();
  };
  await page.click('#addBand'); await draw(parts[0].rect);
  assert.equal(await page.inputValue('#laneCount'), '11');
  await page.click('#tabs button:nth-child(2)'); await page.click('#addBand'); await draw(parts[1].rect);
  assert.equal(await page.locator('#lanes tbody.strip').count(), 2);
  await page.fill('[aria-label="Naam van rij 1"]', 'p53'); await page.fill('[aria-label="Naam van rij 2"]', 'Actine');
  for (let i = 0; i < 6; i++) await page.fill(`[aria-label="Groep van laan ${i + 1}"]`, Example.groups[i]);
  for (let i = 6; i < 11; i++) await page.fill(`[aria-label="Lading van laan ${i + 1} in µg"]`, String(Example.loads[i]).replace('.', ','));
  await page.selectOption('#reference', '1');
  const mean = async () => Kit(await page.locator('#charts table tr:nth-child(3) td:nth-child(3)').innerText()), Kit = (s) => Number(s.replace(',', '.'));
  assert.ok(Math.abs(await mean() - (2.3 + 2.05 + 2.45) / 3.02) < 0.05, `treated: ${await mean()}`);
  assert.match(await page.innerText('#checks'), /Actine: verzadigde pixels in laan 11/);
  assert.match(await page.innerText('#linearCharts'), /Evenredig van 2,5 tot 20 µg/);
  // Arrow keys move one box, Shift the whole row; the corner makes all boxes in the row bigger.
  const box = (r, i) => page.locator(`[data-box="${r}:${i}"]`), at = async (r, i, k) => Number(await box(r, i).getAttribute(k));
  const [x0, x1] = [await at(1, 0, 'x'), await at(1, 1, 'x')];
  await box(1, 0).focus(); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  assert.deepEqual([await at(1, 0, 'x'), await at(1, 1, 'x')], [x0 + 5, x1]);
  await page.keyboard.press('Shift+ArrowLeft');
  assert.deepEqual([await at(1, 0, 'x'), await at(1, 1, 'x')], [x0 + 4, x1 - 1]);
  const h = await at(1, 3, 'height'), g = await page.locator('[data-grip]').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x + g.width / 2, g.y + 20, { steps: 4 }); await page.mouse.up();
  assert.ok(await at(1, 3, 'height') > h + 10, 'the corner makes the whole row taller');
  const y = await at(1, 2, 'y'), b2 = await box(1, 2).boundingBox();
  await page.mouse.move(b2.x + 20, b2.y + 20); await page.mouse.down(); await page.mouse.move(b2.x + 20, b2.y + 50, { steps: 4 }); await page.mouse.up();
  assert.ok(await at(1, 2, 'y') > y + 20, 'a box can be dragged');
  await page.mouse.move(b2.x + 20, b2.y + 50); await page.mouse.down(); await page.mouse.move(b2.x + 20, b2.y + 20, { steps: 4 }); await page.mouse.up();
  // Skipping a lane, another number of lanes and back.
  await page.click('#lanes thead button >> nth=0');
  assert.equal(await page.locator('#charts table tr:nth-child(2) td:nth-child(2)').innerText(), '2');
  await page.click('#lanes thead button >> nth=0');
  await page.fill('#laneCount', '10'); await page.press('#laneCount', 'Enter');
  assert.equal(await page.locator('#lanes thead button').count(), 10);
  await page.fill('#laneCount', '11'); await page.press('#laneCount', 'Enter');
  await page.fill('[aria-label="Lading van laan 11 in µg"]', '40');
  await page.click('#tabs button:nth-child(1)');
  for (const [id, name] of [['#save', 'csv'], ['#savePicture', 'png'], ['#saveChart', 'png']]) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
    assert.ok(d.suggestedFilename().endsWith(name));
    await d.saveAs(`${__dirname}/shots/${d.suggestedFilename()}`);
  }
  const csv = fs.readFileSync(`${__dirname}/shots/blotmeting.csv`, 'utf8').trim().split('\r\n');
  assert.equal(csv.length, 23);
  assert.ok(csv.every((l) => l.split(';').length === 19));
  assert.match(await page.inputValue('#method'), /gedeeld door dat van Actine/);
  await page.screenshot({ path: `${__dirname}/shots/work.png`, fullPage: true });
  await page.selectOption('#theme', 'dark'); await page.click('#lang');
  await page.screenshot({ path: `${__dirname}/shots/work-dark.png`, fullPage: true });
  await page.click('.strip button >> nth=1'); await page.click('.strip button >> nth=0');
  assert.ok(await page.locator('#bench').isHidden());
  await page.setInputFiles('#files', { name: 'x.tif', mimeType: 'image/tiff', buffer: Buffer.from('no picture') });
  await page.waitForFunction(() => /Failed: x\.tif/.test(document.querySelector('#status').textContent));
  await browser.close();
  assert.deepEqual(problems, []);
  console.log('Everything worked. Now look at the pictures in shots/.');
})().catch((e) => { console.error(e); process.exit(1); });
