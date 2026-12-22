// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
'use strict';
const assert = require('node:assert/strict');
const StarSoft = require('../plugin/engine.js');

const clip = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);

function makeSyntheticField({ w = 420, h = 420, bgFn, stars }) {
  const bg = new Uint16Array(w * h * 3);
  const star = new Uint16Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 3;
      const b = bgFn(x, y);
      bg[j] = Math.round(clip(b[0]) * 65535);
      bg[j + 1] = Math.round(clip(b[1]) * 65535);
      bg[j + 2] = Math.round(clip(b[2]) * 65535);
      let sr = 0, sg = 0, sb = 0;
      for (const st of stars) {
        const d = Math.hypot(x - st.x, y - st.y);
        const t = d / st.r;
        let v;
        if (st.curveShrunk) {
          // Reproduce heavy Step-1 curve shrink (v^1.85) + 5-layer Screen boost on a saturated blue-white star
          const raw = st.peak * Math.pow(1 + (t / 1.15) ** 2, -2.4);
          const rc = Math.pow(clip(raw * st.col[0]), 1.85);
          const gc = Math.pow(clip(raw * st.col[1]), 1.85);
          const bc = Math.pow(clip(raw * st.col[2]), 1.85);
          const boost = c => 1 - Math.pow(1 - c, 5);
          sr = 1 - (1 - sr) * (1 - boost(rc));
          sg = 1 - (1 - sg) * (1 - boost(gc));
          sb = 1 - (1 - sb) * (1 - boost(bc));
        } else {
          // Natural unshrunk smooth Moffat optical star
          v = st.peak * Math.pow(1 + Math.expm1(Math.LN2 / 2.2) * t * t, -2.2);
          sr = 1 - (1 - sr) * (1 - clip(v * st.col[0]));
          sg = 1 - (1 - sg) * (1 - clip(v * st.col[1]));
          sb = 1 - (1 - sb) * (1 - clip(v * st.col[2]));
        }
      }
      star[j] = Math.round(clip(sr) * 65535);
      star[j + 1] = Math.round(clip(sg) * 65535);
      star[j + 2] = Math.round(clip(sb) * 65535);
    }
  }
  return { bg, star, w, h };
}

function screenComp(bg, star, halo) {
  const out = new Float32Array(bg.length);
  for (let i = 0; i < bg.length; i++) {
    const b = bg[i] / 65535, s = star[i] / 65535, h = halo ? halo[i] / 65535 : 0;
    out[i] = 1 - (1 - (1 - (1 - b) * (1 - s))) * (1 - h);
  }
  return out;
}

