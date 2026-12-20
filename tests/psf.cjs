'use strict';
const assert=require('node:assert/strict');
const E=require('../plugin/engine.js');
const star={x:75,y:70,r:8,p:.92,color:[.55,.8,1],select:1,reliability:1,ext:0};
const B={x:0,y:0,w:150,h:140},opt={model:'psf',range:1.25,amount:2.4,tint:1};
const draw=(o={},s=[star],box=B)=>E.paint(s,box,{...opt,...o}).rgb;
const at=(a,x,y=70,c=2)=>a[(y*150+x)*3+c];
const energy=a=>a.reduce((u,v)=>u+v,0);
const v=draw();
assert.ok(energy(v)>0);
assert.equal(energy(draw({amount:0})),0);
assert.ok(energy(draw({range:2}))>energy(v));
assert.ok(energy(draw({amount:5}))>energy(v));
assert.ok(energy(draw({amount:1}))<energy(v));
assert.ok(Math.abs(at(v,91,70,0)/at(v,91)-.55)<.002);
assert.equal(at(draw({tint:0}),91,70,0),at(v,91));
// Inner core peak (<=0.55r) stays strictly untouched; shoulder at 1.0r bridges smoothly (no black gap) while staying tighter than lockCore=false
for(let k=-4;k<=4;k++)assert.equal(at(v,75+k),0,'inner core peak must stay untouched');
assert.ok(at(v,83)>0,'shoulder at 1.0r must bridge smoothly without carving a black gap');
assert.ok(at(v,83)<.72*at(draw({lockCore:false}),83),'lockCore=true must keep shoulder significantly tighter than lockCore=false');
const profile=b=>[1.5,2,2.7].map(t=>Math.pow(1+Math.expm1(Math.LN2/b)*t*t,-b));
const broad={...star,wingSamples:profile(1.45)};
assert.equal(E.fitWing(broad),1.45);
assert.ok(energy(draw({},[broad]))<.4*energy(v));
const fixed=draw({adaptive:false});
assert.ok(draw({adaptive:false},[broad]).every((v,i)=>v===fixed[i]));
assert.deepEqual(E.paint([star],B,{}).rgb,E.paint([star],B,{model:'moffat'}).rgb);
const pair=[star,{...broad,x:94.3,y:69.9}];
const full=draw({amount:5,range:2},pair);
for(let k=-4;k<=4;k++)assert.equal(at(full,75+k),0,'bright star inner core protected against neighbor spill');
for(const [x,w] of [[0,84],[84,66]]){
 const half=draw({amount:5,range:2},pair,{...B,x,w});
 for(let j=0;j<B.h;j++)assert.deepEqual(half.subarray(3*j*w,3*(j+1)*w),full.subarray(3*(150*j+x),3*(150*j+x+w)));
}
// Anti-ring & anti-gap invariants at extreme 500% / 2.00x:
// 1) No black moat: composited steep post-shrink star + PSF halo must decrease monotonically under BOTH Screen and Linear Dodge
const hi=draw({amount:5,range:2});
const steepStar=t=>t<=.4?star.p:star.p*Math.min(1,Math.pow(Math.pow(1+Math.expm1(Math.LN2/24)*t*t,-24)/.89,1.35));
let minScr=1,minLin=1,maxDipScr=0,maxDipLin=0;
for(let dx=0;dx<=48;dx++){
 const S=steepStar(dx/star.r),H=at(hi,75+dx)/65535;
 const scr=1-(1-S)*(1-H),lin=Math.min(1,S+H);
 if(scr<minScr)minScr=scr; else if(scr-minScr>maxDipScr)maxDipScr=scr-minScr;
 if(lin<minLin)minLin=lin; else if(lin-minLin>maxDipLin)maxDipLin=lin-minLin;
}
assert.ok(maxDipScr<.002,`PSF Screen must have zero black gap (got dip ${maxDipScr.toFixed(4)})`);
assert.ok(maxDipLin<.002,`PSF Linear Dodge must have zero black gap (got dip ${maxDipLin.toFixed(4)})`);
// 2) No flat white plateau: outward halo from 1.5r -> 2.0r -> 2.5r -> 3.0r must decay strictly and smoothly
const h15=at(hi,75+12),h20=at(hi,75+16),h25=at(hi,75+20),h30=at(hi,75+24);
assert.ok(h20<.94*h15&&h25<.94*h20&&h30<.94*h25,`PSF 500% must decay monotonically without a flat white plateau (${h15},${h20},${h25},${h30})`);
// Faint neighbor inside bright star halo must NOT punch a black hole, while bright neighbor still protects inner core
const tiny={...star,x:96,y:70,r:3.5,p:.5,select:.05};
const noHole=draw({amount:3,range:1.5},[star,tiny]);
assert.ok(at(noHole,96)/65535>0.04,'faint neighbor inside bright halo should not carve a black hole');
// Extended nebula knot (ext=0.25) with adaptive=false must still be strongly attenuated
const knot={...star,ext:.25};
assert.ok(energy(draw({adaptive:false},[knot]))<.35*energy(draw({adaptive:false},[star])),'adaptive=false must still attenuate extended knots');
console.log('PASS PSF 0.7.1 · smooth shoulder, no black gap, no white plateau, tint, adaptive attenuation, ext guard, no faint neighbor black hole, seams');
