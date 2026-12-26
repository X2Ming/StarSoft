// SPDX-License-Identifier: LicenseRef-MITNC-1.0
'use strict';
const assert=require('node:assert/strict'),E=require('../plugin/engine');
const field=(n,dx=0)=>Array.from({length:12*n},(_,i)=>({x:dx+Math.floor(i/n)*192+10,y:8+i%n*3,trust:.9}));
const dense=E.naturalCurves(field(50)),sparse=E.naturalCurves(field(5));
assert.ok(dense.mix>sparse.mix&&dense.mix===.75);
assert.deepEqual(dense,E.naturalCurves(field(50,192*20)));
for(const plan of [dense,sparse,E.naturalCurves(field(50),1),E.naturalCurves([],1)]){
 for(const k of ['inner','outer']){
  const points=plan[k];
  assert.deepEqual(points[0],[0,0]);assert.deepEqual(points.at(-1),[255,255]);
  assert.ok(points.every(([x,y],i)=>y<=x&&(!i||points[i-1][1]<=y)));
 }
}
assert.ok(E.naturalCurves(field(50),0).outer.every(([x,y])=>x===y));
const s={x:10,y:14,r:2.5,p:.7,score:1.2,sel:1,reference:{power:55,trust:1,balance:0}};
const o={threshold:1.9,natural:true};
assert.equal(E.choose([s],o).length,1);
assert.equal(E.choose([s],{...o,natural:false}).length,0);
assert.equal(E.choose([s],{...o,followMask:true}).length,0);
for(const mod of [{sel:0},{ha:.99},{reference:null},{reference:{power:55,trust:.15}}])
 assert.equal(E.choose([{...s,...mod}],o).length,0);
const many=Array.from({length:240},(_,i)=>({...s,x:10+i*24,reference:{...s.reference,power:29+i}}));
const chosen=E.choose(many,o);
assert.equal(chosen.length,240);
chosen.sort((a,b)=>a.reference.power-b.reference.power);
assert.ok(chosen[0].select<chosen[20].select&&chosen[20].select<chosen.at(-1).select);
console.log('PASS natural curves and continuous reference selection');
// Same distribution, different raster size. No quotas or position changes.
const scaled=k=>E.naturalCurves(field(27).map(s=>({...s,x:s.x*k,y:s.y*k})),.75,8256*k,5504*k);
assert.deepEqual(scaled(.5),scaled(1));
assert.deepEqual(scaled(2),scaled(1));
// Handle lost flux on resampled images, but leave crops with native radii alone.
const anchors=Array.from({length:60},(_,i)=>({x:20+20*i,y:100,power:80,r:4.48,trust:1,score:3,zone:.4,pt:.8}));
const halfSize=rs=>E.prepareField(rs,4128,2752,.65,'rich',true);
const reduced=anchors.map(s=>({...s,x:s.x/2,y:s.y/2,r:s.r/2,power:s.power/4}));
assert.ok(halfSize(reduced).every(s=>s.power===80));
assert.ok(halfSize(anchors).every(s=>s.power===80));
assert.ok(reduced.every(s=>s.power===20));
const scene=[];
for(let x=20;x<1000;x+=26)for(let y=20;y<900;y+=28)
 scene.push({...anchors[0],x,y,power:8,r:2});
for(let x=1500;x<2500;x+=100)for(let y=20;y<900;y+=100)
 scene.push({...anchors[0],x,y,power:8,r:2});
const spatial=E.prepareField(scene,8256,5504,.65,'rich',true);
const meanKeep=arr=>arr.reduce((s,p)=>s+p.keep,0)/arr.length;
assert.equal(spatial.length,scene.length);
assert.ok(meanKeep(spatial.filter(s=>s.x>1200))>meanKeep(spatial.filter(s=>s.x<1000)));
const baseline=E.prepareField(scene,8256,5504,.65,'rich');
assert.ok(spatial.every((s,i)=>Math.abs(s.keep-baseline[i].keep)<=.100001));
const catalog=Array.from({length:5000},(_,i)=>({x:10*i,y:60,power:70,trust:1,r:3,quality:.7,balance:0}));
const rows=E.referenceRows(catalog);
assert.equal(rows.length,5000);
assert.ok(E.buildCatalogXml('',{fields:[{rows}]}));
assert.equal(E.matchReferences(catalog,rows),5000);
const mini={...s,r:1.48,score:4};
assert.equal(E.choose([mini],o).length,1);
assert.equal(E.choose([mini],{...o,followMask:true}).length,0);
assert.equal(E.choose([{...mini,reference:null}],o).length,0);
assert.equal(E.choose([mini],1.5).length,0);
const sample={stars:field(50),w:2,h:1,width:8256,height:5504,rgb:new Uint16Array(6).fill(96*257),
 protection:[0,65535],zone:[0,0]};
assert.deepEqual([...E.shrinkPreview(sample,0)],Array(12).fill(96));
assert.deepEqual([...E.shrinkPreview(sample,.75)],[...Array(9).fill(96),32,32,32]);
const js=require('node:fs').readFileSync(require.resolve('../plugin/main.js'),'utf8');
const vm=require('node:vm');
async function repairOrder(){
 const src={w:24300,h:300},opt={model:'filter',range:1.05,amount:2.4,repairHalo:true};
 const box={x:24090,y:90,w:120,h:120};
 let reads=0;
 const api={StarSoft:E,withHiddenStars:async(_,fn)=>fn(),pixels:async(_,b)=>{
   reads++;
   const rgb=new Uint16Array(3*b.w*b.h).fill(16384);
   if(b.x+b.w>24000)for(let i=0;i<b.w*b.h;i++){
     const r=Math.hypot(b.x+i%b.w-24150,b.y+Math.floor(i/b.w)-150)/12;
     rgb.fill(Math.round(65535*(.25-.04*Math.exp(-((r-2)**2)))),3*i,3*i+3);
   }
   return rgb;
 }};
 vm.runInNewContext(js.slice(js.indexOf('function starEvalKey('),js.indexOf('async function addClippedCurves(')),api);
 const evaluate=api.ensureStarBgEvaluated;
 async function run(preview){
   const stars=Array.from({length:81},(_,i)=>({x:150+300*i,y:150,r:i===80?12:13,repair:{},color:[.8,.9,1],p:1,flux:100,select:1,reliability:1}));
   const cache=new Map();
   if(preview){
     await evaluate(src,stars.slice(-1),opt,cache,null,null,box);
     assert.ok(E.evaluateStarRepair(stars[80],opt).active);
     await evaluate(src,stars,opt,cache,null,null,box);
     assert.equal(stars[80].bgEval,undefined);
     await evaluate(src,stars,opt,cache,null,null,{...box,x:90});
     assert.ok(stars[0].bgEval);
   }
   await evaluate(src,stars,opt,null);
   assert.equal(stars.filter(s=>s.bgEval).length,80);
   return E.paint(stars,box,opt).rgb;
 }
 const before=await run(false),after=await run(true);
 assert.equal(reads,161);
 assert.deepEqual(before,after);
 console.log('PASS shared repair budget and identical output after viewport / candidate changes');
}
repairOrder().catch(e=>{console.error(e);process.exitCode=1});