// 1. Curve-shrunk giant star with SXT circular dark moat on top of a Milky Way gradient
{
  const cx = 210, cy = 210;
  const { bg, star, w, h } = makeSyntheticField({
    bgFn: (x, y) => {
      // Linear Milky Way gradient + circular SXT dark moat around (210, 210)
      const grad = 0.00025 * (x - 210) - 0.00018 * (y - 210);
      const dist = Math.hypot(x - cx, y - cy);
      const moat = Math.exp(-0.5 * ((dist - 28) / 11) ** 2);
      return [
        0.26 + grad - 0.022 * moat,
        0.34 + grad - 0.011 * moat,
        0.41 + grad - 0.018 * moat
      ];
    },
    stars: [
      { x: cx, y: cy, r: 15, peak: 1.5, col: [0.68, 0.80, 1.0], curveShrunk: true },
      { x: 95, y: 110, r: 3.4, peak: 1.4, col: [0.68, 0.80, 1.0], curveShrunk: true }
    ]
  });

  const scanned = StarSoft.scan(star, w, h, 0, 0, { x: 0, y: 0, w, h }, bg);
  const chosen = StarSoft.choose(scanned, { threshold: 2.0 });
  assert.ok(chosen.length >= 2, 'Should detect both giant star and small companion');
  const giant = chosen.find(s => Math.hypot(s.x - cx, s.y - cy) < 4);
  const small = chosen.find(s => Math.hypot(s.x - 95, s.y - 110) < 4);
  assert.ok(giant && small, 'Both synthetic stars must be chosen');
  assert.ok(giant.repair && small.repair, 'scan() must attach repair shoulder metrics');

  // Attach pure-bg residual evaluation (matching host flow)
  for (const s of [giant, small]) {
    const box = StarSoft.evalBgBounds(s, w, h);
    const patch = new Uint16Array(box.w * box.h * 3);
    for (let y = 0; y < box.h; y++) {
      const srcOff = ((box.y + y) * w + box.x) * 3;
      patch.set(bg.subarray(srcOff, srcOff + box.w * 3), y * box.w * 3);
    }
    s.bgEval = StarSoft.measureStarBgResidual(s, patch, box.w, box.h, box.x, box.y);
  }

  // Verify 8-octant detector nails the circular moat even under linear sky gradient
  assert.ok(giant.bgEval.bgUniform > 0.85, `Linear gradient must stay uniform: ${giant.bgEval.bgUniform}`);
  assert.ok(giant.bgEval.maxNegRGB[0] > 0.014, `Must detect R dark moat: ${giant.bgEval.maxNegRGB[0]}`);
  assert.ok(giant.bgEval.maxPosAny < 0.004, `No positive residual on pure moat: ${giant.bgEval.maxPosAny}`);

  // Default auto mode (repairAll=false): giant gets full cliff+moat repair, AND curve-shrunk small star auto-seals its steep cliff (never moat!)
  const evGiant = StarSoft.evaluateStarRepair(giant, { repairHalo: true, repairAll: false });
  const evSmall = StarSoft.evaluateStarRepair(small, { repairHalo: true, repairAll: false });
  assert.equal(evGiant.active, true, 'Giant cliff+moat star must activate');
  assert.ok(evGiant.cliffW > 0.6 && evGiant.moatW > 0.7, `Giant weights too low: ${JSON.stringify(evGiant)}`);
  assert.equal(evSmall.active, true, `Curve-shrunk small star must auto-seal steep cliff even under default repairAll=false: ${JSON.stringify(evSmall)}`);
  assert.ok(evSmall.cliffW > 0.5, `Small curve-shrunk star must get strong cliff sealing: ${JSON.stringify(evSmall)}`);
  assert.equal(evSmall.moatW, 0, 'Small 3.4px star must never trigger bg moat fill');

  // Mild-color-only small star (smooth shoulder, no cliff): untouched when repairAll=false, repaired when repairAll=true
  const mildSmall = { r: 3.4, repair: { cliffRaw: 0.12, colorRiskRaw: 0.35 } };
  assert.equal(StarSoft.evaluateStarRepair(mildSmall, { repairHalo: true, repairAll: false }).active, false, 'Mild small star untouched without repairAll');
  assert.equal(StarSoft.evaluateStarRepair(mildSmall, { repairHalo: true, repairAll: true }).active, true, 'Mild small star repaired with repairAll=true');

  // All-star mode: small star activates for full cliff+color, still NOT for bg moat fill!
  const evSmallAll = StarSoft.evaluateStarRepair(small, { repairHalo: true, repairAll: true });
  assert.equal(evSmallAll.active, true, 'Small curve-shrunk star must activate when repairAll=true');
  assert.ok(evSmallAll.cliffW > 0.5 && evSmallAll.colorW >= evSmall.colorW, `Small star repairAll check: ${JSON.stringify(evSmallAll)}`);
  assert.equal(evSmallAll.moatW, 0, 'Small 3.4px star must never trigger bg moat fill');

  // Off mode matches legacy paint identically
  const box = { x: 0, y: 0, w, h };
  for (const model of ['psf', 'moffat']) {
    const legacy = StarSoft.paint(chosen, box, { model, amount: 2.6, range: 1.4, tint: 1.0, blendMode: 'screen' });
    const explicitOff = StarSoft.paint(chosen, box, { model, amount: 2.6, range: 1.4, tint: 1.0, blendMode: 'screen', repairHalo: false });
    assert.deepEqual(legacy.rgb, explicitOff.rgb, `${model} repairHalo=false must match omitted default`);

    const repSuper = StarSoft.paint(chosen, box, { model, amount: 2.6, range: 1.4, tint: 1.0, blendMode: 'screen', repairHalo: true, repairAll: false });
    const repAll = StarSoft.paint(chosen, box, { model, amount: 2.6, range: 1.4, tint: 1.0, blendMode: 'screen', repairHalo: true, repairAll: true });
    assert.ok(repSuper.touched && repAll.touched, `${model} repaired output must be touched`);

    // Check R channel in moat zone (r ≈ 1.7 * rStar around giant) is lifted cleanly vs baseline
    const compBase = screenComp(bg, star, legacy.rgb);
    const compRep = screenComp(bg, star, repSuper.rgb);
    const sampleMoatR = comp => {
      let sum = 0, cnt = 0;
      const rad = 1.85 * giant.r;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const ux = Math.round(giant.x + rad * Math.cos(a)), uy = Math.round(giant.y + rad * Math.sin(a));
        sum += comp[(uy * w + ux) * 3] - (0.26 + 0.00025 * (ux - 210) - 0.00018 * (uy - 210));
        cnt++;
      }
      return sum / cnt;
    };
    const dRBase = sampleMoatR(compBase);
    const dRRep = sampleMoatR(compRep);
    assert.ok(dRRep > dRBase + 0.012, `${model} must lift red moat deficit (base=${dRBase.toFixed(4)}, rep=${dRRep.toFixed(4)})`);

    // Small curve-shrunk star is now auto-sealed in BOTH default auto mode and all-star mode (zero dark crack ring!)
    const smallDiffAuto = Math.abs(repSuper.rgb[(110 * w + 98) * 3] - legacy.rgb[(110 * w + 98) * 3]);
    const smallDiffAll = Math.abs(repAll.rgb[(110 * w + 98) * 3] - legacy.rgb[(110 * w + 98) * 3]);
    assert.ok(smallDiffAuto > 50, `${model} small steep star must be auto-sealed in default mode (diff=${smallDiffAuto})`);
    assert.ok(smallDiffAll > 50, `${model} small steep star must be repaired in all-star mode (diff=${smallDiffAll})`);
  }

  // Blend modes safety check (linearDodge, dodge, lighten, lighterColor)
  for (const bm of ['linearDodge', 'dodge', 'lighten', 'lighterColor']) {
    for (const model of ['psf', 'moffat']) {
      const out = StarSoft.paint(chosen, box, { model, amount: 2.2, range: 1.3, blendMode: bm, repairHalo: true, repairAll: true });
      assert.ok(out.touched, `${model}/${bm} must render cleanly`);
      for (let k = 0; k < out.rgb.length; k += 97) assert.ok(Number.isFinite(out.rgb[k]) && out.rgb[k] >= 0 && out.rgb[k] <= 65535);
    }
  }
}

