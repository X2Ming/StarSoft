'use strict';
const fs = require('node:fs'), path=require("node:path"),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),manifest=JSON.parse(read('plugin/manifest.json'));
const E=require('../plugin/engine.js');
let hooks,alerts=[],changes=[],docs=[],accept=true,crash=false;
const profile='sRGB IEC61966-2.1',w=1200,h=320;
const base=new Uint16Array(w*h*3),sourcePixel=new Uint16Array(w*h*3);
const star={id:13,name:'缩星调色盖印',kind:'RGB',visible:true};
const doc={id:11,name:'Temporary',mode:'RGB',bitsPerChannel:16,width:w,height:h,activeLayers:[star],layers:[star],colorProfileName:profile,
createLayer:async (kind,opt)=>{let l={...opt,id:17,kind,visible:true};doc.layers.unshift(l);return l}};
const signals=[],ctx={hostControl:{suspendHistory:async o=>{assert.equal(o.documentID,11);return 'hist'},resumeHistory:async (sid,ok)=>{assert.equal(sid,'hist');signals.push(ok);if(!ok)doc.layers=[star]}}};
const ps={app:{documents:docs,activeDocument:doc,showAlert:async msg=>alerts.push(msg)},
constants:{BitsPerChannelType:{SIXTEEN:16,EIGHT:8},DocumentMode:{RGB:'RGB'},LayerKind:{NORMAL:'RGB'},BlendMode:{SCREEN:'Screen'}},
core:{executeAsModal:async(fn,opt)=>{assert.ok(opt.interactive);return fn(ctx)}},imaging:{
getPixels:async q=>{
 const {left,top,width,height}=q.sourceBounds,src=q.layerID?sourcePixel:base;
 let a=new Uint16Array(width*height*3);
 for(let i=0;i<height;i++)a.set(src.subarray(((top+i)*w+left)*3,((top+i)*w+left+width)*3),i*width*3);
 return {sourceBounds:q.sourceBounds,imageData:{width,height,components:3,getData:async()=>a,dispose(){}}};
},
createImageDataFromBuffer:async(buf,opt)=>({buf,...opt,dispose(){}}),encodeImageData:async()=> 'preview',
putPixels:async args=>{if(crash)throw new Error('模拟写入失败');changes.push(args)}
}};
const api={require:id=>{switch(id){case 'uxp':return {entrypoints:{setup:obj=>{hooks=obj}}};case 'photoshop':return ps;case './engine.js':return E;default:throw Error(id)}},console,Uint16Array,Uint8Array};
const main=read('plugin/main.js'),standalone=read('StarSoft.psjs');
assert.ok(main.includes(standalone.slice(standalone.indexOf('// StarSoft |'),standalone.indexOf('try{await starMain(require')).trim()));
assert.ok(standalone.includes(read('plugin/engine.js').split('module.exports=')[0]));
for(const code of [main,standalone])assert.ok(!/PASS 16|closeWithoutSaving|halo err|createDocument/.test(code));
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
new AsyncFunction(standalone);
for(const f of ['Try','smoke','Live']){
 const code=read('test/'+f+'.psjs');new AsyncFunction(code);
 assert.ok(code.includes('if(result.indexOf("FAIL")===0)await app.showAlert('))
}
vm.runInNewContext(main,api);
const command=hooks.commands[manifest.entrypoints[0].id];
assert.equal(typeof command,'function');
(async()=>{
 await command();assert.equal(alerts.length,1);assert.ok(alerts.pop().includes('请先打开'));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let d=(y-160)**2+Math.min((x-240)**2,(x-1024)**2);
  let v=Math.exp(-d/161);
  sourcePixel.set([v*29000,v*37000,v*54000],(y*w+x)*3);
 }
 docs.push(doc);
 api.fakeDialog=async(src,all)=>{
  const chosen=E.choose(all,4);
  assert.equal(chosen.length,2);
  return accept?{chosen,opt:{range:1,amount:1.62,model:'moffat'}}:null
 };
 vm.runInNewContext('starDialog=fakeDialog;',api);
 accept=false;await command();assert.equal(alerts.length,0);assert.equal(doc.layers.length,1);assert.equal(changes.length,0);assert.equal(signals.length,0);
 accept=true;await command();assert.equal(alerts.length,0);assert.equal(changes.length,2);assert.equal(doc.layers.length,2);assert.equal(doc.layers[0].blendMode,'Screen');assert.equal(doc.layers[1],star);
 assert.deepEqual(signals,[true]);let full=new Uint16Array(w*h*4);
 for(const {imageData:im,targetBounds:t} of changes){assert.equal(im.components,4);for(let y=0;y<h;y++)full.set(im.buf.subarray(y*im.width*4,(y+1)*im.width*4),(y*w+t.left)*4)}
 const at=x=>full[(160*w+x)*4+2];
 for(let x of [240,1024,600]){assert.equal(at(x),0);assert.equal(full[(160*w+x)*4+3],0)}
 assert.ok(at(254)>0);assert.equal(at(254),at(1010));assert.equal(at(254),at(1038));
 await command();assert.ok(alerts.pop().includes('已有可见'));assert.equal(doc.layers.length,2);
 doc.layers=[star];crash=true;await command();assert.equal(doc.layers.length,1);assert.deepEqual(signals,[true,false]);assert.ok(alerts.pop().includes('模拟写入失败'));
 console.log('PASS · command registration, no document guard, cancel, apply, 16-bit RGBA seam, duplicate guard, rollback, silent success · shoulders',at(254),at(1010),at(1038))
})().catch(e=>{console.error(e);process.exitCode=1})
