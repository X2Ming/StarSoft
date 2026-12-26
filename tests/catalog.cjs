// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const E = require('../plugin/engine.js');

// Deterministic PRNG for reproducible 45MP / 100MP / 300MP synthetic starfields
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Helper: draw synthetic Gaussian star into a 16-bit RGB buffer
function paintSyntheticStar(buf, w, h, cx, cy, sigma, peak, col = [0.65, 0.82, 1.0]) {
  const rad = Math.ceil(sigma * 5);
  for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(h - 1, Math.ceil(cy + rad)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(w - 1, Math.ceil(cx + rad)); x++) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      const v = peak * Math.exp(-0.5 * d2 / (sigma * sigma));
      if (v < 1e-4) continue;
      const j = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        buf[j + c] = Math.min(65535, buf[j + c] + Math.round(v * col[c] * 65535));
      }
    }
  }
}

// Helper: generate realistic synthetic star catalog (sorted roughly in tile-scan order like E.scan)
function makeSyntheticCatalog(count, w, h, seed = 4283) {
  const rnd = mulberry32(seed);
  const out = new Array(count);
  const tileEdge = 1024;
  const cols = Math.ceil(w / tileEdge);
  const rows = Math.ceil(h / tileEdge);
  const totalTiles = cols * rows;
  for (let i = 0; i < count; i++) {
    const ti = Math.floor((i * totalTiles) / count);
    const tx = (ti % cols) * tileEdge;
    const ty = Math.floor(ti / cols) * tileEdge;
    const tw = Math.min(tileEdge, w - tx);
    const th = Math.min(tileEdge, h - ty);
    const x = tx + 6 + rnd() * Math.max(1, tw - 12);
    const y = ty + 6 + rnd() * Math.max(1, th - 12);
    // Power-law brightness distribution matching real 45MP Milky Way (lots of faint stars < 0.60 + bright anchors)
    const u = rnd();
    const score = u < 0.25 ? (0.28 + rnd() * 0.32) : (u < 0.92 ? (0.60 + rnd() * 2.4) : (3.0 + Math.pow(rnd(), 2.6) * 28));
    const r = Math.min(28, 1.4 + Math.sqrt(score) * 1.15);
    const p = Math.min(1, 0.14 + Math.pow(Math.min(1, score / 8), 0.7) * 0.86);
    const band = Math.exp(-Math.pow((x - w * 0.48) / (w * 0.22), 2));
    const bg = Math.min(0.88, Math.max(0.03, 0.12 + 0.52 * band + (rnd() - 0.5) * 0.08));
    const cPick = rnd();
    const color = cPick < 0.45 ? [0.58 + rnd() * 0.25, 0.78 + rnd() * 0.16, 1.0]
      : (cPick < 0.80 ? [1.0, 0.86 + rnd() * 0.12, 0.62 + rnd() * 0.28] : [1.0, 0.96, 0.92]);
    const hasRimDiff = score > 6 && rnd() < 0.2;
    const rimColor = hasRimDiff ? [color[0], Math.max(0, color[1] - 0.18), Math.max(0, color[2] - 0.12)] : color.slice();
    out[i] = {
      x, y, r, p, score,
      flux: score * r * r * 12.5,
      ecc: rnd() * 0.35,
      snr: Math.min(120, 6 + score * 5.2),
      fwhm: 2 * r,
      floor: 0.005 + rnd() * 0.02,
      ext: rnd() * 0.08,
      wingSamples: [0.22 + rnd() * 0.15, 0.09 + rnd() * 0.08, 0.02 + rnd() * 0.03],
      color,
      reliability: 0.68 + rnd() * 0.32,
      bg,
      ha: rnd() < 0.05 ? rnd() * 0.15 : 0,
      bgGrad: 0,
      crowd: rnd() * 0.45,
      sel: 1,
      repair: {
        rimColor,
        cliffRaw: score > 5 ? rnd() * 0.8 : 0,
        colorRiskRaw: hasRimDiff ? 0.35 + rnd() * 0.4 : 0,
        dHueRimEng: 0, dLumColor: 0, satRunaway: 0
      }
    };
  }
  return out;
}

// =========================================================================
// PART A: Pure Math Engine v3 Tests (Binary Codec, 45/100/300MP Benchmarks,
//         Exact First-Scan vs Cache-Hit Parity, Per-Tile Mask Diffs,
//         Background-Drift Guard, Spatial Probes, Merged-EXIF XMP Safety)
// =========================================================================

// A1. Schema v3 Binary Codec round-trip precision, 300MP coordinates, extreme rimColor & corruption rejection
{
  const sample = [
    {
      x: 31995.75, y: 12490.25, r: 18.432, p: 0.9457, score: 25.6789,
      flux: 4231.55, ecc: 0.144, snr: 82.5, fwhm: 36.864, floor: 0.012,
      ext: 0.0456, wingSamples: [0.3123, 0.1456, 0.0421],
      color: [1.0, 1.0, 1.0],
      reliability: 0.912, bg: 0.2345, ha: 0.0512, bgGrad: 0.03, crowd: 0.221, sel: 0.875,
      repair: {
        // Extreme clipped white core vs deep crimson rim (delta = -0.95 -> must NOT clamp!)
        rimColor: [1.0, 0.05, 0.05],
        cliffRaw: 0.734, colorRiskRaw: 0.612, dHueRimEng: 0, dLumColor: 0, satRunaway: 0
      }
    },
    {
      x: 400.2, y: 500.4, r: 3.1, p: 0.62, score: 3.21,
      flux: 180.2, ecc: 0.08, snr: 19.5, fwhm: 6.2, floor: 0.004,
      ext: 0.01, wingSamples: [0.1, 0.03, 0.008],
      color: [1.0, 0.81, 0.62],
      reliability: 0.78, bg: 0.11, ha: 0, bgGrad: 0, crowd: 0.05, sel: 1
    }
  ];
  const packed = E.packStarsBinary(sample);
  assert.equal(packed.fmt, 'b3');
  assert.equal(packed.length, 2, 'packed binary object exposes .length for host/test parity');
  const back = E.deserializeStars(packed);
  assert.equal(back.length, 2);
  assert.ok(Math.abs(back[0].x - 31995.75) < 0.01, '300MP+ X coordinate preserved to 0.01px');
  assert.ok(Math.abs(back[0].y - 12490.25) < 0.01, '300MP+ Y coordinate preserved to 0.01px');
  assert.ok(Math.abs(back[0].r - 18.432) < 0.002);
  assert.ok(Math.abs(back[0].score - 25.6789) < 1e-4, 'Float32 score exact');
  assert.ok(Math.abs(back[0].repair.rimColor[1] - 0.05) < 0.01, 'extreme rimColor delta (-0.95) preserved without clamping');
  assert.ok(Math.abs(back[0].repair.cliffRaw - 0.734) < 0.002);
  assert.equal(back[1].sel, 1);

  const edges=[.495,.49999,.50,.501,.998,1.004].map(x=>({...sample[0],x:x+100,y:x+19,owner:'0,0'}));
  const encoded=E.packStarsBinary(edges),decoded=E.deserializeStars(encoded);
  for(let i=0;i<edges.length;i++){
    assert.equal(decoded[i].owner,'0,0');
    for(const k of ['x','y'])for(const fn of [Math.round,Math.floor]){
      assert.equal(fn(decoded[i][k]),fn(edges[i][k]),'mask sample and tile must survive subpixel quantization');
    }
  }
  assert.equal(E.deserializeStars({...encoded,check:'bad'}),null);
  // Legacy array format still supported cleanly
  const rows = E.serializeStars(sample);
  const backLegacy = E.deserializeStars(rows);
  assert.equal(backLegacy.length, 2);
  assert.ok(Math.abs(backLegacy[0].x - 31995.75) < 0.01);

  // Corruption / overflow rejection
  assert.equal(E.deserializeStars(null), null);
  assert.equal(E.deserializeStars({ fmt: 'b3', length: 2, b64: '!!!bad!!!' }), null);
  assert.equal(E.deserializeStars({ fmt: 'b3', length: E.CATALOG_MAX_STARS + 1, b64: packed.b64 }), null);
  assert.equal(E.deserializeStars({ fmt: 'b3', length: 2, b64: packed.b64.slice(0, 8) }), null);
  assert.equal(E.deserializeStars([[1, 2, 3]]), null);
}