// 2. Natural unshrunk optical Moffat star must NOT trigger false cliff/color alarm
{
  const { bg, star, w, h } = makeSyntheticField({
    bgFn: () => [0.22, 0.25, 0.30],
    stars: [{ x: 210, y: 210, r: 14, peak: 0.92, col: [0.72, 0.84, 1.0], curveShrunk: false }]
  });
  const scanned = StarSoft.scan(star, w, h, 0, 0, { x: 0, y: 0, w, h }, bg);
  const chosen = StarSoft.choose(scanned, { threshold: 2.0 });
  const s = chosen[0];
  assert.ok(s && s.repair, 'Natural star detected');
  assert.ok(s.repair.cliffRaw < 0.20, `Natural smooth optical star must have low cliffRaw: ${s.repair.cliffRaw}`);
  assert.ok(s.repair.colorRiskRaw < 0.15, `Natural smooth optical star must have low colorRiskRaw: ${s.repair.colorRiskRaw}`);
  assert.equal(StarSoft.evaluateStarRepair(s, { repairHalo: true, repairAll: false }).active, false, 'Natural smooth star must stay inactive in auto mode');
}

// 3. Asymmetric H-alpha nebula / dark dust lane must yield ZERO background false positives
{
  const cx = 210, cy = 210;
  const { bg, star, w, h } = makeSyntheticField({
    bgFn: (x, y) => {
      // Bright H-alpha cloud on one side (x < 210) + dark dust lane crossing bottom-right octants
      const ha = x < 200 ? 0.08 * Math.exp(-0.5 * ((y - 200) / 45) ** 2) : 0;
      const dust = (x > 215 && y > 215 && Math.abs((x - 215) - (y - 215)) < 28) ? -0.045 : 0;
      return [0.28 + ha + dust, 0.25 + 0.2 * ha + dust, 0.30 + 0.15 * ha + dust];
    },
    stars: [{ x: cx, y: cy, r: 14, peak: 1.5, col: [0.75, 0.85, 1.0], curveShrunk: true }]
  });
  const scanned = StarSoft.scan(star, w, h, 0, 0, { x: 0, y: 0, w, h }, bg);
  const s = StarSoft.choose(scanned, { threshold: 2.0 })[0];
  const bgEv = StarSoft.measureStarBgResidual(s, bg, w, h, 0, 0);
  s.bgEval = bgEv;
  const ev = StarSoft.evaluateStarRepair(s, { repairHalo: true, repairAll: true });
  assert.equal(ev.moatW, 0, `Asymmetric dust rift must never trigger moat fill: moatW=${ev.moatW}`);
  assert.equal(ev.posW, 0, `One-sided H-alpha nebula must never trigger pos absorb: posW=${ev.posW}`);
}

