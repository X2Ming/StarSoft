'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const manifest = JSON.parse(read('plugin/manifest.json'));
const E = require('../plugin/engine.js');

// --- 1. Bundle integrity & hygiene assertions ---
const main = read('plugin/main.js');
const standalone = read('StarSoft.psjs');
assert.ok(main.includes(standalone.slice(standalone.indexOf('// StarSoft |'), standalone.indexOf('try{await starMain(require')).trim()));
assert.ok(standalone.includes(read('plugin/engine.js').split('module.exports=')[0].trim()));
for (const code of [main, standalone]) {
  assert.ok(!/PASS 16|closeWithoutSaving|halo err|createDocument/.test(code));
}
assert.ok(!fs.existsSync(path.join(root, 'plugin/host.js')), 'stale plugin/host.js should not exist');
assert.deepEqual(manifest.entrypoints.map(e=>[e.type,e.id]),[['command','starSoft'],['panel','starSoftLauncher']]);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
new AsyncFunction(standalone);
if (fs.existsSync(path.join(root, 'test'))) {
  for (const f of ['Try', 'smoke', 'Live']) {
    const p = path.join(root, 'test', f + '.psjs');
    if (fs.existsSync(p)) {
      const code = fs.readFileSync(p, 'utf8');
      new AsyncFunction(code);
      assert.ok(code.includes('if(result.indexOf("FAIL")===0)await app.showAlert('));
    }
  }
}

// --- 2. Core algorithm unit tests ---
// 2a. choose() regression: sub-threshold high-peak star must NOT swallow stronger above-threshold neighbor
{
  const fakeStars = [
    { x: 100, y: 100, r: 2.5, p: 0.99, score: 2.5 * Math.pow(0.99, 0.85), ext: 0, color: [1, 1, 1], reliability: 1, bg: 0, bgMax: 0, bgGrad: 0, crowd: 0, sel: 1 },
    { x: 105, y: 100, r: 5.5, p: 0.72, score: 5.5 * Math.pow(0.72, 0.85), ext: 0, color: [0.6, 0.8, 1], reliability: 1, bg: 0, bgMax: 0, bgGrad: 0, crowd: 0, sel: 1 }
  ];
  const picked = E.choose(fakeStars, 3.8);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].x, 105);
}

// 2b. High Milky Way background compression & Auto/Summer Levels compensation (stretch + Difference + S-curve + Color Dodge)
{
  const tw = 360, th = 220;
  const starBuf = new Uint16Array(tw * th * 3);
  const compBuf = new Uint16Array(tw * th * 3);
  const stretch = x => Math.pow(Math.max(0, Math.min(1, x)), 1 / 2.2);
  const sCurve = x => { const t = Math.max(0, Math.min(1, (x - 0.08) / 0.84)); return t * t * (3 - 2 * t); };
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const bgLin = x < tw / 2 ? 0.0005 : 0.22;
    const d = x < tw / 2 ? ((x - 90) ** 2 + (y - 110) ** 2) : ((x - 270) ** 2 + (y - 110) ** 2);
    const starLin = 1.6 * Math.exp(-d / 28);
    const col = [0.55, 0.78, 1.0];
    const idx = (y * tw + x) * 3;
    for (let c = 0; c < 3; c++) {
      const B = stretch(bgLin);
      const I = stretch(Math.min(1, bgLin + starLin * col[c]));
      const shaped = sCurve(Math.max(0, I - B));
      starBuf[idx + c] = Math.round(shaped * 65535);
      const comp = shaped >= 0.999 ? 1 : Math.min(1, B / (1 - shaped));
      compBuf[idx + c] = Math.round(Math.max(B, comp) * 65535);
    }
  }
  const detected = E.scan(starBuf, tw, th, 0, 0, { x: 0, y: 0, w: tw, h: th }, compBuf);
  assert.equal(detected.length, 2);
  const darkStar = detected.find(s => s.x < tw / 2);
  const mwStar = detected.find(s => s.x > tw / 2);
  assert.ok(darkStar.bg < 0.05);
  assert.ok(mwStar.bg > 0.45 && mwStar.bg < 0.55);
  assert.ok(mwStar.score < darkStar.score * 0.55);

  // Default suggested preset is now Universal 'auto'
  assert.equal(E.suggestPreset(detected), 'auto');
  const autoOpt = Object.assign({ threshold: 4.0 }, E.resolvePreset('auto', detected));
  const sumOpt = Object.assign({ threshold: 4.0 }, E.resolvePreset('summer', detected));
  const offOpt = Object.assign({ threshold: 4.0 }, E.PRESETS.off);

  assert.equal(E.choose(detected, offOpt).length, 1, 'without compensation, bright MW star is lost at 4.0');
  assert.equal(E.choose(detected, autoOpt).length, 2, 'Universal auto preset rescues bright MW star at 4.0');
  const sumChosen = E.choose(detected, sumOpt);
  assert.equal(sumChosen.length, 2, 'Summer Arch preset rescues bright MW star at 4.0');
  const dkSum = sumChosen.find(s => s.x < tw / 2);
  const mwSum = sumChosen.find(s => s.x > tw / 2);
  assert.equal(dkSum.screenGain, 1, 'dark sky untouched');
  assert.equal(dkSum.rangeScale, 1, 'dark sky range untouched');
  assert.ok(mwSum.rangeScale < 0.92, `Summer Arch trims outer halo tail to protect dust lanes (got ${mwSum.rangeScale.toFixed(3)})`);
}

// 2c. Strong red H-alpha nebulae are excluded from softening, while golden MW core & M42 remain untouched
{
  assert.equal(E.haFactor(0.58, 0.50, 0.42), 0, 'golden Summer Milky Way core must not be treated as H-alpha');
  assert.equal(E.haFactor(0.18, 0.19, 0.22), 0, 'cool Winter Milky Way must not be treated as H-alpha');
  assert.equal(E.haFactor(0.64, 0.45, 0.58), 0, 'pink-blue M42 nebula must not be treated as pure red H-alpha');
  assert.ok(E.haFactor(0.74, 0.14, 0.18) > 0.95, 'strong red H-alpha emission nebula must be detected');
  const haStar = { x: 80, y: 80, r: 4.5, p: 0.70, score: 3.3, ext: 0, color: [0.6, 0.8, 1], reliability: 0.9, bg: 0.30, ha: 1.0, bgGrad: 0, crowd: 0, sel: 1 };
  const mwStar = { x: 180, y: 80, r: 4.5, p: 0.70, score: 3.3, ext: 0, color: [0.6, 0.8, 1], reliability: 0.9, bg: 0.45, ha: 0.0, bgGrad: 0, crowd: 0, sel: 1 };
  const chosen = E.choose([haStar, mwStar], Object.assign({ threshold: 2.0 }, E.PRESETS.summer));
  assert.equal(chosen.length, 1, 'star inside strong H-alpha nebula must not receive softening');
  assert.equal(chosen[0].x, 180);
}

// 2d. Winter Arch low-frequency horizon gradient / airglow suppression + M42 highlight shoulder roll-off
{
  const tw = 240, th = 180;
  const field = E.createBgField(tw, th, 120);
  const comp = new Uint16Array(tw * th * 3);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const v = y / th, u = x / tw;
    // Top dark sky (0.03), diagonal faint Winter Milky Way arch band (0.19), bright bottom horizon airglow across full width (0.28)
    const archY = 0.28 + 0.16 * Math.sin(u * Math.PI);
    const arch = 0.16 * Math.exp(-(((v - archY) / 0.10) ** 2));
    const horizon = 0.26 * Math.exp(-(((v - 0.90) / 0.14) ** 2));
    const lum = Math.min(1, 0.03 + arch + horizon);
    const idx = (y * tw + x) * 3;
    comp[idx] = comp[idx + 1] = comp[idx + 2] = Math.round(lum * 65535);
  }
  E.accumulateBgField(field, comp, null, 0, 0, tw, th, { x: 0, y: 0, w: tw, h: th });
  E.finalizeBgField(field);

  const archStar = { x: 120, y: Math.round(0.44 * th), r: 4.5, p: 0.72, score: 3.4, ext: 0, color: [0.6, 0.8, 1], reliability: 0.9, bg: 0.19, bgMax: 0.19, bgGrad: 0, crowd: 0, sel: 1 };
  const horizonStar = { x: 40, y: Math.round(0.90 * th), r: 4.5, p: 0.72, score: 3.4, ext: 0, color: [0.6, 0.8, 1], reliability: 0.9, bg: 0.28, bgMax: 0.28, bgGrad: 0, crowd: 0, sel: 1 };
  E.attachBgField([archStar, horizonStar], field);
  assert.ok(horizonStar.bgGrad > 0.14, `horizon row should have strong excess gradient (got ${horizonStar.bgGrad.toFixed(3)})`);
  assert.ok(archStar.bgGrad < 0.04, `upper winter arch should have near-zero excess gradient (got ${archStar.bgGrad.toFixed(3)})`);

  const winOpt = E.resolvePreset('winter', field);
  const cArch = E.starComp(archStar, winOpt);
  const cHoriz = E.starComp(horizonStar, winOpt);
  assert.ok(cArch.lvl > cHoriz.lvl * 1.4, `Winter Arch gradSub should prioritize real arch over brighter horizon airglow (arch=${cArch.lvl.toFixed(2)}, horiz=${cHoriz.lvl.toFixed(2)})`);

  // Highlight shoulder roll-off protects blazing M42 core (B=0.88) from excessive Screen gain
  const m42Core = { x: 100, y: 80, r: 4.5, p: 0.35, score: 1.85, ext: 0, color: [0.7, 0.85, 1], reliability: 0.9, bg: 0.88, bgMax: 0.88, bgGrad: 0, crowd: 0, sel: 1 };
  const cProtected = E.starComp(m42Core, winOpt);
  const cUnprotected = E.starComp(m42Core, Object.assign({}, winOpt, { hiProtect: 1.0 }));
  assert.ok(cProtected.screenGain < cUnprotected.screenGain, `M42 core highlight protection should roll off screenGain (${cProtected.screenGain.toFixed(2)} < ${cUnprotected.screenGain.toFixed(2)})`);
}

// 2e. Active PS Selection gating (sel=1 inside vs sel=0 outside)
{
  const inSel = { x: 100, y: 100, r: 4.5, p: 0.50, score: 2.5, ext: 0, color: [0.6, 0.8, 1], reliability: 0.9, bg: 0.50, bgMax: 0.50, bgGrad: 0, crowd: 0, sel: 1 };
  const outSel = Object.assign({}, inSel, { x: 200, sel: 0 });
  const cIn = E.starComp(inSel, E.PRESETS.summer);
  const cOut = E.starComp(outSel, E.PRESETS.summer);
  assert.ok(cIn.scoreEff > cOut.scoreEff * 1.5);
  assert.equal(cOut.screenGain, 1);
  assert.equal(cOut.eff, 0);
}

// 2f. Photoshop Difference is unsigned per channel and independent of layer order.
{
  const a = new Uint16Array([65535, 41000, 40000, 100, 0, 30000]);
  const b = new Uint16Array([0, 32000, 48000, 104, 65535, 30000]);
  for (const d of [E.differenceTile(a, b), E.differenceTile(b, a)])
    assert.deepEqual([...d], [65535, 9000, 8000, 4, 65535, 0]);
  assert.throws(() => E.differenceTile(a, b.subarray(0, 3)), /尺寸/);
}