// A1b. 45MP / 100MP / 300MP Real-Scale Binary Codec Budget & 100% First-Scan vs Cache-Hit Parity!
{
  // 45MP _DSC4283 workload: Step 2 (15,724) + Step 3 (13,857) + Pre-curve Ref Table (4,096 rows)
  const stars45S2 = makeSyntheticCatalog(15724, 8256, 5504, 4283);
  const stars45S3 = makeSyntheticCatalog(13857, 8256, 5504, 4289);
  const t0 = Date.now();
  const pS2 = E.packStarsBinary(stars45S2);
  const pS3 = E.packStarsBinary(stars45S3);
  const tEnc45 = Date.now() - t0;
  const t1 = Date.now();
  const decS2 = E.deserializeStars(pS2);
  const decS3 = E.deserializeStars(pS3);
  const tDec45 = Date.now() - t1;
  assert.equal(decS2.length, 15724);
  assert.equal(decS3.length, 13857);

  // Simulate realistic 4,096-row pre-curve reference field (~220 KB)
  const fakeFields = [{ id: 10, base: 15, w: 8256, h: 5504, probes: [], rows: Array.from({ length: 4096 }, (_, k) => [100 + k, 200, 3.2, 42.5, 0.9, 0.85, 0.25, 0.7, 0.85, 1]) }];
  const combined45 = {
    v: E.CATALOG_VERSION,
    slots: { 'base:10:0': { stars: pS2, savedAt: 1 }, 'boost:10:30': { stars: pS3, savedAt: 2 } },
    fields: fakeFields
  };
  const xmp45 = E.buildCatalogXml('', combined45);
  assert.ok(xmp45, '45MP Step 2 + Step 3 + 4096 Ref Table MUST ALL fit inside 2.4MB XMP simultaneously!');
  const json45Bytes = JSON.stringify(combined45).length;
  assert.ok(json45Bytes < 1750000, `45MP dual-slot + ref JSON should be well under 1.75MB (got ${(json45Bytes / 1048576).toFixed(2)} MB)`);

  // EXACT FIRST-SCAN vs BINARY-XMP-CACHE PARITY (addressing GPT's #1 critique: ZERO dark-star filtering!)
  const preFresh = E.resolvePreset('auto', stars45S2);
  const preCache = E.resolvePreset('auto', decS2);
  assert.ok(Math.abs(preFresh.bgBlack - preCache.bgBlack) < 0.0005, 'bgBlack parity < 0.05%');
  assert.ok(Math.abs(preFresh.bgWhite - preCache.bgWhite) < 0.0005, 'bgWhite parity < 0.05%');
  const chFresh = E.choose(stars45S2, { ...preFresh, threshold: 1.5 });
  const chCache = E.choose(decS2, { ...preCache, threshold: 1.5 });
  assert.equal(chFresh.length, chCache.length, `Exact choose() star count parity (${chFresh.length} vs ${chCache.length})`);
  for (let k = 0; k < Math.min(140, chFresh.length); k++) {
    assert.ok(Math.hypot(chFresh[k].x - chCache[k].x, chFresh[k].y - chCache[k].y) < 0.02, `Top-140 rank #${k} exact identity`);
  }

  // 100MP (30,000 stars on 12000x8500) & 300MP (60,000 stars on 24000x12500) codec throughput & size budget
  const stars100 = makeSyntheticCatalog(30000, 12000, 8500, 10001);
  const t100a = Date.now();
  const p100 = E.packStarsBinary(stars100);
  const d100 = E.deserializeStars(p100);
  const t100ms = Date.now() - t100a;
  assert.equal(d100.length, 30000);
  assert.ok(p100.b64.length < 1550000, `100MP 30k high-entropy stars b64 < 1.55MB (got ${(p100.b64.length / 1048576).toFixed(2)} MiB)`);
  assert.ok(E.buildCatalogXml('', { v: E.CATALOG_VERSION, slots: { 'base:10:0': { stars: p100, savedAt: 1 } }, fields: fakeFields }), '100MP 30k stars + 4096 Ref Table fits cleanly inside 2.4MB XMP!');

  const stars300 = makeSyntheticCatalog(60000, 24000, 12500, 30001);
  const t300a = Date.now();
  const p300 = E.packStarsBinary(stars300);
  const d300 = E.deserializeStars(p300);
  const t300ms = Date.now() - t300a;
  assert.equal(d300.length, 60000);
  assert.ok(p300.b64.length < 3100000, `300MP 60k high-entropy stars b64 < 3.1MB (got ${(p300.b64.length / 1048576).toFixed(2)} MiB)`);
  assert.ok(Math.abs(d300[59999].x - stars300[59999].x) < 0.01 && Math.abs(d300[59999].y - stars300[59999].y) < 0.01);

  console.log(`  [Bench] 45MP dual+ref: ${(json45Bytes / 1048576).toFixed(2)} MiB (enc ${tEnc45}ms, dec ${tDec45}ms, top140 100% parity) | 100MP 30k: ${(p100.b64.length / 1048576).toFixed(2)} MiB (${t100ms}ms) | 300MP 60k: ${(p300.b64.length / 1048576).toFixed(2)} MiB (${t300ms}ms)`);
}

// A2. Position-sensitive spatial probeDigest: 1px shift, flip, 180-deg rotate, curve edit vs 1-LSB rounding
{
  const w = 32, h = 32;
  const mk = (cx, cy, peak = 0.95) => {
    const b = new Uint16Array(w * h * 3);
    paintSyntheticStar(b, w, h, cx, cy, 3.2, peak);
    return b;
  };
  const baseBuf = mk(14, 15, 0.95);
  const baseProbe = [{ x: 100, y: 100, w, h, d: E.probeDigest(baseBuf, w, h) }];

  const noisy = baseBuf.slice();
  for (let i = 0; i < noisy.length; i++) noisy[i] = Math.min(65535, noisy[i] + (i % 3 === 0 ? 12 : 0));
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(noisy, w, h) }]), true);
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(mk(15, 15, 0.95), w, h) }]), false, '1px X nudge must miss');
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(mk(14, 16, 0.95), w, h) }]), false, '1px Y nudge must miss');

  const flipped = new Uint16Array(w * h * 3), rot180 = new Uint16Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sf = (y * w + (w - 1 - x)) * 3, sr = ((h - 1 - y) * w + (w - 1 - x)) * 3, d = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) { flipped[d + c] = baseBuf[sf + c]; rot180[d + c] = baseBuf[sr + c]; }
  }
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(flipped, w, h) }]), false, 'flip must miss');
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(rot180, w, h) }]), false, '180-deg rot must miss');
  assert.equal(E.probesMatch(baseProbe, [{ x: 100, y: 100, w, h, d: E.probeDigest(mk(14, 15, 0.75), w, h) }]), false, 'curve edit must miss');
}

// A3. Full-frame 8x8 thumbnail digest
{
  const tw = 128, th = 128;
  const rgb = new Uint16Array(tw * th * 3);
  paintSyntheticStar(rgb, tw, th, 20, 20, 2.0, 0.9);
  paintSyntheticStar(rgb, tw, th, 100, 100, 2.0, 0.85);
  const d0 = E.thumbDigest(rgb, tw, th, 3, 65535, 8);
  assert.equal(E.thumbsMatch(d0, E.thumbDigest(rgb, tw, th, 3, 65535, 8)), true);
  const rgbErased = new Uint16Array(tw * th * 3);
  paintSyntheticStar(rgbErased, tw, th, 20, 20, 2.0, 0.9);
  assert.equal(E.thumbsMatch(d0, E.thumbDigest(rgbErased, tw, th, 3, 65535, 8)), false, 'erasing 1 star invalidates starThumb');
}

// A4. Exact per-1024px-tile maskTileDigest & diffMaskTiles on 102MP (108 tiles) & 300MP (312 tiles) grids!
{
  // Empty 1024x1024 tile -> null
  const tile = new Uint16Array(1024 * 1024);
  assert.equal(E.maskTileDigest(tile, 1024, 1024, 65535), null);

  // Paint ONE tiny 10x10 star dab in tile interior (512, 512) -> non-null, edgeBits === 0
  for (let y = 507; y < 517; y++) for (let x = 507; x < 517; x++) tile[y * 1024 + x] = 65535;
  const digInt = E.maskTileDigest(tile, 1024, 1024, 65535);
  assert.ok(digInt && digInt.endsWith(':0'), 'interior dab has edgeBits=0');

  // 16-bit 1-LSB save jitter (+15) -> identical 8-bit quantized digest (0% false positive!)
  const tileJitter = tile.slice();
  for (let y = 507; y < 517; y++) for (let x = 507; x < 517; x++) tileJitter[y * 1024 + x] = 65520;
  assert.equal(E.maskTileDigest(tileJitter, 1024, 1024, 65535), digInt, 'minor 16-bit save jitter must stay identical');

  // Paint ONE tiny dab near top-left corner (30, 40) within pad=128px -> edgeBits has L(1) | T(4) = 5!
  const tileCorner = new Uint16Array(1024 * 1024);
  for (let y = 35; y < 45; y++) for (let x = 25; x < 35; x++) tileCorner[y * 1024 + x] = 65535;
  const digCorner = E.maskTileDigest(tileCorner, 1024, 1024, 65535);
  assert.ok(digCorner && digCorner.endsWith(':5'), 'top-left pad-border dab sets L|T edge bits (5)');

  // 300MP panorama (24000x12500 -> 24 x 13 = 312 tiles)
  const blocks300 = Array.from(E.tiles(24000, 12500));
  assert.equal(blocks300.length, 312);
  const prevMap = { '1024,1024': digInt };
  const curMapInterior = { '1024,1024': digInt, '22528,11264': digInt }; // 1 new dab painted in tile (22528,11264)
  const dInt = E.diffMaskTiles(prevMap, curMapInterior, blocks300);
  assert.equal(dInt.identical, false);
  assert.equal(dInt.changedBoxes.length, 1, '300MP interior single-star dab dirties ONLY 1 / 312 tiles!');
  assert.equal(dInt.changedBoxes[0].x, 22528);
  assert.equal(dInt.changedBoxes[0].y, 11264);

  // Corner dab on tile (10240, 6144) expands to self + L + T + TL = 4 / 312 tiles for 100% pad=128px parity!
  const curMapCorner = { '1024,1024': digInt, '10240,6144': digCorner };
  const dCor = E.diffMaskTiles(prevMap, curMapCorner, blocks300);
  assert.equal(dCor.changedBoxes.length, 4, '300MP corner pad-border dab expands to exactly 4 / 312 tiles (self+L+T+TL)');
  assert.ok(dCor.changedKeys.has('10240,6144') && dCor.changedKeys.has('9216,6144') && dCor.changedKeys.has('10240,5120') && dCor.changedKeys.has('9216,5120'));
}