// 4. Positive circular SXT cyan-teal blotch detection & border safety
{
  const cx = 210, cy = 210;
  const { bg, w, h } = makeSyntheticField({
    bgFn: (x, y) => {
      const dist = Math.hypot(x - cx, y - cy);
      const spot = Math.exp(-0.5 * (dist / 26) ** 2);
      return [0.26 - 0.005 * spot, 0.34 + 0.032 * spot, 0.41 + 0.024 * spot];
    },
    stars: []
  });
  const sMock = { x: cx, y: cy, r: 16, repair: { rimColor: [0.5, 0.7, 1], cliffRaw: 0, colorRiskRaw: 0 } };
  sMock.bgEval = StarSoft.measureStarBgResidual(sMock, bg, w, h, 0, 0);
  const ev = StarSoft.evaluateStarRepair(sMock, { repairHalo: true, repairAll: false });
  assert.ok(ev.posW > 0.5, `Circular cyan SXT blotch must trigger posW: ${ev.posW}`);
  assert.ok(sMock.bgEval.maxPosRGB[1] > 0.015, `Must measure positive G cyan channel: ${sMock.bgEval.maxPosRGB[1]}`);

  // Border star safety (near corner (8, 8))
  const edgeStar = { x: 8, y: 8, r: 12 };
  const edgeEv = StarSoft.measureStarBgResidual(edgeStar, bg, w, h, 0, 0);
  assert.equal(edgeEv.maxNegAny, 0, 'Corner star must safely return 0 moat');
  assert.equal(edgeEv.bgUniform, 0, 'Corner star with <5 outer octants must mark bgUniform=0');
}