// 2g. Crowded Milky Way neighbors vs True circular warm halo (ext symmetry) + Screen overlap + Clipped reliability
{
  const tw = 420, th = 220;
  const buf = new Uint16Array(tw * th * 3);
  const addStar = (cx, cy, sig2, peak, col) => {
    for (let y = Math.max(0, Math.floor(cy - 30)); y <= Math.min(th - 1, Math.ceil(cy + 30)); y++)
      for (let x = Math.max(0, Math.floor(cx - 30)); x <= Math.min(tw - 1, Math.ceil(cx + 30)); x++) {
        const v = peak * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / sig2);
        const idx = (y * tw + x) * 3;
        for (let c = 0; c < 3; c++) buf[idx + c] = Math.min(65535, Math.max(buf[idx + c], Math.round(v * col[c] * 65535)));
      }
  };
  addStar(80, 110, 26, 0.92, [0.7, 0.85, 1.0]);
  addStar(210, 110, 26, 0.92, [0.7, 0.85, 1.0]);
  addStar(220, 112, 7, 0.55, [1, 0.95, 0.85]); addStar(201, 104, 7, 0.52, [0.9, 0.95, 1.0]);
  addStar(213, 99, 7, 0.48, [1, 0.9, 0.8]); addStar(222, 103, 7, 0.50, [0.95, 0.9, 1.0]);
  addStar(340, 110, 26, 0.92, [1.0, 0.72, 0.45]);
  for (let y = 60; y < 160; y++) for (let x = 290; x < 390; x++) {
    const halo = 0.24 * Math.exp(-((x - 340) ** 2 + (y - 110) ** 2) / 240);
    const idx = (y * tw + x) * 3;
    for (let c = 0; c < 3; c++) buf[idx + c] = Math.min(65535, Math.max(buf[idx + c], Math.round(halo * [1.0, 0.65, 0.35][c] * 65535)));
  }
  const found = E.scan(buf, tw, th, 0, 0, { x: 0, y: 0, w: tw, h: th });
  const iso = found.find(s => Math.abs(s.x - 80) < 3);
  const crowd = found.find(s => Math.abs(s.x - 210) < 3);
  const warm = found.find(s => Math.abs(s.x - 340) < 3);
  assert.ok(iso && crowd && warm);
  assert.ok(Math.abs(crowd.ext - iso.ext) < 0.015);
  assert.ok(warm.ext > 0.12);

  // Commutative Screen overlap
  const sA = { x: 40, y: 50, r: 5, p: 0.9, pEff: 0.9, select: 1, reliability: 1, ext: 0, screenGain: 1, rangeScale: 1, color: [1.0, 0.45, 0.15] };
  const sB = { x: 60, y: 50, r: 5, p: 0.9, pEff: 0.9, select: 1, reliability: 1, ext: 0, screenGain: 1, rangeScale: 1, color: [0.25, 0.55, 1.0] };
  const ab = E.paint([sA, sB], { x: 0, y: 0, w: 100, h: 100 }, { amount: 2.4, range: 1.25 }).rgb;
  const ba = E.paint([sB, sA], { x: 0, y: 0, w: 100, h: 100 }, { amount: 2.4, range: 1.25 }).rgb;
  assert.deepEqual(ab, ba);

  // Steeply clipped S-curve core reliability
  const cb = new Uint16Array(160 * 160 * 3);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const d = Math.hypot(x - 80, y - 80);
    const v = d <= 4.2 ? 1 : (d < 4.8 ? (4.8 - d) / 0.6 : 0);
    const idx = (y * 160 + x) * 3;
    cb[idx] = cb[idx + 1] = cb[idx + 2] = Math.round(v * 65535);
  }
  const cf = E.scan(cb, 160, 160, 0, 0, { x: 0, y: 0, w: 160, h: 160 });
  assert.equal(cf.length, 1);
  assert.ok(cf[0].reliability >= 0.65);

  // Adaptive core transition under extreme MAX 500%/2.00x/200% must stay smooth without core overshoot ring
  const maxS = { x: 60, y: 60, r: 5.1, p: 0.42, pEff: 0.85, select: 1, reliability: 0.95, ext: 0, screenGain: 2.4, rangeScale: 1, haKeep: 1, color: [0.85, 0.95, 1.0] };
  const maxHalo = E.paint([maxS], { x: 0, y: 0, w: 120, h: 120 }, { amount: 5.0, range: 2.0 }).rgb;
  // Core center strictly 0; shoulder at d=4px (0.78r) stays gentle (< 0.14) to prevent brightening above star core
  assert.equal(maxHalo[(60 * 120 + 60) * 3 + 2], 0, 'core center must remain strictly zero');
  assert.ok(maxHalo[(60 * 120 + 64) * 3 + 2] / 65535 < 0.16, 'd=4px inner core edge must transition gently even at 500% max');
  assert.ok(maxHalo[(60 * 120 + 70) * 3 + 2] / 65535 > 0.35, 'outer halo at d=10px remains strong and luminous at 500% max');

  // 2h. Flat pre-stretch sky floor (~32% gray) auto black-point & anti-cotton-ball guard
  const flatField = { lum: new Float32Array(100), ha: new Float32Array(100), grad: new Float32Array(100) };
  for (let i = 0; i < 100; i++) flatField.lum[i] = i < 65 ? 0.32 : (0.45 + 0.25 * (i - 65) / 35);
  const flatAuto = E.resolvePreset('auto', flatField);
  assert.ok(flatAuto.bgBlack >= 0.33, `flat 32% sky floor should auto-set bgBlack >= 33% (got ${(flatAuto.bgBlack * 100).toFixed(1)}%)`);
  assert.equal(E.levelsWeight(0.32, flatAuto), 0, '32% flat dark sky must map to 0 mask weight');
  assert.ok(E.levelsWeight(0.62, flatAuto) > 0.75, '62% Milky Way core must map strongly to white');

  // Dim diffuse knot (p=0.25, score=1.8) inside 68% core must NOT explode past threshold 4.0 even at bgBoost=200%
  const dimKnot = { x: 80, y: 80, r: 5.8, p: 0.25, score: 1.78, ext: 0, color: [1, 1, 1], reliability: 0.8, bg: 0.68, ha: 0, bgGrad: 0, crowd: 0, sel: 1 };
  const cKnot = E.starComp(dimKnot, Object.assign({}, flatAuto, { bgBoost: 2.0 }));
  assert.ok(cKnot.scoreEff < 3.5, `dim core knot should not explode into bright star fog blob (got scoreEff=${cKnot.scoreEff.toFixed(2)})`);
  assert.ok(cKnot.screenGain <= 1.85);

  // 2i. Selection-aware resolvePreset: large dark foreground outside selection must NOT pull down sky blackpoint
  const fgField = { lum: new Float32Array(200), ha: new Float32Array(200), grad: new Float32Array(200), sel: new Float32Array(200) };
  for (let i = 0; i < 200; i++) {
    if (i < 100) { fgField.lum[i] = 0.0; fgField.sel[i] = 0.0; } // 50% pitch-black foreground outside sky selection
    else { fgField.lum[i] = i < 160 ? 0.30 : 0.64; fgField.sel[i] = 1.0; } // selected sky: 30% dark sky + 64% Milky Way
  }
  const selAuto = E.resolvePreset('auto', fgField);
  assert.ok(selAuto.bgBlack >= 0.31, `selection-aware bgBlack should ignore unselected black foreground (got ${(selAuto.bgBlack * 100).toFixed(1)}%)`);

  // Step 2 radial dabs.
  const bStars = [
    { x: 60, y: 60, r: 6.0, p: 0.95, score: 11.0, scoreEff: 11.0 },
    { x: 140, y: 60, r: 4.0, p: 0.70, score: 5.6, scoreEff: 5.6 },
    { x: 200, y: 60, r: 2.6, p: 0.50, score: 2.7, scoreEff: 2.7 }
  ];
  const neighbor = { x: 76, y: 60, r: 2.2, p: 0.30, score: 1.5, scoreEff: 1.5 }; // faint neighbor inside primary star feather
  const items=E.prepareBoost(bStars,{feather:2,strength:1});
  assert.equal(items.length,3);assert.ok(items.every(i=>i.weight===1));
  const mBox = { x: 0, y: 0, w: 240, h: 120 };
  const mask16 = E.renderBoostMaskTile(items, mBox, 16);
  assert.ok(mask16[60 * 240 + 60] > 60000, 'primary star core stays bright');
  for(let d=1;d<=12;d++)assert.ok(mask16[60*240+60+d]<mask16[60*240+59+d]);
  assert.equal(mask16[10 * 240 + 10], 0, 'empty sky stays pure black');
  // Verify all 5 Lighten-group blend modes leave background untouched where star pixel is black (0)
  for (const bm of E.BLEND_KEYS) {
    const comp1 = new Uint16Array([22000, 18000, 30000, 22000, 18000, 30000]);
    const star1 = new Uint16Array([0, 0, 0, 26000, 32000, 48000]);
    const out1 = E.compositeBoost(comp1, star1, new Float32Array([1, 1]), bm, 3, 1);
    assert.deepEqual(Array.from(out1.subarray(0, 3)), [22000, 18000, 30000], `${bm} must never darken background on black star pixels`);
    assert.ok(out1[5] > comp1[5], `${bm} must brighten star pixels`);
  }
}

// --- 3. Mock Photoshop UXP Host tests for BOTH commands (starSoft & splitMilkyWay) ---
let previewSerial=0,hooks, alerts = [], changes = [], maskWrites = [], docs = [], accept = true, crash = false, nextId = 20;
const profile = 'sRGB IEC61966-2.1', w = 1200, h = 320;
const base = new Uint16Array(w * h * 3), sourcePixel = new Uint16Array(w * h * 3), starlessPixel = new Uint16Array(w * h * 3);
const layerBuffers = new Map();

function makeLayer(id, name, extra = {}) {
  const l = {
    id, name, kind: 'RGB', visible: true, blendMode: 'Normal', isBackgroundLayer: false, isClippingMask: false,
    ...extra,
    move: async (target, pos) => {
      const list = doc.layers;
      const from = list.indexOf(l);
      if (from >= 0) list.splice(from, 1);
      if(target.parent){l.parent=target.parent;const a=l.parent.layers;a.splice(a.indexOf(target),0,l);return}
      const to = list.indexOf(target);
      list.splice(to >= 0 ? to : 0, 0, l);
    },
    duplicate: async () => {
      const nid = nextId++;
      const copy = makeLayer(nid, l.name + ' copy', { blendMode: l.blendMode, visible: l.visible });
      if (layerBuffers.has(l.id)) layerBuffers.set(nid, layerBuffers.get(l.id));
      doc.layers.unshift(copy);
      return copy;
    }
  };
  return l;
}

const star = makeLayer(13, '缩星调色盖印');
const starlessLayer = makeLayer(14, '去星银河背景');
layerBuffers.set(13, sourcePixel);
layerBuffers.set(14, starlessPixel);

