const StarSoft = require("./engine.js");
// StarSoft | Photoshop 25+, unified panel: Milky Way B&W mask / 3-layer star group + post-shrink star softening
const ps=require("photoshop"), {app,imaging,constants:C}=ps;
function check(test,msg){if(!test)throw new Error(msg)}
function isGroup(l){return Boolean(l&&(l.kind===C.LayerKind.GROUP||Array.isArray(l.layers)||(l.layers&&typeof l.layers.length==='number')))}
function commonDoc(){
 check(app.documents.length,"请先打开含有独立星点层的 RGB 文档。");
 const doc=app.activeDocument;
 check(doc.mode===C.DocumentMode.RGB,"需要 RGB 文档。");
 check([C.BitsPerChannelType.SIXTEEN,C.BitsPerChannelType.EIGHT].includes(doc.bitsPerChannel),"请使用 8 或 16 位 RGB，优先 16 位。");
 const profile=doc.colorProfileName;
 check(profile&&profile.length>0&&!/untagged|未标记/i.test(profile),"请先为文档指定正确的 RGB 配置文件。");
 return {doc,profile,w:doc.width,h:doc.height,bitDepth:doc.bitsPerChannel===C.BitsPerChannelType.SIXTEEN?16:8};
}
function findStarGroupAncestor(layer){
 let cur=layer;
 while(cur){
   if(isGroup(cur)&&/^星点分层塑型组/.test(String(cur.name||'')))return cur;
   cur=cur.parent&&cur.parent.id!==undefined?cur.parent:null;
 }
 return null;
}
function detectContext(){
 const base=commonDoc(),{doc}=base;
 const sel=Array.from(doc.activeLayers);
 check(sel.length===1||sel.length===2,"请选择：星点分层塑型组、星点层、缩星曲线/调整层，或同时选择 2 层（有星图 + 去星图）。");
 if(sel.length===2){
   for(const l of sel){
     check(l.kind===C.LayerKind.NORMAL,"双层反滤色模式请选择 2 层普通像素层（上方有星图 + 下方去星图）。");
     check(!l.isClippingMask,"请不要选择剪贴层。");
     check(!/^星点柔焦 ·/.test(l.name),"请不要选择柔焦输出层。");
   }
   const a=sel[0],b=sel[1];
   const sibs=Array.from(a.parent?a.parent.layers:doc.layers);
   const ia=sibs.findIndex(l=>l.id===a.id),ib=sibs.findIndex(l=>l.id===b.id);
   check(ia>=0&&ib>=0,"请在同一图层层级内选择有星图与去星图。");
   const starry=ia<ib?a:b,starless=ia<ib?b:a;
   return Object.assign(base,{splitMode:'unscreen',canSoft:false,defaultTab:'mask',starry,starless,layer:starry,starGroup:null,clipped:[],topAnchor:starry,adjustLayer:null,maskTarget:null});
 }
 const picked=sel[0];
 check(!/^星点柔焦 ·/.test(picked.name),"当前是柔焦输出层，请重新选中星点组、星点层或缩星曲线。");

 // Case G: User selected a Star Group directly OR any layer inside 星点分层塑型组
 const group=isGroup(picked)?picked:findStarGroupAncestor(picked);
 if(group){
   check(group.visible,"请先显示所选星点图层组。");
   const gSibs=Array.from(group.parent?group.parent.layers:doc.layers);
   const hasDupHalo=gSibs.some(l=>l.name.indexOf('星点柔焦 · #'+group.id+' ·')===0&&l.visible);
   const kids=Array.from(group.layers||[]);
   const innerStar=kids.find(l=>l.kind===C.LayerKind.NORMAL&&/银河内/.test(l.name))||kids.find(l=>l.kind===C.LayerKind.NORMAL&&!l.isClippingMask)||null;
   const pickedAdj=(!isGroup(picked)&&picked.kind!==C.LayerKind.NORMAL)?picked:null;
   return Object.assign(base,{
     splitMode:pickedAdj?'adjust':'groupMask',
     canSoft:!hasDupHalo,hasDupHalo,
     defaultTab:pickedAdj?'mask':'soft',
     layer:group,starGroup:group,baseStar:innerStar,adjustLayer:pickedAdj,
     maskTarget:pickedAdj||innerStar,clipped:[],topAnchor:group
   });
 }

 const sibs=Array.from(picked.parent?picked.parent.layers:doc.layers);
 const pickedIdx=sibs.findIndex(l=>l.id===picked.id);
 check(pickedIdx>=0,"无法定位所选图层。");
 // Case A: Selected an adjustment layer (e.g. 缩星曲线 / 色阶)
 if(picked.kind!==C.LayerKind.NORMAL){
   let baseIdx=pickedIdx;
   while(baseIdx<sibs.length-1&&sibs[baseIdx].isClippingMask)baseIdx++;
   const baseLayer=(sibs[baseIdx].kind===C.LayerKind.NORMAL&&!sibs[baseIdx].isBackgroundLayer)?sibs[baseIdx]:null;
   const clipped=[];
   if(baseLayer&&picked.isClippingMask){
     for(let k=baseIdx-1;k>=0&&sibs[k].isClippingMask;k--)clipped.push(sibs[k]);
   }
   const topAnchor=clipped.length?clipped[clipped.length-1]:(baseLayer||picked);
   const hasDupHalo=baseLayer&&sibs.some(l=>l.name.indexOf('星点柔焦 · #'+baseLayer.id+' ·')===0&&l.visible);
   const canSoft=Boolean(baseLayer&&baseLayer.visible&&!hasDupHalo);
   return Object.assign(base,{
     splitMode:'adjust',canSoft,hasDupHalo,defaultTab:'mask',
     layer:baseLayer||picked,starGroup:null,baseStar:baseLayer,adjustLayer:picked,maskTarget:picked,clipped,topAnchor
   });
 }
 // Case B: Selected a normal pixel star layer
 check(!picked.isBackgroundLayer,"请选普通像素层或星点图层组。若当前是背景层，先复制该星点层。");
 check(!picked.isClippingMask,"请选独立的星点层、星点组或剪贴调整层，不要选择剪贴像素层。");
 check(picked.visible,"请先显示星点层。");
 const clipped=[];
 for(let k=pickedIdx-1;k>=0&&sibs[k].isClippingMask;k--)clipped.push(sibs[k]);
 const topAnchor=clipped.length?clipped[clipped.length-1]:picked;
 const clipAdj=clipped.find(l=>l.kind!==C.LayerKind.NORMAL)||null;
 const hasDupHalo=sibs.some(l=>l.name.indexOf('星点柔焦 · #'+picked.id+' ·')===0&&l.visible);
 return Object.assign(base,{
   splitMode:clipAdj?'adjust':'single',
   canSoft:!hasDupHalo,hasDupHalo,defaultTab:'soft',
   layer:picked,starGroup:null,baseStar:picked,adjustLayer:clipAdj,maskTarget:clipAdj,clipped,topAnchor
 });
}
function hasSelection(doc){
 try{return Boolean(doc.selection&&doc.selection.bounds);}catch(_){return false}
}
async function pixels(src,b,view=false,layerID=null){
 const q={documentID:src.doc.id,sourceBounds:{left:b.x,top:b.y,width:b.w,height:b.h},componentSize:16,colorSpace:"RGB",colorProfile:src.profile,applyAlpha:false};
 if(!view)q.layerID=layerID===null?src.layer.id:layerID;
 const res=await imaging.getPixels(q),im=res.imageData;
 const result=new Uint16Array(b.w*b.h*3);
 if(!im)return result;
 try{
   if(!im.width||!im.height)return result;
   const a=await im.getData({chunky:true,fullRange:true});
   const n=im.components,ox=res.sourceBounds.left-b.x,oy=res.sourceBounds.top-b.y;
   check(n===3||n===4,"不支持此像素格式。");
   check(ox>=0&&oy>=0&&ox+im.width<=b.w&&oy+im.height<=b.h,"PS 返回了异常像素范围。");
   if(n===3&&im.width===b.w&&im.height===b.h){result.set(a);return result}
   for(let y=0;y<im.height;y++)for(let x=0;x<im.width;x++){
      const i=n*(y*im.width+x),j=3*((oy+y)*b.w+ox+x),alpha=n===4?a[i+3]/65535:1;
      for(let c=0;c<3;c++)result[j+c]=Math.round(alpha*a[i+c]);
   }
   return result;
 }finally{im.dispose()}
}
async function selectionTile(src,b,selActive){
 if(!selActive||typeof imaging.getSelection!=="function")return null;
 const out=new Uint8Array(b.w*b.h);
 let res;
 try{res=await imaging.getSelection({documentID:src.doc.id,sourceBounds:{left:b.x,top:b.y,width:b.w,height:b.h},componentSize:8});}
 catch(_){return out}
 const im=res&&res.imageData;
 if(!im)return out;
 try{
   if(!im.width||!im.height)return out;
   const a=await im.getData({chunky:true});
   const sb=res.sourceBounds||{left:b.x,top:b.y};
   const ox=sb.left-b.x,oy=sb.top-b.y;
   const shift=a instanceof Uint16Array?8:0;
   for(let y=0;y<im.height;y++){
     const dy=oy+y;if(dy<0||dy>=b.h)continue;
     for(let x=0;x<im.width;x++){
       const dx=ox+x;if(dx<0||dx>=b.w)continue;
       out[dy*b.w+dx]=shift?(a[y*im.width+x]>>>8):a[y*im.width+x];
     }
   }
   return out;
 }finally{im.dispose()}
}
// Isolate ONLY the star group (all visible star layers + curves inside it) OR base star layer + clipped stack,
// hiding all background/Milky Way layers cleanly and setting Normal blend mode for pure black-plate star read!
async function withIsolatedStars(src,fn){
 const target=src.starGroup||src.layer;
 const needIso=Boolean(src.starGroup||(src.clipped&&src.clipped.length));
 if(!needIso)return await fn(false);
 const keep=new Set([target.id]);
 if(src.clipped)for(const l of src.clipped)keep.add(l.id);
 function addSubtree(l){keep.add(l.id);if(l.layers)for(const k of Array.from(l.layers))addSubtree(k);}
 if(src.starGroup)addSubtree(src.starGroup);
 let p=target.parent;
 while(p&&p.id!==undefined){keep.add(p.id);p=p.parent;}
 const savedVis=[];
 function walk(layers){
   for(const l of Array.from(layers)){
     if(keep.has(l.id)){
       if(l.layers&&(!src.starGroup||l.id!==src.starGroup.id))walk(l.layers);
     }else if(l.visible){
       savedVis.push([l,l.visible]);
       l.visible=false;
     }
   }
 }
 const origBlend=target.blendMode;
 walk(src.doc.layers);
 target.blendMode=C.BlendMode.NORMAL;
 try{return await fn(true);}
 finally{
   target.blendMode=origBlend;
   for(const [l,v] of savedVis)l.visible=v;
 }
}
// Temporarily hide the star group/layer once to read the 100% pure starless background cleanly.
async function withHiddenStars(src,fn){
 const targets=src.starGroup?[src.starGroup]:[src.layer,...(src.clipped||[])];
 const saved=[];
 for(const l of targets)if(l&&l.visible){saved.push([l,l.visible]);l.visible=false;}
 try{return await fn();}
 finally{for(const [l,v] of saved)l.visible=v;}
}
function progress(ctx,v,text){
 if(ctx.isCancelled)throw Error("已取消");
 if(typeof ctx.reportProgress==="function")ctx.reportProgress({value:v,commandName:text})
}
async function analyzeAll(src,ctx){
 const {w,h}=src;
 const selActive=hasSelection(src.doc);
 const bgField=StarSoft.createBgField(w,h,256);
 const blocks=Array.from(StarSoft.tiles(w,h)),all=[];
 let high=0,count=0;

 if(!src.canSoft){
   const prevVis=src.adjustLayer?src.adjustLayer.visible:true;
   if(src.adjustLayer&&!prevVis)src.adjustLayer.visible=true;
   try{
     for(let bi=0;bi<blocks.length;bi++){
       const box=blocks[bi];
       progress(ctx,.45*bi/blocks.length,"分析银河背景分布  "+(bi+1)+" / "+blocks.length);
       const selBuf=await selectionTile(src,box,selActive);
       if(src.splitMode==='unscreen'){
         const starless=await pixels(src,box,false,src.starless.id);
         StarSoft.accumulateBgField(bgField,starless,null,box.x,box.y,box.w,box.h,box,selBuf);
       }else{
         const comp=await pixels(src,box,true);
         const starRef=src.baseStar?await pixels(src,box,false,src.baseStar.id):null;
         StarSoft.accumulateBgField(bgField,comp,starRef,box.x,box.y,box.w,box.h,box,selBuf);
       }
     }
   }finally{
     if(src.adjustLayer&&!prevVis)src.adjustLayer.visible=false;
   }
   StarSoft.finalizeBgField(bgField);
   return {all,bgField,selActive,softReady:false,softErr:src.hasDupHalo?'同一星层/星组已有可见柔焦结果，请先隐藏旧柔焦层。':'双层反滤色模式请先在「银河蒙版 / 分离」完成提取。'};
 }

 const useMultiPass=Boolean(src.starGroup||(src.clipped&&src.clipped.length));
 if(!useMultiPass){
   for(let bi=0;bi<blocks.length;bi++){
     const box=blocks[bi];
     progress(ctx,.53*bi/blocks.length,"定位亮星与银河背景  "+(bi+1)+" / "+blocks.length);
     const b=StarSoft.bounds(box,w,h);
     const rgb=await pixels(src,b,false);
     for(let j=0;j<rgb.length;j+=3*113){count++;if(rgb[j]+rgb[j+1]+rgb[j+2]>3*65535*.095)high++}
     check(count<15000||high/count<.58,"亮底面积过大。请选中独立星点层或星点分层塑型组，不要直接选中含背景的合并图。");
     const comp=await pixels(src,b,true);
     const selBuf=await selectionTile(src,b,selActive);
     StarSoft.accumulateBgField(bgField,comp,rgb,b.x,b.y,b.w,b.h,box,selBuf);
     for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box,comp,selBuf))all.push(a);
   }
   check(high/count<.58,"检测到大面积亮底，可能选中了整张合成图。");
   StarSoft.finalizeBgField(bgField);
 }else{
   // Star Group (all star layers + curves + 16-bit mask inside group) OR Clipped Adjustment Stack:
   // Pass 1: temporarily hide stars to capture the 100% pure starless Milky Way background field!
   await withHiddenStars(src,async ()=>{
     for(let bi=0;bi<blocks.length;bi++){
       const box=blocks[bi];
       progress(ctx,.22*bi/blocks.length,"读取去星银河背景  "+(bi+1)+" / "+blocks.length);
       const bgRgb=await pixels(src,box,true);
       const selBuf=await selectionTile(src,box,selActive);
       StarSoft.accumulateBgField(bgField,bgRgb,null,box.x,box.y,box.w,box.h,box,selBuf);
     }
   });
   StarSoft.finalizeBgField(bgField);
   // Pass 2: isolate ONLY the star group / clipped star stack in Normal mode (excluding background completely!)
   const prevAdjVis=src.adjustLayer?src.adjustLayer.visible:true;
   if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=true;
   try{
     await withIsolatedStars(src,async ()=>{
       for(let bi=0;bi<blocks.length;bi++){
         const box=blocks[bi];
         progress(ctx,.22+.31*bi/blocks.length,"定位组内所有星点  "+(bi+1)+" / "+blocks.length);
         const b=StarSoft.bounds(box,w,h);
         const rgb=await pixels(src,b,true);
         for(let j=0;j<rgb.length;j+=3*113){count++;if(rgb[j]+rgb[j+1]+rgb[j+2]>3*65535*.095)high++}
         check(count<15000||high/count<.58,"星组亮底面积过大，请确认背景图层位于星点组之外且缩星曲线黑场未被提亮。");
         const selBuf=selActive?await selectionTile(src,b,true):null;
         for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box,null,selBuf,bgField))all.push(a);
       }
     });
   }finally{
     if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=false;
   }
   check(high/count<.58,"星组亮底面积过大，请确认只选中了星点图层组。");
 }
 StarSoft.attachBgField(all,bgField);
 const autoOpt=Object.assign({threshold:1.5},StarSoft.resolvePreset('auto',all));
 const softReady=StarSoft.choose(all,autoOpt).length>0||StarSoft.choose(all,1.5).length>0;
 if(!softReady&&src.defaultTab==='soft'&&src.splitMode==='single'){
   check(false,"未找到合适的亮星。请检查星层内容、缩星曲线或分辨率。");
 }
 return {all,bgField,selActive,softReady,softErr:softReady?'':'当前缩星后未找到达标亮星，请先在「银河蒙版」调整缩星或放宽门槛。'};
}

