'use strict';
// An invented western blot, drawn by the program: a target protein and a loading control on the same eleven lanes.
// Lanes 1 to 6: control and treated, three each. Lanes 7 to 11: a dilution series. Never put real data in this file.
const Example = {
  groups: ['Controle', 'Controle', 'Controle', 'Behandeld', 'Behandeld', 'Behandeld', '', '', '', '', ''],
  loads: [null, null, null, null, null, null, 2.5, 5, 10, 20, 40],
  // What was really "loaded" (µg) and how much target protein there is per µg.
  loaded: [16, 14, 18, 15, 19, 14, 2.5, 5, 10, 20, 40],
  target: [1, 1.12, 0.9, 2.3, 2.05, 2.45, 1, 1, 1, 1, 1],
  W: 1240, H: 620,
  random(seed) { // the same "noise" every time (mulberry32)
    return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  },
  // bands: [{ x, y, volume, wide, tall }]. Returns 16-bit pixels, light bands on a dark, slightly uneven background.
  draw(bands, { w = Example.W, h = Example.H, seed = 1, base = 900, slope = 300, noise = 45, top = 65535 } = {}) {
    const f = new Float64Array(w * h), random = Example.random(seed);
    for (const { x, y, volume, wide = 34, tall = 6 } of bands) {
      const part = [], X = Math.ceil(wide * 1.7), Y = Math.ceil(tall * 5);
      let sum = 0;
      for (let dy = -Y; dy <= Y; dy++) for (let dx = -X; dx <= X; dx++) {
        const px = Math.round(x) + dx, py = Math.round(y) + dy;
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const bend = tall * 0.35 * (dx / wide) ** 2; // bands curve a little at the ends
        const v = Math.exp(-(((px - x) / wide) ** 6) - (py - y - bend) ** 2 / (2 * tall * tall));
        part.push([py * w + px, v]);
        sum += v;
      }
      for (const [i, v] of part) f[i] += (v / sum) * volume;
    }
    const data = new Uint16Array(w * h);
    for (let i = 0; i < data.length; i++) {
      const gauss = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
      data[i] = Math.max(0, Math.min(top, Math.round(f[i] + base + slope * (Math.floor(i / w) / h) + slope * 0.5 * ((i % w) / w) + noise * gauss + gauss * Math.sqrt(Math.max(0, f[i])) * 0.6)));
    }
    return { w, h, channels: 1, data, bits: 16, float: false };
  },
  lane: (i) => 95 + i * 105,
  pictures() {
    const { loaded, target, lane } = Example, smile = (i) => 0.45 * (i - 5) ** 2;
    return [
      { name: 'voorbeeld-doeleiwit.tif', rect: { x: 30, y: 215, w: 1180, h: 110 }, ...Example.draw([
        ...loaded.map((l, i) => ({ x: lane(i), y: 262 + smile(i), volume: l * target[i] * 2.6e5 })),
        ...loaded.map((l, i) => ({ x: lane(i), y: 420 + smile(i), volume: l * 1.5e4, tall: 5 }))], { seed: 11 }) },
      { name: 'voorbeeld-laadcontrole.tif', rect: { x: 30, y: 355, w: 1180, h: 125 }, ...Example.draw(
        loaded.map((l, i) => ({ x: lane(i), y: 408 + smile(i), volume: l * 2.4e6, tall: 7 })), { seed: 12 }) },
    ];
  },
};
globalThis.Example = Example;
