// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
'use strict';
const assert=require('node:assert/strict'),E=require('../plugin/engine.js');
const ref=(x,y,power=5)=>({x,y,r:3,score:2,pt:.61,zone:.4,power,trust:1,quality:.94,color:[.4,.7,1]});
function field(balance){
 const a=[];
 for(let y=15;y<760;y+=34)for(let x=14;x<430;x+=34)a.push(ref(x,y));
 for(let y=24;y<760;y+=120)for(let x=650;x<1150;x+=120)a.push(ref(x,y));
 a.push(ref(231,121,245),ref(835,120,245));
 return E.prepareField(a,1152,768,balance);
}
const balanced=field(.8),flat=field(0);
for(const mode of ['clean','rich']){
 const create=b=>E.prepareField([ref(18,15,5),ref(70,30,45),ref(124,60,145)],160,90,b,mode);
 const fixed=create(0);
 assert.deepEqual(create(1),fixed);
 assert.equal(fixed.find(a=>a.power===145).keep,.925);
 assert.ok(fixed.find(a=>a.power===45).keep>0);
 assert.equal(fixed.find(a=>a.power===5).keep>0,mode==='rich');
}
assert.equal(balanced.length,flat.length);
function mean(list){return list.reduce((s,a)=>s+a.keep,0)/list.length}
const faint=(list,left)=>list.filter(s=>s.power===5&&(left?s.x<400:s.x>720));
assert.ok(mean(faint(balanced,false))>mean(faint(balanced,true))+.15);
assert.ok(Math.abs(mean(faint(flat,false))-mean(faint(flat,true)))<1e-8);
for(const s of balanced.filter(s=>s.power>200))assert.equal(s.keep,.925);
for(const s of balanced)assert.ok(s.keep>=0&&s.keep<=1);
assert.equal(E.prepareField([],250,250,.65).length,0);
assert.equal(E.prepareField([ref(4,4),ref(5,5)],15,15,1).length,1);
const all={x:0,y:0,w:1152,h:768};
for(const depth of [8,16]){
 const v=E.protectionTile(balanced,all,depth),white=depth===8?255:65535;
 assert.equal(v[0],white);
 for(const t of E.tiles(all.w,all.h,137)){
   const part=E.protectionTile(balanced,t,depth);
   for(let j=0;j<t.h;j++)assert.deepEqual(part.subarray(j*t.w,(j+1)*t.w),v.subarray((j+t.y)*all.w+t.x,(j+t.y)*all.w+t.x+t.w));
 }
 const k=231+121*all.w;
 assert.ok(v[k]<.1*white);
 for(let i=1;i<=7;i++)assert.ok(v[k+i]>=v[k+i-1]);
}
const w=280,h=220,box={x:0,y:0,w,h},raw=new Uint16Array(w*h*3);
const f=E.createBgField(w,h),bg=raw.slice().fill(11000);
E.accumulateBgField(f,bg,null,0,0,w,h,box);E.finalizeBgField(f);
const mask=E.buildMaskGrid(f,{});
function star(x,y,col){
 for(let j=-25;j<=25;j++)for(let i=-25;i<=25;i++)for(let c=0;c<3;c++){
   const a=Math.exp(-.5*(i*i+j*j)/30);
   raw[((j+y)*w+i+x)*3+c]=Math.min(65535,Math.round(65535*a*col[c]));
 }
}
star(75,90,[.56,.74,1]);star(198,102,[1,.72,.5]);star(143,175,[.82,.82,.82]);
const orig=raw.map((v,i)=>Math.min(65535,v+bg[i]));
const rows=E.referenceRows(E.prepareField(E.measureReferences(E.differenceTile(orig,bg),box,box,f,mask,orig,bg),w,h,.65));
assert.equal(rows.length,3);
const source=E.scan(raw,w,h,0,0,box,null,null,f);
assert.equal(E.matchReferences(source,rows),3);
const blue=source.find(s=>s.x<100),red=source.find(s=>s.x>170);
assert.ok(blue.reference.color[2]>blue.reference.color[0]&&red.reference.color[0]>red.reference.color[2]);
assert.ok(blue.reference.quality>.5);
assert.equal(E.matchReferences([{x:125,y:70,r:4}],rows),0);
assert.equal(E.matchReferences([{}],[[1,2,3]]),0);
const copies=[{x:75,y:90,r:4},{x:76,y:91,r:4}];
assert.equal(E.matchReferences(copies,rows),1);assert.equal(copies[1].reference,undefined);
for(const model of ['moffat','psf','filter']){
 const opt={model,threshold:1.5,amount:3,range:1,tint:1,repairHalo:true,repairAll:true};
 const chosen=E.choose(source,opt);
 const s=chosen.find(c=>c.x<100);
 assert.ok(s&&s.reference);
 s.color=[.92,.94,1];s.repair=null;
 const paint=(s,starSat)=>E.paint([s],box,{...opt,starSat}).rgb;
 const sat=a=>{
   const i=(90*w+83)*3;return 1-a[i]/a[i+2];
 };
 assert.deepEqual(paint(s,0),paint(s,undefined));
 assert.ok(sat(paint(s,1))>sat(paint(s,0))&&sat(paint(s,2))>sat(paint(s,1)));
 const untrusted={...s,reference:{...s.reference,quality:.2}};
 assert.deepEqual(paint(untrusted,0),paint(untrusted,2));
 const white={...s,reference:{...s.reference,color:[1,1,1]}};
 assert.deepEqual(paint(white,0),paint(white,2));
 assert.deepEqual(s.color,[.92,.94,1]);
}
// Optical Diffusion Filter ('filter' / LEE-style) dedicated assertions:
// core swelling (default coreSwell=1) vs tight core (coreSwell=0), magnitude hierarchy, resolution-invariant log-energy scaling, 0/65535 tile seam, amount=0 zero glow.
{
 const fStars=[
   {x:100,y:100,r:10,p:1,score:18,flux:800,select:1,reliability:1,bg:.15,ha:0,color:[.45,.72,1]},
   {x:220,y:100,r:6,p:.85,score:8,flux:200,select:1,reliability:1,bg:.15,ha:0,color:[1,.80,.55]},
   {x:320,y:100,r:3.5,p:.65,score:3,flux:32,select:.8,reliability:1,bg:.15,ha:0,color:[1,.75,.50]},
   {x:400,y:100,r:2.5,p:.55,score:2,flux:14,select:.7,reliability:1,bg:.15,ha:0,color:[.75,.85,1]}
 ];
 const fBox={x:0,y:0,w:480,h:200};
 const fZero=E.paint(fStars,fBox,{model:'filter',amount:0,range:1.2,tint:.90});
 assert.equal(fZero.touched,false);
 const frameScale=factor=>E.filterScale(fStars.map(s=>factor*s.flux/(1-s.bg)));
 const base={model:'filter',amount:3.4,range:1.15,coreSwell:1.1,tint:.90,filterScale:frameScale(1)};
 const fSwell=E.paint(fStars,fBox,base).rgb;
 const fTight=E.paint(fStars,fBox,{...base,coreSwell:0}).rgb;
 // No renormalization at 3 -> 4 or when a distant star's mask changes.
 const mid={x:210,y:90,w:21,h:21};
 const refs=fStars.map(s=>[s.x,s.y,s.r,s.flux*4,1,1,0,...s.color]);
 const field={};
 const matched=fStars.map(s=>({...s}));
 assert.equal(E.matchReferences(matched,refs,field),4);
 assert.deepEqual(field.filterScale,E.filterScale(refs.map(a=>a[3])));
 for(const [sample,scale] of [[fStars,undefined],[matched,field.filterScale]]){
   const render=list=>E.paint(list,mid,{...base,filterScale:scale}).rgb;
   const before=render(sample.slice(0,3));
   assert.ok(before.some(Boolean));
   for(const select of [.01,1])assert.deepEqual(render([...sample.slice(0,3),{...sample[3],select}]),before);
 }
 // With a PS selection, the exact center sample beats a coarse grid cell.
 const selectionStars=[{...fStars[0],sel:0},{...fStars[1],sel:1}];
 const grid=E.createBgField(480,200,8);
 grid.sel=new Float32Array(grid.gw*grid.gh).fill(.5);
 E.attachBgField(selectionStars,grid);
 for(const natural of [true,false]){
   assert.deepEqual(E.choose(selectionStars,{natural,threshold:1.5}).map(s=>s.x),[220]);
   const feathered=E.choose([{...selectionStars[1],sel:.25}],{natural,threshold:1.5});
   assert.equal(feathered[0].select,.25);
   assert.equal(E.prepareBoost(feathered,{strength:1})[0].weight,.25);
 }
 const profile=(amount,coreSwell)=>E.paint([fStars[0]],{x:100,y:100,w:12,h:1},
   {...base,amount,coreSwell}).rgb;
 assert.ok(Math.max(...profile(.01,1))<65535*.012);
 for(const vary of [i=>profile(i/100,1),i=>profile(2.4,i/100)]){
   let last=vary(0);
   for(let i=1;i<=145;i++){
     const next=vary(i);
     for(let j=0;j<next.length;j++){
       assert.ok(Math.abs(next[j]-last[j])<.04*65535,'abrupt filter transition at '+i+'%, sample '+j);
     }
     last=next;
   }
 }
 // Active coreSwell=1.1 swells primary core smoothly (>0.65 at center); coreSwell=0 keeps center strictly 0!
 assert.ok(fSwell[(100*480+100)*3+2]>40000,'filter coreSwell>0 deliberately creates plump pearly primary core');
 assert.equal(fTight[(100*480+100)*3+2],0,'filter coreSwell=0 keeps star center strictly zero');
 // Small star core stays restrained compared to primary star core swelling
 assert.ok(fSwell[(100*480+100)*3+2]>fSwell[(100*480+400)*3+2]*2,'primary star swells far more than faint star');
 // Magnitude hierarchy: primary star halo energy >> faint star halo energy
 const haloSum=(rgb,cx,cy,r0,r1)=>{let s=0;for(let y=cy-r1;y<=cy+r1;y++)for(let x=cx-r1;x<=cx+r1;x++){const d=Math.hypot(x-cx,y-cy);if(d>=r0&&d<=r1)s+=rgb[(y*480+x)*3+2]/65535;}return s;};
 const eBig=haloSum(fSwell,100,100,11,50),eSmall=haloSum(fSwell,400,100,3,25);
 assert.ok(eBig>eSmall*15,`filter model must preserve strong magnitude hierarchy (${(eBig/Math.max(1e-3,eSmall)).toFixed(1)}x)`);
 // Resolution invariance: multiplying ALL fluxes by 4x (e.g. 45MP -> 180MP) produces identical output!
 const f4x=E.paint(fStars.map(s=>({...s,flux:s.flux*4})),fBox,{...base,filterScale:frameScale(4)}).rgb;
 assert.deepEqual(fSwell,f4x,'filter model must be 100% invariant to global camera/resolution flux scaling');
 // Tile seam exactness across x=128 split (0 / 65535 error)
 const leftT=E.paint(fStars,{x:0,y:0,w:128,h:200},base).rgb;
 const rightT=E.paint(fStars,{x:128,y:0,w:352,h:200},base).rgb;
 for(let y=0;y<200;y++){
   assert.deepEqual(leftT.subarray(y*128*3,(y+1)*128*3),fSwell.subarray(y*480*3,(y*480+128)*3));
   assert.deepEqual(rightT.subarray(y*352*3,(y+1)*352*3),fSwell.subarray((y*480+128)*3,(y+1)*480*3));
 }
}
console.log('PASS field · sparse/dense balance, bright anchors, tiled 8/16-bit masks, pre-curve match, RGB safety and all 3 halo models (moffat/psf/filter)');
// Exercise the host persistence path without Photoshop or a filesystem-backed document.
async function checkPersistence(){
 const js=require('node:fs').readFileSync(require.resolve('../plugin/main.js'),'utf8');
 let xmp='<x:xmpmeta><rdf:RDF><rdf:Description example="keep"/></rdf:RDF></x:xmpmeta>';
 const probes=new Uint16Array(32*32*3).fill(16000);
 const host={StarSoft:E,readDocXmp:async()=>xmp,writeDocXmp:async(_,v)=>{xmp=v;return true},pixels:async()=>probes};
 require('node:vm').runInNewContext(js.slice(js.indexOf('async function referenceProbes('),js.indexOf('async function writeProtection('))+
   js.slice(js.indexOf('async function persistCatalogSlots('),js.indexOf('async function captureAndPersistCatalog(')),host);
 const group={id:21,layers:[{id:12}]},src={starGroup:group,w,h,doc:{id:123},canSoft:true};
 const candidate=ref(75,90,100);candidate.balance=.34;
 assert.equal(await host.rememberField(src,group,group.layers[0],[candidate]),true);
 assert.ok(xmp.includes('example="keep"'));
 assert.equal(await host.persistCatalogSlots(src,[{slotKey:'base:21:0',fp:{rootId:21},stars:source,probes:[],isFull:true}]),true);
 const parsed=E.extractCatalogJson(xmp);
 assert.equal(parsed.fields.length,1);
 assert.equal(parsed.slots['base:21:0'].stars.length,3);
 const live=E.deserializeStars(parsed.slots['base:21:0'].stars);
 const calibration={};
 assert.equal(await host.restoreField(src,live,null,calibration),1);
 assert.deepEqual(calibration.filterScale,E.filterScale([100]));
 assert.equal(await host.restoreField({...src,w:w+1},live),0);
 assert.ok(!live.some(s=>s.reference));
 assert.equal(await host.restoreField({...src,starGroup:{...group,id:22}},live),0);
 assert.equal(await host.restoreField({...src,starGroup:{...group,layers:[]}},live),0);
 probes.fill(0);
 assert.equal(await host.restoreField(src,live,null,calibration),0);
 assert.equal(calibration.filterScale,null);
 xmp='unknown xml';
 assert.equal(await host.rememberField(src,group,group.layers[0],[candidate]),false);
 assert.equal(xmp,'unknown xml');
 console.log('PASS reference persistence · slot coexistence, metadata, resized doc, replaced group, missing or edited backup');
}
checkPersistence().catch(e=>{console.error(e);process.exitCode=1});