// 5. Full-frame star-floor analyzer: no early-tile false abort, dense starfield vs background vs lifted floor
{
  const boxes = StarSoft.floorProbeBoxes(8256, 5504);
  assert.equal(boxes.length, 9, '3x3 full-frame probe grid on 45MP');
  assert.equal(StarSoft.floorProbeBoxes(80, 60).length, 1, 'Small canvas collapses cleanly to 1 probe');

  const mkPatch = (fn, side = 128) => {
    const rgb = new Uint16Array(side * side * 3);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const [r, g, b] = fn(x, y);
      const j = (y * side + x) * 3;
      rgb[j] = Math.round(clip(r) * 65535);
      rgb[j + 1] = Math.round(clip(g) * 65535);
      rgb[j + 2] = Math.round(clip(b) * 65535);
    }
    return { rgb, w: side, h: side };
  };

  // (a) 2 bright tiles out of 9 (reproducing the exact v0.7.9 2-tile early-abort bug!) -> MUST PASS
  const twoBright = [
    mkPatch(() => [0.35, 0.35, 0.35]),
    mkPatch(() => [0.35, 0.35, 0.35]),
    ...Array.from({ length: 7 }, () => mkPatch(() => [0, 0, 0]))
  ];
  const dTwo = StarSoft.analyzeStarFloor(twoBright);
  assert.equal(dTwo.suspect, false, `2/9 bright tiles must NOT early-abort: ${JSON.stringify(dTwo)}`);

  // (b) Ultra-dense pinpoint starfield (packed bright stars on black sky, high raw pixel fraction!) -> MUST PASS
  let seed = 1337;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const densePatches = Array.from({ length: 9 }, () => {
    const pts = Array.from({ length: 320 }, () => [rand() * 128, rand() * 128, 1.5 + rand() * 1.4]);
    return mkPatch((x, y) => {
      let v = 0;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i][0], dy = y - pts[i][1];
        if (Math.abs(dx) > 7 || Math.abs(dy) > 7) continue;
        const g = Math.exp(-0.5 * (dx * dx + dy * dy) / (pts[i][2] * pts[i][2]));
        v = 1 - (1 - v) * (1 - 0.9 * g);
      }
      return [v * 0.8, v * 0.9, v];
    });
  });
  const dDense = StarSoft.analyzeStarFloor(densePatches);
  assert.ok(dDense.rawFrac > 0.60, `Dense starfield should exceed old 58% raw threshold: ${dDense.rawFrac}`);
  assert.equal(dDense.suspect, false, `Dense pure starfield must NOT false-trigger: ${JSON.stringify(dDense)}`);

  // (c) Real background mixed in (structured Milky Way sky 0.14..0.38) -> MUST FLAG as 'background'
  const bgMixed = Array.from({ length: 9 }, (_, idx) => {
    const base = 0.13 + 0.03 * idx;
    return mkPatch((x, y) => [base + 0.04 * (x / 128), base + 0.02 * (y / 128), base + 0.05]);
  });
  const dBg = StarSoft.analyzeStarFloor(bgMixed);
  assert.equal(dBg.suspect, true, 'Merged background must trigger suspect');
  assert.equal(dBg.reason, 'background', `Structured sky must diagnose as background: ${JSON.stringify(dBg)}`);

  // (d) Lifted Curves black point (uniform +0.15 floor) -> MUST FLAG as 'liftedFloor'
  const lifted = Array.from({ length: 9 }, () => mkPatch((x, y) => {
    const star = (x % 32 === 16 && y % 32 === 16) ? 0.8 : 0;
    return [0.15 + star, 0.15 + star, 0.15 + star];
  }));
  const dLift = StarSoft.analyzeStarFloor(lifted);
  assert.equal(dLift.suspect, true, 'Lifted black point must trigger suspect');
  assert.equal(dLift.reason, 'liftedFloor', `Uniform lifted floor must diagnose as liftedFloor: ${JSON.stringify(dLift)}`);
}

