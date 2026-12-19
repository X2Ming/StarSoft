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
console.log('PASS optical profile, gradient, radial mask, overlaps, seams, 200% compensation');