const doc = {
  id: 11, name: 'Temporary', mode: 'RGB', bitsPerChannel: 16, width: w, height: h,
  activeLayers: [star], layers: [star], colorProfileName: profile,
  selection: { bounds: null },
  createLayer: async (kind, opt) => {
    const l = makeLayer(nextId++, opt.name, { kind, blendMode: opt.blendMode || 'Normal', opacity: opt.opacity });
    doc.layers.unshift(l);
    return l;
  },
  createLayerGroup: async opt => {
    const kids = (opt.fromLayers || []).slice();
    for (const k of kids) {
      const idx = doc.layers.indexOf(k);
      if (idx >= 0) doc.layers.splice(idx, 1);
    }
    const g = {
      id: nextId++, name: opt.name, kind: 'Group', blendMode: opt.blendMode, opacity: opt.opacity, visible: true, layers: kids,
      move: async (target) => {
        const idx = doc.layers.indexOf(g);
        if (idx >= 0) doc.layers.splice(idx, 1);
        const to = doc.layers.indexOf(target);
        doc.layers.splice(to >= 0 ? to : 0, 0, g);
      }
    };
    for (const k of kids) k.parent = g;
    doc.layers.unshift(g);
    return g;
  }
};
const signals = [];
let previewStarts=0,previewRollbacks=0;
const ctx = {
  hostControl: {
    suspendHistory: async o => {
      assert.equal(o.documentID, 11);
      if(o.name.includes('临时预览')){previewStarts++;return 'preview'}
      return 'hist';
    },
    resumeHistory: async (sid,ok) => {
      if(sid==='preview'){assert.equal(ok,false);previewRollbacks++;return}
      assert.equal(sid,'hist');signals.push(ok);if(!ok)doc.layers=[star];
    }
  }
};
let starReads=0;
const ps = { action:{batchPlay:async()=>[{hasUserMask:false}]},
  app: { documents: docs, activeDocument: doc, showAlert: async msg => alerts.push(msg) },
  constants: {
    BitsPerChannelType: { SIXTEEN: 16, EIGHT: 8 },
    DocumentMode: { RGB: 'RGB' },
    LayerKind: { NORMAL: 'RGB', GROUP: 'Group', SMARTOBJECT: 'SmartObject' },
    BlendMode: { NORMAL: 'Normal', SCREEN: 'Screen', COLORDODGE: 'ColorDodge', LINEARDODGE: 'LinearDodge', LIGHTEN: 'Lighten', LIGHTERCOLOR: 'LighterColor', PASSTHROUGH: 'passThrough' },
    ElementPlacement: { PLACEBEFORE: 'placeBefore' }
  },
  core: { executeAsModal: async (fn, opt) => { assert.ok(opt.interactive); return fn(ctx); } },
  imaging: {
    getPixels: async q => {
      if(q.targetSize){
        if(q.applyAlpha===false)starReads++;
        return {imageData:{...q.targetSize,dispose(){}}};
      }
      const { left, top, width, height } = q.sourceBounds;
      const bgOn = starlessLayer.visible && doc.layers.includes(starlessLayer);
      const starsOn = doc.layers.some(l => l.id !== starlessLayer.id && l.visible);
      const src = q.layerID ? (layerBuffers.get(q.layerID) || sourcePixel) : (bgOn ? (starsOn ? base : starlessPixel) : sourcePixel);
      let a = new Uint16Array(width * height * 3);
      for (let i = 0; i < height; i++) a.set(src.subarray(((top + i) * w + left) * 3, ((top + i) * w + left + width) * 3), i * width * 3);
      return { sourceBounds: q.sourceBounds, imageData: { width, height, components: 3, getData: async () => a, dispose() {} } };
    },
    getSelection: async q => {
      if (!doc.selection.bounds) return { imageData: null };
      const { left, top, width, height } = q.sourceBounds;
      const a = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        // Active selection covers only left half x < 600
        a[y * width + x] = (left + x) < 600 ? 255 : 0;
      }
      return { sourceBounds: q.sourceBounds, imageData: { width, height, components: 1, getData: async () => a, dispose() {} } };
    },
    createImageDataFromBuffer: async (buf, opt) => ({ buf, ...opt, dispose() {} }),
    encodeImageData: async () => 'preview'+(++previewSerial),
    putPixels: async args => { if (crash) throw new Error('模拟写入失败'); changes.push(args); },
    putLayerMask: async args => { maskWrites.push(args); }
  }
};
const api = {
  require: id => {
    switch (id) {
      case 'uxp': return { entrypoints: { setup: obj => { hooks = obj; } } };
      case 'photoshop': return ps;
      case './engine.js': return E;
      default: throw Error(id);
    }
  },
  console, Uint16Array, Uint8Array, Uint32Array, Float32Array
};

vm.runInNewContext(main, api);
const realDialog=vm.runInNewContext('unifiedDialog',api);
const starSoftCmd = hooks.commands.starSoft;
assert.equal(typeof starSoftCmd, 'function');