// A5. Background-Drift Guard (bgGridDigest / bgDriftCheck)
{
  const mkBg = lvl => {
    const f = E.createBgField(1024, 1024, 32);
    f.lum.fill(lvl); f.allLum.fill(lvl); f.cnt.fill(1); f.allCnt.fill(1);
    E.finalizeBgField(f);
    return E.bgGridDigest(f, 8);
  };
  assert.ok(E.bgDriftCheck(mkBg(.22),mkBg(.22)).ok);
  assert.equal(E.bgDriftCheck(mkBg(.22),mkBg(.25)).ok,false,'continuous scoreMax gate changes even within a band');
  const grid=E.createBgField(64,64,32);
  grid.finalized=true;grid.lum.fill(.099);grid.lum[0]=.15;
  const before=E.bgGridDigest(grid);grid.lum[1]=.101;
  assert.ok(!E.bgDriftCheck(before,E.bgGridDigest(grid)).ok,'small local peak crosses qMin gate');
  // GPT's #4 bug: background pulled 0.04 -> 0.45 across scan() thresholds (0.10 / 0.15) -> MISS!
  assert.equal(E.bgDriftCheck(mkBg(0.04), mkBg(0.45)).ok, false, '0.04 -> 0.45 bg pull must INVALIDATE');
  // Crossing 0.10 scan() qMin threshold (0.06 -> 0.12) -> MISS!
  assert.equal(E.bgDriftCheck(mkBg(0.06), mkBg(0.12)).ok, false, 'crossing 0.10 scan threshold must INVALIDATE');
  // Large shift in bright band (0.22 -> 0.34) -> MISS!
  assert.equal(E.bgDriftCheck(mkBg(0.22), mkBg(0.34)).ok, false, 'large Milky Way brighten >0.07 must INVALIDATE');
}

