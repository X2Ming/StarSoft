const assert=require('node:assert/strict');
const E=require('../plugin/engine.js');
const w=95,h=49,raw=new Uint16Array(w*h*3);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
 const field=(cx,cy,a,s)=>a*Math.exp(-((x-cx)**2+(y-cy)**2)/(2*s*s));
 const v=field(47,24,.45,4)+field(55,18,.28,2)+field(3,1,.98,3)+field(91,47,.08,2);
 raw.set([v*.43,v*.64,v].map(c=>Math.round(65535*c)),3*(y*w+x));
}
const snapshot=raw.slice();
for(const keep of [0,.6,1]){
 assert.deepEqual(E.boostPixels(raw,keep,0,w),E.protectRGB(raw,keep));
 for(const core of [.4,1,1.5,2]){
   const full=E.boostPixels(raw,keep,core,w);
   for(const b of E.tiles(w,h,24)){
     const x0=Math.max(0,b.x-E.corePad),y0=Math.max(0,b.y-E.corePad);
     const x1=Math.min(w,b.x+b.w+E.corePad),y1=Math.min(h,b.y+b.h+E.corePad);
     const part=new Uint16Array((x1-x0)*(y1-y0)*3);
     for(let y=y0;y<y1;y++)part.set(raw.subarray(3*(w*y+x0),3*(w*y+x1)),3*(x1-x0)*(y-y0));
     const crop=E.boostPixels(part,keep,core,x1-x0);
     for(let y=b.y;y<b.y+b.h;y++){
       const p=3*((y-y0)*(x1-x0)+b.x-x0),q=3*(w*y+b.x);
       assert.deepEqual(crop.subarray(p,p+3*b.w),full.subarray(q,q+3*b.w));
     }
   }
   for(let j=0;j<raw.length;j+=3){
     if(!raw[j+2])assert.equal(full[j+2],0);
     else for(let c=0;c<2;c++)assert.ok(Math.abs(full[j+c]-full[j+2]*raw[j+c]/raw[j+2])<=2.01);
     if(raw[j+2]<6553)assert.ok(full[j+2]<=raw[j+2]);
   }
 }
}
assert.deepEqual(raw,snapshot);
const full=E.boostPixels(raw,0,1,w);
const full2=E.boostPixels(raw,0,2,w);
const at=(a,x)=>a[3*(24*w+x)+2];
assert.ok(at(full,47)>at(raw,47));
assert.ok(at(full2,47)>at(full,47),'core=200% must punch star core strictly brighter than 100%');
assert.ok(at(full,42)<at(raw,42));
for(let x=34;x<47;x++){
 assert.ok(at(full,x)<=at(full,x+1));
 assert.ok(at(full2,x)<=at(full2,x+1),`core=200% must stay radially monotonic at x=${x}`);
}
assert.deepEqual(E.boostPixels(new Uint16Array([65535,65535,65535]),0,1,1),new Uint16Array([65535,65535,65535]));
// Circular L2 isotropy check: axis (5,0) and diagonal (3,4) at identical Euclidean radius d=5.0 must match closely.
{
 const sz=61,cx=30,cy=30,rd=new Uint16Array(sz*sz*3);
 for(let y=0;y<sz;y++)for(let x=0;x<sz;x++){
   const d=Math.hypot(x-cx,y-cy),v=.75*Math.exp(-.5*(d/4.5)**2);
   rd.set([v*.6,v*.8,v].map(c=>Math.round(c*65535)),3*(y*sz+x));
 }
 const iso=E.boostPixels(rd,0,1,sz);
 const ax=iso[3*(cy*sz+cx+5)+2]/65535,dg=iso[3*((cy+4)*sz+cx+3)+2]/65535;
 assert.ok(Math.abs(ax-dg)<.005,`circular core must be isotropic at d=5 (axis=${ax.toFixed(4)}, diag=${dg.toFixed(4)})`);
}
console.log('PASS core · zero compatibility, circular isotropy, RGB, shoulder, low signal, tile edges, source integrity');
