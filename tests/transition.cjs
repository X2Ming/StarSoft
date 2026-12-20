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
console.log('PASS 0.7.2 transition gate, protected primary, continuity, seams, warm shoulder');