// A6. Photoshop-merged XMP preservation
{
  const psMergedXmp = [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:starsoft="https://github.com/X2Ming/StarSoft/ns/catalog/1.0/">',
    '    <exif:ExposureTime>30/1</exif:ExposureTime>',
    '    <crs:Exposure2012>+0.50</crs:Exposure2012>',
    '    <starsoft:Catalog>{&quot;v&quot;:2,&quot;slots&quot;:{&quot;old&quot;:{&quot;savedAt&quot;:1}}}</starsoft:Catalog>',
    '  </rdf:Description>',
    '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  ].join('\n');
  const objNew = { v: E.CATALOG_VERSION, slots: { 'base:10:0': { savedAt: 2, note: 'a<b&c>"\'' } } };
  const xmp1 = E.buildCatalogXml(psMergedXmp, objNew);
  assert.ok(xmp1.includes('<exif:ExposureTime>30/1</exif:ExposureTime>'));
  assert.ok(xmp1.includes('<crs:Exposure2012>+0.50</crs:Exposure2012>'));
  assert.equal((xmp1.match(/<starsoft:Catalog>/g) || []).length, 1);
  assert.deepEqual(E.extractCatalogJson(xmp1), objNew);
  const xmp2 = E.buildCatalogXml(xmp1, { v: E.CATALOG_VERSION, slots: { 'base:10:0': { savedAt: 3 } } });
  assert.ok(xmp2.includes('<exif:ExposureTime>30/1</exif:ExposureTime>'));
  assert.equal((xmp2.match(/<starsoft:Catalog>/g) || []).length, 1);
  assert.equal(E.buildCatalogXml('', { v: E.CATALOG_VERSION, pad: 'x'.repeat(E.CATALOG_MAX_BYTES + 100) }), null);
  assert.equal(E.extractCatalogJson('<starsoft:Catalog>{corrupt</starsoft:Catalog>'), null);
}

// =========================================================================
// PART B: Full End-to-End Photoshop UXP Host Scenarios (S1..S24)
//         Includes Two-Tier Memory + Binary XMP Cache, UI #cacheHint,
//         Background-Drift Guard, Multi-Tile Partial Update Parity,
//         AND Virtual 102MP (108-tile) & 300MP (312-tile) Panoramas + XMP Overflow!
// =========================================================================
(async () => {
  let docW = 512, docH = 512, docDepth = 16;
  let docXmp = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/"><exif:ISO>1600</exif:ISO></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  let historyStates = 1, activeSuspend = 0, historyPollutedOutsideSuspend = 0;
  let scanTileCalls = 0, scannedTileKeys = [], alerts = [];
  let nextLayerId = 200;

  // Dynamic pixel state (Mode 1: materialized raster buffer; Mode 2: virtual sparse 100-300MP panorama!)
  let starBuf = null, bgBuf = null, boostMaskBuf = null;
  let virtualScene = null; // when non-null, renders stars/bg/boostMask procedurally per tile for 100-300MP!
  let selectionBounds = null;
  let curveDarkenFactor = 1.0, boostGainFactor = 1.0;

  function rebuildScene(opts = {}) {
    virtualScene = null;
    docW = opts.w || 512;
    docH = opts.h || 512;
    docDepth = opts.depth || 16;
    curveDarkenFactor = opts.curveFactor === undefined ? 1.0 : opts.curveFactor;
    boostGainFactor = opts.boostFactor === undefined ? 1.0 : opts.boostFactor;
    const dx = opts.shiftX || 0, dy = opts.shiftY || 0;
    const flipX = Boolean(opts.flipX), rot180 = Boolean(opts.rot180);
    starBuf = new Uint16Array(docW * docH * 3);
    bgBuf = new Uint16Array(docW * docH * 3);
    const bgLevel = opts.bgLevel === undefined ? 0.20 : opts.bgLevel;
    for (let y = 0; y < docH; y++) for (let x = 0; x < docW; x++) {
      const j = (y * docW + x) * 3;
      const u = (x - docW * 0.5) / (docW * 0.25);
      const g = Math.max(0, Math.min(1, bgLevel + 0.08 * Math.exp(-u * u)));
      bgBuf[j] = Math.round(g * 0.85 * 65535);
      bgBuf[j + 1] = Math.round(g * 0.90 * 65535);
      bgBuf[j + 2] = Math.round(g * 1.0 * 65535);
    }
    const baseStars = opts.stars || [
      [110, 120, 4.2, 0.96, [0.55, 0.78, 1.0]],
      [360, 140, 3.8, 0.94, [1.0, 0.82, 0.60]],
      [250, 340, 3.5, 0.91, [0.70, 0.86, 1.0]],
      [420, 390, 3.0, 0.86, [0.95, 0.92, 0.85]],
      [85, 410, 2.8, 0.82, [0.65, 0.80, 1.0]],
      [310, 240, 2.6, 0.78, [1.0, 0.75, 0.55]]
    ];
    const starsCopy = baseStars.map(s => s.slice());
    if (opts.eraseStarIdx !== undefined) starsCopy.splice(opts.eraseStarIdx, 1);
    if (opts.extraStar) starsCopy.push(opts.extraStar);
    for (const [sx0, sy0, sig, pk, col] of starsCopy) {
      let sx = sx0 + dx, sy = sy0 + dy;
      if (flipX) sx = docW - 1 - sx;
      if (rot180) { sx = docW - 1 - sx; sy = docH - 1 - sy; }
      if (opts.scale) { sx *= opts.scale; sy *= opts.scale; }
      paintSyntheticStar(starBuf, docW, docH, sx, sy, sig * (opts.scale || 1), pk * curveDarkenFactor, col);
    }
    boostMaskBuf = new Uint16Array(docW * docH);
    const dabs = opts.maskDabs || [[110, 120, 24], [360, 140, 24]];
    for (const [mx, my, mr] of dabs) {
      for (let y = Math.max(0, my - mr); y <= Math.min(docH - 1, my + mr); y++) {
        for (let x = Math.max(0, mx - mr); x <= Math.min(docW - 1, mx + mr); x++) {
          const d = Math.hypot(x - mx, y - my);
          if (d < mr) boostMaskBuf[y * docW + x] = Math.max(boostMaskBuf[y * docW + x], Math.round(65535 * Math.max(0, 1 - d / mr)));
        }
      }
    }
    if (opts.paintExtraMaskDab) {
      const [ex, ey, er = 14] = opts.paintExtraMaskDab;
      for (let y = Math.max(0, ey - er); y <= Math.min(docH - 1, ey + er); y++) {
        for (let x = Math.max(0, ex - er); x <= Math.min(docW - 1, ex + er); x++) {
          const d = Math.hypot(x - ex, y - ey);
          if (d < er) boostMaskBuf[y * docW + x] = 65535;
        }
      }
    }
  }

  // Procedural sparse tile renderer for 100MP (12000x8500) & 300MP (24000x12500) panoramas with <10MB RAM!
  function setVirtualPanorama(w, h, stars, maskDabs, bgLevel = 0.22) {
    docW = w; docH = h; docDepth = 16;
    starBuf = bgBuf = boostMaskBuf = null;
    virtualScene = { w, h, stars, maskDabs, bgLevel };
  }

  function renderVirtualRGB(box, targetSize, bgVisible, starVisible, boostVisible) {
    const { w, h, stars, maskDabs, bgLevel } = virtualScene;
    const tw = targetSize ? targetSize.width : box.w;
    const th = targetSize ? targetSize.height : box.h;
    const out = new Uint16Array(tw * th * 3);
    const sx = box.w / tw, sy = box.h / th;
    if (bgVisible) {
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          const gx = box.x + (x + 0.5) * sx;
          const u = (gx - w * 0.5) / (w * 0.25);
          const g = Math.max(0, Math.min(1, bgLevel + 0.08 * Math.exp(-u * u)));
          const j = (y * tw + x) * 3;
          out[j] = Math.round(g * 0.85 * 65535);
          out[j + 1] = Math.round(g * 0.90 * 65535);
          out[j + 2] = Math.round(g * 1.0 * 65535);
        }
      }
    }
    if (starVisible) {
      for (const [cx, cy, sig, pk, col] of stars) {
        const rad = sig * 5;
        if (cx + rad < box.x || cx - rad >= box.x + box.w || cy + rad < box.y || cy - rad >= box.y + box.h) continue;
        // Check if boosted by any dab
        let boosted = 0;
        if (boostVisible) {
          for (const [mx, my, mr] of maskDabs) {
            if (Math.hypot(cx - mx, cy - my) < mr + rad) { boosted = 0.45; break; }
          }
        }
        const x0 = Math.max(0, Math.floor((cx - rad - box.x) / sx));
        const x1 = Math.min(tw - 1, Math.ceil((cx + rad - box.x) / sx));
        const y0 = Math.max(0, Math.floor((cy - rad - box.y) / sy));
        const y1 = Math.min(th - 1, Math.ceil((cy + rad - box.y) / sy));
        for (let y = y0; y <= y1; y++) {
          const gy = box.y + (y + 0.5) * sy;
          for (let x = x0; x <= x1; x++) {
            const gx = box.x + (x + 0.5) * sx;
            const v = Math.min(1, pk * (1 + boosted) * Math.exp(-0.5 * ((gx - cx) ** 2 + (gy - cy) ** 2) / (sig * sig)));
            if (v < 1e-4) continue;
            const j = (y * tw + x) * 3;
            for (let c = 0; c < 3; c++) out[j + c] = Math.min(65535, out[j + c] + Math.round(v * col[c] * 65535));
          }
        }
      }
    }
    return out;
  }

  function renderVirtualMask(box, targetSize) {
    const { maskDabs } = virtualScene;
    const tw = targetSize ? targetSize.width : box.w;
    const th = targetSize ? targetSize.height : box.h;
    const hitDabs = maskDabs.filter(([mx, my, mr]) => !(mx + mr < box.x || mx - mr >= box.x + box.w || my + mr < box.y || my - mr >= box.y + box.h));
    if (!hitDabs.length) return null; // fast zero-alloc skip for black tiles (just like real Photoshop!)
    const out = new Uint16Array(tw * th);
    const sx = box.w / tw, sy = box.h / th;
    for (const [mx, my, mr] of hitDabs) {
      const x0 = Math.max(0, Math.floor((mx - mr - box.x) / sx));
      const x1 = Math.min(tw - 1, Math.ceil((mx + mr - box.x) / sx));
      const y0 = Math.max(0, Math.floor((my - mr - box.y) / sy));
      const y1 = Math.min(th - 1, Math.ceil((my + mr - box.y) / sy));
      for (let y = y0; y <= y1; y++) {
        const gy = box.y + (y + 0.5) * sy;
        for (let x = x0; x <= x1; x++) {
          const gx = box.x + (x + 0.5) * sx;
          const d = Math.hypot(gx - mx, gy - my);
          if (d < mr) out[y * tw + x] = Math.max(out[y * tw + x], Math.round(65535 * Math.max(0, 1 - d / mr)));
        }
      }
    }
    return out;
  }

  function makeLayer(id, name, extra = {}) {
    let vis = extra.visible !== undefined ? extra.visible : true;
    let bm = extra.blendMode !== undefined ? extra.blendMode : 'Normal';
    const l = {
      id, name, kind: extra.kind || 'RGB', opacity: extra.opacity !== undefined ? extra.opacity : 100,
      isBackgroundLayer: Boolean(extra.isBackgroundLayer),
      isClippingMask: Boolean(extra.isClippingMask),
      layers: extra.layers,
      parent: null,
      get visible() { return vis; },
      set visible(v) { if (activeSuspend === 0) historyPollutedOutsideSuspend++; vis = Boolean(v); },
      get blendMode() { return bm; },
      set blendMode(v) { if (activeSuspend === 0) historyPollutedOutsideSuspend++; bm = v; },
      async duplicate() {
        const copy = makeLayer(++nextLayerId, l.name + ' 拷贝', { kind: l.kind, visible: l.visible, blendMode: l.blendMode, opacity: l.opacity });
        doc.layers.unshift(copy);
        return copy;
      },
      async move(target, pos) {
        const fromList = l.parent ? l.parent.layers : doc.layers;
        const from = fromList.indexOf(l);
        if (from >= 0) fromList.splice(from, 1);
        const toList = target.parent ? target.parent.layers : doc.layers;
        const idx = toList.indexOf(target);
        l.parent = target.parent || null;
        toList.splice(pos === 'placeBefore' ? idx : idx + 1, 0, l);
      }
    };
    if (l.layers) for (const c of l.layers) c.parent = l;
    return l;
  }

  function sampleRegion(srcBuf, sw, sh, box, targetSize, ch = 3) {
    const tw = targetSize ? targetSize.width : box.w;
    const th = targetSize ? targetSize.height : box.h;
    const out = new Uint16Array(tw * th * ch);
    for (let y = 0; y < th; y++) {
      const sy = Math.min(sh - 1, Math.max(0, box.y + Math.floor((y + 0.5) * box.h / th)));
      for (let x = 0; x < tw; x++) {
        const sx = Math.min(sw - 1, Math.max(0, box.x + Math.floor((x + 0.5) * box.w / tw)));
        const si = (sy * sw + sx) * ch, di = (y * tw + x) * ch;
        for (let c = 0; c < ch; c++) out[di + c] = srcBuf[si + c];
      }
    }
    return out;
  }

  function compositeNow(box, targetSize, onlyLayerId) {
    const bgVisible = doc.layers.some(l => l.visible && l.name === '去星银河背景');
    const boostVisible = doc.layers.some(l => l.visible && /^星点强化组/.test(l.name));
    const starVisible = onlyLayerId !== undefined || doc.layers.some(l => l.visible && (/^星点分层塑型组/.test(l.name) || l.name === '原始星点'));
    if (virtualScene) {
      return renderVirtualRGB(box, targetSize, !onlyLayerId && bgVisible, starVisible, !onlyLayerId && boostVisible);
    }
    const tw = targetSize ? targetSize.width : box.w;
    const th = targetSize ? targetSize.height : box.h;
    const out = new Uint16Array(tw * th * 3);
    const sReg = starVisible ? sampleRegion(starBuf, docW, docH, box, targetSize, 3) : null;
    const bReg = (!onlyLayerId && bgVisible) ? sampleRegion(bgBuf, docW, docH, box, targetSize, 3) : null;
    const mReg = (!onlyLayerId && boostVisible) ? sampleRegion(boostMaskBuf, docW, docH, box, targetSize, 1) : null;
    for (let i = 0, p = 0; i < out.length; i += 3, p++) {
      const bm = mReg ? (mReg[p] / 65535) * boostGainFactor : 0;
      for (let c = 0; c < 3; c++) {
        let s = sReg ? sReg[i + c] / 65535 : 0;
        if (bm > 0 && s > 0) s = Math.min(1, s + bm * s * 0.45);
        const b = bReg ? bReg[i + c] / 65535 : 0;
        out[i + c] = Math.round(Math.min(1, b + s) * 65535);
      }
    }
    return out;
  }

  const doc = {
    id: 42, name: 'Test_45MP.psd',
    get width() { return docW; },
    get height() { return docH; },
    get bitsPerChannel() { return docDepth === 16 ? 'bitDepth16' : 'bitDepth8'; },
    colorProfileName: 'sRGB IEC61966-2.1',
    mode: 'RGBColorMode',
    layers: [],
    activeLayers: [],
    get selection() { return selectionBounds ? { bounds: selectionBounds } : null; },
    async createLayer(kind, opts = {}) {
      const l = makeLayer(++nextLayerId, opts.name || 'Layer', { kind: kind || 'RGB', blendMode: opts.blendMode || 'Normal', opacity: opts.opacity !== undefined ? opts.opacity : 100 });
      doc.layers.unshift(l);
      return l;
    },
    async createLayerGroup(opts = {}) {
      const from = Array.isArray(opts.fromLayers) ? opts.fromLayers : [];
      for (const fl of from) {
        const idx = doc.layers.indexOf(fl);
        if (idx >= 0) doc.layers.splice(idx, 1);
      }
      const g = makeLayer(++nextLayerId, opts.name || 'Group', { kind: 'Group', blendMode: opts.blendMode || 'PassThrough', opacity: opts.opacity !== undefined ? opts.opacity : 100, layers: from });
      doc.layers.unshift(g);
      return g;
    }
  };

  let pendingXmpSnapshot = null;
  const hostControl = {
    async suspendHistory() {
      if (activeSuspend === 0) pendingXmpSnapshot = docXmp;
      activeSuspend++;
      return activeSuspend;
    },
    async resumeHistory(sid, commit) {
      activeSuspend = Math.max(0, activeSuspend - 1);
      if (activeSuspend === 0) {
        if (commit) historyStates++;
        else if (pendingXmpSnapshot !== null) docXmp = pendingXmpSnapshot;
        pendingXmpSnapshot = null;
      }
    }
  };

  const ps = {
    app: {
      activeDocument: doc,
      documents: [doc],
      showAlert: async msg => { alerts.push(String(msg)); }
    },
    constants: {
      BitsPerChannelType: { EIGHT: 'bitDepth8', SIXTEEN: 'bitDepth16' },
      DocumentMode: { RGB: 'RGBColorMode' },
      LayerKind: { NORMAL: 'RGB', GROUP: 'Group', SMARTOBJECT: 'SmartObject' },
      BlendMode: { NORMAL: 'Normal', SCREEN: 'Screen', LIGHTEN: 'Lighten', COLORDODGE: 'ColorDodge', LINEARDODGE: 'LinearDodge', LIGHTERCOLOR: 'LighterColor', PASSTHROUGH: 'PassThrough' },
      ElementPlacement: { PLACEBEFORE: 'placeBefore', PLACEAFTER: 'placeAfter' }
    },
    core: {
      executeAsModal: async fn => fn({ hostControl, isCancelled: false, reportProgress() {} })
    },
    action: {
      batchPlay: async ([cmd]) => {
        if (cmd._obj === 'get' && cmd._target && cmd._target[0] && cmd._target[0]._property === 'XMPMetadataAsUTF8') {
          return [{ XMPMetadataAsUTF8: docXmp }];
        }
        if (cmd._obj === 'set' && cmd._target && cmd._target[0] && cmd._target[0]._property === 'XMPMetadataAsUTF8') {
          if (activeSuspend === 0) historyPollutedOutsideSuspend++;
          docXmp = cmd.to.XMPMetadataAsUTF8;
          return [{}];
        }
        if (cmd._obj === 'get' && cmd._target && cmd._target[0] && cmd._target[0]._property === 'hasUserMask') {
          return [{ hasUserMask: true }];
        }
        if (cmd._obj === 'make' && cmd._target && cmd._target[0] && cmd._target[0]._ref === 'adjustmentLayer') {
          const adj = makeLayer(++nextLayerId, cmd.using && cmd.using.name || '色相饱和度', { kind: 'HueSat', isClippingMask: true });
          const sel = doc.activeLayers[0];
          const idx = sel ? doc.layers.indexOf(sel) : 0;
          doc.layers.splice(Math.max(0, idx), 0, adj);
          return [{}];
        }
        if (cmd._obj === 'select' && cmd._target && cmd._target[0] && cmd._target[0]._ref === 'layer') {
          const found = doc.layers.find(l => l.id === cmd._target[0]._id);
          if (found) doc.activeLayers = [found];
          return [{}];
        }
        return [{}];
      }
    },
    imaging: {
      getPixels: async (q) => {
        const box = { x: q.sourceBounds.left, y: q.sourceBounds.top, w: q.sourceBounds.width, h: q.sourceBounds.height };
        const buf = compositeNow(box, q.targetSize || null, q.layerID);
        const rw = q.targetSize ? q.targetSize.width : box.w;
        const rh = q.targetSize ? q.targetSize.height : box.h;
        return {
          sourceBounds: { left: box.x, top: box.y, width: box.w, height: box.h },
          imageData: { width: rw, height: rh, components: 3, componentSize: 16, getData: async () => buf, dispose() {} }
        };
      },
      getLayerMask: async (q) => {
        const box = { x: q.sourceBounds.left, y: q.sourceBounds.top, w: q.sourceBounds.width, h: q.sourceBounds.height };
        if (virtualScene) {
          const buf = renderVirtualMask(box, q.targetSize || null);
          if (!buf) return { sourceBounds: { left: box.x, top: box.y, width: 0, height: 0 }, imageData: null };
          const rw = q.targetSize ? q.targetSize.width : box.w;
          const rh = q.targetSize ? q.targetSize.height : box.h;
          return {
            sourceBounds: { left: box.x, top: box.y, width: rw, height: rh },
            imageData: { width: rw, height: rh, components: 1, componentSize: 16, getData: async () => buf, dispose() {} }
          };
        }
        const buf = sampleRegion(boostMaskBuf, docW, docH, box, q.targetSize || null, 1);
        const rw = q.targetSize ? q.targetSize.width : box.w;
        const rh = q.targetSize ? q.targetSize.height : box.h;
        return {
          sourceBounds: { left: box.x, top: box.y, width: rw, height: rh },
          imageData: { width: rw, height: rh, components: 1, componentSize: 16, getData: async () => buf, dispose() {} }
        };
      },
      getSelection: async (q) => {
        const box = { x: q.sourceBounds.left, y: q.sourceBounds.top, w: q.sourceBounds.width, h: q.sourceBounds.height };
        const buf = new Uint8Array(box.w * box.h);
        if (selectionBounds) {
          for (let y = 0; y < box.h; y++) {
            const gy = box.y + y;
            if (gy < selectionBounds.top || gy >= selectionBounds.bottom) continue;
            for (let x = 0; x < box.w; x++) {
              const gx = box.x + x;
              if (gx >= selectionBounds.left && gx < selectionBounds.right) buf[y * box.w + x] = 255;
            }
          }
        }
        return {
          sourceBounds: { left: box.x, top: box.y, width: box.w, height: box.h },
          imageData: { width: box.w, height: box.h, components: 1, componentSize: 8, getData: async () => buf, dispose() {} }
        };
      },
      createImageDataFromBuffer: async (buf, opts) => ({ ...opts, buf, dispose() {} }),
      putPixels: async () => {},
      putLayerMask: async () => {},
      encodeImageData: async () => 'ZmFrZQ=='
    }
  };

  // Wrap StarSoft.scan so we can count exact full-tile star scans & which tiles were scanned!
  const trackedE = Object.assign({}, E, {
    scan(rgb, bw, bh, bx, by, box, ...rest) {
      scanTileCalls++;
      if (box) scannedTileKeys.push(box.x + ',' + box.y);
      return E.scan(rgb, bw, bh, bx, by, box, ...rest);
    }
  });

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'plugin', 'main.js'), 'utf8');
  const storageMap = new Map([['starsoft.mode','pro']]);
  const api = {
    require: id => {
      if (id === 'photoshop') return ps;
      if (id === './engine.js') return trackedE;
      if (id === 'uxp') return { entrypoints: { setup() {} }, storage: { formats: { binary: 'binary' }, localFileSystem: {} } };
      throw Error('unexpected require: ' + id);
    },
    localStorage: { getItem: k => storageMap.get(k) || null, setItem: (k, v) => storageMap.set(k, String(v)) },
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int32Array, Float32Array, Float64Array, ArrayBuffer, DataView,
    Math, Date, JSON, Map, Set, Object, Array, Number, String, Boolean, Error, Promise, RegExp
  };
  vm.runInNewContext(mainSrc, api, { filename: 'plugin/main.js' });
  const clearMemCatalog = () => vm.runInNewContext('MEM_CATALOG.clear()', api);

  function attachMockDialog(onShow) {
    const nodes = {}, wait = () => new Promise(r => setTimeout(r, 20));
    api.document = {
      body: { appendChild() {} },
      createElement: () => ({
        set innerHTML(html) {
          for (const tag of html.match(/<[^>]+ id="[^"]+"[^>]*>/g)) {
            const id = tag.match(/ id="([^"]+)"/)[1];
            const m = tag.match(/ value="([^"]+)"/);
            nodes[id] = {
              id, style: {}, textContent: '', value: m ? m[1] : '',
              checked: /\bchecked\b/.test(tag), disabled: false,
              addEventListener(ev, fn) { this[ev] = fn; },
              querySelectorAll() { return []; },
              getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 320 }; }
            };
          }
        },
        querySelector: sel => nodes[sel.slice(1)],
        remove() {},
        close() { if (this.done) this.done(); },
        async uxpShowModal() {
          const p = new Promise(r => { this.done = r; });
          await onShow(nodes, wait);
          await p;
        }
      })
    };
  }

  async function runScenario(onShow) {
    scanTileCalls = 0; scannedTileKeys = []; alerts = []; historyPollutedOutsideSuspend = 0;
    const hStart = historyStates;
    let captured = {};
    attachMockDialog(async (nodes, wait) => {
      await wait(); await wait();
      captured = (await onShow(nodes, wait)) || {};
    });
    await api.openWizard();
    assert.deepEqual(alerts, [], 'unexpected alerts: ' + alerts.join('; '));
    assert.equal(historyPollutedOutsideSuspend, 0, 'ZERO layer/XMP mutations allowed outside suspendHistory!');
    return { scanTileCalls, scannedTileKeys: scannedTileKeys.slice(), historyDelta: historyStates - hStart, ...captured };
  }

  // Initial document setup: 星点分层塑型组 + 去星银河背景
  rebuildScene();
  const innerCurve = makeLayer(11, '缩星曲线 · 银河内', { kind: 'Curves', isClippingMask: true });
  const innerStar = makeLayer(12, '银河内星层 · 轻缩星保中星');
  const outerCurve = makeLayer(13, '缩星曲线 · 银河外', { kind: 'Curves', isClippingMask: true });
  const outerStar = makeLayer(14, '银河外星层 · 强缩星与曲线');
  const origStar = makeLayer(15, '原始星点', { visible: false });
  const starGroup = makeLayer(10, '星点分层塑型组 · 线性减淡(添加)', { kind: 'Group', blendMode: 'LinearDodge', layers: [innerCurve, innerStar, outerCurve, outerStar, origStar] });
  const bgLayer = makeLayer(20, '去星银河背景');
  doc.layers = [starGroup, bgLayer];
  doc.activeLayers = [starGroup];

  // --- S1 + S2: Cold Cancel -> 0 XMP & 0 history, BUT warms Tier-1 Memory Cache! ---
  {
    const xmpBefore = docXmp;
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { n: nodes.n.textContent, hint };
    });
    assert.ok(r.scanTileCalls > 0, 'S1/S2: cold launch must scan stars');
    assert.equal(r.historyDelta, 0, 'S2: Cancel must add 0 history states');
    assert.equal(docXmp, xmpBefore, 'S2: Cancel must NOT write XMP');
    assert.match(r.hint, /首次分析 · 已建立星表/, 'S2: #cacheHint displays blue first-analysis message');

    // Reopen immediately after Cancel -> INSTANT Tier-1 Memory Cache HIT, then Apply writes Binary XMP in +1 undo step!
    const rMem = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      const n = nodes.n.textContent;
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
      return { n, hint };
    });
    assert.equal(rMem.scanTileCalls, 0, 'S1b: reopen after Cancel hits Tier-1 Memory Cache (0 scans!)');
    assert.match(rMem.hint, /已复用内存星表/, 'S1b: #cacheHint shows green memory cache hit');
    assert.equal(rMem.historyDelta, 1, 'S1b: Apply + Binary XMP persist is EXACTLY +1 single undo step!');
    assert.ok(docXmp.includes('<exif:ISO>1600</exif:ISO>'), 'S1b: existing EXIF preserved');
    const cat = E.extractCatalogJson(docXmp);
    assert.equal(cat.v, E.CATALOG_VERSION);
    assert.equal(cat.slots['base:10:0'].stars.fmt, 'b3', 'S1b: saved compact binary b3 catalog');
    assert.equal(cat.slots['base:10:0'].isFull, true);
    doc.layers = [starGroup, bgLayer];
    doc.activeLayers = [starGroup];
  }

  // --- S3: Simulate Photoshop Restart (clear MEM_CATALOG) -> INSTANT Tier-2 Binary XMP HIT! ---
  {
    clearMemCatalog();
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent, hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { n, hint };
    });
    assert.equal(r.scanTileCalls, 0, 'S3: cold PS restart hits Tier-2 Binary XMP (0 tile scans!)');
    assert.ok(r.n.includes('文档缓存'), 'S3: header shows 文档缓存 badge');
    assert.match(r.hint, /已复用文档星表/, 'S3: #cacheHint shows green doc cache hit');
  }

  // --- S4a: Subtle Background Tweak (0.20 -> 0.24, same scan band) -> rebuild continuous gates ---
  {
    rebuildScene({ bgLevel: 0.24 });
    const nikBgLayer = makeLayer(21, 'Nik 轻微降噪调色', { kind: 'Curves' });
    doc.layers = [starGroup, nikBgLayer, bgLayer];
    doc.activeLayers = [starGroup];
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent, bgInfo = nodes.bginfo.textContent, hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { n, bgInfo, hint };
    });
    assert.ok(r.scanTileCalls>0,'S4a: updated scan grid must rebuild');
    assert.match(r.hint,/银河背景已变化/);
    assert.match(r.bgInfo, /背景 (2[4-9]|3[0-5])%/, 'S4a: bgField refreshed (got: ' + r.bgInfo + ')');
  }

  // --- S4b (GPT #4 Bug!): Large Background Pull (0.20 -> 0.55) -> MUST INVALIDATE (stale-bg)! ---
  {
    rebuildScene({ bgLevel: 0.55 });
    doc.layers = [starGroup, bgLayer];
    doc.activeLayers = [starGroup];
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent, hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { n, hint };
    });
    assert.ok(r.scanTileCalls > 0, 'S4b: large Milky Way background brighten must trigger stale-bg rescan!');
    assert.match(r.hint, /银河背景已变化 · 已建立星表/, 'S4b: #cacheHint reports stale-bg reason');
    rebuildScene();
    doc.layers = [starGroup, bgLayer];
    doc.activeLayers = [starGroup];
  }

  // --- S5: Reopen with clipped curve inside 星点分层塑型组 selected -> STILL HIT (canonical rootId) ---
  {
    doc.activeLayers = [outerCurve];
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.equal(r.scanTileCalls, 0, 'S5: clipped curve inside starGroup hits canonical cache');
    assert.ok(r.n.includes('缓存'));
    doc.activeLayers = [starGroup];
  }

  // Step 2 from an unboosted document shares its initial scan with Step 3.
  // Committing must persist the actual resolved base scope, even after a cold launch.
  {
    const before=docXmp;
    docXmp='<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"></rdf:RDF>';
    clearMemCatalog();
    await runScenario(async (nodes,wait)=>{
      nodes.st2.click();await wait();nodes.autoDab.click();
      for(let i=0;i<20&&nodes.apply.disabled;i++)await wait();
      assert.equal(nodes.apply.disabled,false);
      nodes.apply.click();
    });
    assert.ok(E.extractCatalogJson(docXmp)?.slots?.['base:10:0'],'Step 2 alone must save the shared base catalog');
    docXmp=before;clearMemCatalog();doc.layers=[starGroup,bgLayer];doc.activeLayers=[starGroup];
  }

  // --- S6 + S7 + S17 + S22: Step 2 Cross-Step Reuse, Step 3 Masked Boost Slot, Mask Edit & Hidden Old Boost ---
  {
    const boostGrp = makeLayer(30, '星点强化组 · 5层 · 滤色', { kind: 'Group', blendMode: 'PassThrough', layers: [] });
    doc.layers = [boostGrp, starGroup, bgLayer];
    doc.activeLayers = [starGroup];
    const r = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      scanTileCalls = 0;
      nodes.st2.click(); await wait();
      if (nodes.boostWarn.style.display === 'flex') { nodes.boostHideContinue.click(); await wait(); }
      nodes.autoDab.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.equal(r.scanTileCalls, 0, 'S6: Step 2 autoDab reuses base:10:0 cache (0 scans!)');
    assert.ok(r.n.includes('缓存'));

    // S7: Apply Step 3 default masked mode -> saves boost:10:30 with exact per-tile maskTiles
    clearMemCatalog();
    const rM1 = await runScenario(async (nodes, wait) => {
      assert.equal(nodes.pane3.style.display, 'flex');
      assert.equal(nodes.fullScan.checked, false);
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
    });
    assert.ok(rM1.scanTileCalls > 0);
    assert.equal(rM1.historyDelta, 1);
    const catAfterM1 = E.extractCatalogJson(docXmp);
    assert.ok(catAfterM1.slots['boost:10:30'] && catAfterM1.slots['boost:10:30'].maskTiles && catAfterM1.slots['boost:10:30'].maskTiles['0,0'], 'S7: saved exact per-tile maskTiles digest');

    // Cold reopen from XMP -> HIT!
    clearMemCatalog();
    doc.layers = [boostGrp, starGroup, bgLayer];
    doc.activeLayers = [starGroup];
    const rM2 = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.equal(rM2.scanTileCalls, 0, 'S7: cold reopen masked Step 3 hits Binary XMP!');
    assert.ok(rM2.n.includes('文档缓存'));

    // Same layer ids, mask, base and opacity. Only the painted boost RGB changed.
    assert.ok(catAfterM1.slots['boost:10:30'].boostDigests['0,0']);
    const afterEdit=async()=>{
      let flux;
      const oldChoose=trackedE.choose;
      trackedE.choose=(all,opt)=>{
        const star=all.find(s=>Math.abs(s.x-110)<2);
        if(star)flux=star.flux;
        return oldChoose(all,opt);
      };
      try{
        const r=await runScenario(async(nodes,wait)=>{
          for(let k=0;k<20&&nodes.apply.disabled;k++)await wait();
          const hint=nodes.cacheHintTxt.textContent;
          nodes.cancel.click();
          return {hint};
        });
        assert.equal(r.scanTileCalls,1,'changed RGB must be scanned, even when boost mask matches');
        assert.ok(Number.isFinite(flux));
        return {flux,hint:r.hint};
      }finally{trackedE.choose=oldChoose;}
    };
    boostGainFactor=0;
    const fromMem=await afterEdit();
    clearMemCatalog();
    const fromXmp=await afterEdit();
    const originalXmp=docXmp;
    clearMemCatalog();docXmp='';
    const fresh=await afterEdit();
    for(const result of [fromMem,fromXmp]){
      assert.match(result.hint,/强化像素已修改/);
      assert.equal(result.flux,fresh.flux);
    }
    docXmp=originalXmp;boostGainFactor=1;clearMemCatalog();

    // Preview a disabled boost, then commit after restorePreviewState restores visibility.
    // Saving the old s3 scope here pollutes the base slot with boosted pixels.
    const prior=docXmp;
    docXmp='<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"></rdf:RDF>';
    clearMemCatalog();
    await runScenario(async (nodes,wait)=>{
      for(let i=0;i<20&&nodes.apply.disabled;i++)await wait();
      nodes.s3BoostToggle.click();await wait();
      for(let i=0;i<20&&nodes.apply.disabled;i++)await wait();
      nodes.sel.value=15;nodes.sel.change();await wait();
      nodes.apply.click();
    });
    assert.ok(E.extractCatalogJson(docXmp)?.slots?.['base:10:0'],'disabled boost must persist the previewed base slot');
    docXmp=prior;clearMemCatalog();boostGrp.visible=true;
    doc.layers=[boostGrp,starGroup,bgLayer];doc.activeLayers=[starGroup];

    // S17: Single 10px brush stroke on 1-tile boost mask -> MUST INVALIDATE (stale-mask)!
    rebuildScene({ paintExtraMaskDab: [460, 460, 10] });
    const rMaskEdit = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { hint };
    });
    assert.ok(rMaskEdit.scanTileCalls > 0, 'S17: single brushed star on 1-tile boost mask must rescan!');
    assert.match(rMaskEdit.hint, /蒙版已大范围修改/);

    // S22: Unrelated HIDDEN old boost group -> STILL HIT (falls back cleanly to XMP after S17 mutated MEM_CATALOG!)
    rebuildScene();
    const hiddenOldBoost = makeLayer(31, '星点强化组 · 3层 · 滤色', { kind: 'Group', visible: false, blendMode: 'PassThrough', layers: [] });
    doc.layers = [boostGrp, hiddenOldBoost, starGroup, bgLayer];
    const rHidden = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.equal(rHidden.scanTileCalls, 0, 'S22: hidden old boost group + revert falls back to valid XMP HIT!');
    assert.ok(rHidden.n.includes('文档缓存'));

    doc.layers = [starGroup, bgLayer];
    doc.activeLayers = [starGroup];
  }

  // --- S8..S18: Geometry, Transform, Bit-Depth, Curve, Clone/Heal Invalidation Matrix ---
  const invalidationCases = [
    ['S8  Canvas Crop (512->420)', () => rebuildScene({ w: 420, h: 420 })],
    ['S9  Equal-Size Pan (+12,+8)', () => rebuildScene({ shiftX: 12, shiftY: 8 })],
    ['S10 1px Move Nudge (+1,0)', () => rebuildScene({ shiftX: 1, shiftY: 0 })],
    ['S11 Horizontal Flip', () => rebuildScene({ flipX: true })],
    ['S12 180-deg Rotation', () => rebuildScene({ rot180: true })],
    ['S13 Image Resize (0.75x)', () => rebuildScene({ w: 384, h: 384, scale: 0.75 })],
    ['S14 Bit-Depth (16->8)', () => rebuildScene({ depth: 8 })],
    ['S15 Shrink Curve Tweak (0.72x)', () => rebuildScene({ curveFactor: 0.72 })],
    ['S16 Toggle Clipped Curve Visibility', () => { rebuildScene(); outerCurve.visible = false; }],
    ['S16b Star Group Opacity 85%', () => { rebuildScene(); outerCurve.visible = true; starGroup.opacity = 85; }],
    ['S18 Clone/Heal Erase 1 Star', () => { starGroup.opacity = 100; rebuildScene({ eraseStarIdx: 4 }); }]
  ];

  for (const [label, mutate] of invalidationCases) {
    clearMemCatalog();
    mutate();
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.ok(r.scanTileCalls > 0, `${label}: MUST invalidate & rescan!`);
    assert.ok(!r.n.includes('缓存'), `${label}: MUST NOT claim cache hit!`);
  }

  // Ctrl+Z Revert Check: MEM_CATALOG holds S18's erased scene, while Document XMP holds original!
  // Reverting pixels back to original MUST fall back from stale MEM_CATALOG to valid Document XMP -> 0 scans!
  outerCurve.visible = true; starGroup.opacity = 100; rebuildScene();
  {
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const n = nodes.n.textContent;
      nodes.cancel.click();
      return { n };
    });
    assert.equal(r.scanTileCalls, 0, 'Ctrl+Z revert must fall back from stale MEM_CATALOG to valid XMP HIT!');
    assert.ok(r.n.includes('文档缓存'));
  }

  // --- S19: Active Selection bypasses cache ---
  {
    selectionBounds = { left: 0, top: 0, right: 200, bottom: 200 };
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      nodes.sel.value=15;nodes.sel.change();await wait();
      assert.match(nodes.n.textContent,/入选 1 颗/,'professional mode excludes the five outside peaks');
      nodes.cancel.click();
    });
    assert.ok(r.scanTileCalls > 0, 'S19: active selection must bypass cache');
    selectionBounds = null;
  }

  // --- S20: Corrupt XMP falls back cleanly ---
  {
    clearMemCatalog();
    const savedXmp = docXmp;
    docXmp = '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:starsoft="https://github.com/X2Ming/StarSoft/ns/catalog/1.0/"><starsoft:Catalog>CORRUPT{{{</starsoft:Catalog></rdf:Description></rdf:RDF>';
    const r = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      nodes.cancel.click();
    });
    assert.ok(r.scanTileCalls > 0, 'S20: corrupt XMP falls back cleanly');
    docXmp = savedXmp;
  }

  // --- S23: Multi-Tile Single-Star Manual Brush Stroke & EXACT Partial Tile Update Parity (2048x2048 = 4 tiles) ---
  {
    const stars4T = [
      [300, 300, 4.0, 0.95, [0.58, 0.80, 1.0]],    // Tile (0,0)
      [1500, 320, 3.8, 0.92, [1.0, 0.84, 0.62]],   // Tile (1024,0)
      [340, 1520, 3.6, 0.90, [0.72, 0.88, 1.0]],   // Tile (0,1024)
      [1540, 1540, 4.1, 0.94, [0.95, 0.88, 0.72]], // Tile (1024,1024)
      [1055, 500, 3.7, 0.91, [0.65, 0.82, 1.0]]    // Near seam x=1024 (31px inside tile 1024,0 -> triggers L neighbor!)
    ];
    const boostGrp4 = makeLayer(40, '星点强化组 · 5层 · 滤色', { kind: 'Group', blendMode: 'PassThrough', layers: [] });
    doc.layers = [boostGrp4, starGroup, bgLayer];
    doc.activeLayers = [starGroup];
    clearMemCatalog();

    // Baseline: only tile (0,0) painted -> Apply in full-scan mode to persist all 4 tiles
    rebuildScene({ w: 2048, h: 2048, stars: stars4T, maskDabs: [[300, 300, 24]] });
    const rBase = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 20 && nodes.apply.disabled; k++) await wait();
      nodes.fullScan.checked = true; nodes.fullScan.change();
      for (let k = 0; k < 20 && nodes.apply.disabled; k++) await wait();
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
    });
    assert.equal(rBase.scanTileCalls, 4, 'S23: baseline full scan scans all 4 tiles');
    doc.layers = [boostGrp4, starGroup, bgLayer];
    doc.activeLayers = [starGroup];

    // S23a: Manually paint ONE 14px star dab in interior of tile (1024,1024) at (1540,1540) -> scans ONLY 1 / 4 tiles!
    clearMemCatalog();
    rebuildScene({ w: 2048, h: 2048, stars: stars4T, maskDabs: [[300, 300, 24], [1540, 1540, 14]] });
    const rPart = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 20 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent, n = nodes.n.textContent;
      nodes.cancel.click();
      return { hint, n };
    });
    assert.equal(rPart.scanTileCalls, 1, 'S23a: single interior manual star dab rescans ONLY 1 / 4 tiles!');
    assert.deepEqual(rPart.scannedTileKeys, ['1024,1024'], 'S23a: scanned exact dirty tile (1024,1024)');
    assert.match(rPart.hint, /蒙版已修改 · 已局部更新 1 \/ 4 块/, 'S23a: #cacheHint displays amber partial-update badge');

    // S23b: Paint ONE dab near tile seam (1055,500) (within pad=128px of left neighbor 0,0) -> expands to BOTH (1024,0) and (0,0)!
    clearMemCatalog();
    rebuildScene({ w: 2048, h: 2048, stars: stars4T, maskDabs: [[300, 300, 24], [1055, 500, 14]] });
    // Note: maxPartial = max(8, floor(4*0.35)) = 8, and 2 < 4 tiles -> triggers partial update on 2 tiles!
    const rSeam = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 20 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { hint };
    });
    assert.equal(rSeam.scanTileCalls, 2, 'S23b: dab within 128px of seam expands to BOTH dirty tile + neighbor (2 / 4 tiles)');
    assert.ok(rSeam.scannedTileKeys.includes('1024,0') && rSeam.scannedTileKeys.includes('0,0'));
    assert.match(rSeam.hint, /已局部更新 2 \/ 4 块/);

    // S23c: Paint across ALL 4 tiles (100% changed) -> falls back to stale-mask full rebuild!
    clearMemCatalog();
    rebuildScene({ w: 2048, h: 2048, stars: stars4T, maskDabs: [[300, 300, 36], [1500, 320, 24], [340, 1520, 24], [1540, 1540, 24]] });
    const rAll = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 20 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { hint };
    });
    assert.equal(rAll.scanTileCalls, 4, 'S23c: editing all 4 tiles triggers full stale-mask rebuild');
    assert.match(rAll.hint, /蒙版已大范围修改/);
  }

  // --- S24: 102MP (12000x8500, 108 tiles) & 300MP (24000x12500, 312 tiles) Virtual Panorama E2E + XMP Overflow! ---
  {
    const boostGrpPano = makeLayer(50, '星点强化组 · 5层 · 滤色', { kind: 'Group', blendMode: 'PassThrough', layers: [] });
    doc.layers = [boostGrpPano, starGroup, bgLayer];
    doc.activeLayers = [starGroup];

    // S24a: 102MP Panorama (12000x8500 = 108 tiles) — masked Step 3 save -> cold XMP hit -> single-star 1/108 partial update!
    const stars102 = [
      [1500, 1500, 4.2, 0.96, [0.58, 0.80, 1.0]],
      [6200, 4200, 4.0, 0.94, [1.0, 0.84, 0.62]],
      [11600, 7800, 4.4, 0.95, [0.68, 0.86, 1.0]] // strictly interior of tile (11264, 7168)
    ];
    clearMemCatalog();
    setVirtualPanorama(12000, 8500, stars102, [[1500, 1500, 28], [6200, 4200, 28]]);
    const r102Cold = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 30 && nodes.apply.disabled; k++) await wait();
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
    });
    assert.equal(r102Cold.scanTileCalls, 2, 'S24a (102MP): default masked mode scans ONLY 2 / 108 active tiles!');
    assert.equal(r102Cold.historyDelta, 1, 'S24a (102MP): Apply + XMP persist is +1 undo step');
    doc.layers = [boostGrpPano, starGroup, bgLayer];
    doc.activeLayers = [starGroup];

    // Cold reopen after PS restart -> 0 scans!
    clearMemCatalog();
    const r102Hit = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 30 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { hint };
    });
    assert.equal(r102Hit.scanTileCalls, 0, 'S24a (102MP): cold reopen hits Binary XMP with 0 scans!');
    assert.match(r102Hit.hint, /已复用文档星表/);

    // Paint 1 single 14px star in tile (11264, 7168) at (11600, 7800) -> ONLY 1 / 108 tiles scanned!
    clearMemCatalog();
    setVirtualPanorama(12000, 8500, stars102, [[1500, 1500, 28], [6200, 4200, 28], [11600, 7800, 14]]);
    const r102Part = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 30 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.cancel.click();
      return { hint };
    });
    assert.equal(r102Part.scanTileCalls, 1, 'S24a (102MP): painting 1 star rescans ONLY 1 / 108 tiles!');
    assert.deepEqual(r102Part.scannedTileKeys, ['11264,7168']);
    assert.match(r102Part.hint, /已局部更新 1 \/ 108 块/);

    // S24b: 300MP Panorama (24000x12500 = 312 tiles) — high-coord binary XMP round-trip & 1/312 partial update!
    const stars300 = [
      [2400, 2400, 4.2, 0.96, [0.58, 0.80, 1.0]],
      [12500, 6500, 4.1, 0.95, [1.0, 0.82, 0.60]],
      [23500, 11800, 4.5, 0.97, [0.64, 0.84, 1.0]] // tile (22528, 11264) near 300MP far corner!
    ];
    clearMemCatalog();
    setVirtualPanorama(24000, 12500, stars300, [[2400, 2400, 28], [12500, 6500, 28]]);
    const r300Cold = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 40 && nodes.apply.disabled; k++) await wait();
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
    });
    assert.equal(r300Cold.scanTileCalls, 2, 'S24b (300MP): default masked mode scans ONLY 2 / 312 active tiles!');
    doc.layers = [boostGrpPano, starGroup, bgLayer];
    doc.activeLayers = [starGroup];

    // Paint 1 single star at far corner (23500, 11800) -> ONLY 1 / 312 tiles scanned, coords preserved!
    clearMemCatalog();
    setVirtualPanorama(24000, 12500, stars300, [[2400, 2400, 28], [12500, 6500, 28], [23500, 11800, 14]]);
    const r300Part = await runScenario(async (nodes, wait) => {
      for (let k = 0; k < 40 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent;
      nodes.sel.value = 15; nodes.sel.change(); await wait();
      nodes.apply.click();
      return { hint };
    });
    assert.equal(r300Part.scanTileCalls, 1, 'S24b (300MP): painting 1 star rescans ONLY 1 / 312 tiles!');
    assert.deepEqual(r300Part.scannedTileKeys, ['22528,11264']);
    assert.match(r300Part.hint, /已局部更新 1 \/ 312 块/);
    const cat300 = E.extractCatalogJson(docXmp);
    const stars300Dec = E.deserializeStars(cat300.slots['boost:10:50'].stars);
    assert.ok(stars300Dec.some(s => Math.abs(s.x - 23500) < 2 && Math.abs(s.y - 11800) < 2), 'S24b (300MP): far-corner star (23500,11800) persisted accurately in Binary XMP!');

    // S24c: 300MP XMP Overflow Graceful Degradation (>65,000 stars or >2.4MB) preserves pre-existing fields & slots + falls back to Memory Cache!
    const persistFn = vm.runInNewContext('persistCatalogSlots', api);
    const keepFieldsXmp = E.buildCatalogXml(docXmp, {
      v: E.CATALOG_VERSION,
      slots: { 'base:10:0': cat300.slots['boost:10:50'] },
      fields: [{ id: 10, base: 15, w: 24000, h: 12500, probes: [], rows: [[2400, 2400, 4, 80, 0.9, 0.9, 0.1, 0.6, 0.8, 1]] }]
    });
    docXmp = keepFieldsXmp;
    const huge70k = makeSyntheticCatalog(70000, 24000, 12500, 70001);
    const meta = { savedKeys: new Set(), overflow: false };
    const sid = await hostControl.suspendHistory();
    let ok70k;
    try {
      ok70k = await persistFn({ doc, canSoft: true }, [{
        slotKey: 'base:999:0',
        fp: { v: E.CATALOG_VERSION, eng: '0.8.2', w: 24000, h: 12500, bd: 16, mode: 'base', rootId: 999, boostId: 0, sig: 'huge' },
        probes: [{ x: 0, y: 0, w: 32, h: 32, d: new Array(11).fill(0) }],
        stars: huge70k, isFull: true
      }], meta);
    } finally {
      await hostControl.resumeHistory(sid, true);
    }
    assert.equal(ok70k, false, 'S24c: 70,000-star slot > CATALOG_MAX_STARS cleanly declines XMP write');
    assert.equal(meta.overflow, true, 'S24c: meta.overflow signals orange Memory Cache fallback');
    const afterOv = E.extractCatalogJson(docXmp);
    assert.equal(afterOv.fields.length, 1, 'S24c: pre-curve reference fields MUST survive XMP overflow untouched!');
    assert.ok(afterOv.slots['base:10:0'], 'S24c: pre-existing smaller slot MUST survive oversized slot rejection untouched!');

    // Verify orange UI hint when docOverflow is true on Tier-1 Memory Cache
    doc.layers = [starGroup, bgLayer];
    doc.activeLayers = [starGroup];
    rebuildScene();
    clearMemCatalog();
    // Seed a valid MEM_CATALOG record with docOverflow=true via a normal run, then flag docOverflow & reopen
    await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      nodes.cancel.click();
    });
    vm.runInNewContext('for (const v of MEM_CATALOG.values()) v.docOverflow = true;', api);
    const rOvUi = await runScenario(async (nodes, wait) => {
      nodes.st3.click();
      for (let k = 0; k < 15 && nodes.apply.disabled; k++) await wait();
      const hint = nodes.cacheHintTxt.textContent, col = nodes.cacheHintTxt.style.color;
      nodes.cancel.click();
      return { hint, col };
    });
    assert.equal(rOvUi.scanTileCalls, 0, 'S24c: docOverflow record still hits Tier-1 Memory Cache instantaneously (0 scans!)');
    assert.match(rOvUi.hint, /文档缓存空间不足 · 使用内存缓存/, 'S24c: #cacheHint displays orange memory-fallback state');
    assert.equal(rOvUi.col, '#eb984e', 'S24c: orange warning color #eb984e');
  }

  // --- S21: Multi-slot LRU cap (CATALOG_MAX_SLOTS = 4) ---
  {
    const persistFn = vm.runInNewContext('persistCatalogSlots', api);
    const dummyStars = [{ x: 10, y: 10, r: 3, p: 0.9, score: 8, flux: 100, ecc: 0, snr: 20, fwhm: 3, floor: 0, ext: 0, wingSamples: [0, 0, 0], color: [1, 1, 1], reliability: 1, bg: 0, ha: 0, crowd: 0, sel: 1 }];
    const dummyProbes = [{ x: 0, y: 0, w: 32, h: 32, d: new Array(11).fill(0) }];
    const entries = Array.from({ length: 6 }, (_, idx) => ({
      slotKey: 'base:' + (500 + idx) + ':0',
      fp: { v: E.CATALOG_VERSION, eng: '0.8.2', w: 512, h: 512, bd: 16, mode: 'base', rootId: 500 + idx, boostId: 0, sig: 's' + idx },
      probes: dummyProbes, stars: dummyStars, isFull: true
    }));
    const srcStub = { doc, canSoft: true };
    const sid = await hostControl.suspendHistory();
    try {
      for (const e of entries) {
        await new Promise(r => setTimeout(r, 3));
        await persistFn(srcStub, [e]);
      }
    } finally {
      await hostControl.resumeHistory(sid, true);
    }
    const cat = E.extractCatalogJson(docXmp);
    const keys = Object.keys(cat.slots);
    assert.equal(keys.length, E.CATALOG_MAX_SLOTS, 'S21: catalog caps at CATALOG_MAX_SLOTS (' + E.CATALOG_MAX_SLOTS + ')');
    assert.ok(keys.includes('base:505:0') && !keys.includes('base:500:0'), 'S21: LRU keeps newest and evicts oldest');
  }

  // Multiple visible boosts must obey the same switch on preview and apply.
  rebuildScene();docXmp='';clearMemCatalog();storageMap.set('starsoft.mode','guided');
  const boosts=[30,33,36].map(id=>makeLayer(id,'星点强化组 · '+id,{
    kind:'Group',visible:id!==36,blendMode:'PassThrough',layers:[makeLayer(id+1,'星点强化 · 叠层 1')]}));
  doc.layers=[...boosts,starGroup,bgLayer];doc.activeLayers=[starGroup];
  for(const apply of [false,true]){
    const changed=await runScenario(async(nodes,wait)=>{
      nodes.s3BoostToggle.click();
      for(let k=0;k<30&&nodes.apply.disabled;k++)await wait();
      assert.equal(nodes.apply.disabled,false);
      assert.deepEqual(boosts.map(g=>g.visible),[false,false,false]);
      (apply?nodes.apply:nodes.cancel).click();
    });
    assert.equal(changed.historyDelta,apply?1:0);
    assert.deepEqual(boosts.map(g=>g.visible),[!apply,!apply,false]);
  }
  // Keep includes the old halo and its clipping chain in the composite only.
  const old=makeLayer(90,'星点柔焦 · #10 · 6 颗');
  const clip=makeLayer(91,'色相/饱和度',{kind:'HueSaturation',isClippingMask:true});
  doc.layers=[clip,old,starGroup,bgLayer];doc.activeLayers=[starGroup];
  const previous=api.withPreviewStack, seen=[];
  api.withPreviewStack=(src,step,fn)=>previous(src,step,()=>{
    seen.push([old.visible,clip.visible]);return fn();
  });
  try{
    const kept=await runScenario(async(nodes,wait)=>{
      nodes.haloKeepContinue.click();
      for(let k=0;k<30&&nodes.apply.disabled;k++)await wait();
      assert.equal(nodes.apply.disabled,false);
      nodes.apply.click();
    });
    assert.equal(kept.historyDelta,1);
    assert.ok(seen.length&&seen.every(([a,b])=>a&&b),'old halo and adjustment present during preview');
    assert.ok(old.visible&&clip.visible);
    assert.equal(doc.layers.indexOf(old),doc.layers.indexOf(clip)+1);
    const newLayer=doc.layers.find(l=>l.id!==old.id&&!l.isClippingMask&&l.name.startsWith('星点柔焦'));
    assert.ok(newLayer&&doc.layers.indexOf(newLayer)<doc.layers.indexOf(clip));
  }finally{api.withPreviewStack=previous;}

  console.log('PASS catalog v3 · cache, selection, boost toggle, retained halos, atomic history, LRU and panorama scenarios');
})().catch(e => { console.error(e); process.exitCode = 1; });
