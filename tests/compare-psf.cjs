'use strict';
// Optional regression on the private DSC4283 pair. Input is a proxy shrink curve.
// Measure the median of 72 background-subtracted rays at quarter-pixel steps.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const E=require('../plugin/engine.js'),W=5504,H=8256;
const dir=process.argv[2]||path.resolve(__dirname,'../../StarSoft4283/test');
if(!process.argv[2]&&!fs.existsSync(path.join(dir,'pair.bin'))){
 console.log('SKIP optional DSC4283 fixtures');process.exit(0);
}
const fd={};
function tile(src,b){
 const {x,y,w,h}=b,a=new Uint16Array(3*w*h);
 const f=fd[src]||(fd[src]=fs.openSync(path.join(dir,src+'.bin'),'r'));
 for(let j=0;j<h;j++)assert.equal(fs.readSync(f,a,6*w*j,6*w,6*(W*(j+y)+x)),6*w);
 return a;
}
function demo(a,w,h){
 const z=new Uint16Array(a.length);
 for(let j=1;j<h-1;j++)for(let x=1;x<w-1;x++)for(let i=(j*w+x)*3,c=0;c<3;c++,i++){
   let v=.56*a[i]+.44*Math.min(a[i],a[i-3],a[i+3],a[i-w*3],a[i+w*3]);
   v=Math.max(0,Math.min(1,(v/65535-.135)/.53));
   z[i]=Math.round(65535*.94*v*v*(3-2*v));
 }
 return z;
}
const pts=[[3658.22,1761.4],[1557.24,457.6],[4536.9,161.15],[1794.89,1204.61],[1881.02,4184.86],[5206.36,7081.25]];
let f=E.createBgField(W,H,256);for(const b of E.tiles(W,H))E.accumulateBgField(f,tile('bg',b),null,b.x,b.y,b.w,b.h,b);
E.finalizeBgField(f);
const opts={...E.PRESETS.auto,bgBlack:.3611474180575783,bgWhite:.5743399141443942,threshold:4,range:1.25,amount:2.4,far:.28,tint:.95,model:'moffat'};
console.log('x,y,beta,base_px,classic_px,psf_px,psf_change_pct,peak_change,base_2r,classic_2r,psf_2r,relative_energy,dip_500');
for(const [cx,cy] of pts){
const b={x:Math.round(cx)-150,y:Math.round(cy)-150,w:301,h:301};
const src=demo(tile('pair',b),301,301),bg=tile('bg',b);
const all=E.scan(src,301,301,b.x,b.y,b,null,null,f);
E.attachBgField(all,f);
let stars=E.choose(all,opts),s=stars.find(z=>Math.hypot(z.x-cx,z.y-cy)<1);
assert.ok(s,'missing fixture star '+cx);
let base=Float64Array.from(src,(v,i)=>E.blendPx(bg[i]/65535,v/65535,'dodge'));
const q=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
function profile(range,amt,model="moffat"){
 const rgb=E.paint([s],b,{...opts,range,amount:amt,model}).rgb;
 const y=new Float64Array(301*301);
 for(let j=0;j<y.length;j++)for(let c=0;c<3;c++){
 let i=j*3+c;y[j]+=[.24,.52,.24][c]*(E.blendPx(base[i],rgb[i]/65535,'screen')-bg[i]/65535);
 }
 const at=(x,yc)=>{let a=Math.floor(x),d=x-a,l=Math.floor(yc),v=yc-l,j=l*301+a;return (1-v)*((1-d)*y[j]+d*y[j+1])+v*((1-d)*y[j+301]+d*y[j+302]);};
 const rs=[];for(let i=0;i<=320;i++)rs.push(q(Array.from({length:72},(_,k)=>at(s.x-b.x+i*.25*Math.cos(k*Math.PI/36),s.y-b.y+i*.25*Math.sin(k*Math.PI/36)))));
 const half=rs[0]*.5,k=rs.findIndex(x=>x<=half);
 let mn=9,dip=0;for(let i=Math.round(s.r*2);i<=Math.min(rs.length-1,Math.round(s.r*12));i++){if(rs[i]<mn)mn=rs[i];if(rs[i]-mn>dip)dip=rs[i]-mn;}
 return {fwhm:(k-1+(rs[k-1]-half)/(rs[k-1]-rs[k]))*.5,peak:rs[0],area:rgb.reduce((a,b)=>a+b,0),p2:rs[Math.round(s.r*8)],dip};
}
const a=profile(1.25,0),d=profile(1.25,2.4),n=profile(1.25,2.4,'psf'),n5=profile(2.0,5.0,'psf');
assert.ok(n.fwhm<d.fwhm && n.fwhm/a.fwhm<1.08 && n.peak===a.peak && n.p2>a.p2 && n.dip<.01 && n5.dip<.01,'PSF regression at '+cx);
console.log([cx,cy,E.fitWing(s),a.fwhm,d.fwhm,n.fwhm,(n.fwhm/a.fwhm-1)*100,n.peak-a.peak,a.p2,d.p2,n.p2,n.area/d.area,n5.dip].map(v=>v.toFixed(3)).join(','));
}
for(const f of Object.values(fd))fs.closeSync(f);