// 6. Unclamped 100% pure star color preservation (no hardcoded 12% white dilution when tint=1.0)
{
  const { star, w, h } = makeSyntheticField({
    w: 260, h: 160,
    bgFn: () => [0, 0, 0],
    stars: [
      { x: 80, y: 80, r: 5.5, peak: 0.90, col: [0.20, 0.55, 1.00], curveShrunk: false },
      { x: 180, y: 80, r: 5.5, peak: 0.90, col: [1.00, 0.45, 0.15], curveShrunk: false }
    ]
  });
  const scanned = StarSoft.scan(star, w, h, 0, 0, { x: 0, y: 0, w, h });
  const blueS = scanned.find(s => Math.abs(s.x - 80) < 3);
  const warmS = scanned.find(s => Math.abs(s.x - 180) < 3);
  assert.ok(blueS && warmS, 'Both saturated color stars must be detected');
  assert.ok(Math.abs(blueS.color[0] - 0.20) < 0.025 && Math.abs(blueS.color[1] - 0.55) < 0.025 && blueS.color[2] === 1,
    `Blue star must retain pure sampled chromaticity with ZERO 12% white floor: got ${JSON.stringify(blueS.color)}`);
  assert.ok(warmS.color[0] === 1 && Math.abs(warmS.color[1] - 0.45) < 0.025 && Math.abs(warmS.color[2] - 0.15) < 0.025,
    `Warm star must retain pure sampled chromaticity with ZERO 12% white floor: got ${JSON.stringify(warmS.color)}`);

  for (const model of ['psf', 'moffat']) {
    const pureOut = StarSoft.paint([{ ...blueS, select: 1 }], { x: 0, y: 0, w, h }, { model, amount: 2.4, range: 1.3, tint: 1.0 }).rgb;
    const whiteOut = StarSoft.paint([{ ...blueS, select: 1 }], { x: 0, y: 0, w, h }, { model, amount: 2.4, range: 1.3, tint: 0.0 }).rgb;
    const pIdx = (80 * w + 92) * 3; // d=12px (~2.2r) in halo wing
    assert.ok(pureOut[pIdx + 2] > 2000, `${model} blue halo must be visible at 2.2r`);
    const rbPure = pureOut[pIdx] / pureOut[pIdx + 2];
    const rbWhite = whiteOut[pIdx] / whiteOut[pIdx + 2];
    assert.ok(Math.abs(rbPure - blueS.color[0]) < 0.015, `${model} tint=100% must add zero white (R/B=${rbPure.toFixed(3)} vs ${blueS.color[0].toFixed(3)})`);
    assert.ok(Math.abs(rbWhite - 1.0) < 0.005, `${model} tint=0% must be pure white (R/B=${rbWhite.toFixed(3)})`);
  }
}