async function addLayer(src,ctx,stars,opt){
 const {doc,w,h,layer,topAnchor,profile}=src;
 check(stars.length>0,"没有选中亮星。请调低筛选门槛。");
 const ctrl=ctx.hostControl;
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:"星点柔焦 · 新增独立光晕"});
 let okay=false,output=null;
 try{
  const anchor=topAnchor||layer;
  const name='星点柔焦 · #'+layer.id+' · '+stars.length+' 颗';
  output=await doc.createLayer(C.LayerKind.NORMAL,{name,blendMode:C.BlendMode.SCREEN,opacity:100});
  const siblings=()=>Array.from(anchor.parent?anchor.parent.layers:doc.layers);
  const adjacent=()=>{const a=siblings();let k=a.findIndex(l=>l.id===anchor.id);return k>0&&a[k-1].id===output.id};
  if(!adjacent())await output.move(anchor,C.ElementPlacement.PLACEBEFORE);
  check(adjacent()&&!output.isClippingMask&&output.blendMode===C.BlendMode.SCREEN,"无法在星层/星组上方建立独立滤色层，请检查图层锁定状态。");
  const tiles=Array.from(StarSoft.tiles(w,h));
  let count=0,i=0;
  for(const box of tiles){
   progress(ctx,.54+.45*i/tiles.length,'生成柔边  '+(++i)+' / '+tiles.length);
   if(!stars.some(s=>{const r=s.r*6.2*opt.range*(s.rangeScale||1);return s.x+r>=box.x&&s.x-r<box.x+box.w&&s.y+r>=box.y&&s.y-r<box.y+box.h}))continue;
   const {rgb,touched}=StarSoft.paint(stars,box,opt);if(!touched)continue;
   const rgba=new Uint16Array(box.w*box.h*4);
   for(let v=0,u=0;v<rgb.length;v+=3,u+=4){
     if(!(rgb[v]||rgb[v+1]||rgb[v+2]))continue;
     rgba[u]=rgb[v];rgba[u+1]=rgb[v+1];rgba[u+2]=rgb[v+2];rgba[u+3]=65535;
   }
   const im=await imaging.createImageDataFromBuffer(rgba,{width:box.w,height:box.h,components:4,componentSize:16,chunky:true,colorSpace:'RGB',colorProfile:profile,fullRange:true});
   try{await imaging.putPixels({documentID:doc.id,layerID:output.id,imageData:im,targetBounds:{left:box.x,top:box.y},replace:false});count++}
   finally{im.dispose()}
  }
  check(count>0,"当前入选的星点强度太低，请调低门槛或增加强度。");
  progress(ctx,1,"星点柔焦");okay=true;return output;
 }finally{await ctrl.resumeHistory(sid,okay)}
}