(async () => {
  // Host boundary: native depth, cropped RGBA and pyramid coordinates.
  // Both launches return to the host before opening. A second tap is ignored until completion.
  let launch, pending=[],runs=0;
  const panel={querySelector:()=>launch?{}:null};
  Object.defineProperty(panel,'innerHTML',{set(){panel.querySelector=()=>({addEventListener:(key,fn)=>{launch=fn}})}});
  hooks.panels.starSoftLauncher.create(panel);
  hooks.panels.starSoftLauncher.show(panel);
  const modal=ps.core.executeAsModal;
  ps.core.executeAsModal=async()=>{runs++};
  api.setTimeout=fn=>pending.push(fn);
  assert.equal(starSoftCmd(),undefined);launch();assert.equal(pending.length,1);
  await pending.shift()();launch();await pending.shift()();assert.equal(runs,2);
  delete api.setTimeout;ps.core.executeAsModal=modal;
  const savedGet=ps.imaging.getPixels;
  const readPixels=vm.runInNewContext('pixels',api);
  const point=vm.runInNewContext('samplePoint',api);
  const thumb={imageData:{width:50,height:25},sourceBounds:{left:40,top:20,right:140,bottom:70},level:2};
  assert.deepEqual({...point({w:1024,h:512},thumb,{x:1,y:2})},{x:172,y:100});
  try{
    ps.imaging.getPixels=async q=>{
      assert.equal(q.componentSize,8);
      return {sourceBounds:{left:1,top:0},imageData:{width:1,height:1,componentSize:8,components:4,
        getData:async opt=>{assert.ok(!opt.fullRange);return Uint8Array.of(255,0,0,128)},dispose(){}}};
    };
    const result=await readPixels({doc:{id:9},bitDepth:8},{x:0,y:0,w:2,h:1},true);
    assert.deepEqual([...result],[0,0,0,32896,0,0]);
  }finally{ps.imaging.getPixels=savedGet}
  // Test the actual selection path with a transparent white exterior and two
  // known peaks, including a cropped pyramid level. Check both native depths.
  const find=vm.runInNewContext('starThumbnailTargets',api);
  for(const bits of [8,16])for(const composite of [true,false]){
    const max=bits===8?255:65535;
    const rgba=new (bits===8?Uint8Array:Uint16Array)(360*160*4).fill(max);
    for(let i=3;i<rgba.length;i+=4)rgba[i]=0;
    rgba[3]=Math.round(.02*max);
    rgba[4*(7*360+5)+3]=Math.round(.4*max);
    rgba[4*(152*360+350)+3]=max;
    let released=0;
    ps.imaging.getPixels=async q=>{
      assert.equal(q.layerID,composite?undefined:17);
      assert.equal(q.componentSize,bits);
      assert.equal(q.applyAlpha,false);
      assert.equal(q.targetSize.width,512);
      return {level:1,sourceBounds:{left:149,top:97,right:869,bottom:417},
        imageData:{width:360,height:160,components:4,componentSize:bits,
          async getData(o){assert.equal(!!o.fullRange,bits===16);return rgba},dispose(){released++}}};
    };
    try{
      const src={doc:{id:1},layer:{id:17},bitDepth:bits,w:2048,h:1024};
      const got=await find(src,composite);
      assert.deepEqual(Array.from(got,p=>[p.x,p.y]),[[1700,804],[320,224]]);
      rgba.fill(0);
      assert.equal((await find(src,composite)).length,0);
      rgba[0]=rgba[1]=rgba[2]=rgba[3]=max;
      assert.equal((await find(src,composite)).length,1);
      assert.equal(released,3);
    }finally{ps.imaging.getPixels=savedGet}
  }
  const isolate=vm.runInNewContext('withIsolatedStars',api);
  const group={id:20,visible:true,layers:[],blendMode:'normal'},stamp={id:21,visible:true};
  const srcIso={doc:{layers:[stamp,group]},starGroup:group};
  await isolate(srcIso,async()=>assert.equal(stamp.visible,false),{excludeBoost:true});
  assert.equal(stamp.visible,true);
  assert.ok(!main.includes('extraKeep:stamp.id'));
  // Step 3 follows centers only, keeping unclipped wings across brush boundaries.
  const follow=vm.runInNewContext('followBoostMask',api);
  const sampleSrc={w:513,h:4,doc:{id:88},boostGroup:{id:31}};
  const pts=[{x:1,y:1,select:.9},{x:510.9,y:2,select:.7},{x:512,y:3,select:.5}];
  let disposed=0;
  ps.imaging.getLayerMask=async({sourceBounds:b,layerID})=>{
    assert.equal(layerID,31);
    const a=b.left?new Uint8Array(4):new Uint16Array(2048);
    if(b.left)a[3]=255;else a[1535]=32768;
    return {sourceBounds:b,imageData:{width:b.width,height:b.height,componentSize:b.left?8:16,components:1,
      getData:async()=>a,dispose(){disposed++}}};
  };
  const samples=new Map();
  for(let i=0;i<2;i++){
    const result=await follow(sampleSrc,pts,samples);
    assert.equal(result.length,2);assert.ok(Math.abs(result[0].select-.35)<1e-5);
    assert.equal(result[1].select,.5);assert.equal(pts[1].select,.7);
  }
  assert.equal(disposed,2);
  assert.equal((await follow(sampleSrc,[pts[0]],samples)).length,0);
  // Sparse/cropped sourceBounds & empty black tile handling in followBoostMask (real PS UXP behavior!)
  const sparseSrc={w:1024,h:512,doc:{id:89},boostGroup:{id:32}};
  const sparsePts=[
    {x:40,y:40,select:.8},    // inside tile 0 cropped painted box
    {x:400,y:400,select:.9},  // inside tile 0 outside cropped painted box -> must become 0!
    {x:700,y:100,select:1.0}  // inside tile 1 completely black (empty imageData) -> must become 0!
  ];
  let sparseDisp=0;
  ps.imaging.getLayerMask=async({sourceBounds:b})=>{
    if(b.left>=512)return {sourceBounds:{left:512,top:0,width:0,height:0},imageData:{width:0,height:0,componentSize:16,components:1,getData:async()=>new Uint16Array(0),dispose(){sparseDisp++}}};
    const sub=new Uint16Array(50*50);sub[20*50+20]=65535;
    return {sourceBounds:{left:20,top:20,width:50,height:50},imageData:{width:50,height:50,componentSize:16,components:1,getData:async()=>sub,dispose(){sparseDisp++}}};
  };
  const spOut=await follow(sparseSrc,sparsePts,new Map());
  assert.equal(spOut.length,1,'cropped/empty tiles must not throw and must keep only painted star');
  assert.equal(spOut[0].x,40);assert.ok(Math.abs(spOut[0].select-.8)<1e-5);assert.equal(sparseDisp,2);
  delete ps.imaging.getLayerMask;
  await starSoftCmd();
  assert.equal(alerts.length, 1);
  assert.ok(alerts.pop().includes('请先打开'));

  // Two identical stars spanning tile seam x=1024 on black background
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let d = (y - 160) ** 2 + Math.min((x - 240) ** 2, (x - 1024) ** 2);
    let v = Math.exp(-d / 161);
    const px = [v * 29000, v * 37000, v * 54000];
    sourcePixel.set(px, (y * w + x) * 3);
    base.set(px, (y * w + x) * 3);
  }
  docs.push(doc);

  api.fakeDialog = async (src, data) => {
    await data.load();
    assert.equal(E.suggestPreset(data.all), 'off');
    const chosen = E.choose(data.all, 4);
    assert.equal(chosen.length, 2);
    return accept ? { action: 'soft', chosen, opt: { range: 1, amount: 1.62, model: 'moffat' } } : null;
  };
  vm.runInNewContext('unifiedDialog=fakeDialog;', api);

  // Cancel, Apply, Seam, Duplicate guard, Rollback
  accept = false;
  await starSoftCmd();
  assert.deepEqual(alerts, []); assert.equal(doc.layers.length, 1); assert.equal(changes.length, 0);

  accept = true;
  await starSoftCmd();
  assert.deepEqual(alerts, []); assert.equal(changes.length, 2); assert.equal(doc.layers.length, 2);
  assert.equal(doc.layers[0].blendMode, 'Screen'); assert.equal(doc.layers[1], star);
  assert.deepEqual(signals, [true]);

  let full = new Uint16Array(w * h * 4);
  for (const { imageData: im, targetBounds: t } of changes) {
    assert.equal(im.components, 4); assert.equal(im.componentSize, 16);
    for (let y = 0; y < h; y++) full.set(im.buf.subarray(y * im.width * 4, (y + 1) * im.width * 4), (y * w + t.left) * 4);
  }
  const at = x => full[(160 * w + x) * 4 + 2];
  for (let x of [240, 1024, 600]) { assert.equal(at(x), 0); assert.equal(full[(160 * w + x) * 4 + 3], 0); }
  assert.ok(at(254) > 0); assert.equal(at(254), at(1010)); assert.equal(at(254), at(1038));

  // Duplicate guard now disables soft tab gracefully inside unified panel (so Mask tab still accessible!)
  api.fakeDupDialog = async (src, data) => {
    await data.load();
    assert.equal(data.softReady, false);
    assert.equal(src.hasDupHalo, true);
    return null;
  };
  vm.runInNewContext('unifiedDialog=fakeDupDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);

  doc.layers = [star]; crash = true;
  vm.runInNewContext('unifiedDialog=fakeDialog;', api);
  await starSoftCmd();
  assert.equal(doc.layers.length, 1); assert.deepEqual(signals, [true, false]);
  assert.ok(alerts.pop().includes('模拟写入失败'));
  crash = false;

  // Test Selection-aware starSoft
  doc.selection.bounds = { left: 0, top: 0, right: 600, bottom: h };
  api.fakeSelDialog = async (src, data) => {
    await data.load();
    assert.equal(data.selActive, true);
    const leftS = data.all.find(s => s.x < 600);
    const rightS = data.all.find(s => s.x > 600);
    assert.equal(leftS.sel, 1);
    assert.equal(rightS.sel, 0);
    return null;
  };
  vm.runInNewContext('unifiedDialog=fakeSelDialog;', api);
  await starSoftCmd();
  doc.selection.bounds = null;

  // --- Test Unified Panel Mask/Split Tab: 1-layer -> ALL 3 star layers in ONE Group + 16-bit B&W mask ---
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const bg = x < 600 ? 0.04 : 0.48;
    const idx = (y * w + x) * 3;
    starlessPixel[idx] = starlessPixel[idx + 1] = starlessPixel[idx + 2] = Math.round(bg * 65535);
    for (let c = 0; c < 3; c++) base[idx + c] = Math.min(65535, starlessPixel[idx + c] + sourcePixel[idx + c]);
  }
  star.visible = true; starlessLayer.visible = true;
  doc.layers = [star, starlessLayer];
  doc.activeLayers = [star];
  maskWrites = []; changes = [];
  api.fakeSplitDialog = async (src, data) => {
    await data.load();
    assert.equal(src.splitMode, 'single');
    assert.equal(data.bgField.finalized, true);
    return { action: 'mask', opt: Object.assign({}, E.resolvePreset('auto', data.bgField), { blendMode: 'dodge', maskAction: 'single' }) };
  };
  vm.runInNewContext('unifiedDialog=fakeSplitDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  const grp1 = doc.layers[0];
  assert.equal(grp1.kind, 'Group');
  assert.equal(grp1.blendMode, 'ColorDodge');
  assert.equal(grp1.layers.length, 3, 'ALL THREE star layers (inner, outer, original backup) must reside inside the ONE group');
  assert.ok(grp1.layers[0].name.includes('银河内'));
  assert.ok(grp1.layers[1].name.includes('银河外'));
  assert.equal(grp1.layers[2].id, star.id, 'original star layer sits at bottom inside group');
  assert.equal(grp1.layers[2].visible, false, 'original backup hidden inside group');
  assert.equal(maskWrites.length, 2);
  assert.equal(maskWrites[0].replace, true);
  assert.equal(maskWrites[1].replace, false);
  assert.ok(maskWrites[0].imageData.buf[160 * 1024 + 100] < 3000, 'dark sky mask stays black');
  assert.ok(maskWrites[1].imageData.buf[160 * 176 + 100] > 55000, 'bright MW mask turns white');

  // --- Test Softening directly on the Star Group (all star layers inside group, EXCLUDING background!) ---
  doc.activeLayers = [grp1];
  changes = [];
  api.fakeGroupSoftDialog = async (src, data) => {
    await data.load();
    assert.equal(src.starGroup.id, grp1.id);
    assert.equal(src.topAnchor.id, grp1.id);
    assert.equal(data.softReady, true);
    const chosen = E.choose(data.all, 4);
    assert.equal(chosen.length, 2);
    return { action: 'soft', chosen, opt: { range: 1, amount: 1.62, model: 'moffat' } };
  };
  vm.runInNewContext('unifiedDialog=fakeGroupSoftDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  assert.equal(doc.layers[0].blendMode, 'Screen', 'soft halo placed directly above Star Group');
  assert.equal(doc.layers[1].id, grp1.id);
  assert.equal(grp1.blendMode, 'ColorDodge', 'Star Group blendMode restored cleanly');
  assert.equal(starlessLayer.visible, true, 'background restored cleanly');

  // Two aligned source images. Either image may be the locked Background.
  const starryLayer = makeLayer(15, '背景');
  layerBuffers.set(15, base);
  api.fakePairDialog = async (src, data) => {
    await data.load(true);
    assert.equal(src.splitMode, 'difference');
    assert.equal(src.starless.id, starlessLayer.id);
    assert.equal(src.topAnchor.id, doc.layers[0].id);
    assert.equal(src.canSoft, false);
    return { action: 'mask', opt: { ...E.resolvePreset('summer', data.bgField), blendMode: 'dodge', maskAction: 'difference' } };
  };
  vm.runInNewContext('unifiedDialog=fakePairDialog;', api);
  for (const reversed of [false,true]) {
    starryLayer.visible = starlessLayer.visible = true;
    doc.layers = reversed ? [starlessLayer, starryLayer] : [starryLayer, starlessLayer];
    doc.activeLayers = [starryLayer,starlessLayer];
    maskWrites = []; changes = [];
    await starSoftCmd();
    assert.deepEqual(alerts, []);
    assert.equal(starryLayer.visible, false);
    assert.equal(starlessLayer.visible, true);
    const g = doc.layers[0];
    assert.equal(g.kind, 'Group');
    assert.equal(g.layers.length, 3);
    assert.equal(g.blendMode, 'ColorDodge');
    assert.deepEqual(Array.from(g.layers, l => l.visible), [true,true,false]);
    assert.equal(changes.length,2);
    assert.equal(maskWrites.length,2);
    assert.equal(maskWrites[0].layerID,g.layers[0].id);
    let max = 0;
    for (const c of changes) {
      assert.equal(c.layerID,g.layers[2].id);
      const {width,buf} = c.imageData;
      for(let i=0;i<buf.length;i++){
        const j=(Math.floor(i/(width*3))*w+c.targetBounds.left)*3+i%(width*3);
        assert.equal(buf[i],Math.abs(base[j]-starlessPixel[j]));
        max=Math.max(max,buf[i]);
      }
    }
    assert.ok(max>10000);
  }

  // --- Test Adjust-layer protection mask (缩星曲线 -> direct inverted 16-bit Milky Way protection mask) ---
  star.visible = true;
  const curveLayer = makeLayer(18, '缩星曲线', { kind: 'Curves', isClippingMask: true, visible: false });
  doc.layers = [curveLayer, star, starlessLayer];
  doc.activeLayers = [curveLayer];
  maskWrites = []; changes = [];
  api.fakeAdjDialog = async (src, data) => {
    await data.load();
    assert.equal(src.splitMode, 'adjust');
    assert.equal(src.adjustLayer.id, curveLayer.id);
    return { action: 'mask', opt: Object.assign({}, E.resolvePreset('auto', data.bgField), { protect: 0.80, maskAction: 'adjust' }) };
  };
  vm.runInNewContext('unifiedDialog=fakeAdjDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  assert.equal(curveLayer.visible, true);
  assert.equal(maskWrites.length, 2);
  assert.equal(maskWrites[0].layerID, curveLayer.id);
  assert.ok(maskWrites[0].imageData.buf[160 * 1024 + 100] > 60000, 'dark sky stays white on curve mask');
  assert.ok(maskWrites[1].imageData.buf[160 * 176 + 100] < 20000, 'bright MW darkens on curve mask');

  // --- Test Softening directly on clipped adjustment stack (缩星曲线 clipped above 图层 1) ---
  doc.layers = [curveLayer, star, starlessLayer];
  doc.activeLayers = [curveLayer];
  changes = [];
  api.fakeClipStarDialog = async (src, data) => {
    await data.load();
    assert.equal(src.layer.id, star.id);
    assert.equal(src.clipped.length, 1);
    assert.equal(src.topAnchor.id, curveLayer.id);
    const chosen = E.choose(data.all, 4);
    assert.ok(chosen.length >= 1);
    return { action: 'soft', chosen, opt: { range: 1, amount: 1.62, model: 'moffat' } };
  };
  vm.runInNewContext('unifiedDialog=fakeClipStarDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  assert.equal(doc.layers[0].blendMode, 'Screen');
  assert.equal(doc.layers[1].id, curveLayer.id);
  assert.equal(starlessLayer.visible, true);

  // --- Test Step ② Bright-Star Boost Group on Star Group + Step ③ Softening reading BOTH groups with custom blend modes ---
  doc.layers = [grp1, starlessLayer];
  doc.activeLayers = [grp1];
  grp1.visible = true; starlessLayer.visible = true;
  maskWrites = []; changes = [];
  // 0.7.9: Preserve ALL visible background layers, Curves/Hue-Sat adjustments, and Nik Smart Objects via composite reads!
  const nik=makeLayer(801,'Nik 9 Color Efex',{kind:'SmartObject',blendMode:'Normal'}),hidden=makeLayer(802,'图层 1',{visible:false});
  const tone=makeLayer(803,'曲线 3',{kind:'Curves'});
  const oldHaloVis=makeLayer(804,'星点柔焦 · #999 · 5 颗',{visible:true,blendMode:'Screen'});
  doc.layers=[oldHaloVis,grp1,hidden,tone,nik,starlessLayer];
  const pick=vm.runInNewContext('detectContext',api);
  const scoped=vm.runInNewContext('withPreviewStack',api);
  const bgRead=vm.runInNewContext('readGroupBackground',api);
  const first=pick();assert.equal(first.previewBg.id,nik.id);
  // Composite read (bgId === null) hides StarSoft stars & visible halo, keeping background Curves + Nik + starless visible!
  assert.equal(await bgRead(first,async id=>{
    assert.ok(!grp1.visible&&!oldHaloVis.visible&&tone.visible&&nik.visible&&starlessLayer.visible&&!hidden.visible);
    return id;
  }),null);
  assert.ok(grp1.visible&&oldHaloVis.visible&&tone.visible&&nik.visible&&starlessLayer.visible&&!hidden.visible);
  // Preview stack keeps user background Curves + Nik + starless intact, hiding only visible halo / step-2 boost!
  await assert.rejects(scoped(first,2,async()=>{
    assert.ok(grp1.visible&&!oldHaloVis.visible&&tone.visible&&nik.visible&&starlessLayer.visible&&!hidden.visible);
    throw Error('cancel preview');
  }),/cancel preview/);
  assert.ok(oldHaloVis.visible&&tone.visible&&starlessLayer.visible&&!hidden.visible);
  // Normal-blend background layer reopens unique Star Group; Screen-blend star layer is NEVER hijacked!
  doc.layers=[grp1,hidden,tone,nik,starlessLayer];
  doc.activeLayers=[nik];assert.equal(pick().starGroup.id,grp1.id);
  const screenStar=makeLayer(805,'另一星层',{visible:true,blendMode:'Screen'});
  doc.layers=[grp1,screenStar,starlessLayer];
  doc.activeLayers=[screenStar];assert.equal(pick().starGroup,null);assert.equal(pick().layer.id,screenStar.id);
  doc.layers=[grp1,hidden,tone,nik,starlessLayer];
  doc.activeLayers=[grp1];nik.visible=false;assert.equal(pick().previewBg.id,starlessLayer.id);
  doc.layers=[grp1,starlessLayer];
  api.fakeBoostDialog = async (src, data) => {
    await data.load();
    assert.equal(src.starGroup.id, grp1.id);
    assert.equal(src.boostGroup, null);
    const chosen = E.choose(data.all, 2.5);
    assert.equal(chosen.length, 2);
    return { action: 'boost', chosen, opt: { layers: 3, blendMode: 'linearDodge', feather: 2.4, strength: 1, opacity: 0.9, threshold: 2.5, neighbors: data.all } };
  };
  vm.runInNewContext('unifiedDialog=fakeBoostDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  const boostGrp = doc.layers[0];
  assert.equal(boostGrp.kind, 'Group');
  assert.ok(/^星点强化组 · 3层 · 线性减淡/.test(boostGrp.name));
  assert.equal(boostGrp.blendMode, 'passThrough');
  assert.equal(boostGrp.opacity, 90);
  assert.equal(boostGrp.layers.length, 3, 'boost group contains 3 duplicated star layers');
  for (const cl of boostGrp.layers) assert.equal(cl.blendMode, 'LinearDodge');
  assert.equal(doc.layers[1].id, grp1.id, 'boost group placed directly above Star Group');
  assert.equal(maskWrites.length, 2, '16-bit graded point mask written across both tiles');
  assert.equal(maskWrites[0].layerID, boostGrp.id);
  assert.ok(maskWrites[0].imageData.buf[160 * 1024 + 240] > 55000, 'bright star core white on boost mask');
  assert.equal(maskWrites[0].imageData.buf[10 * 1024 + 10], 0, 'dark sky stays black on boost mask');

  // Step ③ launched while user has a layer INSIDE 星点强化组 selected: auto-detects grp1 + boostGrp, outputs custom blendMode above boostGrp!
  doc.activeLayers = [boostGrp.layers[0]];
  changes = [];
  api.fakeBoostedSoftDialog = async (src, data) => {
    await data.load();
    assert.equal(src.starGroup.id, grp1.id);
    assert.equal(src.boostGroup.id, boostGrp.id);
    assert.equal(src.topAnchor.id, boostGrp.id);
    const chosen = E.choose(data.all, 4);
    assert.equal(chosen.length, 2);
    return { action: 'soft', chosen, opt: { range: 1.1, amount: 1.8, model: 'moffat', blendMode: 'linearDodge' } };
  };
  vm.runInNewContext('unifiedDialog=fakeBoostedSoftDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  assert.equal(doc.layers[0].blendMode, 'LinearDodge', 'soft halo respects user-selected blendMode');
  assert.equal(doc.layers[1].id, boostGrp.id, 'soft halo placed directly above boost group');
  assert.equal(doc.layers[2].id, grp1.id);
  assert.equal(starlessLayer.visible, true);

  // Regeneration after deleting a halo can leave the boost mask selected.
  // A hidden Hue/Saturation clipping layer is still part of the star stack.
  const hue=makeLayer(814,'色相/饱和度 1',{isClippingMask:true,visible:false,kind:'HueSaturation'});
  const curve=makeLayer(815,'曲线',{isClippingMask:true,visible:true,kind:'Curves'});
  for(const selection of [boostGrp,grp1]){
    doc.layers=[boostGrp,hue,curve,grp1,starlessLayer];
    doc.activeLayers=[selection];
    const ctx3=pick();
    assert.deepEqual(Array.from(ctx3.clipped,l=>l.id),[curve.id,hue.id]);
    assert.equal(ctx3.boostGroup.id,boostGrp.id);
    assert.equal(ctx3.topAnchor.id,boostGrp.id);
    await scoped(ctx3,3,async()=>assert.ok(curve.visible&&!hue.visible&&boostGrp.visible));
    await starSoftCmd();
    assert.deepEqual(alerts,[]);
    assert.ok(doc.layers[0].name.startsWith('星点柔焦'));
    assert.deepEqual(doc.layers.slice(1).map(l=>l.id),[boostGrp.id,hue.id,curve.id,grp1.id,starlessLayer.id]);
    assert.ok(!hue.visible&&hue.isClippingMask&&curve.visible&&curve.isClippingMask);
  }
  // 0.7.9: Standalone 「圆斑蒙版」 group between boostGroup & starGroup must NOT break chain,
  // and selecting a clipped adjustment layer on starGroup must recognize starGroup cleanly!
  const dabHelper={id:816,name:'圆斑蒙版 · 12 颗',kind:'Group',visible:true,layers:[]};
  for(const selection of [boostGrp,grp1,curve]){
    doc.layers=[boostGrp,dabHelper,hue,curve,grp1,starlessLayer];
    doc.activeLayers=[selection];
    const ctx3=pick();
    assert.equal(ctx3.starGroup.id,grp1.id);
    assert.equal(ctx3.boostGroup.id,boostGrp.id);
    assert.equal(ctx3.topAnchor.id,boostGrp.id);
    assert.deepEqual(Array.from(ctx3.clipped,l=>l.id),[curve.id,hue.id]);
  }
  // Verify 4-pointed star sidebar & plugin icon assets declared in manifest.json exist and are valid PNGs
  const manifestObj=JSON.parse(fs.readFileSync(path.join(root,'plugin','manifest.json'),'utf8'));
  const panelEntry=manifestObj.entrypoints.find(e=>e.id==='starSoftLauncher');
  assert.ok(panelEntry&&Array.isArray(panelEntry.icons)&&panelEntry.icons.length===2,'sidebar launcher panel has dark+light icons');
  for(const ic of [...(manifestObj.icons||[]),...panelEntry.icons]){
    const base=ic.path.replace(/\.png$/,'');
    for(const suffix of ['','@1x','@2x']){
      const fp=path.join(root,'plugin',base+suffix+'.png');
      assert.ok(fs.existsSync(fp),'missing icon asset '+fp);
      const buf=fs.readFileSync(fp);
      assert.equal(buf.readUInt32BE(0),0x89504e47,'valid PNG signature for '+fp);
    }
  }
  doc.layers=[hue,curve,grp1,starlessLayer];doc.activeLayers=[grp1];
  assert.equal(pick().topAnchor.id,hue.id);
  const format=vm.runInNewContext('errorText',api);
  assert.match(format({result:-26120}),/-26120/);
  assert.equal(format('定位异常'),'定位异常');
  assert.doesNotMatch(format(undefined),/undefined/);

  // Re-running Step ② hides old boost group non-destructively and stacks new one on top
  doc.layers = [boostGrp, grp1, starlessLayer];
  doc.activeLayers = [boostGrp];
  maskWrites = []; changes = [];
  api.fakeReboostDialog = async (src, data) => {
    await data.load();
    assert.equal(src.boostGroup.id, boostGrp.id);
    return { action: 'boost', chosen: E.choose(data.all, 2.5), opt: { layers: 2, blendMode: 'dodge', feather: 2.0, strength: .5, opacity: 1, threshold: 2.5, neighbors: data.all } };
  };
  vm.runInNewContext('unifiedDialog=fakeReboostDialog;', api);
  await starSoftCmd();
  assert.deepEqual(alerts, []);
  assert.equal(boostGrp.visible, false, 'previous boost group hidden non-destructively');
  assert.equal(doc.layers[0].layers.length, 2);
  assert.equal(doc.layers[0].layers[0].blendMode, 'ColorDodge');

  doc.layers=[grp1,starlessLayer];doc.activeLayers=[grp1];changes=[];
  const backup=grp1.layers[2];backup.visible=false;
  const scan=E.scan;let scans=0,auto=false;
  E.scan=(...args)=>{scans++;return scan(...args)};
  maskWrites=[];
  api.manualTest=async(src,data)=>{
    const nodes={},wait=()=>new Promise(r=>setTimeout(r,15));
    api.document={body:{appendChild(){}},createElement:()=>({
      set innerHTML(html){
        for(const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)){
          const id=tag.match(/ id="([^"]+)"/)[1];
          nodes[id]={style:{},checked:tag.includes(' checked'),value:(tag.match(/ value="([^"]+)"/)||[])[1],addEventListener(k,f){this[k]=f}};
        }
      },querySelector:q=>nodes[q.slice(1)],remove(){},close(){},
      async uxpShowModal(opts){
        assert.equal(opts.resize,'both');
        await wait();
        assert.equal(scans,0);assert.ok(!nodes.apply.disabled,nodes.status.textContent);
        assert.ok(nodes.bpv.src);
        nodes.core.value=65;nodes.core.input();await wait();
        assert.match(nodes.corelabel.textContent,/65/);
        nodes.z2x4.click();await wait();
        assert.equal(nodes.z2x4.variant,'accent');
        const after=nodes.bpv.src;
        assert.equal(nodes.v2_before,undefined);assert.equal(nodes.v2_fx,undefined);
        assert.equal(nodes.dabGroup.style.display,'none');
        nodes.hold2.pointerdown();
        assert.notEqual(nodes.bpv.src,after);
        nodes.hold2.pointerup();await wait();
        assert.equal(nodes.bpv.src,after);
        nodes.hold2.pointerdown();nodes.hold2.pointercancel();
        assert.equal(nodes.bpv.src,after);
        nodes.map2.click();await wait();
        assert.match(nodes.binfo1.textContent,/定位/);
        const img=nodes.bpv;
        img.getBoundingClientRect=()=>({left:0,top:0,width:img.width,height:img.height});
        img.pointerdown({clientX:72,clientY:48});img.pointerup({clientX:72,clientY:48});await wait();
        assert.match(nodes.binfo1.textContent,/试涂中心/);
        img.pointerdown({clientX:110,clientY:80});img.pointermove({clientX:-35,clientY:80});img.pointerup({clientX:-35,clientY:80});await wait();
        assert.equal(nodes.scale2.textContent,'800%');
        img.pointerdown({clientX:110,clientY:80});img.pointerup({clientX:255,clientY:80});await wait();
        assert.equal(nodes.scale2.textContent,'400%');
        nodes.pan2.click();img.pointerdown({clientX:164,clientY:80});img.pointerup({clientX:124,clientY:80});await wait();
        assert.equal(nodes.scale2.textContent,'400%');
        nodes.bnext.click();await wait();
        assert.equal(scans,0);
        assert.ok(!nodes.apply.disabled,nodes.status.textContent);
        if(auto){
          nodes.autoDab.click();await wait();assert.ok(scans>0);assert.ok(nodes.bpv.src,nodes.status.textContent);
          for(const k of [1,3,2]){
            nodes['st'+k].click();await wait();assert.ok(!nodes.apply.disabled,nodes.status.textContent);
            if(k===3){
              const before=scans;
              nodes.psf.click();await wait();
              assert.equal(nodes.farBox.style.display,'none');
              assert.equal(nodes.psfOptions.style.display,'block');
              assert.ok(nodes.spot.src,nodes.status.textContent);
              const softAfter=nodes.spot.src;
              nodes.hold3.pointerdown();assert.notEqual(nodes.spot.src,softAfter);
              nodes.hold3.pointerleave();assert.equal(nodes.spot.src,softAfter);
              for(const id of ['v3_solo','v3_solo','v3_mask','v3_mask','classic']){
                nodes[id].click();await wait();assert.ok(!nodes.apply.disabled,nodes.status.textContent)
              }
              assert.equal(nodes.psfOptions.style.display,'none');assert.equal(scans,before);
            }
          }
          assert.equal(nodes.dabGroup.style.display,'flex');assert.equal(nodes.dabTiff.disabled,false);
          for(const v of ['accent','secondary']){nodes.v2_mask.click();await wait();assert.equal(nodes.v2_mask.variant,v);assert.ok(!nodes.apply.disabled,nodes.status.textContent)}
          nodes.bgrade.value=75;nodes.bgrade.input();await wait();
          assert.match(nodes.bgradelabel.textContent,/75/);
          nodes.bgra.value=55;nodes.bgra.input();await wait();
          assert.match(nodes.bgralabel.textContent,/55/);
        }
        nodes.apply.click();
      }
    })};
    const result=await realDialog(src,data);assert.equal(result.opt.manual,!auto);assert.equal(result.opt.core,.65);if(auto)assert.equal(result.opt.grade,.75);return result;
  };
  vm.runInNewContext('unifiedDialog=manualTest;',api);
  await starSoftCmd();assert.deepEqual(alerts,[]);
  assert.equal(scans,0);assert.ok(changes.length);
  assert.equal(maskWrites.length,2);assert.ok(maskWrites.every(w=>w.imageData.buf.every(v=>v===0)));
  auto=true;maskWrites=[];doc.layers=[grp1,starlessLayer];doc.activeLayers=[grp1];
  await starSoftCmd();assert.deepEqual(alerts,[]);
  const mDim=maskWrites[0].imageData.buf[160*1024+240],mBri=maskWrites[1].imageData.buf[160*176+0];
  assert.equal(mBri,Math.round(.55*65535),'brightest star keeps full graded strength');
  assert.ok(mDim<mBri&&mDim>Math.round(.15*.55*65535),`dimmer star should be smoothly magnitude-graded below brightest (${mDim} vs ${mBri})`);
  const exportItems=E.prepareBoost(E.choose(E.scan(sourcePixel,w,h,0,0,{x:0,y:0,w,h}),1.5),{strength:.65,feather:2});
  assert.ok(exportItems.length>0);
  const oldLayers=doc.layers.slice(),oldWrites=changes.length;maskWrites=[];
  const maskGroup=await api.addDabMask({doc,w,h,bitDepth:16,layer:grp1},ctx,exportItems);
  assert.equal(maskGroup.layers.length,0);
  assert.equal(changes.length,oldWrites);
  assert.equal(maskWrites.length,2);
  assert.deepEqual(maskWrites[0].imageData.buf,E.renderBoostMaskTile(exportItems,{x:0,y:0,w:1024,h},16));
  // Independent export must match PS group-mask values even across TIFF write bands.
  const oldRequire=api.require;
  const exportChunks=[];
  let cancel=false;
  api.require=id=>id==='uxp'?{storage:{formats:{binary:'binary'},localFileSystem:{
    getFileForSaving:async name=>{
      assert.match(name,/StarSoft-mask\.tif$/);
      return cancel?null:{write:async(buf,options)=>{
        assert.equal(options.format,'binary');
        assert.equal(Boolean(options.append),exportChunks.length>0);
        exportChunks.push(Buffer.from(buf));
      }};
    }
  }}}:oldRequire(id);
  try{
    const items=[{x:511,y:1023,R:12,weight:.6},{x:512,y:1025,R:6,weight:1}];
    const box={x:0,y:0,w:2048,h:1030};
    for(const depth of [8,16]){
      exportChunks.length=0;
      await api.saveDabTiff({...box,doc:{name:'Sky.psd'},bitDepth:depth},ctx,items);
      assert.equal(exportChunks.length,3);
      const file=Buffer.concat(exportChunks),ifd=file.readUInt32LE(4),n=file.readUInt16LE(ifd);
      const tags={};
      for(let i=0;i<n;i++){
        const p=ifd+2+i*12;
        tags[file.readUInt16LE(p)]=file.readUInt32LE(p+8);
      }
      assert.equal(tags[256],box.w);assert.equal(tags[257],box.h);
      assert.equal(tags[258],depth);assert.equal(tags[296],2);
      assert.ok(tags[282]>=ifd+6+12*n);
      assert.equal(tags[279],box.w*box.h*depth/8);
      assert.deepEqual(file.subarray(tags[273]),Buffer.from(E.renderBoostMaskTile(items,box,depth).buffer));
    }
    cancel=true;exportChunks.length=0;
    await api.saveDabTiff({...box,doc:{name:'Sky.psd'},bitDepth:16},ctx,items);
    assert.equal(exportChunks.length,0);
  }finally{api.require=oldRequire}
  doc.layers=oldLayers;
  E.scan=scan;
  assert.equal(backup.visible,false);
  // Verify 0.5.3 fixes: fresh raw star layer defaults to Step 1; followMask works in Classic mode; selectBrush tolerates hardness fail; Step 1->3 reuses bgField!
  doc.layers=[star,starlessLayer];doc.activeLayers=[star];star.visible=true;star.parent=null;
  let step1Default=false;
  api.rawStepTest=async(src,data)=>{
    const nodes={},wait=()=>new Promise(r=>setTimeout(r,15));
    api.document={body:{appendChild(){}},createElement:()=>({
      set innerHTML(html){
        for(const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)){
          const id=tag.match(/ id="([^"]+)"/)[1];
          nodes[id]={style:{},checked:tag.includes(' checked'),value:(tag.match(/ value="([^"]+)"/)||[])[1],addEventListener(k,f){this[k]=f}};
        }
      },querySelector:q=>nodes[q.slice(1)],remove(){},close(){},
      async uxpShowModal(){await wait();step1Default=(nodes.pane1.style.display==='flex');nodes.cancel.click();}
    })};
    return await realDialog(src,data);
  };
  vm.runInNewContext('unifiedDialog=rawStepTest;',api);
  await starSoftCmd();assert.equal(step1Default,true,'fresh raw single star layer must default to Step 1');
  // Test followMask enabled for Classic model when boostGroup is visible + selectBrush hardness tolerance
  const selectBrushFn=vm.runInNewContext('selectBrush',api);
  ps.action.batchPlay=async([cmd])=>cmd._obj==='set'&&cmd._target&&cmd._target[0]._ref==='brush'?[{_obj:'error'}]:[{}];
  await selectBrushFn(boostGrp); // must NOT throw when brush hardness set fails
  ps.action.batchPlay=async()=>[{hasUserMask:false}];
  boostGrp.visible=true;doc.layers=[boostGrp,grp1,starlessLayer];doc.activeLayers=[boostGrp];
  let classicFollowed=false;
  ps.imaging.getLayerMask=async({sourceBounds:b})=>{
    const a=new Uint16Array(b.width*b.height);a.fill(65535);
    return {sourceBounds:b,imageData:{width:b.width,height:b.height,componentSize:16,components:1,getData:async()=>a,dispose(){}}};
  };
  api.classicFollowTest=async(src,data)=>{
    const nodes={},wait=()=>new Promise(r=>setTimeout(r,15));
    api.document={body:{appendChild(){}},createElement:()=>({
      set innerHTML(html){
        for(const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)){
          const id=tag.match(/ id="([^"]+)"/)[1];
          nodes[id]={style:{},checked:tag.includes(' checked'),value:(tag.match(/ value="([^"]+)"/)||[])[1],addEventListener(k,f){this[k]=f}};
        }
      },querySelector:q=>nodes[q.slice(1)],remove(){},close(){},
      async uxpShowModal(){
        await wait();
        assert.equal(nodes.pane3.style.display,'flex','boostGroup defaults to Step 3');
        assert.equal(nodes.followBox.style.display,'block','followMask visible even in Classic model');
        assert.equal(nodes.fullScan.checked,false,'fullScan defaults OFF with boostGroup');
        assert.equal(nodes.followMask.checked,true,'followMask defaults ON with boostGroup fast mode');
        assert.equal(nodes.transitionBox.style.display,'block');
        nodes.followMask.checked=false;nodes.followMask.change();await wait();
        assert.equal(nodes.transitionBox.style.display,'none');
        assert.equal(nodes.fullScan.checked,true,'unchecking followMask enables fullScan');
        nodes.followMask.checked=true;nodes.followMask.change();await wait();
        assert.equal(nodes.transitionBox.style.display,'block');
        assert.equal(Number(nodes.transition.value),50);
        nodes.transition.value=75;nodes.transition.input();await wait();
        assert.match(nodes.transitionlabel.textContent,/75%/);
        nodes.apply.click();
      }
    })};
    const r=await realDialog(src,data);classicFollowed=Boolean(r&&r.opt.model==='moffat'&&r.opt.followMask&&r.opt.transition===.75);return null;
  };
  vm.runInNewContext('unifiedDialog=classicFollowTest;',api);
  await starSoftCmd();assert.equal(classicFollowed,true,'followMask must work in Classic mode too');
  delete ps.imaging.getLayerMask;
  // Test Step 1 -> Step 3 bgField reuse (no Pass 1 repeat!)
  const origFinal=E.finalizeBgField;let bgFinals=0;
  E.finalizeBgField=f=>{bgFinals++;return origFinal(f)};
  doc.layers=[grp1,starlessLayer];doc.activeLayers=[grp1];
  api.reuseBgTest=async(src,data)=>{
    await data.load(true);assert.equal(bgFinals,1);
    await data.load(false);assert.equal(bgFinals,1,'Step 1 -> Step 3 must reuse finalized bgField without re-running Pass 1');
    return null;
  };
  vm.runInNewContext('unifiedDialog=reuseBgTest;',api);
  await starSoftCmd();E.finalizeBgField=origFinal;

  // The raw star branch used to sum pixels into averages again at the mask -> full transition.
  doc.layers=[star,starlessLayer];doc.activeLayers=[star];star.visible=true;
  doc.selection.bounds={left:0,top:0,right:600,bottom:h};
  const assertStable=async(src,data)=>{
    await data.load(true);
    const f=data.bgField,fields=['lum','sel','cnt','grad','previewRgb'];
    const snapshot=fields.map(k=>f[k].slice());
    assert.ok(f.lum.some(v=>v>0)&&f.sel.some(v=>v===1));
    await data.load(false);await data.load(true);
    assert.equal(data.bgField,f);assert.ok(data.all.length>0);
    fields.forEach((k,i)=>assert.deepEqual(f[k],snapshot[i],k));
    assert.throws(()=>E.accumulateBgField(f),/重复累加/);
    return null;
  };
  api.assertStable=assertStable;
  vm.runInNewContext('unifiedDialog=assertStable;',api);
  await starSoftCmd();assert.deepEqual(alerts,[]);
  const readSel=ps.imaging.getSelection;
  ps.imaging.getSelection=async()=>{throw Error('selection read interrupted')};
  await starSoftCmd();assert.match(alerts.pop(),/selection read interrupted/);
  ps.imaging.getSelection=readSel;doc.selection.bounds=null;
  const analyze=vm.runInNewContext('analyzeAll',api);
  doc.layers=[grp1,starlessLayer];doc.activeLayers=[grp1];
  const grouped=vm.runInNewContext('detectContext()',api);
  const state=()=>doc.layers.map(l=>[l.id,l.visible,l.blendMode]);
  const prev=state(),bad={get isCancelled(){return !starlessLayer.visible}};
  await assert.rejects(analyze(grouped,bad),/已取消/);
  assert.deepEqual(state(),prev);
  const get=ps.imaging.getPixels;
  ps.imaging.getPixels=async q=>{if(!starlessLayer.visible)throw Error('scan fault');return get(q)};
  await assert.rejects(analyze(grouped,ctx),/scan fault/);
  ps.imaging.getPixels=get;
  assert.deepEqual(state(),prev);
  assert.ok(previewStarts>0);assert.equal(previewStarts,previewRollbacks);

  maskWrites=[];ps.action.batchPlay=async()=>[{hasUserMask:true}];
  doc.layers=[curveLayer,star,starlessLayer];doc.activeLayers=[curveLayer];star.visible=true;star.parent=null;
  vm.runInNewContext('unifiedDialog=fakeAdjDialog;',api);
  await starSoftCmd();assert.equal(maskWrites.length,0);assert.match(alerts.pop(),/已有蒙版/);
  assert.ok(starReads>0,'manual dialog must try native star sampling');

  // 0.7.4: Custom/embedded ICC profile names must never trigger Error -26120 in getPixels / createImageDataFromBuffer / putPixels.
  {
    const origGet = ps.imaging.getPixels;
    const origCreate = ps.imaging.createImageDataFromBuffer;
    const origPut = ps.imaging.putPixels;
    const readPx = vm.runInNewContext('pixels', api);
    const putTile = vm.runInNewContext('putRgbTileSafe', api);
    const makeJpeg = vm.runInNewContext('jpeg', api);
    const customSrc = { doc, layer: star, w, h, bitDepth: 16, profile: 'RTv4_sRGB_Embedded_Custom' };
    try {
      let sawProfileInGet = false;
      ps.imaging.getPixels = async q => {
        if (q.colorProfile && q.colorProfile !== 'sRGB IEC61966-2.1') {
          sawProfileInGet = true;
          throw Error('Photoshop Error. Code: -26120.');
        }
        return origGet(q);
      };
      ps.imaging.createImageDataFromBuffer = async (buf, opt) => {
        if (opt.colorProfile === 'RTv4_sRGB_Embedded_Custom') throw Error('Photoshop Error. Code: -26120.');
        return origCreate(buf, opt);
      };
      ps.imaging.putPixels = async args => {
        if (args.imageData.colorProfile === 'RTv4_sRGB_Embedded_Custom') throw Error('Photoshop Error. Code: -26120.');
        return origPut(args);
      };
      const tile = await readPx(customSrc, { x: 0, y: 0, w: 16, h: 16 }, true);
      assert.equal(tile.length, 16 * 16 * 3);
      assert.equal(sawProfileInGet, false, 'getPixels must omit custom colorProfile on primary native read');
      await putTile(customSrc, doc, star.id, { x: 0, y: 0, w: 16, h: 16 }, 3, tile);
      assert.equal(customSrc.safeProfile, '', 'putRgbTileSafe must fall back to empty native profile and cache it');
      const previewUrl = await makeJpeg(customSrc, new Uint8Array(16 * 16 * 3), 16, 16);
      assert.ok(previewUrl.startsWith('data:image/jpeg;base64,'));
    } finally {
      ps.imaging.getPixels = origGet;
      ps.imaging.createImageDataFromBuffer = origCreate;
      ps.imaging.putPixels = origPut;
    }
  }

  // 0.7.9: Step-3 mask-guided fast scan (fullScan OFF by default), incremental full-scan toggle, pure-black mask instant skip,
  // atomic scannedKeys rollback on failure, and live in-dialog progress bar updates!
  {
    const origBatch = ps.action.batchPlay;
    const origGetMask = ps.imaging.getLayerMask;
    const origGetPx = ps.imaging.getPixels;
    const origScanFn = E.scan;
    try {
      ps.action.batchPlay = async () => [{ hasUserMask: true }];
      // Paint ONLY tile 0 (star at x=240, y=160); tile 1 (star at x=1024, y=160) is completely black on mask!
      let maskMode = 'tile0';
      ps.imaging.getLayerMask = async q => {
        const { left, top, width, height } = q.sourceBounds;
        if (maskMode === 'empty') return { imageData: null };
        // Tile 1 starts at x=1024 (probed from 1023); painted dab covers x in [210..270] strictly inside tile 0!
        if (left >= 512) return { imageData: null };
        const buf = new Uint16Array(width * height);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          if (Math.hypot(left + x - 240, top + y - 160) <= 30) buf[y * width + x] = 65535;
        }
        return { sourceBounds: q.sourceBounds, imageData: { width, height, components: 1, componentSize: 16, getData: async () => buf, dispose() {} } };
      };
      const scannedBoxes = [];
      E.scan = (rgb, bw, bh, bx, by, box, ...rest) => {
        scannedBoxes.push(box.x + ',' + box.y);
        return origScanFn(rgb, bw, bh, bx, by, box, ...rest);
      };
      doc.layers = [boostGrp, grp1, starlessLayer];
      boostGrp.visible = true; grp1.visible = true; starlessLayer.visible = true;
      doc.activeLayers = [boostGrp];
      const progSeen = [];
      api.fastScanDialog = async (src, data) => {
        const nodes = {}, wait = () => new Promise(r => setTimeout(r, 20));
        api.document = { body: { appendChild() {} }, createElement: () => ({
          set innerHTML(html) {
            for (const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)) {
              const id = tag.match(/ id="([^"]+)"/)[1];
              const m = tag.match(/ value="([^"]+)"/);
              nodes[id] = {
                id, style: {}, textContent: '', value: m ? m[1] : '', checked: /\bchecked\b/.test(tag), disabled: false,
                addEventListener(ev, fn) { this[ev] = fn; },
                querySelectorAll() { return []; },
                getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 320 }; }
              };
            }
          },
          querySelector: sel => nodes[sel.slice(1)],
          remove() {},
          close() { this.done(); },
          async uxpShowModal() {
            const p = new Promise(r => { this.done = r; });
            const origOnProg = data.onProgress;
            data.onProgress = ev => { if (ev) progSeen.push(ev.value); if (origOnProg) origOnProg(ev); };
            await wait(); await wait();
            // Default open with boostGroup: fullScan is OFF, followMask is ON, tile 1 was SKIPPED!
            assert.equal(nodes.fullScan.checked, false, 'fullScan must default OFF when boostGroup exists');
            assert.equal(nodes.followMask.checked, true, 'followMask must default ON when fullScan is OFF');
            assert.equal(data.maskedLoaded, true);
            assert.equal(data.loaded, false, 'full scan must NOT run until user enables fullScan');
            assert.equal(data.skippedTiles, 1, 'black tile 1 must be skipped');
            assert.deepEqual(scannedBoxes, ['0,0'], 'only tile 0 containing painted mask should be scanned');
            assert.ok(progSeen.length > 0, 'progress bar must receive progress callbacks');
            assert.equal(nodes.progWrap.style.display, 'none', 'progress bar hides after scan completes');
            assert.match(nodes.n.textContent, /仅蒙版白区/);
            // Now user manually turns ON fullScan -> ONLY remaining tile 1 is scanned incrementally!
            nodes.fullScan.checked = true;
            nodes.fullScan.change();
            await wait(); await wait();
            assert.equal(data.loaded, true, 'full scan completes after toggling fullScan ON');
            assert.deepEqual(scannedBoxes, ['0,0', '1024,0'], 'tile 0 must NOT be re-scanned; only tile 1 scanned incrementally');
            assert.equal(nodes.progWrap.style.display, 'none');
            nodes.cancel.click();
            await p;
          }
        }) };
        return realDialog(src, data);
      };
      vm.runInNewContext('unifiedDialog=fastScanDialog;', api);
      await starSoftCmd();
      assert.deepEqual(alerts, []);

      // Test pure black mask -> 0 star tiles scanned!
      maskMode = 'empty';
      scannedBoxes.length = 0;
      api.emptyMaskDialog = async (src, data) => {
        const nodes = {}, wait = () => new Promise(r => setTimeout(r, 20));
        api.document = { body: { appendChild() {} }, createElement: () => ({
          set innerHTML(html) {
            for (const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)) {
              const id = tag.match(/ id="([^"]+)"/)[1];
              const m = tag.match(/ value="([^"]+)"/);
              nodes[id] = {
                id, style: {}, textContent: '', value: m ? m[1] : '', checked: /\bchecked\b/.test(tag), disabled: false,
                addEventListener(ev, fn) { this[ev] = fn; },
                querySelectorAll() { return []; },
                getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 320 }; }
              };
            }
          },
          querySelector: sel => nodes[sel.slice(1)],
          remove() {},
          close() { this.done(); },
          async uxpShowModal() {
            const p = new Promise(r => { this.done = r; });
            await wait(); await wait();
            assert.equal(data.maskedEmpty, true);
            assert.deepEqual(scannedBoxes, [], 'pure black mask must scan 0 star tiles');
            assert.equal(nodes.apply.disabled, true);
            assert.match(nodes.status.textContent, /全黑/);
            // Unchecking followMask auto-enables fullScan and scans full image!
            nodes.followMask.checked = false;
            nodes.followMask.change();
            await wait(); await wait();
            assert.equal(nodes.fullScan.checked, true);
            assert.equal(data.loaded, true);
            assert.deepEqual(scannedBoxes, ['0,0', '1024,0']);
            assert.equal(nodes.apply.disabled, false);
            // Verify Step-3 repairHalo (default ON) & repairAll (default OFF) UI controls & visibility sync
            assert.equal(nodes.repairHalo.checked, true, 'repairHalo defaults ON');
            assert.equal(nodes.repairAll.checked, false, 'repairAll defaults OFF');
            assert.equal(nodes.repairAllBox.style.display, 'block', 'repairAllBox visible when repairHalo ON');
            nodes.repairAll.checked = true;
            nodes.repairAll.change();
            await wait();
            assert.equal(nodes.repairAll.checked, true);
            nodes.repairHalo.checked = false;
            nodes.repairHalo.change();
            await wait();
            assert.equal(nodes.repairAllBox.style.display, 'none', 'repairAllBox hides when repairHalo OFF');
            nodes.reset.click();
            await wait();
            assert.equal(nodes.repairHalo.checked, true, 'reset restores repairHalo ON');
            assert.equal(nodes.repairAll.checked, false, 'reset restores repairAll OFF');
            nodes.cancel.click();
            await p;
          }
        }) };
        return realDialog(src, data);
      };
      vm.runInNewContext('unifiedDialog=emptyMaskDialog;', api);
      await starSoftCmd();
      assert.deepEqual(alerts, []);

      // Atomic scannedKeys check: if tile 1 throws mid-scan, caller's scannedKeys set must NOT be polluted!
      const analyzeFn = vm.runInNewContext('analyzeAll', api);
      const ctxSrc = vm.runInNewContext('detectContext()', api);
      const callerKeys = new Set();
      let calls = 0;
      ps.imaging.getPixels = async q => {
        if (!q.targetSize && q.sourceBounds && q.sourceBounds.left >= 800 && ++calls > 1) throw Error('mid-scan fault');
        return origGetPx(q);
      };
      await assert.rejects(analyzeFn(ctxSrc, ctx, false, null, { maskedOnly: false, prevAll: [], scannedKeys: callerKeys }), /mid-scan fault/);
      assert.equal(callerKeys.size, 0, 'failed scan must not pollute caller scannedKeys');

      // Bright-floor warning + isolated star-source preview + "Continue anyway" override test
      ps.imaging.getPixels = async q => {
        const res = await origGetPx(q);
        // Simulate a lifted Curves black floor (+16%) ONLY when reading isolated star source (bg hidden)
        if (!q.targetSize && !doc.layers[doc.layers.length - 1].visible && res && res.imageData) {
          const origGetData = res.imageData.getData.bind(res.imageData);
          res.imageData.getData = async opt => {
            const buf = await origGetData(opt);
            const lifted = new Uint16Array(buf.length);
            for (let k = 0; k < buf.length; k++) lifted[k] = Math.min(65535, buf[k] + Math.round(0.16 * 65535));
            return lifted;
          };
        }
        return res;
      };
      maskMode = 'tile0';
      scannedBoxes.length = 0;
      api.floorWarnDialog = async (src, data) => {
        const nodes = {}, wait = () => new Promise(r => setTimeout(r, 25));
        api.document = { body: { appendChild() {} }, createElement: () => ({
          set innerHTML(html) {
            for (const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)) {
              const id = tag.match(/ id="([^"]+)"/)[1];
              const m = tag.match(/ value="([^"]+)"/);
              nodes[id] = {
                id, style: {}, textContent: '', value: m ? m[1] : '', checked: /\bchecked\b/.test(tag), disabled: false,
                addEventListener(ev, fn) { this[ev] = fn; },
                querySelectorAll() { return []; },
                getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 320 }; }
              };
            }
          },
          querySelector: sel => nodes[sel.slice(1)],
          remove() {},
          close() { this.done(); },
          async uxpShowModal() {
            const p = new Promise(r => { this.done = r; });
            await wait(); await wait();
            // Warning panel appears BEFORE scanning tiles, displays measured brightness + layers + preview, and blocks apply
            assert.equal(nodes.floorWarn.style.display, 'flex', 'bright floor must show diagnostic warning panel');
            assert.match(nodes.floorWarnTxt.textContent, /全图暗底中位/, 'must report actual measured brightness');
            assert.match(nodes.floorWarnTxt.textContent, /涉及可见图层/, 'must report involved visible layers');
            assert.ok(nodes.starSrcImg.src && nodes.starSrcImg.src.startsWith('data:image/jpeg;base64,'), 'must render isolated star-source preview');
            assert.equal(nodes.floorContinue.style.display, 'flex', 'must expose Continue Anyway button');
            assert.equal(nodes.apply.disabled, true, 'apply disabled until user overrides or fixes layers');
            assert.deepEqual(scannedBoxes, [], 'must NOT waste time scanning tiles while blocked by warning');
            // Click "Continue anyway" -> clears warning and scans normally!
            nodes.floorContinue.click();
            await wait(); await wait(); await wait();
            assert.equal(nodes.floorWarn.style.display, 'none', 'warning closes after clicking Continue Anyway');
            assert.deepEqual(scannedBoxes, ['0,0'], 'continues scanning tile 0 cleanly after override');
            assert.equal(nodes.apply.disabled, false, 'apply re-enabled after override');
            nodes.cancel.click();
            await p;
          }
        }) };
        return realDialog(src, data);
      };
      vm.runInNewContext('unifiedDialog=floorWarnDialog;', api);
      await starSoftCmd();
      assert.deepEqual(alerts, []);
    } finally {
      ps.action.batchPlay = origBatch;
      ps.imaging.getLayerMask = origGetMask;
      ps.imaging.getPixels = origGetPx;
      E.scan = origScanFn;
    }
  }

  // 0.8.0: Clipped Hue/Saturation adjustment layer on Step 3 halo output + renamed-clip resilience + re-run & global Curves safety
  {
    const origBatch = ps.action.batchPlay;
    const bpLog = [];
    const findLayerById = (list, id) => {
      for (const l of list) {
        if (l.id === id) return l;
        if (l.layers) { const hit = findLayerById(l.layers, id); if (hit) return hit; }
      }
      return null;
    };
    const simulatePsBatch = async (cmds) => {
      const results = [];
      for (const cmd of cmds) {
        bpLog.push(cmd);
        if (cmd._obj === 'select' && cmd._target && cmd._target[0] && cmd._target[0]._id !== undefined) {
          const hit = findLayerById(doc.layers, cmd._target[0]._id);
          if (hit) doc.activeLayers = [hit];
          results.push({});
        } else if (cmd._obj === 'make' && cmd._target && cmd._target[0] && cmd._target[0]._ref === 'adjustmentLayer') {
          const active = doc.activeLayers[0];
          const container = active && active.parent ? active.parent.layers : doc.layers;
          const idx = active ? container.indexOf(active) : 0;
          const adj = makeLayer(nextId++, (cmd.using && cmd.using.name) || '色相/饱和度 1', {
            kind: 'HueSaturation', isClippingMask: false, visible: true, parent: active ? active.parent : null
          });
          container.splice(idx >= 0 ? idx : 0, 0, adj);
          doc.activeLayers = [adj];
          results.push({ layerID: adj.id });
        } else if (cmd._obj === 'groupEvent') {
          const active = doc.activeLayers[0];
          if (active) active.isClippingMask = true;
          results.push({});
        } else {
          results.push({ hasUserMask: false });
        }
      }
      return results;
    };
    try {
      ps.action.batchPlay = simulatePsBatch;
      const globalCurves = makeLayer(901, '全局调色曲线', { kind: 'Curves', isClippingMask: false, visible: true });
      doc.layers = [globalCurves, boostGrp, grp1, starlessLayer];
      boostGrp.visible = true; grp1.visible = true; starlessLayer.visible = true;
      doc.activeLayers = [boostGrp];
      changes = []; signals.length = 0;
      api.fakeClipHueDialog = async (src, data) => {
        await data.load();
        return { action: 'soft', chosen: E.choose(data.all, 4), opt: { range: 1.2, amount: 2.0, model: 'psf', blendMode: 'screen', tint: 1.0 } };
      };
      vm.runInNewContext('unifiedDialog=fakeClipHueDialog;', api);
      await starSoftCmd();
      assert.deepEqual(alerts, []);
      assert.deepEqual(signals, [true], 'Halo + clipped Hue/Saturation must commit in ONE single history step');
      // Stack order: [globalCurves, 星点柔焦 · 色相饱和度 (clipped), 星点柔焦 · #<id> · N 颗 · PSF 星晕, boostGrp, grp1, starlessLayer]
      assert.equal(doc.layers[0].id, globalCurves.id, 'Pre-existing global Curves untouched on top');
      assert.equal(globalCurves.isClippingMask, false, 'Pre-existing global Curves must remain unclipped');
      const clipHue = doc.layers[1], haloLayer = doc.layers[2];
      assert.equal(clipHue.name, '星点柔焦 · 色相饱和度', 'Clipped Hue/Saturation adjustment layer created directly above halo');
      assert.equal(clipHue.kind, 'HueSaturation');
      assert.equal(clipHue.isClippingMask, true, 'Hue/Saturation layer must be clipped to halo layer');
      assert.equal(doc.activeLayers[0].id, clipHue.id, 'Clipped Hue/Saturation layer left active for immediate Properties panel access');
      assert.ok(haloLayer.name.startsWith('星点柔焦 · #') && haloLayer.name.includes('PSF 星晕'));
      assert.equal(haloLayer.isClippingMask, false, 'Halo layer itself must stay unclipped');
      assert.equal(doc.layers[3].id, boostGrp.id);
      const makeCmd = bpLog.find(c => c._obj === 'make' && c._target && c._target[0]._ref === 'adjustmentLayer');
      assert.ok(makeCmd && makeCmd.using.type._obj === 'hueSaturation' && makeCmd.using.type.presetKind._value === 'presetKindDefault' && makeCmd.using.type.colorize === false);
      assert.ok(bpLog.some(c => c._obj === 'groupEvent'), 'groupEvent called to clip adjustment layer');

      // Selecting 星点柔焦 · 色相饱和度 OR a user-renamed clipped layer on halo must be cleanly rejected by detectContext()
      doc.activeLayers = [clipHue];
      assert.throws(() => pick(), /柔焦输出层/);
      clipHue.name = '自定义光晕饱和度';
      doc.activeLayers = [clipHue];
      assert.throws(() => pick(), /柔焦输出层的剪贴调整层/);

      // visibleHaloSiblings / withPreviewStack / withHiddenStars must hide halo AND user-renamed clipped layer, keeping globalCurves visible!
      doc.activeLayers = [boostGrp];
      const ctxWithClip = pick();
      assert.equal(ctxWithClip.hasDupHalo, true);
      await bgRead(ctxWithClip, async () => {
        assert.equal(haloLayer.visible, false, 'halo hidden during bg read');
        assert.equal(clipHue.visible, false, 'renamed clipped Hue/Sat above halo hidden during bg read');
        assert.equal(globalCurves.visible, true, 'non-clipped global Curves stays visible during bg read');
      });
      assert.equal(haloLayer.visible, true);
      assert.equal(clipHue.visible, true);
      assert.equal(globalCurves.visible, true);

      // Hide old halo (leaving old clipped Hue/Sat eye-open) -> re-running Step 3 succeeds cleanly without false hasDupHalo!
      haloLayer.visible = false;
      doc.activeLayers = [boostGrp];
      const ctxRerun = pick();
      assert.equal(ctxRerun.hasDupHalo, false, 'hiding old halo allows Step 3 re-run even when old clipped adj eye stays open');
      assert.equal(ctxRerun.canSoft, true);
      await starSoftCmd();
      assert.deepEqual(alerts, []);
      // Stack: [globalCurves, oldRenamedClipHue, oldHiddenHalo, NEW 星点柔焦 · 色相饱和度 (clipped), NEW halo, boostGrp, ...]
      assert.equal(doc.layers[3].name, '星点柔焦 · 色相饱和度');
      assert.equal(doc.layers[3].isClippingMask, true);
      assert.ok(doc.layers[4].name.startsWith('星点柔焦 · #'));
      assert.equal(doc.layers[5].id, boostGrp.id);

      // Safety check: if host rejects make adjustmentLayer, pre-existing globalCurves above output must NEVER be touched/renamed/clipped!
      ps.action.batchPlay = async () => [{ _obj: 'error' }];
      doc.layers = [globalCurves, boostGrp, grp1, starlessLayer];
      doc.activeLayers = [boostGrp];
      await starSoftCmd();
      assert.deepEqual(alerts, [], 'make adjustmentLayer failure must NOT fail Step 3 or discard painted halo');
      assert.equal(globalCurves.name, '全局调色曲线', 'global Curves name untouched on make failure');
      assert.equal(globalCurves.isClippingMask, false, 'global Curves unclipped on make failure');
      assert.ok(doc.layers[1].name.startsWith('星点柔焦 · #'), 'halo layer still created and painted cleanly');
    } finally {
      ps.action.batchPlay = origBatch;
    }
  }

  console.log('PASS '+manifest.version+' · step3 mask-skip fast scan, fullScan switch, progress bar, atomic keys, composite bg preservation, dab-mask chain resilience, clipped-group select, CSS-smooth zoom, 4-point star icons, clipped Hue/Sat layer', at(254),at(1010),at(1038));
})().catch(e => { console.error(e); process.exitCode = 1; });