// 7. v0.8.1: Silky C2 Gaussian-cubic auto-dab mask, recalibrated 0..1000% / 0.55..3.0x optical softening, silky HALO_CUT=9.5 outer tail, & crack-free small stars!
{
  assert.equal(StarSoft.HALO_CUT, 9.5, 'HALO_CUT must be exported as 9.5');
  // (a) Auto-dab mask C2 silky outer feather under 5x Screen stacking (no Mach-band hard edge!)
  const mBox = { x: 0, y: 0, w: 201, h: 201 };
  const dab = StarSoft.renderBoostMaskF([{ x: 100, y: 100, R: 80, weight: 0.75 }], mBox);
  assert.ok(Math.abs(dab[100 * 201 + 100] - 0.75) < 1e-6, 'center stays at exact weight');
  assert.ok(dab[100 * 201 + 164] < 0.01, `u=0.80 outer rim must feather smoothly below 1% (got ${dab[100 * 201 + 164].toFixed(4)})`);
  const stacked90 = 1 - Math.pow(1 - dab[100 * 201 + 172], 5);
  assert.ok(stacked90 < 0.005, `u=0.90 must remain <0.5% even under 5x Screen stacking (got ${(stacked90*100).toFixed(3)}%)`);

  // (b) Recalibrated 0..1000% / 0.55..3.0x optical progression + silky outer cutoff even under 4x duplication!
  const testStar = { x: 250, y: 250, r: 6.0, p: 0.94, score: 10, select: 1, reliability: 1, ext: 0, color: [0.45, 0.72, 1.0] };
  const sBox = { x: 0, y: 0, w: 500, h: 500 };
  for (const model of ['psf', 'moffat']) {
    const energies = [];
    for (const [amount, range] of [[2.4, 1.25], [5.0, 1.25], [7.5, 2.0], [10.0, 2.5], [10.0, 3.0]]) {
      const out = StarSoft.paint([testStar], sBox, { model, amount, range, tint: 1.0 }).rgb;
      let sum = 0;
      for (let i = 2; i < out.length; i += 3) sum += out[i];
      energies.push(sum);
    }
    for (let k = 1; k < energies.length; k++) {
      assert.ok(energies[k] > energies[k - 1] * 1.15, `${model} energy must grow meaningfully across recalibrated 240%->1000%/3.0x (${energies.map(e=>Math.round(e/1e5)).join(' -> ')})`);
    }
    // Check 4x-stacked outer halo at 82% of HALO_CUT on extreme 1000% / 3.0x stays silky (< 1.2%)
    const extreme = StarSoft.paint([testStar], sBox, { model, amount: 10.0, range: 3.0, tint: 1.0 }).rgb;
    const dxEdge = Math.round(0.82 * StarSoft.HALO_CUT * 3.0 * testStar.r);
    const valEdge = extreme[(250 * 500 + 250 + dxEdge) * 3 + 2] / 65535;
    const dup4 = 1 - Math.pow(1 - valEdge, 4);
    assert.ok(dup4 < 0.012, `${model} 1000%/3.0x 4x-duplicated outer edge at 82% cut must stay silky (<1.2%, got ${(dup4*100).toFixed(2)}%)`);
  }

  // (c) Small curve-shrunk + 7-layer-boosted star has ZERO dark crack ring even at 500% 4x duplicated!
  const { bg: sBg, star: sStar, w: sw, h: sh } = makeSyntheticField({
    w: 180, h: 180,
    bgFn: () => [0.34, 0.35, 0.32],
    stars: [{ x: 90, y: 90, r: 3.6, peak: 1.45, col: [0.65, 0.80, 1.0], curveShrunk: true }]
  });
  const sCh = StarSoft.choose(StarSoft.scan(sStar, sw, sh, 0, 0, { x: 0, y: 0, w: sw, h: sh }, sBg), { threshold: 1.5 });
  assert.equal(sCh.length, 1);
  for (const model of ['psf', 'moffat']) {
    const hOut = StarSoft.paint(sCh, { x: 0, y: 0, w: sw, h: sh }, { model, amount: 5.0, range: 2.0, tint: 1.0, repairHalo: true, repairAll: false }).rgb;
    let minY = 1, maxDip = 0;
    for (let dx = 0; dx <= 24; dx++) {
      const j = (90 * sw + 90 + dx) * 3;
      const rgb = [0, 1, 2].map(c => {
        let v = 1 - (1 - sBg[j + c] / 65535) * (1 - sStar[j + c] / 65535);
        const hv = hOut[j + c] / 65535;
        for (let k = 0; k < 4; k++) v = 1 - (1 - v) * (1 - hv);
        return v;
      });
      const y = 0.24 * rgb[0] + 0.52 * rgb[1] + 0.24 * rgb[2];
      if (y < minY) minY = y;
      else if (y - minY > maxDip) maxDip = y - minY;
    }
    assert.ok(maxDip < 0.004, `${model} small shrunk+boosted star must have ZERO crack ring even under 4x dup (got dip=${maxDip.toFixed(4)})`);
  }

  // (d) Connected-core centroid precision: immune to nearby bright companion stars & asymmetric outer coma!
  {
    const cw = 256, ch = 256;
    const mk = fn => {
      const b = new Uint16Array(cw * ch * 3);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const v = Math.round(clip(fn(x, y)) * 65535), j = (y * cw + x) * 3;
        b[j] = b[j + 1] = b[j + 2] = v;
      }
      return b;
    };
    const compField = mk((x, y) => {
      const main = Math.min(0.95, 2.6 * Math.pow(1 + (Math.hypot(x - 128.3, y - 128.4) / 7.2) ** 2, -2.0));
      const c1 = 0.92 * Math.exp(-0.5 * (Math.hypot(x - 128, y - 108) / 2.2) ** 2);
      const c2 = 0.78 * Math.exp(-0.5 * (Math.hypot(x - 143, y - 135) / 2.0) ** 2);
      const coma = 0.25 * Math.exp(-0.5 * (((x - 128) / 14) ** 2 + ((y - 116) / 16) ** 2));
      return Math.max(main, c1, c2) + coma * (1 - main);
    });
    const found = StarSoft.choose(StarSoft.scan(compField, cw, ch, 0, 0, { x: 40, y: 40, w: 176, h: 176 }), 1.5);
    const mainS = found.sort((a, b) => Math.hypot(a.x - 128.3, a.y - 128.4) - Math.hypot(b.x - 128.3, b.y - 128.4))[0];
    const err = Math.hypot(mainS.x - 128.3, mainS.y - 128.4);
    assert.ok(err < 0.25, `Bright star with close companions & coma must stay accurately centered (<0.25px, got ${err.toFixed(3)}px)`);

    const smallComp = mk((x, y) => Math.min(1,
      0.90 * Math.exp(-0.5 * (Math.hypot(x - 128.25, y - 128.35) / 2.7) ** 2) +
      0.75 * Math.exp(-0.5 * (Math.hypot(x - 128, y - 119.8) / 1.8) ** 2)
    ));
    const sf = StarSoft.choose(StarSoft.scan(smallComp, cw, ch, 0, 0, { x: 40, y: 40, w: 176, h: 176 }), 1.5);
    const sMain = sf.sort((a, b) => Math.hypot(a.x - 128.25, a.y - 128.35) - Math.hypot(b.x - 128.25, b.y - 128.35))[0];
    const sErr = Math.hypot(sMain.x - 128.25, sMain.y - 128.35);
    assert.ok(sErr < 0.15, `Small star with neighbor 8.5px away must stay centered (<0.15px, got ${sErr.toFixed(3)}px)`);
  }

  // (e) Classic Soft vs PSF clear optical separation across ALL strengths (240%..1000%) on both smooth & shrunk stars!
  {
    const sepBox = { x: 0, y: 0, w: 241, h: 241 };
    const sepStars = [
      { name: 'smooth', s: { x: 120, y: 120, r: 8, p: 0.98, pEff: 1.0, score: 14, select: 1, reliability: 0.95, ext: 0.01, screenGain: 1.35, color: [0.5, 0.75, 1], wingSamples: [0.06, 0.015, 0.004], repair: { rimColor: [0.5, 0.75, 1], cliffRaw: 0, colorRiskRaw: 0 } } },
      { name: 'shrunk', s: { x: 120, y: 120, r: 8, p: 0.98, pEff: 1.0, score: 14, select: 1, reliability: 0.95, ext: 0.01, screenGain: 1.35, color: [0.5, 0.75, 1], wingSamples: [0.06, 0.015, 0.004], repair: { rimColor: [0.55, 0.8, 1], cliffRaw: 0.65, colorRiskRaw: 0.25 } } }
    ];
    for (const { name, s } of sepStars) {
      for (const [amount, range] of [[2.4, 1.25], [2.9, 1.45], [3.4, 1.5], [5.0, 1.8], [10.0, 2.5]]) {
        const outC = StarSoft.paint([s], sepBox, { model: 'moffat', amount, range, far: 0.28, tint: 0.85, repairHalo: true }).rgb;
        const outP = StarSoft.paint([s], sepBox, { model: 'psf', amount, range, far: 0.28, tint: 0.85, repairHalo: true, lockCore: true, adaptive: true }).rgb;
        let eC = 0, eP = 0;
        for (let k = 0; k < outC.length; k++) { eC += outC[k]; eP += outP[k]; }
        const ratio = eP / eC;
        assert.ok(ratio < 0.72 && ratio > 0.35, `${name} ${Math.round(amount * 100)}%: PSF must stay clearly tighter than Classic Soft without collapsing (P/C=${ratio.toFixed(2)})`);
        const atR = (o, m) => o[(120 * 241 + 120 + Math.round(m * 8)) * 3 + 2] / 65535;
        assert.ok(atR(outP, 3) < 0.78 * atR(outC, 3), `${name} ${Math.round(amount * 100)}%: PSF 3r outer wing (${atR(outP, 3).toFixed(3)}) must stay tighter than Classic (${atR(outC, 3).toFixed(3)})`);
      }
    }
  }
}

console.log('repair OK (super-bright + small-star auto crack seal, connected-core centroid, 8-octant moat/pos, nebula immunity, blend modes, border safety, star-floor diagnostics, pure 100% tint, silky C2 auto-dab, Classic-vs-PSF separation & 1000%/3.0x recalibrated halos)');