async function writeMaskTiles(doc,layerID,maskGrid,bgField,bitDepth,invertStrength,ctx,p0,pSpan,label){
 const tiles=Array.from(StarSoft.tiles(bgField.w,bgField.h));
 let mi=0;
 for(const box of tiles){
   progress(ctx,p0+pSpan*mi/tiles.length,label+'  '+(++mi)+' / '+tiles.length);
   const buf=StarSoft.renderMaskTile(maskGrid,bgField,box,bitDepth,invertStrength);
   const imOpt={width:box.w,height:box.h,components:1,componentSize:bitDepth,chunky:true,colorSpace:'Grayscale',colorProfile:''};
   if(bitDepth===16)imOpt.fullRange=true;
   const im=await imaging.createImageDataFromBuffer(buf,imOpt);
   try{
     await imaging.putLayerMask({
       documentID:doc.id,layerID,kind:'user',imageData:im,
       targetBounds:{left:box.x,top:box.y},replace:mi===1
     });
   }finally{im.dispose()}
 }
}
async function applyMaskOrSplit(src,ctx,bgField,opt){
 const {doc,w,h,profile,bitDepth}=src;
 const ctrl=ctx.hostControl;
 const actionMode=opt.maskAction||src.splitMode;
 const histName=actionMode==='adjust'?'StarSoft · 写入缩星银河保护蒙版':(actionMode==='groupMask'?'StarSoft · 更新组内银河蒙版':'StarSoft · 建立三层星点塑型组');
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:histName});
 let okay=false;
 try{
   const maskGrid=StarSoft.buildMaskGrid(bgField,opt);
   if(actionMode==='adjust'&&src.adjustLayer){
     src.adjustLayer.visible=true;
     await writeMaskTiles(doc,src.adjustLayer.id,maskGrid,bgField,bitDepth,opt.protect===undefined?.78:opt.protect,ctx,.45,.54,'写入缩星保护蒙版');
     progress(ctx,1,'银河保护蒙版完成');
     okay=true;
     return {targetLayer:src.adjustLayer};
   }
   if(actionMode==='groupMask'&&src.maskTarget){
     await writeMaskTiles(doc,src.maskTarget.id,maskGrid,bgField,bitDepth,0,ctx,.45,.54,'更新银河色阶蒙版');
     progress(ctx,1,'银河蒙版已更新');
     okay=true;
     return {targetLayer:src.maskTarget};
   }
   const tiles=Array.from(StarSoft.tiles(w,h));
   let baseStar=src.baseStar||src.layer;
   if(src.splitMode==='unscreen'){
     baseStar=await doc.createLayer(C.LayerKind.NORMAL,{name:'原始星点',blendMode:C.BlendMode.NORMAL,opacity:100});
     await baseStar.move(src.starry,C.ElementPlacement.PLACEBEFORE);
     let ti=0;
     for(const box of tiles){
       progress(ctx,.42+.28*ti/tiles.length,'反滤色提取星层  '+(++ti)+' / '+tiles.length);
       const starryRgb=await pixels(src,box,false,src.starry.id);
       const starlessRgb=await pixels(src,box,false,src.starless.id);
       const unscreenRgb=StarSoft.unscreenTile(starryRgb,starlessRgb);
       const im=await imaging.createImageDataFromBuffer(unscreenRgb,{width:box.w,height:box.h,components:3,componentSize:16,chunky:true,colorSpace:'RGB',colorProfile:profile,fullRange:true});
       try{await imaging.putPixels({documentID:doc.id,layerID:baseStar.id,imageData:im,targetBounds:{left:box.x,top:box.y},replace:false})}
       finally{im.dispose()}
     }
     src.starry.visible=false;
     src.starless.visible=true;
   }
   const outerLayer=await baseStar.duplicate();
   outerLayer.name='银河外星层 · 强缩星与曲线';
   outerLayer.blendMode=C.BlendMode.NORMAL;
   outerLayer.visible=true;

   const innerLayer=await baseStar.duplicate();
   innerLayer.name='银河内星层 · 轻缩星保中星';
   innerLayer.blendMode=C.BlendMode.NORMAL;
   innerLayer.visible=true;

   // All THREE star layers live cleanly inside the ONE 星点分层塑型组 (original star layer at bottom, hidden as backup)!
   baseStar.blendMode=C.BlendMode.NORMAL;
   baseStar.visible=false;

   const blendMode=opt.blendMode==='screen'?C.BlendMode.SCREEN:(C.BlendMode.COLORDODGE||'colorDodge');
   const blendLabel=opt.blendMode==='screen'?'滤色':'颜色减淡';
   const group=await doc.createLayerGroup({
     name:'星点分层塑型组 · '+blendLabel,blendMode,opacity:100,fromLayers:[innerLayer,outerLayer,baseStar]
   });
   // Guarantee strict order top -> bottom inside group: innerLayer -> outerLayer -> baseStar
   const orderKids=()=>{
     const kids=Array.from(group.layers||[]);
     return {kids,iIn:kids.findIndex(l=>l.id===innerLayer.id),iOut:kids.findIndex(l=>l.id===outerLayer.id),iBase:kids.findIndex(l=>l.id===baseStar.id)};
   };
   let ord=orderKids();
   if(ord.iIn>ord.iOut&&ord.iOut>=0)await innerLayer.move(outerLayer,C.ElementPlacement.PLACEBEFORE);
   ord=orderKids();
   if(ord.iBase>=0&&ord.iOut>=0&&ord.iBase<ord.iOut)await outerLayer.move(baseStar,C.ElementPlacement.PLACEBEFORE);

   await writeMaskTiles(doc,innerLayer.id,maskGrid,bgField,bitDepth,0,ctx,.70,.29,'写入银河色阶蒙版');
   progress(ctx,1,"三层星点塑型组已建立");
   okay=true;
   return {group,innerLayer,outerLayer,baseStar};
 }finally{await ctrl.resumeHistory(sid,okay)}
}

