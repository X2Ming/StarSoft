const E=require('../plugin/engine'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=process.argv[2]||path.resolve(__dirname,'../../StarSoft4283/test');
const b={x:0,y:0,w:1024,h:1024},n=b.w*b.h;
const real=['pair','bg'].every(k=>fs.existsSync(path.join(dir,k+'.bin')));
if(process.argv[2]&&!real)throw Error('Expected pair.bin and bg.bin');
function load(key){
 const a=new Uint16Array(n*3);
 if(real){
   const fd=fs.openSync(path.join(dir,key+'.bin'),'r');
   try{for(let j=0;j<b.h;j++)assert.equal(fs.readSync(fd,a,6144*j,6144,6*(5504*(5158+j)+2468)),6144)}
   finally{fs.closeSync(fd)}
 }else if(key==='bg')a.fill(13000);
 else for(let y=64;y<1024;y+=128)for(let x=64;x<1024;x+=128){
   for(let j=-20;j<=20;j++)for(let i=-20;i<=20;i++){
     const k=3*((y+j)*1024+x+i);
     for(let c=0;c<3;c++)a[k+c]=Math.round((35000+9000*c)*Math.exp(-(i*i+j*j)/36));
   }
 }
 return a;
}
const bg=load('bg'),rgb=load('pair'),field=E.createBgField(b.w,b.h);
E.accumulateBgField(field,bg,null,0,0,b.w,b.h,b);E.finalizeBgField(field);
const cat=E.scan(rgb,b.w,b.h,0,0,b,null,null,field),stars=E.choose(cat,1.5);
const dabs=E.prepareBoost(stars,{limit:30,strength:.7});
assert.ok(dabs.length&&dabs.length===Math.min(30,stars.length));
const mask=E.renderBoostMaskF(dabs,b);
for(const a of dabs)assert.ok(Math.abs(mask[a.y*b.w+a.x]-.7)<1e-5);
assert.deepEqual(E.compositeBoost(bg,rgb,E.renderBoostMaskF([],b)),bg);
// An unrelated dab must not brighten the first star of the 4283 crop.
if(real){
 const opt={model:'filter',threshold:1.5,transition:.5,followMask:true,amount:2.4,
   range:1.05,coreSwell:1,tint:.85,blendMode:'screen'};
 const selected=E.choose(cat,opt).slice(0,4);
 assert.equal(selected.length,4);
 const first=selected[0],last=selected[3];
 const patch={x:Math.round(first.x)-20,y:Math.round(first.y)-20,w:41,h:41};
 const initial=E.paint(selected.slice(0,3),patch,opt).rgb;
 assert.ok(initial.some(Boolean));
 for(const mask of [.01,1]){
   const next=E.paint([...selected.slice(0,3),{...last,select:last.select*mask}],patch,opt).rgb;
   assert.deepEqual(next,initial,'4283 first star changed when painting an unrelated fourth star');
 }
}
console.log(real?'Real crop':'Synthetic field',{detected:cat.length,eligible:stars.length,dabs:dabs.length});
