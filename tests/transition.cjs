'use strict';
const assert=require('node:assert/strict'),E=require('../plugin/engine');
const box={x:0,y:0,w:161,h:161};
const star={x:80,y:80,r:8,p:.92,color:[1,.75,.56],score:4,ext:0,reliability:1,sel:1};
const cfg={threshold:4,followMask:true,transition:.5,bgBoost:0};
assert.equal(E.followThreshold({...cfg,transition:0}),4);
assert.equal(E.followThreshold({...cfg,followMask:false}),4);
assert.equal(E.followThreshold({...cfg,transition:1}),1.5);
assert.ok(Math.abs(E.followThreshold(cfg)-2.4473)<.001);
const strong={...star,score:13};
assert.deepEqual(E.choose([strong],cfg),E.choose([strong],4));
assert.equal(E.choose([star],4).length,0);
assert.equal(E.choose([star],cfg).length,1);
assert.equal(E.choose([{...star,score:1}],{...cfg,transition:1}).length,0);
for(const model of ['moffat','psf']){
 let last=0;
 for(let i=0;i<=20;i++){
   const opt={...cfg,transition:i/20,model,amount:2.4,range:1.25};
   const a=E.choose([star],opt);
   const full=E.paint(a,box,opt).rgb;
   const energy=full.reduce((u,v)=>u+v,0);
   assert.ok(energy>=last,model+' nonmonotone transition at '+i);
   last=energy;
   assert.equal(full[3*(80*161+80)],0);
   if(i===10){
     for(const x of [0,81]){
       const w=x?80:81;
       const t=E.paint(a,{...box,x,w},opt).rgb;
       for(let y=0;y<161;y++)assert.deepEqual(t.slice(3*y*w,3*(y+1)*w),full.slice(3*(y*161+x),3*(y*161+x+w)));
     }
   }
 }
 assert.ok(last>0);
}
// A steep warm star in linear dodge. Check the final radial luminance, not the halo alone.
const base=[255,255,253,251,243,226,209,191,173,150,122,99,92,81];
const rgb=E.paint([{...star,r:7.3,select:1,screenGain:1.2}],box,{model:'moffat',blendMode:'linearDodge',amount:4.5,range:1.85,far:.35,tint:.95}).rgb;
const row=base.map((v,i)=>Math.min(255,v+[.24,.52,.24].reduce((u,w,c)=>u+w*rgb[(80*161+80+i)*3+c]/257,0)));
const bump=Math.max(...row.map((v,i)=>v-Math.min(...row.slice(0,i+1))));
assert.ok(bump<5,'warm shoulder rebound '+bump);
// A low-weight star must not erase a nearby star's halo.
for(const model of ['moffat','psf']){
 const main={...star,select:1}, at=(80*161+96)*3;
 const level=select=>E.paint(select?[main,{...star,x:96,r:4,select}]:[main],box,{model,amount:2.4,range:1.25}).rgb[at];
 const ref=level(0);
 assert.ok(ref>0 && level(.001)>.99*ref && level(.1)>.88*ref);
}
for(const x of [62,63.5,79.5])assert.equal(E.choose([{...strong,r:36,x},{...strong,r:36,x:x+65}],4).length,1);
// 0.7.3: Flat-top saturated giant stars stay centered (<0.25px), single-peaked with shoulder knots,
// tile-split invariant, and never falsely merge close binary stars or real nearby companions.
{
 const W=256,H=256;
 const makeField=(fn)=>{
   const buf=new Uint16Array(W*H*3);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){
     const u=Math.round(Math.max(0,Math.min(1,fn(x,y)))*65535),j=3*(y*W+x);
     buf[j]=buf[j+1]=buf[j+2]=u;
   }
   return buf;
 };
 // 1) Saturated giant star (r~25 & r~31) centered accurately with zero bottom-right plateau drift
 for(const [amp,sig] of [[3.8,14],[6.5,15],[11.0,16]]){
   const buf=makeField((x,y)=>Math.min(.96,amp*Math.pow(1+(Math.hypot(x-128,y-128)/sig)**2,-1.8)));
   const ch=E.choose(E.scan(buf,W,H,0,0,{x:40,y:40,w:176,h:176}),1.5);
   assert.equal(ch.length,1,'saturated giant star must produce 1 star');
   assert.ok(Math.hypot(ch[0].x-128,ch[0].y-128)<.25,'plateau centroid error too large: '+Math.hypot(ch[0].x-128,ch[0].y-128));
   assert.ok(ch[0].ecc<.05,'circular giant star must stay circular, got ecc='+ch[0].ecc);
 }
 // 2) Saturated giant star + asymmetric wing speckle (32px off-center) must NOT split into peanut double-peak
 {
   const buf=makeField((x,y)=>Math.min(.96,6.5*Math.pow(1+(Math.hypot(x-128,y-128)/15)**2,-1.8)+.35*Math.exp(-.5*(Math.hypot(x-106,y-104)/2.2)**2)));
   const ch=E.choose(E.scan(buf,W,H,0,0,{x:40,y:40,w:176,h:176}),1.5);
   assert.equal(ch.length,1,'giant star with wing knot must not split into two peaks');
   assert.ok(Math.hypot(ch[0].x-128,ch[0].y-128)<.5);
 }
 // 3) Close equal & unequal binaries + giant star with real nearby companion must stay separate
 {
   const eq=makeField((x,y)=>Math.min(.96,.9*Math.pow(1+(Math.hypot(x-118,y-128)/5.5)**2,-1.8)+.88*Math.pow(1+(Math.hypot(x-138,y-128)/5.5)**2,-1.8)));
   assert.equal(E.choose(E.scan(eq,W,H,0,0,{x:40,y:40,w:176,h:176}),1.5).length,2,'close equal binary preserved');
   const uneq=makeField((x,y)=>Math.min(.96,.95*Math.pow(1+(Math.hypot(x-116,y-128)/7.5)**2,-1.8)+.65*Math.pow(1+(Math.hypot(x-140,y-128)/4.0)**2,-1.8)));
   assert.equal(E.choose(E.scan(uneq,W,H,0,0,{x:40,y:40,w:176,h:176}),1.5).length,2,'close unequal binary preserved');
   const gComp=makeField((x,y)=>Math.min(.96,5.5*Math.pow(1+(Math.hypot(x-128,y-128)/14)**2,-1.8)+.92*Math.pow(1+(Math.hypot(x-176,y-128)/3.2)**2,-1.8)));
   assert.equal(E.choose(E.scan(gComp,W,H,0,0,{x:40,y:40,w:176,h:176}),1.5).length,2,'giant star + real nearby companion preserved');
 }
 // 4) Tile-boundary invariance for a giant flat-top star crossing x=128
 for(const cx of [118,124,128,132,140]){
   const buf=makeField((x,y)=>Math.min(.96,6.5*Math.pow(1+(Math.hypot(x-cx,y-128)/15)**2,-1.8)));
   const full=E.choose(E.scan(buf,W,H,0,0,{x:0,y:0,w:W,h:H}),1.5);
   const tiled=E.choose([...E.scan(buf,W,H,0,0,{x:0,y:0,w:128,h:H}),...E.scan(buf,W,H,0,0,{x:128,y:0,w:128,h:H})],1.5);
   assert.equal(tiled.length,1);
   assert.ok(Math.hypot(tiled[0].x-full[0].x,tiled[0].y-full[0].y)<1e-6);
 }
 // 5) Huge flat saturated non-star cloud (>75px wide) must cleanly hit BFS cap and be rejected
 {
   const blob=makeField((x,y)=>Math.hypot(x-128,y-128)<48?.95:0);
   assert.equal(E.scan(blob,W,H,0,0,{x:40,y:40,w:176,h:176}).length,0,'huge saturated blob rejected');
 }
 // 6) Wide-angle slightly elliptical corner small stars (r~2.4..4.5, ax=1.45) must NEVER be dropped
 for(const r0 of [2.4,3.5,4.5]){
   const ell=makeField((x,y)=>.85*Math.exp(-.5*(((x-128)/1.45)**2+((y-128)*1.45)**2)/(r0*r0*.72)));
   assert.equal(E.scan(ell,W,H,0,0,{x:40,y:40,w:176,h:176}).length,1,'elliptical small star preserved at r0='+r0);
 }
}
console.log('PASS 0.7.3 transition gate, protected primary, continuity, seams, warm shoulder, giant-star plateau centering');
