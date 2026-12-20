const E=require('../plugin/engine'),assert=require('node:assert/strict');
const s={x:50,y:50,r:5,p:.96,score:5,bg:.32,sel:1,color:[.4,.7,1],reliability:1,ext:0,select:1},b={x:0,y:0,w:101,h:101};
assert.ok(E.starComp(s,{bgBoost:2}).scoreEff>E.starComp(s,{bgBoost:1}).scoreEff);
const a=E.paint([s],b,{far:0}).rgb,z=E.paint([s],b,{far:.6,tint:1}).rgb;
assert.equal(z[5100*3],0);assert.ok(z[5123*3+2]>a[5123*3+2]);assert.ok(z[5106*3]<z[5106*3+2]);
const c=E.protectRGB(Uint16Array.from({length:65536*3},(_,i)=>i/3),1);
for(let i=3;i<c.length;i+=3)assert.ok(c[i]>=c[i-3]);
const items=E.prepareBoost([s],{strength:.7,feather:1.5});
const mask=E.renderBoostMaskTile(items,b,16);
assert.equal(mask[5100],Math.round(Math.fround(.7)*65535));
for(let i=1;i<=8;i++){
 assert.ok(mask[5100+i]<mask[5099+i]);
 assert.equal(mask[5100+i],mask[5100-i]);
}
assert.deepEqual(E.renderBoostMaskTile([...items,...items],b,16),mask);
const half=E.renderBoostMaskTile(items,{...b,x:50,w:51},16);
for(let j=0;j<101;j++)assert.deepEqual(half.slice(j*51,j*51+51),mask.slice(j*101+50,j*101+101));
assert.ok(E.renderBoostMaskTile([],b,8).every(x=>!x));
const f={gw:2,gh:1,lum:[0,.35],grad:[0,.32],ha:[0,0],density:[1,1]};
const w=E.buildMaskGrid(f,{...E.PRESETS.winter,smoothness:0});
assert.equal(w[0],0);
assert.ok(w[1]<E.buildMaskGrid(f,{...E.PRESETS.winter,smoothness:0,gradSub:0})[1]);
// Magnitude-graded auto-boost mask: uniform at grade=0, monotonic hierarchy at grade=0.6, immune to single ultra-bright outlier.
{
 const stars=[
   {x:100,y:100,r:14,scoreEff:80,sel:1},   // single mega-bright outlier (e.g. Vega/Venus)
   {x:200,y:100,r:9,scoreEff:14,sel:1},    // normal 1st-mag anchor
   {x:300,y:100,r:6,scoreEff:6.5,sel:1},   // 2nd-mag star
   {x:400,y:100,r:4,scoreEff:3.0,sel:1},   // 3rd-mag star
   {x:500,y:100,r:2.5,scoreEff:1.6,sel:1}  // threshold 4th-mag star
 ];
 const flat=E.prepareBoost(stars,{strength:.8,grade:0,threshold:1.5,limit:10});
 assert.ok(flat.every(it=>Math.abs(it.weight-.8)<1e-6),'grade=0 must be uniform');
 const graded=E.prepareBoost(stars,{strength:.8,grade:.6,threshold:1.5,limit:10});
 assert.ok(Math.abs(graded[0].weight-.8)<1e-6 && Math.abs(graded[1].weight-.8)<1e-6,'95th-percentile anchor keeps normal 1st-mag star at full strength despite mega outlier');
 assert.ok(graded[1].weight>graded[2].weight && graded[2].weight>graded[3].weight && graded[3].weight>graded[4].weight,'graded boost weights must decrease strictly by magnitude');
 assert.ok(graded[4].weight<.45*.8 && graded[4].weight>.2*.8,'4th-mag star gets gentle accent rather than zero or full blast');
}
console.log('PASS optical profile, gradient, radial mask, magnitude grading, overlaps, seams, 200% compensation');