async function encode(src,base,starBase,selBuf,bgField,box,stars,opt,on,solo=false,mask=false){
 const raw=new Uint8Array(base.length);
 if(mask){
   const gs=opt.gradSub===undefined?0:opt.gradSub;
   for(let y=0;y<box.h;y++)for(let x=0;x<box.w;x++){
     const p=y*box.w+x,j=p*3;
     const cr=base[j]/65535,cg=base[j+1]/65535,cb=base[j+2]/65535;
     const cy=.24*cr+.52*cg+.24*cb;
     const sy=starBase?(.24*starBase[j]+.52*starBase[j+1]+.24*starBase[j+2])/65535:0;
     const bgRaw=Math.max(0,cy-sy);
     const gVal=bgField&&bgField.finalized?StarSoft.sampleGrid(bgField.grad,bgField.gw,bgField.gh,bgField.w,bgField.h,box.x+x,box.y+y):0;
     let w=StarSoft.levelsWeight(Math.max(0,bgRaw-gs*gVal),opt)*(1-StarSoft.haFactor(cr,cg,cb));
     if(selBuf)w*=selBuf[p]/255;
     const v=Math.round(255*w);
     raw[j]=v;raw[j+1]=v;raw[j+2]=v;
   }
   for(const s of stars){
     const u=s.x-box.x,v=s.y-box.y,rad=Math.max(6,Math.round(s.r*1.8));
     if(u+rad<0||v+rad<0||u-rad>=box.w||v-rad>=box.h)continue;
     for(let a=0;a<32;a++){
       const px=Math.round(u+rad*Math.cos(a*Math.PI/16)),py=Math.round(v+rad*Math.sin(a*Math.PI/16));
       if(px<0||px>=box.w||py<0||py>=box.h)continue;
       const j=(py*box.w+px)*3;
       raw[j]=64;raw[j+1]=215;raw[j+2]=255;
     }
   }
 }else{
   const fx=(on||solo)?StarSoft.paint(stars,box,opt).rgb:null;
   for(let i=0;i<base.length;i++)raw[i]=solo?Math.min(255,Math.round(fx[i]*1020/65535)):Math.round(255*(1-(1-base[i]/65535)*(1-(fx?fx[i]/65535:0))));
 }
 const im=await imaging.createImageDataFromBuffer(raw,{width:box.w,height:box.h,components:3,componentSize:8,chunky:true,colorSpace:'RGB',colorProfile:src.profile});
 try{return 'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})}finally{im.dispose()}
}
async function encodeMaskBW(src,bgField,opt,isAdj){
 const {gw,gh}=bgField;
 const maskGrid=StarSoft.buildMaskGrid(bgField,opt);
 const raw=new Uint8Array(gw*gh*3);
 const prot=isAdj?(opt.protect===undefined?.78:opt.protect):1;
 for(let i=0;i<gw*gh;i++){
   const m=maskGrid[i],j=i*3;
   const v=Math.round(255*(isAdj?(1-prot*m):m));
   raw[j]=v;raw[j+1]=v;raw[j+2]=v;
 }
 const im=await imaging.createImageDataFromBuffer(raw,{width:gw,height:gh,components:3,componentSize:8,chunky:true,colorSpace:'RGB',colorProfile:src.profile});
 try{return 'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})}finally{im.dispose()}
}

async function unifiedDialog(src,data){
 const {all,bgField,selActive,softReady}=data;
 const initSoftPreset=softReady?StarSoft.suggestPreset(all):'auto';
 const useMultiPass=Boolean(src.starGroup||(src.clipped&&src.clipped.length));
 const isAdj=src.splitMode==='adjust'&&Boolean(src.adjustLayer);
 const isGroupMask=src.splitMode==='groupMask'&&Boolean(src.maskTarget);
 const isUnscreen=src.splitMode==='unscreen';
 const aspect=bgField.gh/bgField.gw;
 const pvW=aspect>1?Math.max(120,Math.round(260/aspect)):280;
 const pvH=aspect>1?260:Math.max(120,Math.round(280*aspect));
 const d=document.createElement('dialog');
 d.innerHTML=`<div style="padding:16px;width:658px;">
 <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-bottom:10px">
  <div style="display:flex;flex-direction:row;align-items:center;">
   <sp-heading size="S" style="margin-right:12px">StarSoft 0.3.2</sp-heading>
   <sp-button size="s" variant="secondary" id="tab_soft" style="margin-right:4px">亮星柔焦</sp-button>
   <sp-button size="s" variant="secondary" id="tab_mask">银河蒙版 / 星层分离</sp-button>
  </div>
  <sp-detail id="n"></sp-detail>
 </div>

 <div id="pane_soft" style="display:flex;flex-direction:row;">
  <div style="width:284px;margin-right:18px">
   <div style="width:280px;height:280px;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="spot" width="280" height="280"></div>
   <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;margin-top:8px">
    <sp-button variant="secondary" id="prev">上一颗</sp-button><sp-body id="number"></sp-body><sp-button variant="secondary" id="next">下一颗</sp-button></div>
   <sp-body size="XS" id="pos" style="margin-top:6px"></sp-body>
   <sp-body size="XS" id="bginfo" style="margin-top:2px"></sp-body>
   <div style="margin-top:10px">
    <div style="display:flex;flex-direction:row;justify-content:space-between"><sp-checkbox id="on" checked>预览柔焦效果</sp-checkbox><sp-checkbox id="only">仅看星点层</sp-checkbox></div>
    <div style="display:flex;flex-direction:row;justify-content:space-between"><sp-checkbox id="solo">只看光晕 ×4</sp-checkbox><sp-checkbox id="mask">背景色阶权重</sp-checkbox></div>
   </div>
  </div>
  <div style="width:322px;">
   <sp-body id="amtlabel">柔焦强度　240%</sp-body>
   <sp-slider id="amt" min="0" max="500" value="240" step="1" style="width:312px;"></sp-slider>
   <sp-body id="sizelabel">扩散范围　1.25 ×</sp-body>
   <sp-slider id="size" min="55" max="200" value="125" step="1" style="width:312px;"></sp-slider>
   <sp-body id="sellabel">亮星门槛　4.0</sp-body>
   <sp-slider id="sel" min="15" max="100" value="40" step="1" style="width:312px;"></sp-slider>
   <sp-divider size="S" style="margin-top:6px;margin-bottom:8px"></sp-divider>
   <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-bottom:6px">
    <sp-body size="S">银河色阶补偿${selActive?' · 选区':''}</sp-body>
    <div style="display:flex;flex-direction:row;">
     <sp-button size="s" variant="secondary" id="p_auto" style="margin-right:3px">通用</sp-button>
     <sp-button size="s" variant="secondary" id="p_summer" style="margin-right:3px">夏银拱</sp-button>
     <sp-button size="s" variant="secondary" id="p_winter" style="margin-right:3px">冬银拱</sp-button>
     <sp-button size="s" variant="secondary" id="p_off">关闭</sp-button>
    </div>
   </div>
   <sp-body id="bgboostlabel">背景补偿　100%</sp-body>
   <sp-slider id="bgboost" min="0" max="200" value="100" step="1" style="width:312px;"></sp-slider>
   <sp-body id="bgblklabel">色阶黑场　20%</sp-body>
   <sp-slider id="bgblk" min="0" max="75" value="20" step="1" style="width:312px;"></sp-slider>
   <sp-body id="bggamlabel">色阶灰场　1.22</sp-body>
   <sp-slider id="bggam" min="40" max="250" value="122" step="1" style="width:312px;"></sp-slider>
   <sp-body id="bgwhtlabel">色阶白场　58%</sp-body>
   <sp-slider id="bgwht" min="15" max="98" value="58" step="1" style="width:312px;"></sp-slider>
   <sp-body id="gradlabel">去渐变 / 气辉　0%</sp-body>
   <sp-slider id="grad" min="0" max="100" value="0" step="1" style="width:312px;"></sp-slider>
   <sp-button id="reset" variant="secondary" style="margin-top:6px;">恢复默认</sp-button>
  </div>
 </div>

 <div id="pane_mask" style="display:none;flex-direction:row;">
  <div style="width:284px;margin-right:18px">
   <div style="width:280px;height:280px;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="mpv" width="${pvW}" height="${pvH}"></div>
   <sp-body size="XS" id="mhint" style="margin-top:8px"></sp-body>
  </div>
  <div style="width:322px;">
   <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-bottom:6px">
    <sp-body size="S">银河蒙版色阶${selActive?' · 选区':''}</sp-body>
    <div style="display:flex;flex-direction:row;">
     <sp-button size="s" variant="secondary" id="mp_auto" style="margin-right:4px">通用</sp-button>
     <sp-button size="s" variant="secondary" id="mp_summer" style="margin-right:4px">夏银拱</sp-button>
     <sp-button size="s" variant="secondary" id="mp_winter">冬银拱</sp-button>
    </div>
   </div>
   ${isAdj&&!src.starGroup?`<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-bottom:6px">
    <sp-body size="S">输出方式</sp-body>
    <div style="display:flex;flex-direction:row;">
     <sp-button size="s" variant="accent" id="m_adj" style="margin-right:4px">写入缩星蒙版</sp-button>
     <sp-button size="s" variant="secondary" id="m_split">三层星点分组</sp-button>
    </div></div>`:''}
   <div id="prot_wrap" style="display:${isAdj?'block':'none'}">
    <sp-body id="mprotlabel">银河保护强度　78%</sp-body>
    <sp-slider id="mprot" min="10" max="100" value="78" step="1" style="width:312px;"></sp-slider>
   </div>
   <sp-body id="mblklabel">色阶黑场　20%</sp-body>
   <sp-slider id="mblk" min="0" max="75" value="20" step="1" style="width:312px;"></sp-slider>
   <sp-body id="mgamlabel">色阶灰场　1.22</sp-body>
   <sp-slider id="mgam" min="40" max="250" value="122" step="1" style="width:312px;"></sp-slider>
   <sp-body id="mwhtlabel">色阶白场　58%</sp-body>
   <sp-slider id="mwht" min="15" max="98" value="58" step="1" style="width:312px;"></sp-slider>
   <sp-body id="mgradlabel">去渐变 / 气辉　0%</sp-body>
   <sp-slider id="mgrad" min="0" max="100" value="0" step="1" style="width:312px;"></sp-slider>
   <sp-body id="msmolabel">蒙版羽化平滑　5</sp-body>
   <sp-slider id="msmo" min="0" max="24" value="5" step="1" style="width:312px;"></sp-slider>
   <div id="blend_wrap" style="display:${(isAdj||isGroupMask)?'none':'flex'};flex-direction:row;justify-content:space-between;align-items:center;margin-top:8px">
    <sp-body size="S">星点组混合模式</sp-body>
    <div style="display:flex;flex-direction:row;">
     <sp-button size="s" variant="secondary" id="b_dodge" style="margin-right:4px">颜色减淡</sp-button>
     <sp-button size="s" variant="secondary" id="b_screen">滤色</sp-button>
    </div>
   </div>
  </div>
 </div>

 <sp-divider size="S" style="margin-top:10px;margin-bottom:6px"></sp-divider>
 <sp-body id="status" size="XS">正在读取…</sp-body>
 <div style="display:flex;flex-direction:row;justify-content:flex-end;margin-top:10px">
  <sp-button id="cancel" variant="secondary">取消</sp-button>
  <sp-button id="apply" variant="cta" style="margin-left:8px">生成柔焦层</sp-button>
 </div></div>`;
 document.body.appendChild(d);
 const $=key=>d.querySelector('#'+key);
 let activeTab=(src.defaultTab==='soft'&&softReady)?'soft':'mask';
 let i=0,chosen=[],value=null,token=0,busy=false,applied=0,alive=true,cache=null;
 let softPreset=initSoftPreset,maskPreset='auto',maskAction=isAdj?'adjust':(isGroupMask?'groupMask':src.splitMode);
 let blendChoice=isUnscreen?'screen':'dodge',ready=false,prevChoiceKey='';
 let arch={hiProtect:.74,tailTrim:0,densityGate:0};
 const cropSize=Math.min(src.w,src.h,280);
 $('spot').width=cropSize;$('spot').height=cropSize;$('on').checked=true;

 function syncTabUI(){
   const onSoft=activeTab==='soft';
   $('pane_soft').style.display=onSoft?'flex':'none';
   $('pane_mask').style.display=onSoft?'none':'flex';
   $('tab_soft').variant=onSoft?'accent':'secondary';
   $('tab_mask').variant=onSoft?'secondary':'accent';
   $('tab_soft').disabled=!softReady;
   if(isAdj&&!src.starGroup){
     $('m_adj').variant=maskAction==='adjust'?'accent':'secondary';
     $('m_split').variant=maskAction!=='adjust'?'accent':'secondary';
     $('prot_wrap').style.display=maskAction==='adjust'?'block':'none';
     $('blend_wrap').style.display=maskAction==='adjust'?'none':'flex';
   }
   $('b_dodge').variant=blendChoice==='dodge'?'accent':'secondary';
   $('b_screen').variant=blendChoice==='screen'?'accent':'secondary';
   $('apply').textContent=onSoft?'生成柔焦层':(maskAction==='adjust'?'写入缩星保护蒙版':(maskAction==='groupMask'?'更新组内银河蒙版':'生成三层星点组'));
   $('mhint').textContent=maskAction==='adjust'
     ?'黑白蒙版预览：白色 = 保持强缩星（银河外），深灰/黑 = 减弱缩星（保护银河星点）。写入后可直接用画笔在「'+src.adjustLayer.name+'」蒙版上精修。'
     :(maskAction==='groupMask'?'黑白蒙版预览：白色 = 银河内星层区，黑色 = 银河外星层区。将直接更新组内「'+src.maskTarget.name+'」的 16 位蒙版。':'黑白蒙版预览：白色 = 银河内星层区，黑色 = 银河外星层区。三层星点（银河内 + 银河外 + 原始备份）将统一归入同一星点塑型组。');
 }
 function applySoftPreset(name){
   const p=StarSoft.resolvePreset(name,all);
   softPreset=name;
   arch={hiProtect:p.hiProtect,tailTrim:p.tailTrim,densityGate:p.densityGate};
   $('bgboost').value=Math.round(p.bgBoost*100);
   $('bgblk').value=Math.round(p.bgBlack*100);
   $('bggam').value=Math.round(p.bgGamma*100);
   $('bgwht').value=Math.round(p.bgWhite*100);
   $('grad').value=Math.round(p.gradSub*100);
   for(const k of ['auto','summer','winter','off'])$('p_'+k).variant=(softPreset===k?'accent':'secondary');
 }
 function applyMaskPreset(name){
   const p=StarSoft.resolvePreset(name,bgField);
   maskPreset=name;
   $('mblk').value=Math.round(p.bgBlack*100);
   $('mgam').value=Math.round(p.bgGamma*100);
   $('mwht').value=Math.round(p.bgWhite*100);
   $('mgrad').value=Math.round(p.gradSub*100);
   $('msmo').value=Math.round(p.smoothness);
   for(const k of ['auto','summer','winter'])$('mp_'+k).variant=(maskPreset===k?'accent':'secondary');
 }
 function getSoftOpts(){
   const bgBlack=Number($('bgblk').value)/100;
   const bgWhite=Math.max(bgBlack+.05,Number($('bgwht').value)/100);
   return {
     range:Number($('size').value)/100,amount:Number($('amt').value)/100,threshold:Number($('sel').value)/10,
     model:"moffat",bgBoost:Number($('bgboost').value)/100,bgBlack,bgGamma:Number($('bggam').value)/100,
     bgWhite,gradSub:Number($('grad').value)/100,hiProtect:arch.hiProtect,tailTrim:arch.tailTrim,densityGate:arch.densityGate
   };
 }
 function getMaskOpts(){
   const bgBlack=Number($('mblk').value)/100;
   const bgWhite=Math.max(bgBlack+.05,Number($('mwht').value)/100);
   return {
     bgBlack,bgWhite,bgGamma:Number($('mgam').value)/100,gradSub:Number($('mgrad').value)/100,
     smoothness:Number($('msmo').value),protect:maskAction==='adjust'?Number($('mprot').value)/100:0,
     blendMode:blendChoice,maskAction
   };
 }
 async function refresh(){
  if(busy||!alive)return;
  busy=true;
  while(alive&&applied!==token){
   applied=token;
   try{
    if(activeTab==='mask'){
      const mo=getMaskOpts();
      const url=await encodeMaskBW(src,bgField,mo,maskAction==='adjust');
      if(!alive||applied!==token)continue;
      $('mpv').src=url;
      $('n').textContent=maskAction==='adjust'?'目标：'+src.adjustLayer.name:(maskAction==='groupMask'?'更新蒙版：'+src.maskTarget.name:(isUnscreen?'双层反滤色模式':'三层星点塑型组'));
      $('status').textContent=maskAction==='adjust'?'基于缩星后画面生成 16 位反向保护蒙版，写入后可继续用黑白画笔精修。':'三层星点（银河内 + 银河外 + 原始备份）统一放入星点塑型组，完整支持单步撤销。';
      ready=true;
    }else{
      const opt=getSoftOpts(),only=$('only').checked,display=$('on').checked,solo=$('solo').checked,mask=$('mask').checked;
      $('on').disabled=solo||mask;$('only').disabled=solo||mask;$('solo').disabled=mask;
      const choiceKey=[opt.threshold,opt.bgBoost,opt.bgBlack,opt.bgGamma,opt.bgWhite,opt.gradSub,opt.hiProtect,opt.tailTrim].join('/');
      if(choiceKey!==prevChoiceKey){
        const prevStar=chosen[i];
        chosen=StarSoft.choose(all,opt);
        prevChoiceKey=choiceKey;
        if(prevStar&&chosen.length){
          const keep=chosen.findIndex(s=>Math.hypot(s.x-prevStar.x,s.y-prevStar.y)<4);
          i=keep>=0?keep:0;
        }else i=0;
      }
      $('n').textContent='入选 '+chosen.length+' 颗'+(src.starGroup?' · 全星组':(useMultiPass?' · 含缩星':''));
      if(chosen.length===0){
        $('status').textContent='没有达到门槛的星点，请向左调低亮星门槛。';
        $('number').textContent='0 / 0';$('pos').textContent='';$('bginfo').textContent='';$('spot').style.visibility='hidden';ready=false;continue
      }
      i=(i+chosen.length)%chosen.length;
      let s=chosen[i],r=cropSize;
      const box={x:Math.min(src.w-r,Math.max(0,Math.round(s.x-r/2))),y:Math.min(src.h-r,Math.max(0,Math.round(s.y-r/2))),w:r,h:r};
      const needComp=!only||mask,needStar=only||mask;
      const key=[box.x,box.y,needComp?1:0,needStar?1:0].join('/');
      if(!cache||cache.key!==key){
        const compData=needComp?await pixels(src,box,true):null;
        const starData=needStar?(useMultiPass?await withIsolatedStars(src,()=>pixels(src,box,true)):await pixels(src,box,false)):null;
        const selData=mask&&selActive?await selectionTile(src,box,true):null;
        cache={key,compData,starData,selData};
      }
      const baseData=mask?cache.compData:(only?cache.starData:cache.compData);
      const url=await encode(src,baseData,cache.starData,cache.selData,bgField,box,chosen,opt,display,solo,mask);
      if(!alive||applied!==token)continue;
      $('spot').style.visibility='visible';$('spot').src=url;
      $('number').textContent=(i+1)+' / '+chosen.length;
      $('pos').textContent='100%  ·  X '+Math.round(s.x)+'   Y '+Math.round(s.y)+'   半径 '+s.r.toFixed(1)+' px';
      const bgPct=Math.round((s.bgEff===undefined?s.bg||0:s.bgEff)*100),lvlPct=Math.round((s.bgWeight||0)*100),sg=(s.screenGain||1).toFixed(2);
      const selTag=selActive?' · 选区 '+Math.round((s.sel||0)*100)+'%':'';
      $('bginfo').textContent=opt.bgBoost>0?'背景 '+bgPct+'% · 权重 '+lvlPct+'% · 增益 ×'+sg+selTag:'背景 '+bgPct+'% · 背景补偿已关闭';
      $('status').textContent=mask?'背景色阶权重预览 · 亮区表示补偿生效，青圈标出入选亮星。':(solo?'仅预览光晕 · 亮度放大 4 倍，实际输出按滑块强度。':(only?'星层':'合成')+'局部 · '+(display?'柔焦后':'原图')+'　'+(opt.amount===0?'强度为零，请提高强度。':'基于组内全部星点新建独立滤色层，不包含背景。'));
      ready=opt.amount>0;
    }
   }catch(err){if(alive){$('status').textContent='预览失败：'+err.message;ready=false;}}
  }
  busy=false;if(alive)$('apply').disabled=!ready;
 }
 function update(){
   if(!alive)return;
   if(Number($('bgwht').value)<Number($('bgblk').value)+5)$('bgwht').value=Number($('bgblk').value)+5;
   if(Number($('mwht').value)<Number($('mblk').value)+5)$('mwht').value=Number($('mblk').value)+5;
   token++;ready=false;$('apply').disabled=true;
   const o=getSoftOpts(),mo=getMaskOpts();
   $('amtlabel').textContent='柔焦强度　'+Math.round(o.amount*100)+'%';
   $('sizelabel').textContent='扩散范围　'+o.range.toFixed(2)+' ×';
   $('sellabel').textContent='亮星门槛　'+o.threshold.toFixed(1);
   $('bgboostlabel').textContent='背景补偿　'+Math.round(o.bgBoost*100)+'%';
   $('bgblklabel').textContent='色阶黑场　'+Math.round(o.bgBlack*100)+'%';
   $('bggamlabel').textContent='色阶灰场　'+o.bgGamma.toFixed(2);
   $('bgwhtlabel').textContent='色阶白场　'+Math.round(o.bgWhite*100)+'%';
   $('gradlabel').textContent='去渐变 / 气辉　'+Math.round(o.gradSub*100)+'%';
   if(isAdj)$('mprotlabel').textContent='银河保护强度　'+Math.round(mo.protect*100)+'%';
   $('mblklabel').textContent='色阶黑场　'+Math.round(mo.bgBlack*100)+'%';
   $('mgamlabel').textContent='色阶灰场　'+mo.bgGamma.toFixed(2);
   $('mwhtlabel').textContent='色阶白场　'+Math.round(mo.bgWhite*100)+'%';
   $('mgradlabel').textContent='去渐变 / 气辉　'+Math.round(mo.gradSub*100)+'%';
   $('msmolabel').textContent='蒙版羽化平滑　'+mo.smoothness;
   syncTabUI();
   refresh();
 }
 applySoftPreset(initSoftPreset);
 applyMaskPreset('auto');
 $('tab_soft').addEventListener('click',()=>{if(softReady){activeTab='soft';update()}});
 $('tab_mask').addEventListener('click',()=>{activeTab='mask';update()});
 for(const id of ['amt','size','sel','only','on','solo','mask'])$(id).addEventListener('change',update);
 for(const id of ['amt','size','sel'])$(id).addEventListener('input',update);
 const onManualSoft=()=>{if(softPreset!=='custom'){softPreset='custom';for(const k of ['auto','summer','winter','off'])$('p_'+k).variant='secondary';}update()};
 for(const id of ['bgboost','bgblk','bggam','bgwht','grad']){$(id).addEventListener('change',onManualSoft);$(id).addEventListener('input',onManualSoft)}
 for(const k of ['auto','summer','winter','off'])$('p_'+k).addEventListener('click',()=>{applySoftPreset(k);update()});
 const onManualMask=()=>{if(maskPreset!=='custom'){maskPreset='custom';for(const k of ['auto','summer','winter'])$('mp_'+k).variant='secondary';}update()};
 for(const id of ['mprot','mblk','mgam','mwht','mgrad','msmo']){$(id).addEventListener('change',onManualMask);$(id).addEventListener('input',onManualMask)}
 for(const k of ['auto','summer','winter'])$('mp_'+k).addEventListener('click',()=>{applyMaskPreset(k);update()});
 if(isAdj&&!src.starGroup){
   $('m_adj').addEventListener('click',()=>{maskAction='adjust';update()});
   $('m_split').addEventListener('click',()=>{maskAction='single';update()});
 }
 $('b_dodge').addEventListener('click',()=>{blendChoice='dodge';update()});
 $('b_screen').addEventListener('click',()=>{blendChoice='screen';update()});
 $('prev').addEventListener('click',()=>{i--;update()});$('next').addEventListener('click',()=>{i++;update()});
 $('reset').addEventListener('click',()=>{$('amt').value=240;$('size').value=125;$('sel').value=40;$('on').checked=true;$('only').checked=false;$('solo').checked=false;$('mask').checked=false;applySoftPreset(initSoftPreset);update()});
 $('apply').addEventListener('click',()=>{
   if(!ready||busy)return;
   value=activeTab==='soft'?{action:'soft',chosen,opt:getSoftOpts()}:{action:'mask',opt:getMaskOpts()};
   d.close('apply');
 });
 $('cancel').addEventListener('click',()=>d.close('cancel'));
 try{
   const shown=d.uxpShowModal({title:'StarSoft  0.3.2   /   '+String(src.doc.name).slice(0,24)+'   /   '+String(src.layer.name).slice(0,28),resize:'none',size:{width:698,height:720}});
   update();await shown;
 }finally{alive=false;d.remove()}
 return value;
}

async function starMain(ctx){
 const src=detectContext(),data=await analyzeAll(src,ctx);
 const choice=await unifiedDialog(src,data);
 if(!choice)return;
 if(choice.action==='mask')return await applyMaskOrSplit(src,ctx,data.bgField,choice.opt);
 return await addLayer(src,ctx,choice.chosen,choice.opt);
}

require("uxp").entrypoints.setup({
 commands:{
   starSoft:async()=>{try{await ps.core.executeAsModal(starMain,{commandName:"星点柔焦",interactive:true})}catch(e){if(e.number!==9&&e.message!=="已取消")await app.showAlert("StarSoft · "+e.message)}}
 }
});
