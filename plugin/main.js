// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
const StarSoft = require("./engine.js");
// StarSoft | Photoshop 25+, guided 3-step panel: ① Milky Way zoned shrink → ② bright-star boost group → ③ post-shrink star softening
const ps=require("photoshop"), {app,imaging,constants:C}=ps;
const VERSION='0.8.6';
const SRGB_PROFILE='sRGB IEC61966-2.1';
function check(test,msg){if(!test)throw new Error(msg)}
function errorText(e){
 const message=typeof e==='string'?e:e&&(e.message||e.description||e.reason);
 const code=typeof e==='number'?e:e&&(e.number??e.result??e.code);
 const detail=typeof message==='string'&&message.trim()&&message!=='undefined'?message:'Photoshop 未返回错误详情';
 return detail+(code!=null?'（错误码 '+code+'）':'');
}
function cancelled(e){return Boolean(e&&(e.number===9||e.message==='已取消'||e==='已取消'))}
async function reportStarError(e){
 if(!cancelled(e))await app.showAlert('StarSoft '+VERSION+' · '+errorText(e));
}
const BLENDS={screen:['SCREEN','screen','滤色'],dodge:['COLORDODGE','colorDodge','颜色减淡'],linearDodge:['LINEARDODGE','linearDodge','线性减淡(添加)'],lighten:['LIGHTEN','lighten','变亮'],lighterColor:['LIGHTERCOLOR','lighterColor','浅色']};
const BLEND_ORDER=['screen','dodge','linearDodge','lighten','lighterColor'];
function blendConst(k){const b=BLENDS[k]||BLENDS.screen;return C.BlendMode[b[0]]||b[1]}
function blendLabel(k){return (BLENDS[k]||BLENDS.screen)[2]}
const BOOST_RE=/^星点强化组/;
const DAB_MASK_RE=/^圆斑蒙版/;
const HALO_RE=/^星点柔焦 ·/;
const HALO_GROUP_NAME_RE=/^星点柔焦|柔光组|柔焦组/;
function haloOwnerId(name){
  const m=String(name||'').match(/^星点柔焦 · #(\d+) ·/);
  return m?Number(m[1]):null;
}
function isPureHaloGroup(group,refId=null,otherStarIds=null){
  if(!isGroup(group))return false;
  const gName=String(group.name||'');
  if(BOOST_RE.test(gName)||DAB_MASK_RE.test(gName)||/^星点分层塑型组/.test(gName))return false;
  if(refId!==null&&group.id===refId)return false;
  let ownHalo=0,anyHalo=0,otherPixel=0,otherSchemeHalo=0;
  function walk(layers){
    for(const l of Array.from(layers||[])){
      if(!l)continue;
      if(isGroup(l)){walk(l.layers);continue;}
      const isPixelOrSO=l.kind===C.LayerKind.NORMAL||(C.LayerKind.SMARTOBJECT!==undefined&&l.kind===C.LayerKind.SMARTOBJECT);
      if(!isPixelOrSO)continue;
      if(l.isClippingMask)continue;
      const nm=String(l.name||'');
      if(l.kind===C.LayerKind.NORMAL&&HALO_RE.test(nm)){
        anyHalo++;
        const oid=haloOwnerId(nm);
        if(refId!==null&&oid!==null&&oid!==refId&&otherStarIds&&otherStarIds.has(oid))otherSchemeHalo++;
        else ownHalo++;
      }else{
        otherPixel++;
      }
    }
  }
  walk(group.layers);
  if(otherSchemeHalo>0&&ownHalo===0)return false;
  if(otherPixel===0){
    if(refId!==null&&ownHalo>0&&otherSchemeHalo===0)return true;
    if(refId===null&&anyHalo>0)return true;
  }
  // Also recognize a non-empty user-named halo folder (e.g. 「柔光组」「柔焦组」) unless it belongs to another active scheme.
  return HALO_GROUP_NAME_RE.test(gName)&&otherSchemeHalo===0&&Array.from(group.layers||[]).length>0;
}
function findPureHaloGroupAncestor(layer){
  let cur=layer;
  while(cur){
    if(isGroup(cur)&&isPureHaloGroup(cur))return cur;
    cur=cur.parent&&cur.parent.id!==undefined?cur.parent:null;
  }
  return null;
}
function otherSiblingStarIds(sibs,ref){
  return new Set(sibs.filter(l=>l&&l.id!==ref.id&&!l.isClippingMask&&!HALO_RE.test(String(l.name||''))&&!isPureHaloGroup(l)&&(l.kind===C.LayerKind.NORMAL||isGroup(l))).map(l=>l.id));
}
function isOwnHaloSibling(cur,refId,otherIds,onlyOwn=true){
  if(!cur||cur.isClippingMask||cur.id===refId)return false;
  const nm=String(cur.name||'');
  if(HALO_RE.test(nm)){
    if(!onlyOwn)return true;
    const oid=haloOwnerId(nm);
    return !(oid!==null&&oid!==refId&&otherIds&&otherIds.has(oid));
  }
  if(isGroup(cur))return onlyOwn?isPureHaloGroup(cur,refId,otherIds):isPureHaloGroup(cur,null,null);
  return false;
}
function findVisibleOwnHalos(doc,ref){
  if(!ref)return [];
  const sibs=siblingsOf(doc,ref),otherIds=otherSiblingStarIds(sibs,ref),out=[];
  for(const l of sibs){
    if(!l||!l.visible||l.isClippingMask||l.id===ref.id)continue;
    const nm=String(l.name||'');
    if(HALO_RE.test(nm)){
      const oid=haloOwnerId(nm);
      if(oid!==null&&oid!==ref.id&&otherIds.has(oid))continue;
      if(oid===null&&/色相饱和度/.test(nm))continue;
      out.push(l);
    }else if(isPureHaloGroup(l,ref.id,otherIds)){
      out.push(l);
    }
  }
  return out;
}
function isHelperAboveStar(l){
  return Boolean(l&&(l.isClippingMask||(isGroup(l)&&DAB_MASK_RE.test(String(l.name||'')))||(!l.visible&&l.kind!==C.LayerKind.NORMAL&&!isGroup(l))));
}
function siblingsOf(doc,l){return Array.from(l.parent&&l.parent.layers?l.parent.layers:doc.layers)}
function findAncestor(layer,re){
  let cur=layer;
  while(cur){
    if(isGroup(cur)&&re.test(String(cur.name||'')))return cur;
    cur=cur.parent&&cur.parent.id!==undefined?cur.parent:null;
  }
  return null;
}
function multiPass(src){return Boolean(src.starGroup||(src.clipped&&src.clipped.length)||src.boostGroup)}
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
// Attach the visible 「星点强化组」 stacked above the star source (step ② output) so step ③ reads boosted stars,
// skipping clipped adjustment layers, standalone 「圆斑蒙版」 groups, and hidden adjustment layers in between.
function attachBoost(src){
  src.boostGroup=null;src.hiddenBoostGroup=null;src.boostCandidate=null;src.allBoostGroups=[];src.boostExists=false;src.baseAnchor=src.topAnchor;
  if(src.splitMode==='difference'||!src.topAnchor)return src;
  const sibs=siblingsOf(src.doc,src.topAnchor);
  const k=sibs.findIndex(l=>l.id===src.topAnchor.id);
  let top=null,preferred=null;
  for(let j=k-1;j>=0;j--){
    const l=sibs[j];
    if(isGroup(l)&&BOOST_RE.test(String(l.name||''))){
      src.boostExists=true;top=l;src.allBoostGroups.push(l);
      if(l.visible){
        if(src.preferredBoostId&&l.id===src.preferredBoostId)preferred=l;
        src.boostGroup=l;
      }else{
        src.hiddenBoostGroup=l;
      }
      continue;
    }
    if(isHelperAboveStar(l)){
      if(top&&l.isClippingMask)top=l;
      continue;
    }
    break;
  }
  if(preferred)src.boostGroup=preferred;
  src.boostCandidate=src.boostGroup||src.hiddenBoostGroup||null;
  if(top){
    src.topAnchor=top;
    if(!src.hasDupHalo){
      const id=(src.starGroup||src.layer).id;
      src.hasDupHalo=sibs.some(l=>l.name.indexOf('星点柔焦 · #'+id+' ·')===0&&l.visible);
    }
  }
  return src;
}
// Resolve once per launch, never by file name or the active layer after a visibility change.
function firstBackground(doc,group){
 const stack=siblingsOf(doc,group),at=stack.findIndex(l=>l.id===group.id);
 if(at<0)return null;
 return stack.slice(at+1).find(l=>l.visible&&!l.isClippingMask&&
   (l.kind===C.LayerKind.NORMAL||(C.LayerKind.SMARTOBJECT!==undefined&&l.kind===C.LayerKind.SMARTOBJECT))&&
   !/^星点柔焦 ·|^原始星点|^银河[内外]星层/.test(l.name))||null;
}
function detectContext(){
  const src=detectBase();
  if(src.starGroup){
    src.previewBg=firstBackground(src.doc,src.starGroup);
    // Hidden clips still belong to the group. Keep the complete chain intact
    // and search for a boost group starting above its topmost clip.
    const stack=siblingsOf(src.doc,src.starGroup);
    const at=stack.findIndex(l=>l.id===src.starGroup.id);
    check(at>=0,'无法定位星点组，请重新选择星点组。');
    for(let i=at-1;i>=0&&stack[i].isClippingMask;i--)src.clipped.push(stack[i]);
    if(src.clipped.length)src.topAnchor=src.clipped[src.clipped.length-1];
  }
  attachBoost(src);
  src.visibleHalos=src.splitMode==='difference'?[]:findVisibleOwnHalos(src.doc,src.starGroup||src.layer);
  src.hasDupHalo=Boolean(src.hasDupHalo||src.visibleHalos.length>0);
  return src;
}
function detectBase(){
 const base=commonDoc(),{doc}=base;
 const sel=Array.from(doc.activeLayers);
 check(sel.length===1||sel.length===2,"请选择：星点分层塑型组、星点层、缩星曲线/调整层，或同时选择 2 层（有星图 + 去星图）。");
 if(sel.length===2){
   for(const l of sel){
     check(l.kind===C.LayerKind.NORMAL,"双层差值模式请选择 2 层普通像素层（有星原图 + 去星图，顺序不限）。");
     check(!l.isClippingMask,"请不要选择剪贴层。");
     check(!/^星点柔焦 ·/.test(l.name),"请不要选择柔焦输出层。");
   }
   const a=sel[0],b=sel[1];
   const sibs=Array.from(a.parent?a.parent.layers:doc.layers);
   const ia=sibs.findIndex(l=>l.id===a.id),ib=sibs.findIndex(l=>l.id===b.id);
   check(ia>=0&&ib>=0,"请在同一图层层级内选择有星图与去星图。");
   const upper=ia<ib?a:b,lower=ia<ib?b:a;
   return Object.assign(base,{splitMode:'difference',canSoft:false,defaultTab:'mask',starry:lower,starless:upper,layer:lower,starGroup:null,clipped:[],topAnchor:upper,adjustLayer:null,maskTarget:null});
 }
 let picked=sel[0];
 check(!/^星点柔焦 ·/.test(picked.name),"当前是柔焦输出层，请重新选中星点组、星点层或缩星曲线。");
 const haloGrpPicked=findPureHaloGroupAncestor(picked);
 check(!haloGrpPicked,"当前位于柔焦输出组「"+String(haloGrpPicked&&haloGrpPicked.name||'柔光组')+"」内，请重新选中星点组、星点层、星点强化组或缩星曲线。");
 // Selected the 「星点强化组」 (or a layer inside it): redirect to the star source beneath the boost stack,
 // skipping consecutive boost groups, standalone 「圆斑蒙版」 groups, clipped layers, and hidden adjustment layers.
 let preferredBoostId=null;
 const boostPicked=findAncestor(picked,BOOST_RE);
 if(boostPicked){
   if(boostPicked.visible)preferredBoostId=boostPicked.id;
   const bs=siblingsOf(doc,boostPicked);
   let j=bs.findIndex(l=>l.id===boostPicked.id)+1;
   while(j<bs.length&&((isGroup(bs[j])&&BOOST_RE.test(String(bs[j].name||'')))||isHelperAboveStar(bs[j])))j++;
   check(j<bs.length&&!bs[j].isBackgroundLayer,"星点强化组下方未找到星点分层塑型组或星点层。");
   picked=bs[j];
 }

 // Permit reopening from a normal-blend visible background layer directly supporting a unique StarSoft group
 // (never hijack a Screen/Dodge/LinearDodge star layer).
 const isNormalBlend=!picked.blendMode||picked.blendMode===C.BlendMode.NORMAL||picked.blendMode==='normal';
 if(!isGroup(picked)&&picked.visible&&!picked.isClippingMask&&isNormalBlend&&!findStarGroupAncestor(picked)){
   const matches=siblingsOf(doc,picked).filter(l=>isGroup(l)&&l.visible&&/^星点分层塑型组/.test(l.name)&&
     (firstBackground(doc,l)||{}).id===picked.id);
   if(matches.length===1)picked=matches[0];
 }
 // Also support selecting an adjustment layer clipped directly onto 「星点分层塑型组」.
 if(!isGroup(picked)&&picked.kind!==C.LayerKind.NORMAL&&picked.isClippingMask&&!findStarGroupAncestor(picked)){
   const cs=siblingsOf(doc,picked);
   let bIdx=cs.findIndex(l=>l.id===picked.id);
   while(bIdx>=0&&bIdx<cs.length-1&&cs[bIdx].isClippingMask)bIdx++;
   if(bIdx>=0&&isGroup(cs[bIdx])&&/^星点分层塑型组/.test(String(cs[bIdx].name||'')))picked=cs[bIdx];
 }
 // Case G: User selected a Star Group directly OR any layer inside 星点分层塑型组
 const group=isGroup(picked)?picked:findStarGroupAncestor(picked);
 if(group){
   check(group.visible,"请先显示所选星点图层组。");
   const gSibs=Array.from(group.parent?group.parent.layers:doc.layers);
   const hasDupHalo=gSibs.some(l=>l.name.indexOf('星点柔焦 · #'+group.id+' ·')===0&&l.visible);
   const kids=Array.from(group.layers||[]);
   const innerStar=kids.find(l=>l.kind===C.LayerKind.NORMAL&&/银河内/.test(l.name))||kids.find(l=>l.kind===C.LayerKind.NORMAL&&!l.isClippingMask)||null;
   const pickedAdj=(!isGroup(picked)&&picked.kind!==C.LayerKind.NORMAL&&!picked.isClippingMask)?picked:null;
   return Object.assign(base,{
     splitMode:pickedAdj?'adjust':'groupMask',
     canSoft:true,hasDupHalo,preferredBoostId,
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
   check(!HALO_RE.test(String(sibs[baseIdx].name||''))&&!isPureHaloGroup(sibs[baseIdx]),"当前是柔焦输出层的剪贴调整层，请重新选中星点组、星点层或缩星曲线。");
   const baseLayer=(sibs[baseIdx].kind===C.LayerKind.NORMAL&&!sibs[baseIdx].isBackgroundLayer)?sibs[baseIdx]:null;
   const clipped=[];
   if(baseLayer&&picked.isClippingMask){
     for(let k=baseIdx-1;k>=0&&sibs[k].isClippingMask;k--)clipped.push(sibs[k]);
   }
   const topAnchor=clipped.length?clipped[clipped.length-1]:(baseLayer||picked);
   const hasDupHalo=baseLayer&&sibs.some(l=>l.name.indexOf('星点柔焦 · #'+baseLayer.id+' ·')===0&&l.visible);
   const canSoft=Boolean(baseLayer&&baseLayer.visible);
   return Object.assign(base,{
     splitMode:'adjust',canSoft,hasDupHalo,preferredBoostId,defaultTab:'mask',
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
   canSoft:true,hasDupHalo,preferredBoostId,defaultTab:'soft',
   layer:picked,starGroup:null,baseStar:picked,adjustLayer:clipAdj,maskTarget:clipAdj,clipped,topAnchor
 });
}
function hasSelection(doc){
 try{return Boolean(doc.selection&&doc.selection.bounds);}catch(_){return false}
}
// Keep the computation in full-range Uint16, convert only at the host boundary.
async function getPixelsSafe(src,q){
 // Omit colorProfile first so Photoshop reads the document's native RGB profile directly
 // without rejecting custom/embedded ICC names (e.g. Siril/PixInsight/P3 profiles -> Error -26120).
 try{
   const res=await imaging.getPixels(q);
   const cp=res&&res.imageData&&res.imageData.colorProfile;
   if(cp&&typeof cp==='string'&&src&&!src.safeProfile)src.safeProfile=cp;
   return res;
 }catch(err){
   const cands=[];
   if(src&&src.profile)cands.push(src.profile);
   if(!cands.includes(SRGB_PROFILE))cands.push(SRGB_PROFILE);
   for(const cp of cands){
     try{
       const res=await imaging.getPixels(Object.assign({},q,{colorProfile:cp}));
       if(src&&!src.safeProfile)src.safeProfile=cp;
       return res;
     }catch(_){}
   }
   throw err;
 }
}
async function createRgbImageSafe(src,buf,baseOpt,forPreview=false){
 const cands=forPreview?[SRGB_PROFILE,'']:[];
 if(!forPreview){
   if(src&&src.safeProfile!==undefined&&src.safeProfile!==null)cands.push(src.safeProfile);
   if(src&&src.profile&&!cands.includes(src.profile))cands.push(src.profile);
   if(!cands.includes(''))cands.push('');
   if(!cands.includes(SRGB_PROFILE))cands.push(SRGB_PROFILE);
 }
 let lastErr=null;
 for(const cp of cands){
   try{
     const opt=Object.assign({},baseOpt,{colorProfile:cp});
     const im=await imaging.createImageDataFromBuffer(buf,opt);
     if(!forPreview&&src&&src.safeProfile===undefined)src.safeProfile=cp;
     return im;
   }catch(e){lastErr=e;}
 }
 throw lastErr;
}
async function rgbImage(src,box,channels,buf){
 const depth=src.bitDepth===8?8:16;
 const opt={width:box.w,height:box.h,components:channels,componentSize:depth,chunky:true,colorSpace:'RGB'};
 if(depth===16)opt.fullRange=true;
 else buf=Uint8Array.from(buf,v=>Math.round(v/257));
 return createRgbImageSafe(src,buf,opt,false);
}
async function putRgbTileSafe(src,doc,layerID,box,channels,buf){
 const writeOnce=async()=>{
   const im=await rgbImage(src,box,channels,buf);
   try{await imaging.putPixels({documentID:doc.id,layerID,imageData:im,targetBounds:{left:box.x,top:box.y},replace:false})}
   finally{im.dispose()}
 };
 try{await writeOnce();}
 catch(e){
   if(src&&src.safeProfile!==''){
     src.safeProfile='';
     await writeOnce();
   }else{throw e;}
 }
}
async function pixels(src,b,view=false,layerID=null){
 const q={documentID:src.doc.id,sourceBounds:{left:b.x,top:b.y,width:b.w,height:b.h},componentSize:src.bitDepth===8?8:16,colorSpace:"RGB",applyAlpha:false};
 if(!view)q.layerID=layerID===null?src.layer.id:layerID;
 const res=await getPixelsSafe(src,q),im=res.imageData;
 const result=new Uint16Array(b.w*b.h*3);
 if(!im)return result;
 try{
   if(!im.width||!im.height)return result;
   const eight=(im.componentSize||src.bitDepth)===8;
   const raw=await im.getData(eight?{chunky:true}:{chunky:true,fullRange:true});
   const a=eight?Uint16Array.from(raw,v=>v*257):raw;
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
function swapPair(src){
 const old=src.starry;
 src.layer=src.starry=src.starless;src.starless=old;
}
// Estimate which image contains stars from signed local peaks, independent
// of selection order, file names and large-scale changes in brightness.
async function identifyPair(src,ctx){
 const w=Math.min(192,src.w),h=Math.min(192,src.h);
 let upper=0,lower=0;
 const xs=new Set([.2,.5,.8].map(t=>Math.round(t*(src.w-w))));
 const ys=new Set([.2,.5,.8].map(t=>Math.round(t*(src.h-h))));
 for(const y of ys)for(const x of xs){
   if(ctx.isCancelled)throw Error('已取消');
   const box={x,y,w,h},a=await pixels(src,box,false,src.starless.id),b=await pixels(src,box,false,src.starry.id);
   const residual=new Float32Array(w*h);
   for(let p=0,i=0;p<residual.length;p++,i+=3)
     residual[p]=(a[i]-b[i]+2*(a[i+1]-b[i+1])+a[i+2]-b[i+2])/(4*65535);
   for(let j=4;j<h-4;j++)for(let i=4;i<w-4;i++){
     const p=j*w+i;
     const d=residual[p]-.25*(residual[p-4]+residual[p+4]+residual[p-4*w]+residual[p+4*w]);
     const v=Math.min(.4,Math.abs(d))-.02;
     if(v<=0)continue;
     if(d>0)upper+=v*v*v;else lower+=v*v*v;
   }
 }
 src.pairCertain=Math.max(upper,lower)>.0001+1.5*Math.min(upper,lower);
 if(upper>lower)swapPair(src);
}
async function selectionTile(src,b,selActive){
 if(!selActive)return null;
 check(typeof imaging.getSelection==='function','无法读取当前选区。请检查 Photoshop 版本，或取消选区后重试。');
 const out=new Uint8Array(b.w*b.h);
 const bounds=src.doc.selection.bounds;
 if(bounds&&(bounds.right<=b.x||bounds.bottom<=b.y||bounds.left>=b.x+b.w||bounds.top>=b.y+b.h))return out;
 const res=await imaging.getSelection({documentID:src.doc.id,sourceBounds:{left:b.x,top:b.y,width:b.w,height:b.h},componentSize:8});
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
async function withIsolatedStars(src,fn,opts={}){
 const target=src.starGroup||src.layer;
 const needIso=multiPass(src);
 if(!needIso)return await fn(false);
 const keep=new Set([target.id]);
 if(src.clipped)for(const l of src.clipped)keep.add(l.id);
 function addSubtree(l){keep.add(l.id);if(l.layers)for(const k of Array.from(l.layers))addSubtree(k);}
 if(src.starGroup)addSubtree(src.starGroup);
 if(src.boostGroup&&!opts.excludeBoost){
   addSubtree(src.boostGroup);
   if(src.allBoostGroups)for(const bg of src.allBoostGroups)if(bg&&bg.visible)addSubtree(bg);
 }

 const savedBlends=[[target,target.blendMode]];
 let p=target.parent;
 while(p&&p.id!==undefined){
   keep.add(p.id);
   if(isGroup(p)&&p.blendMode&&p.blendMode!==C.BlendMode.NORMAL&&p.blendMode!=='normal'&&p.blendMode!==C.BlendMode.PASSTHROUGH&&p.blendMode!=='passThrough'){
     savedBlends.push([p,p.blendMode]);
   }
   p=p.parent;
 }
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
 try{walk(src.doc.layers);
 for(const [gl] of savedBlends)gl.blendMode=C.BlendMode.NORMAL;
 return await fn(true);}
 finally{
   try{for(const [gl,bm] of savedBlends.reverse())gl.blendMode=bm;}finally{for(const [l,v] of savedVis)l.visible=v;}
 }
}
// Temporarily hide only StarSoft's star layers/groups (and visible halo outputs + their clipped adjustments).
// When onlyOwn=true (composite preview), keep halos explicitly bound to ANOTHER active sibling star scheme visible
// so preview matches the final composite when multiple star stacks coexist.
function visibleHaloSiblings(src,onlyOwn=false){
 const ref=src.starGroup||src.layer;
 if(!ref)return [];
 const sibs=siblingsOf(src.doc,ref),out=[],seen=new Set();
 const push=l=>{if(l&&l.visible&&!seen.has(l.id)){seen.add(l.id);out.push(l);}};
 const otherStarIds=onlyOwn?otherSiblingStarIds(sibs,ref):null;
 for(let i=0;i<sibs.length;i++){
   const cur=sibs[i];
   if(!isOwnHaloSibling(cur,ref.id,otherStarIds,onlyOwn))continue;
   push(cur);
   for(let k=i-1;k>=0&&sibs[k]&&sibs[k].isClippingMask;k--)push(sibs[k]);
 }
 return out;
}
async function withHiddenStars(src,fn){
 const targets=[src.starGroup||src.layer,...(src.clipped||[]),...visibleHaloSiblings(src,false),...(src.allBoostGroups||[])];
 if(src.boostGroup)targets.push(src.boostGroup);
 if(src.boostCandidate)targets.push(src.boostCandidate);
 const seen=new Set(),saved=[];
 try{
   for(const l of targets)if(l&&!seen.has(l.id)&&l.visible){seen.add(l.id);saved.push([l,l.visible]);l.visible=false;}
   return await fn();
 }finally{for(const [l,v] of saved.reverse())l.visible=v;}
}
// Keep ALL user background layers, Curves/Hue-Sat, Nik Smart Objects, landscapes, and other coexisting star schemes intact during preview;
// Keep an explicitly retained halo in the composite. The isolated scan still excludes it.
async function withPreviewStack(src,step,fn){
 const targets=src.keepOldHalo?[]:visibleHaloSiblings(src,true);
 if(step===2){
   if(src.allBoostGroups)targets.push(...src.allBoostGroups);
   if(src.boostGroup)targets.push(src.boostGroup);
   if(src.boostCandidate)targets.push(src.boostCandidate);
 }
 const seen=new Set(),saved=[];
 try{
   for(const l of targets)if(l&&!seen.has(l.id)&&l.visible){seen.add(l.id);saved.push(l);l.visible=false;}
   return await fn();
 }finally{for(const l of saved.reverse())l.visible=true;}
}
async function readGroupBackground(src,read){
 return withHiddenStars(src,()=>read(null));
}
function progress(ctx,v,text){
 if(ctx.isCancelled)throw Error("已取消");
 if(typeof ctx.reportProgress==="function")ctx.reportProgress({value:v,commandName:text})
}
async function yieldUi(ctx,force=false){
 if(!ctx||!ctx.uiYield||typeof setTimeout!=='function')return;
 const now=Date.now();
 if(!force&&ctx._lastYield&&now-ctx._lastYield<55)return;
 ctx._lastYield=now;
 await new Promise(r=>setTimeout(r,0));
 if(ctx.isCancelled)throw Error("已取消");
}
// Fast native-depth downsampled background read (~0.15s even on 100MP-300MP panoramas).
// Used across Step 1 & Step 3 whenever no selection is active; falls back cleanly to full-tile Pass 1 if unavailable.
async function fastReadBgField(src,bgField,selActive,ctx,layerID=null){
 if(selActive||bgField.finalized)return false;
 const {w,h}=src,{gw,gh}=bgField;
 const depth=src.bitDepth===8?8:16;
 try{
   progress(ctx,.04,'快速读取去星背景分布');
   const q={
     documentID:src.doc.id,sourceBounds:{left:0,top:0,width:w,height:h},
     targetSize:{width:gw,height:gh},colorSpace:'RGB',componentSize:depth,applyAlpha:false
   };
   if(layerID!==null)q.layerID=layerID;
   const res=layerID!==null?await getPixelsSafe(src,q):await withHiddenStars(src,()=>getPixelsSafe(src,q));
   const im=res&&res.imageData;
   if(!im)return false;
   try{
     if(typeof im.getData!=='function'||!im.width||!im.height||Math.abs(im.width-gw)>2||Math.abs(im.height-gh)>2||(im.components!==3&&im.components!==4))return false;
     const bits=im.componentSize||depth;
     const raw=await im.getData(bits===16?{chunky:true,fullRange:true}:{chunky:true});
     const max=bits===16?65535:255,n=im.components,iw=im.width,ih=im.height;
     if(raw.length<iw*ih*n)return false;
     for(let gy=0;gy<gh;gy++){
       const sy=Math.min(ih-1,Math.floor((gy+.5)*ih/gh));
       for(let gx=0;gx<gw;gx++){
         const sx=Math.min(iw-1,Math.floor((gx+.5)*iw/gw));
         const p=gy*gw+gx,j=(sy*iw+sx)*n;
         const a=n===4?raw[j+3]/max:1;
         const r=a*raw[j]/max,g=a*raw[j+1]/max,b=a*raw[j+2]/max;
         const l=.24*r+.52*g+.24*b;
         bgField.lum[p]=l;bgField.rSum[p]=r;bgField.gSum[p]=g;bgField.bSum[p]=b;bgField.cnt[p]=1;
         bgField.allLum[p]=l;bgField.allR[p]=r;bgField.allG[p]=g;bgField.allB[p]=b;bgField.allCnt[p]=1;
       }
     }
     StarSoft.finalizeBgField(bgField);
     return true;
   }finally{if(typeof im.dispose==='function')im.dispose();}
 }catch(e){if(cancelled(e))throw e;return false;}
}
// Probe Step-2 boost group mask per 1024x1024 tile (+1px border margin for exact star-center equivalence).
// Returns only tiles containing painted mask pixels (>0.4%), or null if no user mask exists (scan all).
async function findActiveMaskTiles(src,blocks,ctx){
 if(!src.boostGroup||typeof imaging.getLayerMask!=='function')return null;
 try{
   const [res]=await ps.action.batchPlay([{_obj:'get',_target:[{_property:'hasUserMask'},{_ref:'layer',_id:src.boostGroup.id}]}],{});
   if(res&&res.hasUserMask===false)return null;
 }catch(_){}
 const active=[];
 for(let bi=0;bi<blocks.length;bi++){
   const box=blocks[bi];
   progress(ctx,.06+.14*bi/blocks.length,'检测强化组蒙版白区  '+(bi+1)+' / '+blocks.length);
   const left=Math.max(0,box.x-1),top=Math.max(0,box.y-1);
   const right=Math.min(src.w,box.x+box.w+1),bottom=Math.min(src.h,box.y+box.h+1);
   let res=null;
   try{
     res=await imaging.getLayerMask({
       documentID:src.doc.id,layerID:src.boostGroup.id,kind:'user',
       sourceBounds:{left,top,width:right-left,height:bottom-top}
     });
   }catch(_){active.push(box);continue;}
   const im=res&&res.imageData;
   if(!im||!im.width||!im.height){
     if(im&&typeof im.dispose==='function')im.dispose();
     continue;
   }
   try{
     const max=im.componentSize===16?65535:(im.componentSize===8?255:0);
     if(!max||im.components!==1){active.push(box);continue;}
     const a=await im.getData(im.componentSize===16?{fullRange:true}:{});
     const thresh=max*.004;
     let hit=false;
     for(let k=0;k<a.length;k++){if(a[k]>thresh){hit=true;break;}}
     if(hit)active.push(box);
   }finally{if(typeof im.dispose==='function')im.dispose();}
 }
 return active;
}
function collectStarSourceLayers(src,excludeBoost=false){
 const names=[],suspects=[],seen=new Set();
 const pushLayer=(l,tag='')=>{
   if(!l||seen.has(l.id))return;
   seen.add(l.id);
   const nm=String(l.name||'未命名图层').slice(0,26);
   names.push(tag?nm+'('+tag+')':nm);
   if(tag&&tag!=='强化组')suspects.push(nm+'('+tag+')');
 };
 const walkGroup=(g,re)=>{
   for(const l of Array.from((g&&g.layers)||[])){
     if(!l||!l.visible)continue;
     if(isGroup(l)){walkGroup(l,re);continue;}
     if(l.kind!==C.LayerKind.NORMAL){pushLayer(l,'调整层');continue;}
     const nm=String(l.name||'');
     pushLayer(l,re.test(nm)?'':'疑似非星层');
   }
 };
 if(src.starGroup)walkGroup(src.starGroup,/银河[内外]星层|原始星点/);
 else if(src.layer&&src.layer.visible)pushLayer(src.layer);
 for(const l of (src.clipped||[]))if(l&&l.visible)pushLayer(l,l.kind!==C.LayerKind.NORMAL?'剪贴调整层':'剪贴层');
 if(!excludeBoost&&src.boostGroup&&src.boostGroup.visible){
   pushLayer(src.boostGroup,'强化组');
   walkGroup(src.boostGroup,/星点强化/);
 }
 return {names,suspects};
}
async function encodeStarSourcePreview(src,patches,composite){
 try{
   const scale=Math.min(1,160/Math.max(src.w,src.h));
   const pw=Math.max(16,Math.round(src.w*scale)),ph=Math.max(16,Math.round(src.h*scale));
   const depth=src.bitDepth===8?8:16;
   const q={documentID:src.doc.id,sourceBounds:{left:0,top:0,width:src.w,height:src.h},targetSize:{width:pw,height:ph},colorSpace:'RGB',componentSize:depth,applyAlpha:false};
   if(!composite)q.layerID=src.layer.id;
   const res=await getPixelsSafe(src,q),im=res&&res.imageData;
   if(im&&im.width&&im.height&&(im.components===3||im.components===4)){
     try{
       const bits=im.componentSize||depth,n=im.components,iw=im.width,ih=im.height,max=bits===16?65535:255;
       const raw=await im.getData(bits===16?{chunky:true,fullRange:true}:{chunky:true});
       const out=new Uint8Array(iw*ih*3);
       for(let p=0,j=0,o=0;p<iw*ih;p++,j+=n,o+=3){
         const a=n===4?raw[j+3]/max:1;
         out[o]=Math.min(255,Math.round(a*raw[j]*255/max));
         out[o+1]=Math.min(255,Math.round(a*raw[j+1]*255/max));
         out[o+2]=Math.min(255,Math.round(a*raw[j+2]*255/max));
       }
       return await jpeg(src,out,iw,ih);
     }finally{im.dispose()}
   }else if(im&&typeof im.dispose==='function')im.dispose();
 }catch(_){}
 // Fallback: stitch 3x3 full-res probes into a 96x96 mosaic preview when scaled getPixels is unavailable.
 try{
   if(!patches||!patches.length)return '';
   const side=patches.length>=9?3:(patches.length>=4?2:1),cell=32,W=side*cell,H=side*cell;
   const out=new Uint8Array(W*H*3);
   for(let idx=0;idx<Math.min(patches.length,side*side);idx++){
     const p=patches[idx],gx=idx%side,gy=Math.floor(idx/side);
     for(let y=0;y<cell;y++){
       const sy=Math.min(p.h-1,Math.floor((y+.5)*p.h/cell));
       for(let x=0;x<cell;x++){
         const sx=Math.min(p.w-1,Math.floor((x+.5)*p.w/cell));
         const si=(sy*p.w+sx)*3,di=((gy*cell+y)*W+(gx*cell+x))*3;
         out[di]=p.rgb[si]>>>8;out[di+1]=p.rgb[si+1]>>>8;out[di+2]=p.rgb[si+2]>>>8;
       }
     }
   }
   return await jpeg(src,out,W,H);
 }catch(_){return '';}
}
// Full-frame 3x3 full-res probe replacing the old mid-tile early-abort bright-floor check.
// Distinguishes real background leakage / lifted Curves black floor from dense pure star fields.
async function diagnoseStarSource(src,ctx,opts={}){
 const excludeBoost=Boolean(opts.excludeBoost);
 const iso=multiPass(src);
 const boxes=StarSoft.floorProbeBoxes(src.w,src.h);
 const patches=[];
 let diag=null,previewUrl='';
 const run=async()=>{
   for(let bi=0;bi<boxes.length;bi++){
     if(ctx&&ctx.isCancelled)throw Error('已取消');
     const box=boxes[bi];
     const rgb=iso?await pixels(src,box,true):await pixels(src,box,false);
     patches.push({rgb,w:box.w,h:box.h});
   }
   diag=StarSoft.analyzeStarFloor(patches);
   if(diag.suspect||opts.withPreview){
     previewUrl=await encodeStarSourcePreview(src,patches,iso);
   }
 };
 const prevAdjVis=src.adjustLayer?src.adjustLayer.visible:true;
 if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=true;
 try{
   if(iso)await withIsolatedStars(src,run,{excludeBoost});else await run();
 }finally{
   if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=false;
 }
 const info=collectStarSourceLayers(src,excludeBoost);
 const pct=v=>(v*100).toFixed(1)+'%';
 const metrics='全图暗底中位 '+pct(diag.p50)+' · 最低20%暗底 '+pct(diag.p20)+' · 连续亮底占 '+Math.round(diag.bgFrac*100)+'%';
 const layerStr='涉及可见图层：'+(info.names.slice(0,6).join(' / ')||String(src.layer&&src.layer.name||'当前星层'));
 let summary='';
 if(diag.suspect){
   const cause=diag.reason==='background'?'疑似混入背景或选中了含背景的合成图':'疑似缩星曲线 / 调整层提亮了黑场';
   const hint=info.suspects.length?('重点检查：'+info.suspects.slice(0,4).join('、')+'。'):'请确认背景位于星点组之外且缩星曲线黑场未被提亮。';
   summary=cause+'（'+metrics+'）。'+layerStr+'。'+hint;
 }else{
   summary='独立星点源检测正常（'+metrics+'）。'+layerStr+'。';
 }
 const scope=opts.scope||(excludeBoost?'s2':'s3');
 return Object.assign({},diag,{scope,layers:info.names,suspects:info.suspects,summary,previewUrl});
}
// ---------- Two-Tier Star Catalog Cache (Tier 1 Session Memory + Tier 2 Compact Binary XMP, Schema v3) ----------
const MEM_CATALOG=new Map();
const MEM_CATALOG_MAX=6;
function memCacheKey(docId,slotKey){return String(docId)+'|'+String(slotKey);}
function getMemSlot(docId,slotKey){
 const k=memCacheKey(docId,slotKey);
 if(!MEM_CATALOG.has(k))return null;
 const v=MEM_CATALOG.get(k);
 MEM_CATALOG.delete(k);MEM_CATALOG.set(k,v);
 return v;
}
function putMemSlot(docId,slotKey,record){
 const k=memCacheKey(docId,slotKey);
 if(MEM_CATALOG.has(k))MEM_CATALOG.delete(k);
 MEM_CATALOG.set(k,record);
 while(MEM_CATALOG.size>MEM_CATALOG_MAX){
   const first=MEM_CATALOG.keys().next().value;
   MEM_CATALOG.delete(first);
 }
}
function collectLayerSig(layer,out){
 if(!layer)return;
 const bm=layer.blendMode===undefined?'':String(layer.blendMode);
 const op=layer.opacity===undefined?100:Number(layer.opacity);
 const fill=layer.fillOpacity===undefined?100:Number(layer.fillOpacity);
 out.push([layer.id,layer.visible?1:0,layer.isClippingMask?1:0,String(layer.kind||''),bm,op,fill].join(':'));
 if(layer.layers&&layer.layers.length)for(const child of layer.layers)collectLayerSig(child,out);
}
function buildCatalogFingerprint(src,scope,excludeBoost){
 const stack=[];
 const root=src.starGroup||src.layer;
 const rootId=root?root.id:0;
 collectLayerSig(root,stack);
 if(Array.isArray(src.clipped))for(const c of src.clipped)collectLayerSig(c,stack);
 const activeBoost=(!excludeBoost&&src.boostGroup&&src.boostGroup.visible)?src.boostGroup:null;
 if(!excludeBoost){
   if(activeBoost)collectLayerSig(activeBoost,stack);
   if(Array.isArray(src.allBoostGroups))for(const g of src.allBoostGroups)if(g&&g.visible&&(!activeBoost||g.id!==activeBoost.id))collectLayerSig(g,stack);
 }
 const sig=StarSoft.catalogHash(stack.join('|'));
 const modeKey=excludeBoost?'base':'boost';
 const slotKey=modeKey+':'+rootId+':'+(activeBoost?activeBoost.id:0);
 return {
   slotKey,
   fp:{
     v:StarSoft.CATALOG_VERSION,
     eng:VERSION,
     w:src.w,h:src.h,bd:src.bitDepth,
     mode:modeKey,
     rootId,
     boostId:activeBoost?activeBoost.id:0,
     sig
   }
 };
}
function sameFingerprint(a,b){
 if(!a||!b)return false;
 return a.v===b.v&&a.eng===b.eng&&a.w===b.w&&a.h===b.h&&a.bd===b.bd&&a.mode===b.mode&&a.rootId===b.rootId&&a.boostId===b.boostId&&a.sig===b.sig;
}
async function readDocXmp(doc){
 if(!doc||!ps.action||typeof ps.action.batchPlay!=='function')return null;
 try{
   const [res]=await ps.action.batchPlay([{_obj:'get',_target:[{_ref:'property',_property:'XMPMetadataAsUTF8'},{_ref:'document',_id:doc.id}],_options:{dialogOptions:'dontDisplay'}}],{});
   return res&&res._obj!=='error'&&typeof res.XMPMetadataAsUTF8==='string'?res.XMPMetadataAsUTF8:null;
 }catch(_){return null;}
}
async function writeDocXmp(doc,xmp){
 if(!doc||!xmp||!ps.action||typeof ps.action.batchPlay!=='function')return false;
 try{
   const [res]=await ps.action.batchPlay([{_obj:'set',_target:[{_ref:'property',_property:'XMPMetadataAsUTF8'},{_ref:'document',_id:doc.id}],to:{_obj:'XMPMetadataAsUTF8',XMPMetadataAsUTF8:xmp},_options:{dialogOptions:'dontDisplay'}}],{});
   return !(res&&res._obj==='error');
 }catch(_){return false;}
}
async function captureStarThumbDigest(src,excludeBoost){
 const {w,h}=src;
 const maxEdge=256;
 const tw=w>=h?Math.min(maxEdge,w):Math.max(16,Math.round(maxEdge*w/Math.max(1,h)));
 const th=h>=w?Math.min(maxEdge,h):Math.max(16,Math.round(maxEdge*h/Math.max(1,w)));
 const depth=src.bitDepth===8?8:16;
 const q={documentID:src.doc.id,sourceBounds:{left:0,top:0,width:w,height:h},targetSize:{width:tw,height:th},componentSize:depth,applyAlpha:true};
 if(depth===16)q.fullRange=true;
 const read=async()=>{
   if(!multiPass(src))q.layerID=src.layer.id;
   const res=await getPixelsSafe(src,q);
   const im=res&&res.imageData;
   if(!im)return null;
   try{
     const data=await im.getData(im.componentSize===16?{fullRange:true}:{});
     const rw=im.width,rh=im.height,ch=im.components||3,mx=im.componentSize===16?65535:255;
     if(!rw||!rh||data.length<rw*rh*ch)return null;
     return StarSoft.thumbDigest(data,rw,rh,ch,mx,8);
   }finally{im.dispose();}
 };
 try{
   return multiPass(src)?await withIsolatedStars(src,read,{excludeBoost}):await read();
 }catch(_){return null;}
}
// Include the same one-pixel overlap as findActiveMaskTiles() for seam edits.
async function captureBoostMaskTiles(src,blocks,excludeBoost,ctx=null){
 if(excludeBoost||!src.boostGroup||!src.boostGroup.visible||!imaging||typeof imaging.getLayerMask!=='function')return null;
 try{
   const [res]=await ps.action.batchPlay([{_obj:'get',_target:[{_property:'hasUserMask'},{_ref:'layer',_id:src.boostGroup.id}]}],{});
   if(res&&res.hasUserMask===false)return {hasMask:false,map:{},activeBoxes:blocks.slice()};
 }catch(_){}
 const map={},activeBoxes=[];
 for(let bi=0;bi<blocks.length;bi++){
   const box=blocks[bi];
   const left=Math.max(0,box.x-1),top=Math.max(0,box.y-1);
   const widthPx=Math.min(src.w,box.x+box.w+1)-left,heightPx=Math.min(src.h,box.y+box.h+1)-top;
   if(ctx&&blocks.length>=24)progress(ctx,.04+.10*bi/blocks.length,'校验强化组蒙版分块  '+(bi+1)+' / '+blocks.length);
   let res=null;
   try{
     res=await imaging.getLayerMask({
       documentID:src.doc.id,layerID:src.boostGroup.id,kind:'user',
       sourceBounds:{left,top,width:widthPx,height:heightPx}
     });
   }catch(_){return null;}
   const im=res&&res.imageData,sb=res&&res.sourceBounds;
   if(!im||!im.width||!im.height){
     if(im&&typeof im.dispose==='function')im.dispose();
     continue;
   }
   try{
     const max=im.componentSize===16?65535:(im.componentSize===8?255:0);
     if(!max||im.components!==1)return null;
     const a=await im.getData(im.componentSize===16?{fullRange:true}:{});
     const ox=sb&&Number.isFinite(sb.left)?sb.left:left,oy=sb&&Number.isFinite(sb.top)?sb.top:top;
     if(ox<left||oy<top||ox+im.width>left+widthPx||oy+im.height>top+heightPx||a.length<im.width*im.height)return null;
     let full=a;
     if(im.width!==widthPx||im.height!==heightPx){
       full=max===65535?new Uint16Array(widthPx*heightPx):new Uint8Array(widthPx*heightPx);
       for(let y=0;y<im.height;y++)full.set(a.subarray(y*im.width,(y+1)*im.width),(oy-top+y)*widthPx+ox-left);
     }
     const dig=StarSoft.maskTileDigest(full,widthPx,heightPx,max,129);
     if(dig){
       map[tileKey(box)]=dig;
       activeBoxes.push(box);
     }
   }finally{im.dispose();}
 }
 return {hasMask:true,map,activeBoxes};
}
async function captureCatalogProbes(src,boxes,excludeBoost){
 if(!Array.isArray(boxes)||!boxes.length)return null;
 const out=[];
 const run=async()=>{
   for(const box of boxes){
     const rgb=await pixels(src,box,multiPass(src));
     const d=StarSoft.probeDigest(rgb,box.w,box.h);
     if(!d)throw Error('probe failed');
     out.push({x:box.x,y:box.y,w:box.w,h:box.h,d});
   }
 };
 try{
   if(multiPass(src))await withIsolatedStars(src,run,{excludeBoost});
   else await run();
   return out;
 }catch(_){return null;}
}
async function ensureBgForCatalogHit(src,cachedBg,ctx){
 const reuseBg=Boolean(cachedBg&&cachedBg.finalized&&cachedBg.w===src.w&&cachedBg.h===src.h);
 const bgField=reuseBg?cachedBg:StarSoft.createBgField(src.w,src.h,256);
 if(reuseBg)return bgField;
 if(await fastReadBgField(src,bgField,false,ctx,null))return bgField;
 const blocks=Array.from(StarSoft.tiles(src.w,src.h));
 if(multiPass(src)){
   await readGroupBackground(src,async bgId=>{
     for(let bi=0;bi<blocks.length;bi++){
       const box=blocks[bi];
       progress(ctx,.15+.75*bi/blocks.length,'读取去星银河背景  '+(bi+1)+' / '+blocks.length);
       const bgRgb=await pixels(src,box,bgId===null,bgId);
       StarSoft.accumulateBgField(bgField,bgRgb,null,box.x,box.y,box.w,box.h,box,null);
     }
   });
 }else{
   for(let bi=0;bi<blocks.length;bi++){
     const box=blocks[bi];
     progress(ctx,.15+.75*bi/blocks.length,'读取去星银河背景  '+(bi+1)+' / '+blocks.length);
     const comp=await pixels(src,box,true);
     const rgb=await pixels(src,box,false);
     StarSoft.accumulateBgField(bgField,comp,rgb,box.x,box.y,box.w,box.h,box,null);
   }
 }
 StarSoft.finalizeBgField(bgField);
 return bgField;
}
function starInAnyBox(s,boxes){
 for(const b of boxes){
   if(s.owner?s.owner===tileKey(b):s.x>=b.x&&s.x<b.x+b.w&&s.y>=b.y&&s.y<b.y+b.h)return true;
 }
 return false;
}
// Fingerprint the actual isolated 16-bit input (including the detector's padding).
// A layer id, mask and visibility can all stay unchanged after painting pixels.
function boostPixelDigest(rgb){
 const mul=Math.imul;
 let a=0x811c9dc5,b=0x9e3779b9;
 for(let i=0;i<rgb.length;i++){
   const v=rgb[i];
   a=mul(a^v,16777619);
   b=mul(b+v,0x85ebca6b)^(b>>>13);
 }
 return rgb.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16);
}
async function scanChangedBoostTiles(src,cachedStars,changedBoxes,curMaskInfo,slotIsFull,bgField,ctx,previous){
 const {w,h}=src;
 const activeSet=curMaskInfo&&curMaskInfo.hasMask?new Set(curMaskInfo.activeBoxes.map(tileKey)):null;
 const toCheck=Array.from(StarSoft.tiles(w,h)).filter(box=>slotIsFull||!activeSet||activeSet.has(tileKey(box)));
 const dirty=new Set(changedBoxes.map(tileKey)),replace=changedBoxes.slice(),fresh=[],boostDigests={};
 let scannedCount=0,pixelsChanged=false;
 if(toCheck.length>0){
   const prevAdjVis=src.adjustLayer?src.adjustLayer.visible:true;
   if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=true;
   try{
     await withIsolatedStars(src,async ()=>{
       for(let bi=0;bi<toCheck.length;bi++){
         const box=toCheck[bi],key=tileKey(box);
         progress(ctx,.22+.72*(bi+1)/toCheck.length,'校验强化像素  '+(bi+1)+' / '+toCheck.length);
         const b=StarSoft.bounds(box,w,h);
         const rgb=await pixels(src,b,true);
         boostDigests[key]=boostPixelDigest(rgb);
         if(!dirty.has(key)){
           if(previous[key]===boostDigests[key])continue;
           pixelsChanged=true;
           replace.push(box);
         }
         scannedCount++;
         for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box,null,null,bgField))fresh.push(a);
       }
     },{excludeBoost:false});
   }finally{
     if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=false;
   }
 }
 const stars=replace.length?cachedStars.filter(s=>!starInAnyBox(s,replace)).concat(fresh):cachedStars;
 return {stars,scannedCount,boostDigests,pixelsChanged};
}
async function tryLoadCatalogCache(src,scope,excludeBoost,wantMode,cachedBg,ctx){
 if(!src.canSoft||hasSelection(src.doc))return {status:'skip',source:'none'};
 const {slotKey,fp}=buildCatalogFingerprint(src,scope,excludeBoost);
 // Tier 1: Session Memory Cache (zero XMP size cap, full float precision).
 // Tier 2: Document XMP Binary Catalog (persists across PSD / PSB / TIFF Save -> Close -> Reopen).
 // If Tier 1 fails pixel/bg/mask validation (e.g., user undid an edit in PS), gracefully fall back to Tier 2!
 const candidates=[];
 const memRec=getMemSlot(src.doc.id,slotKey);
 if(memRec)candidates.push({slot:memRec,source:'mem',cat:null});

 let xmpLoaded=false,xmpCat=null;
 const loadDocCandidate=async()=>{
   if(xmpLoaded)return null;
   xmpLoaded=true;
   const xmp=await readDocXmp(src.doc);
   xmpCat=StarSoft.extractCatalogJson(xmp);
   if(xmpCat&&xmpCat.v===StarSoft.CATALOG_VERSION&&xmpCat.slots&&xmpCat.slots[slotKey]){
     return {slot:xmpCat.slots[slotKey],source:'doc',cat:xmpCat};
   }
   return null;
 };

 const blocks=Array.from(StarSoft.tiles(src.w,src.h));
 const thumbCache=new Map(),probeCache=new Map();
 let sharedBg=cachedBg&&cachedBg.finalized&&cachedBg.w===src.w&&cachedBg.h===src.h?cachedBg:null;
 let sharedBgDigest=sharedBg?StarSoft.bgGridDigest(sharedBg,8):null;
 let sharedMaskInfo=undefined;
 let lastReason='miss';

 const validate=async(slot,source,cat)=>{
   if(!slot||slot.truncated)return {ok:false,reason:'miss'};
   if(!sameFingerprint(slot.fp,fp))return {ok:false,reason:'stale-struct'};
   const slotIsFull=slot.isFull!==false;
   if(wantMode==='full'&&!slotIsFull)return {ok:false,reason:'miss-partial'};
   const stars=source==='mem'
     ?(Array.isArray(slot.stars)?slot.stars.map(s=>Object.assign({},s)):null)
     :StarSoft.deserializeStars(slot.stars);
   if(!stars||!stars.length||slot.totalCount!==undefined&&slot.totalCount!==stars.length||
      !Array.isArray(slot.probes)||!slot.probes.length||!Array.isArray(slot.starThumb)||
      stars.some(s=>s.x<0||s.y<0||s.x>=src.w||s.y>=src.h||!(s.r>0)))return {ok:false,reason:'miss'};
   progress(ctx,.04,source==='mem'?'校验内存星表缓存':'校验文档星表缓存');

   // 1. Validate underlying base star layer (excludeBoost=true): catches crop, 1px move, flip, rotation, shrink curves, clone/heal!
   const probeExB=slot.baseValidated?true:excludeBoost;
   if(Array.isArray(slot.starThumb)){
     let actualThumb=thumbCache.get(probeExB);
     if(actualThumb===undefined){actualThumb=await captureStarThumbDigest(src,probeExB);thumbCache.set(probeExB,actualThumb);}
     if(!actualThumb||!StarSoft.thumbsMatch(slot.starThumb,actualThumb))return {ok:false,reason:'stale-pixels'};
   }
   const pKey=probeExB+':'+slot.probes.map(p=>p.x+','+p.y+','+p.w+','+p.h).join(';');
   let actualProbes=probeCache.get(pKey);
   if(actualProbes===undefined){
     actualProbes=await captureCatalogProbes(src,slot.probes.map(p=>({x:p.x,y:p.y,w:p.w,h:p.h})),probeExB);
     probeCache.set(pKey,actualProbes);
   }
   if(!actualProbes||!StarSoft.probesMatch(slot.probes,actualProbes))return {ok:false,reason:'stale-pixels'};

   // 2. Refresh the background grid used by the detector's continuous thresholds.
   if(!sharedBg){
     sharedBg=await ensureBgForCatalogHit(src,null,ctx);
     sharedBgDigest=StarSoft.bgGridDigest(sharedBg,8);
   }
   if(!StarSoft.bgDriftCheck(slot.bgDigest,sharedBgDigest).ok)return {ok:false,reason:'stale-bg'};

   // 3. Exact per-tile boost-mask check + partial tile re-scan when ONLY the boost mask was edited!
   let finalStars=stars,status='hit',updatedTiles=0,curMaskInfo=null,boostDigests,pixelsChanged=false;
   let scannedKeys=Array.isArray(slot.scannedKeys)?new Set(slot.scannedKeys):(slot.scannedKeys instanceof Set?new Set(slot.scannedKeys):new Set());
   let totalTiles=slot.totalTiles||blocks.length,skippedTiles=slot.skippedTiles||0,maskedEmpty=Boolean(slot.maskedEmpty);
   if(!excludeBoost&&src.boostGroup&&src.boostGroup.visible){
     if(!slot.boostDigests||typeof slot.boostDigests!=='object')return {ok:false,reason:'stale-pixels'};
     let changedBoxes=[];
     if(slot.maskTiles===undefined)return {ok:false,reason:'stale-mask'};
     if(sharedMaskInfo===undefined)sharedMaskInfo=await captureBoostMaskTiles(src,blocks,false,ctx);
     curMaskInfo=sharedMaskInfo;
     if(!curMaskInfo)return {ok:false,reason:'stale-mask'};
     const prevHasMask=slot.maskTiles!==null;
     if(prevHasMask!==curMaskInfo.hasMask)return {ok:false,reason:'stale-mask'};
     if(curMaskInfo.hasMask){
       if(wantMode==='masked'&&curMaskInfo.activeBoxes.length===0)return {ok:false,reason:'stale-mask'};
       const diff=StarSoft.diffMaskTiles(slot.maskTiles,curMaskInfo.map,blocks);
       if(!diff.identical){
         const maxPartial=Math.max(8,Math.floor(blocks.length*.35));
         if(diff.changedBoxes.length>=blocks.length||diff.changedBoxes.length>maxPartial||!slot.baseValidated){
           return {ok:false,reason:'stale-mask'};
         }
         changedBoxes=diff.changedBoxes;
         if(!slotIsFull){
           scannedKeys=new Set(curMaskInfo.activeBoxes.map(tileKey));
           totalTiles=blocks.length;
           skippedTiles=blocks.length-curMaskInfo.activeBoxes.length;
           maskedEmpty=curMaskInfo.activeBoxes.length===0;
         }
       }
     }
     const upd=await scanChangedBoostTiles(src,stars,changedBoxes,curMaskInfo,slotIsFull,sharedBg,ctx,slot.boostDigests);
     finalStars=upd.stars;
     boostDigests=upd.boostDigests;
     pixelsChanged=upd.pixelsChanged;
     if(pixelsChanged&&(await diagnoseStarSource(src,ctx,{excludeBoost,withPreview:false,scope})).suspect){
       return {ok:false,reason:'stale-pixels'};
     }
     updatedTiles=upd.scannedCount||changedBoxes.length;
     if(updatedTiles)status='partial';
   }

   // Preserve local background measurements for single-layer sources.
   StarSoft.attachBgField(finalStars,sharedBg,multiPass(src));
   const calibration={};
   await restoreField(src,finalStars,cat,calibration);
   progress(ctx,1,status==='partial'?'星表已局部更新':(source==='mem'?'已复用内存星表':'已复用文档星表'));
   const autoOpt=Object.assign({threshold:1.5},StarSoft.resolvePreset('auto',finalStars));
   const softReady=StarSoft.choose(finalStars,autoOpt).length>0||StarSoft.choose(finalStars,1.5).length>0;
   const docPersisted=status==='hit'&&(source==='doc'||Boolean(slot.docPersisted));
   putMemSlot(src.doc.id,slotKey,{
     fp:slot.fp,probes:slot.probes,starThumb:slot.starThumb,baseValidated:Boolean(slot.baseValidated),
     maskTiles:curMaskInfo?(curMaskInfo.hasMask?curMaskInfo.map:null):slot.maskTiles,
     boostDigests,bgDigest:sharedBgDigest||slot.bgDigest,
     stars:finalStars,isFull:slotIsFull,scannedKeys:Array.from(scannedKeys),
     totalTiles,skippedTiles,maskedEmpty,
     docPersisted,
     docOverflow:Boolean(slot.docOverflow),
     savedAt:Date.now()
   });
   return {
     ok:true,
     result:{
       status,source,stars:finalStars,bgField:sharedBg,softReady,boostDigests,pixelsChanged,filterScale:calibration.filterScale,
       isFull:slotIsFull,scannedKeys,totalTiles,skippedTiles,maskedEmpty,
       updatedTiles,docPersisted,docOverflow:Boolean(slot.docOverflow),
       totalCount:finalStars.length
     }
   };
 };

 for(const c of candidates){
   const r=await validate(c.slot,c.source,c.cat);
   if(r.ok)return r.result;
   lastReason=r.reason;
 }
 const docCand=await loadDocCandidate();
 if(docCand){
   const r=await validate(docCand.slot,docCand.source,docCand.cat);
   if(r.ok)return r.result;
   lastReason=r.reason;
 }
 return {status:lastReason,source:'none',bgField:sharedBg||undefined};
}
async function persistCatalogSlots(src,entries,meta=null){
 if(!src||!src.canSoft||!Array.isArray(entries)||!entries.length)return false;
 const existingXmp=await readDocXmp(src.doc);
 if(existingXmp===null||existingXmp&&!existingXmp.includes('</rdf:RDF>'))return false;
 const prev=StarSoft.extractCatalogJson(existingXmp);
 const slots=(prev&&prev.v===StarSoft.CATALOG_VERSION&&prev.slots&&typeof prev.slots==='object')?Object.assign({},prev.slots):{};
 const fields=prev&&prev.v===StarSoft.CATALOG_VERSION&&Array.isArray(prev.fields)?prev.fields:[];
 let overflow=false,added=0;
 for(const e of entries){
   if(!e||!e.slotKey||!e.fp||!e.probes||!Array.isArray(e.stars)||!e.stars.length)continue;
   if(e.stars.length>StarSoft.CATALOG_MAX_STARS){overflow=true;continue;}
   const packed=StarSoft.packStarsBinary(e.stars);
   if(!packed){overflow=true;continue;}
   const record={
     fp:e.fp,probes:e.probes,stars:packed,
     baseValidated:Boolean(e.baseValidated),
     isFull:Boolean(e.isFull),
     totalCount:e.stars.length,
     truncated:false,
     savedAt:Date.now()
   };
   if(Array.isArray(e.starThumb))record.starThumb=e.starThumb;
   if(e.maskTiles!==undefined)record.maskTiles=e.maskTiles;
    if(e.boostDigests)record.boostDigests=e.boostDigests;
   if(Array.isArray(e.bgDigest))record.bgDigest=e.bgDigest;
   if(!e.isFull){
     record.scannedKeys=Array.from(e.scannedKeys||[]);
     record.totalTiles=e.totalTiles||0;
     record.skippedTiles=e.skippedTiles||0;
     record.maskedEmpty=Boolean(e.maskedEmpty);
   }
   // Guard: never let a single oversized slot evict existing smaller slots or fields!
   if(!StarSoft.buildCatalogXml(existingXmp,{v:StarSoft.CATALOG_VERSION,slots:{[e.slotKey]:record},fields})){
     overflow=true;continue;
   }
   slots[e.slotKey]=record;
   added++;
 }
 if(!added){
   if(meta){meta.savedKeys=new Set();meta.overflow=overflow;}
   return false;
 }
 const saved=await saveFieldCatalog(src.doc,existingXmp,slots,fields);
 if(meta){
   meta.savedKeys=new Set(saved?Object.keys(slots):[]);
   meta.overflow=overflow||!saved||entries.some(e=>e&&!meta.savedKeys.has(e.slotKey));
 }
 return Boolean(saved);
}
async function buildCatalogEntryForScope(src,data,scope,ctx=null){
 const sc=data.scopes&&data.scopes[scope];
 if(!sc||(!sc.loaded&&!sc.maskedLoaded)||!Array.isArray(sc.all)||!sc.all.length)return null;
 const excludeBoost=(scope==='s2'||!src.boostGroup||!src.boostGroup.visible);
 const {slotKey,fp}=buildCatalogFingerprint(src,scope,excludeBoost);
 const boxes=StarSoft.catalogProbeBoxes(sc.all,src.w,src.h);
 // Always validate base star pixels with excludeBoost=true so boost-mask edits can trigger exact partial tile updates!
 const probes=await captureCatalogProbes(src,boxes,true);
 if(!probes)return null;
 const starThumb=await captureStarThumbDigest(src,true);
 if(!starThumb)return null;
 const blocks=Array.from(StarSoft.tiles(src.w,src.h));
 const maskInfo=excludeBoost?null:await captureBoostMaskTiles(src,blocks,false,ctx);
 if(!excludeBoost&&!maskInfo)return null;
 const bgDigest=StarSoft.bgGridDigest(data.bgField);
 if(!bgDigest)return null;
 return {
   slotKey,fp,probes,starThumb,baseValidated:true,
   boostDigests:excludeBoost?undefined:sc.boostDigests,
   maskTiles:excludeBoost?undefined:(maskInfo?(maskInfo.hasMask?maskInfo.map:null):undefined),
   bgDigest,
   stars:sc.all,isFull:Boolean(sc.loaded),
   scannedKeys:sc.scannedKeys,totalTiles:sc.totalTiles,skippedTiles:sc.skippedTiles,maskedEmpty:sc.maskedEmpty
 };
}
async function warmMemCacheForScope(src,data,scope){
 if(!src||!src.canSoft||data.selActive)return;
 try{
   const e=await buildCatalogEntryForScope(src,data,scope,null);
   if(!e)return;
   const sc=data.scopes[scope];
   const docOverflow=e.stars.length>StarSoft.CATALOG_MAX_STARS;
   if(sc)sc.docOverflow=docOverflow;
   putMemSlot(src.doc.id,e.slotKey,Object.assign({},e,{
     scannedKeys:Array.from(e.scannedKeys||[]),
     docPersisted:false,docOverflow,savedAt:Date.now()
   }));
 }catch(_){}
}
async function captureAndPersistCatalog(src,data,targetScope=null){
 if(!src||!src.canSoft||data.selActive||!data.scopes)return false;
 const entries=[];
 const scopesToSave=targetScope?[targetScope]:['s2','s3'];
 for(const scope of scopesToSave){
   const sc=data.scopes[scope];
   if(!sc||(!sc.loaded&&!sc.maskedLoaded)||!Array.isArray(sc.all)||!sc.all.length)continue;
   if(sc.cacheStatus==='hit'&&sc.docPersisted)continue;
   const e=await buildCatalogEntryForScope(src,data,scope,null);
   if(e)entries.push({scope,e});
 }
 if(!entries.length)return false;
 const meta={savedKeys:new Set(),overflow:false};
 const ok=await persistCatalogSlots(src,entries.map(x=>x.e),meta);
 for(const {scope,e} of entries){
   const savedThis=Boolean(ok&&meta.savedKeys.has(e.slotKey));
   const sc=data.scopes[scope];
   if(sc){sc.docPersisted=savedThis;sc.docOverflow=!savedThis;}
   putMemSlot(src.doc.id,e.slotKey,Object.assign({},e,{
     scannedKeys:Array.from(e.scannedKeys||[]),
     docPersisted:savedThis,
     docOverflow:!savedThis,
     savedAt:Date.now()
   }));
 }
 return ok;
}

function tileKey(box){return box.x+','+box.y;}
async function analyzeAll(src,ctx,maskOnly=false,cachedBg=null,scanOpt=null){
 const {w,h}=src;
 const selActive=hasSelection(src.doc);
 const excludeBoost=Boolean(scanOpt&&scanOpt.excludeBoost);
 const maskedOnly=Boolean(scanOpt&&scanOpt.maskedOnly&&src.boostGroup&&!excludeBoost);
 const allowBrightFloor=Boolean(scanOpt&&scanOpt.allowBrightFloor);
 const floorChecked=Boolean(scanOpt&&scanOpt.floorChecked);
 const scannedKeys=new Set(scanOpt&&scanOpt.scannedKeys?scanOpt.scannedKeys:[]);
 const boostDigests=!excludeBoost&&src.boostGroup?Object.assign({},scanOpt&&scanOpt.boostDigests):undefined;
 const reuseBg=Boolean(src.canSoft&&cachedBg&&cachedBg.finalized&&cachedBg.w===w&&cachedBg.h===h);
 const bgField=reuseBg?cachedBg:StarSoft.createBgField(w,h,256);
 const blocks=Array.from(StarSoft.tiles(w,h));
 const all=(scanOpt&&Array.isArray(scanOpt.prevAll))?scanOpt.prevAll.slice():[];
 let skippedTiles=0,maskedEmpty=false;
 if(!src.canSoft){
   const prevVis=src.adjustLayer?src.adjustLayer.visible:true;
   if(src.adjustLayer&&!prevVis)src.adjustLayer.visible=true;
   try{
     const fastOk=src.splitMode==='difference'
       ?await fastReadBgField(src,bgField,selActive,ctx,src.starless.id)
       :((src.starGroup||src.baseStar)?await fastReadBgField(src,bgField,selActive,ctx,null):false);
     if(!fastOk){
       for(let bi=0;bi<blocks.length;bi++){
         const box=blocks[bi];
         progress(ctx,.45*bi/blocks.length,"分析银河背景分布  "+(bi+1)+" / "+blocks.length);
         if(src.splitMode==='difference'){
           const bg=await pixels(src,box,false,src.starless.id);
           StarSoft.accumulateBgField(bgField,bg,null,box.x,box.y,box.w,box.h,box,await selectionTile(src,box,selActive));
         }else if(src.starGroup){
           const bg=await withHiddenStars(src,()=>pixels(src,box,true));
           StarSoft.accumulateBgField(bgField,bg,null,box.x,box.y,box.w,box.h,box,await selectionTile(src,box,selActive));
         }else{
           const selBuf=await selectionTile(src,box,selActive);
           const comp=await pixels(src,box,true);
           const starRef=src.baseStar?await pixels(src,box,false,src.baseStar.id):null;
           StarSoft.accumulateBgField(bgField,comp,starRef,box.x,box.y,box.w,box.h,box,selBuf);
         }
       }
       StarSoft.finalizeBgField(bgField);
     }
   }finally{
     if(src.adjustLayer&&!prevVis)src.adjustLayer.visible=false;
   }
   return {all,bgField,selActive,softReady:false,softErr:src.hasDupHalo?'同一星层/星组已有可见柔焦结果，请先隐藏旧柔焦层。':'双层差值模式请先在「银河蒙版 / 分离」完成提取。',floorWarn:null,scannedKeys,totalTiles:blocks.length,skippedTiles:0,maskedEmpty:false,isFull:false};
 }

 // Full-frame star-source floor check BEFORE scanning tiles (no mid-tile early abort!).
 // Matches Pass 2's exact isolated stack (respecting excludeBoost for Step 2 vs Step 3).
 if(!maskOnly&&!allowBrightFloor&&!floorChecked){
   progress(ctx,.02,'检测独立星点源分布');
   const floorDiag=await diagnoseStarSource(src,ctx,{excludeBoost,withPreview:false,scope:scanOpt&&scanOpt.scope});
   if(floorDiag.suspect){
     return {all,bgField,selActive,softReady:false,softErr:floorDiag.summary,floorWarn:floorDiag,scannedKeys,totalTiles:blocks.length,skippedTiles:0,maskedEmpty:false,isFull:false};
   }
 }

 const useMultiPass=multiPass(src);
 if(!useMultiPass){
   // Use the same background grid on first open and cache validation.
   if(!reuseBg&&!selActive)await fastReadBgField(src,bgField,selActive,ctx,null);
   if(maskOnly&&bgField.finalized){
     return {all,bgField,selActive,softReady:false,floorWarn:null,scannedKeys,totalTiles:blocks.length,skippedTiles:0,maskedEmpty:false,isFull:false};
   }
   let targetBlocks=blocks;
   if(!maskOnly&&maskedOnly){
     const active=await findActiveMaskTiles(src,blocks,ctx);
     if(active){targetBlocks=active;skippedTiles=blocks.length-active.length;maskedEmpty=active.length===0;}
   }
   const toScan=maskOnly?blocks:targetBlocks.filter(box=>!scannedKeys.has(tileKey(box)));
   for(let bi=0;bi<toScan.length;bi++){
     const box=toScan[bi];
     progress(ctx,(bi+1)/Math.max(1,toScan.length),(maskOnly?"分析银河背景分布  ":(maskedOnly?"扫描蒙版白区星点  ":"扫描全图星点  "))+(bi+1)+" / "+toScan.length);
     const b=StarSoft.bounds(box,w,h);
     const rgb=await pixels(src,b,false);
     const comp=await pixels(src,b,true);
     const selBuf=await selectionTile(src,b,selActive);
     if(!reuseBg&&!bgField.finalized)StarSoft.accumulateBgField(bgField,comp,rgb,b.x,b.y,b.w,b.h,box,selBuf);
     if(!maskOnly){
       for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box,comp,selBuf))all.push(a);
       scannedKeys.add(tileKey(box));
     }
   }
   if(!reuseBg&&!bgField.finalized)StarSoft.finalizeBgField(bgField);
 }else{
   // Star Group (all star layers + curves + 16-bit mask inside group) OR Clipped Adjustment Stack:
   // Pass 1: capture the 100% pure starless Milky Way background field (fast ~0.15s native thumbnail whenever no selection is active, full-tile fallback otherwise).
   if(!reuseBg){
     const fastOk=await fastReadBgField(src,bgField,selActive,ctx,null);
     if(!fastOk){
       await readGroupBackground(src,async bgId=>{
         for(let bi=0;bi<blocks.length;bi++){
           const box=blocks[bi];
           const baseP=maskOnly?(bi/blocks.length):(.35*bi/blocks.length);
           progress(ctx,baseP,"读取去星银河背景  "+(bi+1)+" / "+blocks.length);
           const bgRgb=await pixels(src,box,bgId===null,bgId);
           const selBuf=await selectionTile(src,box,selActive);
           StarSoft.accumulateBgField(bgField,bgRgb,null,box.x,box.y,box.w,box.h,box,selBuf);
         }
       });
       StarSoft.finalizeBgField(bgField);
     }
   }
   if(maskOnly)return {all,bgField,selActive,softReady:false,floorWarn:null,scannedKeys,totalTiles:blocks.length,skippedTiles:0,maskedEmpty:false,isFull:false};
   let targetBlocks=blocks;
   if(maskedOnly){
     const active=await findActiveMaskTiles(src,blocks,ctx);
     if(active){targetBlocks=active;skippedTiles=blocks.length-active.length;maskedEmpty=active.length===0;}
   }
   const toScan=targetBlocks.filter(box=>!scannedKeys.has(tileKey(box)));
   // Pass 2: isolate ONLY the star group / clipped star stack in Normal mode (excluding background completely!)
   if(toScan.length>0){
     const prevAdjVis=src.adjustLayer?src.adjustLayer.visible:true;
     if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=true;
     try{
       await withIsolatedStars(src,async ()=>{
         for(let bi=0;bi<toScan.length;bi++){
           const box=toScan[bi];
           const p0=maskedOnly?.20:(reuseBg?.04:.35);
           const pFrac=p0+(1-p0-.01)*(bi+1)/toScan.length;
           progress(ctx,Math.min(.99,pFrac),(maskedOnly?"扫描蒙版白区星点  ":"扫描全图星点  ")+(bi+1)+" / "+toScan.length);
           const b=StarSoft.bounds(box,w,h);
           const rgb=await pixels(src,b,true);
           if(boostDigests)boostDigests[tileKey(box)]=boostPixelDigest(rgb);
           const selBuf=selActive?await selectionTile(src,b,true):null;
           for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box,null,selBuf,bgField))all.push(a);
           scannedKeys.add(tileKey(box));
         }
       },{excludeBoost});
     }finally{
       if(src.adjustLayer&&!prevAdjVis)src.adjustLayer.visible=false;
     }
   }
 }
 StarSoft.attachBgField(all,bgField);
 const calibration={};
 await restoreField(src,all,null,calibration);
 progress(ctx,1,"扫描完成");
 const autoOpt=Object.assign({threshold:1.5},StarSoft.resolvePreset('auto',all));
 const softReady=StarSoft.choose(all,autoOpt).length>0||StarSoft.choose(all,1.5).length>0;
 const isFull=scannedKeys.size>=blocks.length;
 return {all,boostDigests,filterScale:calibration.filterScale,bgField,selActive,softReady,softErr:softReady?'':'未找到达标亮星，请检查星层内容、缩星曲线或分辨率。',floorWarn:null,scannedKeys,totalTiles:blocks.length,skippedTiles,maskedEmpty,isFull};
}

async function ensureUnclipped(layer){
 if(!layer||!layer.isClippingMask)return;
 try{
   await ps.action.batchPlay([
     {_obj:'select',_target:[{_ref:'layer',_id:layer.id}],makeVisible:false,_options:{dialogOptions:'dontDisplay'}},
     {_obj:'ungroup',_target:[{_ref:'layer',_enum:'ordinal',_value:'targetEnum'}],_options:{dialogOptions:'dontDisplay'}}
   ],{});
 }catch(_){}
 if(layer.isClippingMask){try{layer.isClippingMask=false}catch(_){}}
}
// Rock-solid placement directly above `anchor` in the same parent container.
// Works around Photoshop UXP's LayerGroup `move(group, PLACEBEFORE)` bug (which can drop a layer
// inside the group or off-by-one when other layers/groups sit above `anchor`).
async function placeAboveAnchor(doc,layer,anchor){
 const siblings=()=>siblingsOf(doc,anchor);
 const adjacent=()=>{const a=siblings(),k=a.findIndex(l=>l.id===anchor.id);return k>0&&a[k-1].id===layer.id};
 if(adjacent()){await ensureUnclipped(layer);return true;}
 // 1. Standard DOM move PLACEBEFORE anchor
 try{await layer.move(anchor,C.ElementPlacement.PLACEBEFORE);}catch(_){}
 if(adjacent()){await ensureUnclipped(layer);return true;}
 // 2. Target the existing sibling directly above anchor with PLACEAFTER (avoids LayerGroup PLACEBEFORE bug!)
 {
   const a=siblings(),k=a.findIndex(l=>l.id===anchor.id);
   const above=k>0?a[k-1]:null;
   const afterConst=C.ElementPlacement.PLACEAFTER||'placeAfter';
   if(above&&above.id!==layer.id&&afterConst){
     try{await layer.move(above,afterConst);}catch(_){}
     if(adjacent()){await ensureUnclipped(layer);return true;}
   }
 }
 // 3. Modern DOM moveAbove (if supported)
 if(typeof layer.moveAbove==='function'){
   try{await layer.moveAbove(anchor);}catch(_){}
   if(adjacent()){await ensureUnclipped(layer);return true;}
 }
 // 4. Action Manager batchPlay move by exact bottom-to-top itemIndex (escapes group traps & off-by-one offsets)
 if(ps.action&&typeof ps.action.batchPlay==='function'){
   try{
     const [aInfo,lInfo]=await ps.action.batchPlay([
       {_obj:'get',_target:[{_property:'itemIndex'},{_ref:'layer',_id:anchor.id}]},
       {_obj:'get',_target:[{_property:'itemIndex'},{_ref:'layer',_id:layer.id}]}
     ],{});
     const aIdx=aInfo&&aInfo.itemIndex,lIdx=lInfo&&lInfo.itemIndex;
     if(Number.isInteger(aIdx)&&Number.isInteger(lIdx)){
       const tries=[aIdx,aIdx+1,aIdx-1,aIdx+2];
       for(const idx of tries){
         if(idx<1)continue;
         try{
           await ps.action.batchPlay([
             {_obj:'move',_target:[{_ref:'layer',_id:layer.id}],to:{_ref:'layer',_index:idx},adjustment:false,version:5,layerID:[layer.id],_options:{dialogOptions:'dontDisplay'}}
           ],{});
         }catch(_){}
         if(adjacent()){await ensureUnclipped(layer);return true;}
       }
     }
   }catch(_){}
 }
 await ensureUnclipped(layer);
 return adjacent();
}
function describePlaceState(doc,layer,anchor){
 const a=siblingsOf(doc,anchor),ak=a.findIndex(l=>l.id===anchor.id),lk=a.findIndex(l=>l.id===layer.id);
 const pName=layer.parent&&layer.parent.name?String(layer.parent.name):'顶层';
 return '（当前位置：'+pName+' #'+lk+'，目标：#'+ak+'，剪贴='+Boolean(layer.isClippingMask)+'）';
}
function starEvalKey(s){return [s.x,s.y,s.r].join(',')}
// Choose the same 80 stars before looking at the viewport or the cache. A
// preview saves reads for Apply but cannot grant extra stars a repair pass.
async function ensureStarBgEvaluated(src,stars,opt,cache,stopped=null,ctx=null,viewBox=null){
 if(!opt||!opt.repairHalo||!stars||!stars.length)return;
 const minR=opt.repairAll?4.4:5.2;
 const baseRange=opt.range||1;
 const pending=[];
 const ranked=stars.filter(s=>s&&s.r>=minR).sort((a,b)=>b.r-a.r||a.y-b.y||a.x-b.x);
 const selected=new Set(ranked.slice(0,80));
 for(const s of stars){
   if(!selected.has(s)){
     if(s&&s.bgEval)delete s.bgEval;
     continue;
   }
   const key=starEvalKey(s);
   if(cache&&cache.has(key)){s.bgEval=cache.get(key);continue;}
   if(s.bgEval){if(cache)cache.set(key,s.bgEval);continue;}
   if(viewBox){
     const R=(opt.model==='filter'?14:StarSoft.HALO_CUT)*baseRange*(s.rangeScale||1)*s.r;
     if(s.x+R<viewBox.x||s.x-R>=viewBox.x+viewBox.w||s.y+R<viewBox.y||s.y-R>=viewBox.y+viewBox.h)continue;
   }
   pending.push({s,key});
 }
 if(!pending.length)return 0;
 await withHiddenStars(src,async ()=>{
   for(let pi=0;pi<pending.length;pi++){
     if(stopped&&stopped())throw Error('已取消');
     if(ctx){progress(ctx,.04+.20*pi/pending.length,'评估亮星背景残留  '+(pi+1)+' / '+pending.length);await yieldUi(ctx);}
     const {s,key}=pending[pi];
     const box=StarSoft.evalBgBounds(s,src.w,src.h);
     const bgRgb=await pixels(src,box,true);
     const ev=StarSoft.measureStarBgResidual(s,bgRgb,box.w,box.h,box.x,box.y);
     s.bgEval=ev;
     if(cache)cache.set(key,ev);
   }
 });
 return pending.length;
}
async function addClippedCurves(doc,target,name){
 if(!target||!ps.action||typeof ps.action.batchPlay!=='function')return null;
 try{
   const beforeSibs=siblingsOf(doc,target);
   const beforeIdx=beforeSibs.findIndex(l=>l.id===target.id);
   const prevAboveId=beforeIdx>0?beforeSibs[beforeIdx-1].id:null;
   const [selRes,mkRes]=await ps.action.batchPlay([
     {_obj:'select',_target:[{_ref:'layer',_id:target.id}],makeVisible:false,_options:{dialogOptions:'dontDisplay'}},
     {_obj:'make',_target:[{_ref:'adjustmentLayer'}],using:{
       _obj:'adjustmentLayer',
       name,
       type:{_obj:'curves',presetKind:{_enum:'presetKindType',_value:'presetKindDefault'}}
     },_options:{dialogOptions:'dontDisplay'}}
   ],{});
   if((selRes&&selRes._obj==='error')||(mkRes&&mkRes._obj==='error'))return null;
   const afterSibs=siblingsOf(doc,target);
   const afterIdx=afterSibs.findIndex(l=>l.id===target.id);
   const adj=afterIdx>0?afterSibs[afterIdx-1]:null;
   if(!adj||adj.id===target.id||adj.id===prevAboveId||adj.kind===C.LayerKind.NORMAL||isGroup(adj))return null;
   if(adj.name!==name){try{adj.name=name}catch(_){}}
   if(!adj.isClippingMask){
     await ps.action.batchPlay([
       {_obj:'select',_target:[{_ref:'layer',_id:adj.id}],makeVisible:false,_options:{dialogOptions:'dontDisplay'}},
       {_obj:'groupEvent',_target:[{_ref:'layer',_enum:'ordinal',_value:'targetEnum'}],_options:{dialogOptions:'dontDisplay'}}
     ],{});
   }
   return adj;
 }catch(_){return null}
}
// Attach a clipped native Hue/Saturation adjustment layer onto the generated halo layer
// inside the same history step so users can freely fine-tune halo saturation/hue in Photoshop.
async function addHaloSaturationClip(doc,output){
 if(!ps.action||typeof ps.action.batchPlay!=='function')return null;
 try{
   const beforeSibs=siblingsOf(doc,output);
   const beforeIdx=beforeSibs.findIndex(l=>l.id===output.id);
   const prevAboveId=beforeIdx>0?beforeSibs[beforeIdx-1].id:null;
   const [selRes,mkRes]=await ps.action.batchPlay([
     {_obj:'select',_target:[{_ref:'layer',_id:output.id}],makeVisible:false,_options:{dialogOptions:'dontDisplay'}},
     {_obj:'make',_target:[{_ref:'adjustmentLayer'}],using:{
       _obj:'adjustmentLayer',
       name:'星点柔焦 · 色相饱和度',
       type:{_obj:'hueSaturation',presetKind:{_enum:'presetKindType',_value:'presetKindDefault'},colorize:false}
     },_options:{dialogOptions:'dontDisplay'}}
   ],{});
   if((selRes&&selRes._obj==='error')||(mkRes&&mkRes._obj==='error'))return null;
   const afterSibs=siblingsOf(doc,output);
   const afterIdx=afterSibs.findIndex(l=>l.id===output.id);
   const adj=afterIdx>0?afterSibs[afterIdx-1]:null;
   if(!adj||adj.id===output.id||adj.id===prevAboveId||adj.kind===C.LayerKind.NORMAL||isGroup(adj))return null;
   if(adj.name!=='星点柔焦 · 色相饱和度'){try{adj.name='星点柔焦 · 色相饱和度'}catch(_){}}
   if(!adj.isClippingMask){
     await ps.action.batchPlay([
       {_obj:'select',_target:[{_ref:'layer',_id:adj.id}],makeVisible:false,_options:{dialogOptions:'dontDisplay'}},
       {_obj:'groupEvent',_target:[{_ref:'layer',_enum:'ordinal',_value:'targetEnum'}],_options:{dialogOptions:'dontDisplay'}}
     ],{});
   }
   return adj;
 }catch(_){return null}
}
function haloOutputAnchor(src,keepOldHalo){
 const anchor=src.topAnchor||src.layer;
 if(!keepOldHalo)return anchor;
 const stack=siblingsOf(src.doc,anchor),idx=stack.findIndex(l=>l.id===anchor.id);
 const previous=new Set((src.visibleHalos||[]).map(l=>l.id));
 let i=stack.findIndex(l=>l.visible&&previous.has(l.id));
 if(i<0||i>=idx)return anchor;
 // Leave clipping chains intact, even if an adjustment is currently hidden.
 while(i>0&&stack[i-1].isClippingMask)i--;
 return stack[i];
}
async function addLayer(src,ctx,stars,opt){
 const {doc,w,h,layer,profile}=src;
 check(stars.length>0,"没有选中亮星。请调低筛选门槛。");
 const ctrl=ctx.hostControl;
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:"星点柔焦 · 新增独立光晕"});
 let okay=false,output=null,stage='创建柔焦层';
 try{
  progress(ctx,.02,'准备生成柔焦层');
  if(opt&&opt.boostTarget&&typeof opt.boostVisible==='boolean'){
    for(const target of opt.boostTargets||[opt.boostTarget]){
      if(target.visible!==opt.boostVisible)target.visible=opt.boostVisible;
    }
    src.boostGroup=opt.boostVisible?opt.boostTarget:null;
  }
  let bgEvalCount=0;
  if(opt.repairHalo){
    stage='评估亮星背景残留';
    bgEvalCount=(await ensureStarBgEvaluated(src,stars,opt,null,()=>ctx.isCancelled,ctx))||0;
  }
  const pTile0=bgEvalCount>0?.26:.05;
  progress(ctx,pTile0,'建立独立柔焦层');
  await yieldUi(ctx,true);
  const anchor=haloOutputAnchor(src,opt.keepOldHalo);
  const name='星点柔焦 · #'+layer.id+' · '+stars.length+' 颗'+(opt.model==='psf'?' · PSF 星晕':(opt.model==='filter'?' · 柔焦镜':''));
  const bm=blendConst(opt.blendMode||'screen');
  output=await doc.createLayer(C.LayerKind.NORMAL,{name,blendMode:bm,opacity:100});
  const siblings=()=>siblingsOf(doc,anchor);
  stage='定位柔焦层（应位于「'+anchor.name+'」上方）';
  const placed=await placeAboveAnchor(doc,output,anchor);
  if(output.blendMode!==bm)output.blendMode=bm;
  check(placed&&!output.isClippingMask,"无法在星层/星组上方建立独立柔焦层，请检查图层锁定状态。"+describePlaceState(doc,output,anchor));
  const tiles=Array.from(StarSoft.tiles(w,h));
  const cutK=opt.model==='filter'?14:StarSoft.HALO_CUT;
  let count=0,i=0;
  for(const box of tiles){
   progress(ctx,pTile0+(.95-pTile0)*i/tiles.length,'生成柔焦光晕  '+(++i)+' / '+tiles.length);
   if(!stars.some(s=>{const r=s.r*cutK*opt.range*(s.rangeScale||1);return s.x+r>=box.x&&s.x-r<box.x+box.w&&s.y+r>=box.y&&s.y-r<box.y+box.h}))continue;
   await yieldUi(ctx);
   stage='绘制柔焦块 '+i+'/'+tiles.length;
   const {rgb,touched}=StarSoft.paint(stars,box,opt);if(!touched)continue;
   const rgba=new Uint16Array(box.w*box.h*4);
   for(let v=0,u=0;v<rgb.length;v+=3,u+=4){
     if(!(rgb[v]||rgb[v+1]||rgb[v+2]))continue;
     rgba[u]=rgb[v];rgba[u+1]=rgb[v+1];rgba[u+2]=rgb[v+2];rgba[u+3]=65535;
   }
   stage='写入柔焦块 '+i+'/'+tiles.length;
   await putRgbTileSafe(src,doc,output.id,box,4,rgba);count++
  }
  check(count>0,"当前入选的星点强度太低，请调低门槛或增加强度。");
  if(!opt.keepOldHalo){
    const sibsNow=siblings(),otherIds=otherSiblingStarIds(sibsNow,layer);
    for(const l of sibsNow){
      if(!l||l.id===output.id||!l.visible||l.isClippingMask)continue;
      if(isOwnHaloSibling(l,layer.id,otherIds,true))l.visible=false;
    }
  }
  stage='创建柔焦剪贴色相/饱和度调整层';
  progress(ctx,.97,'创建剪贴色相/饱和度层');
  await yieldUi(ctx,true);
  await addHaloSaturationClip(doc,output);
  if(ctx&&typeof ctx.onBeforeCommit==='function'){try{await ctx.onBeforeCommit();}catch(_){}}
  progress(ctx,1,"星点柔焦完成");okay=true;return output;
 }catch(e){
   if(cancelled(e))throw e;
   throw Error(stage+'失败 · '+errorText(e));
 }finally{await ctrl.resumeHistory(sid,okay)}
}

async function writeMaskTiles(doc,layerID,maskGrid,bgField,bitDepth,invertStrength,ctx,p0,pSpan,label){
 const tiles=Array.from(StarSoft.tiles(bgField.w,bgField.h));
 let mi=0;
 for(const box of tiles){
   progress(ctx,p0+pSpan*mi/tiles.length,label+'  '+(++mi)+' / '+tiles.length);
   await yieldUi(ctx);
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
async function blankMask(doc,layer,w,h){
 try{
   const [res]=await ps.action.batchPlay([{_obj:'get',_target:[{_property:'hasUserMask'},{_ref:'layer',_id:layer.id}]}],{});
   if(res&&res.hasUserMask===false)return true;
   if(!res||res.hasUserMask!==true||!imaging.getLayerMask)return false;
   for(const box of StarSoft.tiles(w,h)){
     const {imageData:im,sourceBounds:b}=await imaging.getLayerMask({documentID:doc.id,layerID:layer.id,kind:'user',
       sourceBounds:{left:box.x,top:box.y,width:box.w,height:box.h}});
     if(!im)return false;
     try{
       // A cropped read cannot prove omitted pixels are white. Reject partial coverage.
       if(!b||im.components!==1||b.left>box.x||b.top>box.y||b.left+im.width<box.x+box.w||b.top+im.height<box.y+box.h||!Number.isFinite(b.left+b.top))return false;
       const buf=await im.getData(im.componentSize===16?{fullRange:true}:{});
       const max=im.componentSize===16?65535:im.componentSize===8?255:0;
       if(!max||buf.length!==im.width*im.height||buf.some(v=>v!==max))return false;
     }finally{im.dispose()}
   }
   return true;
 }catch(_){return false}
}
// Store the original measurements independently of each post-curve cache.
// The hidden backup is sampled again to invalidate the reference after geometry edits.
async function referenceProbes(src,rows,baseId){
 const out=[];
 for(const a of rows.slice(0,5)){
   if(!Array.isArray(a)||!Number.isFinite(a[0])||!Number.isFinite(a[1]))return null;
   const w=Math.min(src.w,32),h=Math.min(src.h,32);
   const x=Math.max(0,Math.min(src.w-w,Math.round(a[0])-16)),y=Math.max(0,Math.min(src.h-h,Math.round(a[1])-16));
   const raw=await pixels(src,{x,y,w,h},false,baseId);
   out.push({x,y,w,h,d:StarSoft.probeDigest(raw,w,h)});
 }
 return out;
}
async function saveFieldCatalog(doc,xml,slots,fields){
 const keys=Object.keys(slots).sort((a,b)=>(slots[b].savedAt||0)-(slots[a].savedAt||0));
 while(keys.length>StarSoft.CATALOG_MAX_SLOTS)delete slots[keys.pop()];
 // Discard expendable scans before the reference measurements if XMP is full.
 let result;
 do{
   result=StarSoft.buildCatalogXml(xml,{v:StarSoft.CATALOG_VERSION,slots,fields});
   if(result)return await writeDocXmp(doc,result);
   if(!keys.length)return false;
   delete slots[keys.pop()];
 }while(true);
}
async function rememberField(src,group,base,stars){
 const rows=StarSoft.referenceRows(stars);
 if(!rows.length)return false;
 const xml=await readDocXmp(src.doc);
 if(xml===null||xml&&!xml.includes('</rdf:RDF>'))return false;
 const prev=StarSoft.extractCatalogJson(xml);
 const valid=prev&&prev.v===StarSoft.CATALOG_VERSION;
 const slots=valid&&prev.slots||{};
 // Prune reference fields whose star groups were deleted from the document so stale retries never waste XMP space.
 const liveIds=new Set([group.id]);
 const walkIds=ls=>{for(const l of Array.from(ls||[])){if(!l)continue;liveIds.add(l.id);if(l.layers)walkIds(l.layers);}};
 if(src.doc&&src.doc.layers)walkIds(src.doc.layers);
 const fields=valid&&Array.isArray(prev.fields)
   ?prev.fields.filter(f=>f&&f.id!==group.id&&(liveIds.size<=1||liveIds.has(f.id))).slice(0,2)
   :[];
 const probes=await referenceProbes(src,rows,base.id);
 if(!probes)return false;
 fields.unshift({id:group.id,base:base.id,w:src.w,h:src.h,rows,probes});
 return await saveFieldCatalog(src.doc,xml,slots,fields);
}
async function restoreField(src,all,cat,calibration=null){
 if(calibration)calibration.filterScale=null;
 if(!src.starGroup||!all.length)return 0;
 for(const s of all)if(s.reference)delete s.reference;
 try{
   if(!cat)cat=StarSoft.extractCatalogJson(await readDocXmp(src.doc));
   if(!cat||cat.v!==StarSoft.CATALOG_VERSION||!Array.isArray(cat.fields))return 0;
   const f=cat.fields.find(t=>t&&t.id===src.starGroup.id&&t.w===src.w&&t.h===src.h);
   if(!f||!Array.isArray(f.rows)||!f.rows.length||!Array.isArray(f.probes)||!f.probes.length||
      !Array.from(src.starGroup.layers||[]).some(l=>l.id===f.base))return 0;
   const probes=await referenceProbes(src,f.rows,f.base);
   if(!probes||!StarSoft.probesMatch(f.probes,probes))return 0;
   return StarSoft.matchReferences(all,f.rows,calibration);
 }catch(_){return 0}
}
async function writeProtection(src,ctx,stars,curves){
 const {bitDepth,doc,w,h}=src;
 const blocks=Array.from(StarSoft.tiles(w,h));
 // Row-bucket stars by 1024px strip so 100-300MP panoramas (300+ tiles x 300k stars) run ~30x faster with bit-identical masks.
 const nRows=Math.max(1,Math.ceil(h/1024));
 const rowBuckets=Array.from({length:nRows},()=>[]);
 for(const s of stars){
   if(!s||!s.keep)continue;
   const rad=2.65*s.sigma;
   const r0=Math.max(0,Math.floor((s.y-rad)/1024)),r1=Math.min(nRows-1,Math.floor((s.y+rad)/1024));
   for(let rr=r0;rr<=r1;rr++)rowBuckets[rr].push(s);
 }
 for(let k=0;k<blocks.length;k++){
   const box=blocks[k];
   progress(ctx,.75+.23*k/blocks.length,'写入两条曲线的星点保护蒙版  '+(k+1)+' / '+blocks.length);
   await yieldUi(ctx);
   const strip=rowBuckets[Math.min(nRows-1,Math.floor(box.y/1024))]||stars;
   const data=StarSoft.protectionTile(strip,box,bitDepth);
   const opts={width:box.w,height:box.h,components:1,componentSize:bitDepth,chunky:true,colorSpace:'Grayscale',colorProfile:''};
   if(bitDepth===16)opts.fullRange=true;
   const im=await imaging.createImageDataFromBuffer(data,opts);
   try{
     for(const curve of curves)await imaging.putLayerMask({documentID:doc.id,layerID:curve.id,kind:'user',
       imageData:im,targetBounds:{left:box.x,top:box.y},replace:k===0});
   }finally{im.dispose()}
 }
}
function centralTile(data,b,box){
 if(b.x===box.x&&b.y===box.y&&b.w===box.w&&b.h===box.h)return data;
 const out=new Uint16Array(box.w*box.h*3);
 for(let j=0;j<box.h;j++){
   const i=3*((j+box.y-b.y)*b.w+box.x-b.x);
   out.set(data.subarray(i,i+3*box.w),3*j*box.w);
 }
 return out;
}
// A bounded native-resolution patch independent of the full scan and XMP.
// Read once per location. Slider changes only remap the cached stars.
async function shrinkSample(src,field,opt,index){
 const locations=[[.5,.42],[.3,.25],[.7,.32],[.5,.68],[.2,.58],[.8,.58]];
 const grid=StarSoft.buildMaskGrid(field,opt);
 const width=src.w,height=src.h,w=Math.min(158,width,height);
 const edge=Math.min(512,Math.max(320,Math.round(384*Math.sqrt(width*height/45441024))));
 const bw=Math.min(edge,width),bh=Math.min(edge,height);
 const [u,v]=locations[index%locations.length];
 const box={x:Math.round(u*(width-bw)),y:Math.round(v*(height-bh)),w:bw,h:bh};
 const pair=src.splitMode==='difference';
 const a=pair?await pixels(src,box,false,src.starry.id):null;
 const b=pair?await pixels(src,box,false,src.starless.id):null;
 const rgb=pair?StarSoft.differenceTile(a,b):await pixels(src,box,false,(src.baseStar||src.layer).id);
 const refs=StarSoft.measureReferences(rgb,box,box,field,grid,a,b,true);
 const stars=StarSoft.prepareField(refs,width,height,opt.balance,'rich',true);
 let best=null;
 for(const s of stars)if(s.trust>.25&&(!best||s.power>best.power))best=s;
 if(!best)return null;
 const crop={x:Math.max(box.x,Math.min(box.x+bw-w,Math.round(best.x-w/2))),
   y:Math.max(box.y,Math.min(box.y+bh-w,Math.round(best.y-w/2))),w,h:w};
 return {width,height,w,h:w,sampleArea:bw*bh,stars,rgb:centralTile(rgb,box,crop),
   zone:StarSoft.renderMaskTile(grid,field,crop,16),protection:StarSoft.protectionTile(stars,crop,16)};
}
async function setNaturalCurve(layer,points){
 const [sel]=await ps.action.batchPlay([
   {_obj:'select',_target:[{_ref:'layer',_id:layer.id}],makeVisible:false}
 ],{});
 check(sel&&sel._obj!=='error'&&app.activeDocument.activeLayers[0].id===layer.id,'未能选中新建的缩星曲线，已撤销本次分组。');
 const [res]=await ps.action.batchPlay([
   {_obj:'set',_target:[{_ref:'adjustmentLayer',_enum:'ordinal',_value:'targetEnum'}],
    to:{_obj:'curves',presetKind:{_enum:'presetKindType',_value:'presetKindCustom'},
      adjustment:[{_obj:'curvesAdjustment',channel:{_ref:'channel',_enum:'channel',_value:'composite'},
        curve:points.map(([horizontal,vertical])=>({_obj:'paint',horizontal,vertical}))}]}}
 ],{});
 check(res&&res._obj!=='error','无法应用推荐曲线，已撤销本次分组。');
}
async function applyMaskOrSplit(src,ctx,bgField,opt){
 const {doc,w,h,profile,bitDepth}=src;
 const ctrl=ctx.hostControl;
 const actionMode=opt.maskAction||src.splitMode;
 const histName=actionMode==='adjust'?'StarSoft · 写入缩星银河保护蒙版':(actionMode==='groupMask'?'StarSoft · 更新组内银河蒙版':'StarSoft · 建立三层星点塑型组');
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:histName});
 let okay=false;
 try{
   progress(ctx,.02,'准备生成银河蒙版');
   const existing=actionMode==='adjust'?src.adjustLayer:actionMode==='groupMask'?src.maskTarget:null;
   if(existing&&!opt.replaceMask){
     progress(ctx,.04,'检查已有图层蒙版');
     check(await blankMask(doc,existing,w,h),'已有蒙版或无法确认状态。请先备份，确认后勾选「允许替换已有蒙版」。');
   }
   const maskGrid=StarSoft.buildMaskGrid(bgField,opt);
   if(actionMode==='adjust'&&src.adjustLayer){
     src.adjustLayer.visible=true;
     await writeMaskTiles(doc,src.adjustLayer.id,maskGrid,bgField,bitDepth,opt.protect===undefined?.78:opt.protect,ctx,.06,.92,'写入缩星保护蒙版');
     progress(ctx,1,'银河保护蒙版完成');
     okay=true;
     return {targetLayer:src.adjustLayer};
   }
   if(actionMode==='groupMask'&&src.maskTarget){
     await writeMaskTiles(doc,src.maskTarget.id,maskGrid,bgField,bitDepth,0,ctx,.06,.92,'更新银河色阶蒙版');
     progress(ctx,1,'银河蒙版已更新');
     okay=true;
     return {targetLayer:src.maskTarget};
   }
   const tiles=Array.from(StarSoft.tiles(w,h));
   const refs=[],protect=Boolean(opt.fieldProtect);
   const collect=(rgb,b,box,starry=null,starless=null)=>{
     for(const s of StarSoft.measureReferences(rgb,b,box,bgField,maskGrid,starry,starless,opt.natural))refs.push(s);
   };
   let baseStar=src.baseStar||src.layer;
   if(src.splitMode==='difference'){
     baseStar=await doc.createLayer(C.LayerKind.NORMAL,{name:'原始星点',blendMode:C.BlendMode.NORMAL,opacity:100});
     await placeAboveAnchor(doc,baseStar,src.topAnchor);
     let ti=0,hasSignal=false;
     for(const box of tiles){
       progress(ctx,.04+.40*ti/tiles.length,'差值提取星层  '+(++ti)+' / '+tiles.length);
       await yieldUi(ctx);
       const b=protect?StarSoft.bounds(box,w,h):box;
       const starryRgb=await pixels(src,b,false,src.starry.id);
       const starlessRgb=await pixels(src,b,false,src.starless.id);
       const diff=StarSoft.differenceTile(starryRgb,starlessRgb);
       if(!hasSignal)hasSignal=diff.some(v=>v>0);
       if(protect)collect(diff,b,box,starryRgb,starlessRgb);
       await putRgbTileSafe(src,doc,baseStar.id,box,3,centralTile(diff,b,box));
     }
     check(hasSignal,'两层差值为零，请选择已对齐的有星原图和去星图。');
     src.starry.visible=false;
     src.starless.visible=true;
   }else if(protect){
     let i=0;
     for(const box of tiles){
       progress(ctx,.04+.40*i/tiles.length,'记录缩星前的星点与星色  '+(++i)+' / '+tiles.length);
       await yieldUi(ctx);
       const b=StarSoft.bounds(box,w,h);
       collect(await pixels(src,b,false,baseStar.id),b,box);
     }
   }
   const stars=protect?StarSoft.prepareField(refs,w,h,opt.balance,opt.fieldProfile,opt.natural):[];
   if(opt.natural)check(stars.length>0,'没有识别出可保护的星点。请核对有星原图和去星图，或切换专业模式手动处理。');
   progress(ctx,(protect||src.splitMode==='difference')?.48:.08,'建立三层星点塑型组');
   await yieldUi(ctx,true);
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
   if(!/^原始星点/.test(baseStar.name))baseStar.name='原始星点 · '+baseStar.name;
   baseStar.visible=false;

   const bKey=BLENDS[opt.blendMode]?opt.blendMode:'linearDodge';
   const bConst=blendConst(bKey);
   const group=await doc.createLayerGroup({
     name:'星点分层塑型组 · '+blendLabel(bKey),blendMode:bConst,opacity:100,fromLayers:[innerLayer,outerLayer,baseStar]
   });
   if(src.splitMode==='difference'){
     group.blendMode=bConst;
     group.visible=true;
     baseStar.visible=false;
     outerLayer.visible=innerLayer.visible=true;
   }
   // Guarantee strict order top -> bottom inside group: innerLayer -> outerLayer -> baseStar
   const orderKids=()=>{
     const kids=Array.from(group.layers||[]);
     return {kids,iIn:kids.findIndex(l=>l.id===innerLayer.id),iOut:kids.findIndex(l=>l.id===outerLayer.id),iBase:kids.findIndex(l=>l.id===baseStar.id)};
   };
   let ord=orderKids();
   if(ord.iIn>ord.iOut&&ord.iOut>=0)await innerLayer.move(outerLayer,C.ElementPlacement.PLACEBEFORE);
   ord=orderKids();
   if(ord.iBase>=0&&ord.iOut>=0&&ord.iBase<ord.iOut)await outerLayer.move(baseStar,C.ElementPlacement.PLACEBEFORE);

   const maskP0=(protect||src.splitMode==='difference')?.52:.14;
   await writeMaskTiles(doc,innerLayer.id,maskGrid,bgField,bitDepth,0,ctx,maskP0,(protect?.70:.94)-maskP0,'写入银河色阶蒙版');
   if(group.blendMode!==bConst)group.blendMode=bConst;
   baseStar.visible=false;
   outerLayer.visible=innerLayer.visible=true;
   progress(ctx,protect?.72:.96,'创建分区剪贴缩星曲线');
   await yieldUi(ctx,true);
   const innerCurve=await addClippedCurves(doc,innerLayer,'缩星曲线 · 银河内');
   const outerCurve=await addClippedCurves(doc,outerLayer,'缩星曲线 · 银河外');
   let fieldSaved=false;
   if(stars.length){
     check(innerCurve&&outerCurve&&innerCurve.isClippingMask&&outerCurve.isClippingMask,
       '无法建立剪贴曲线，已撤销本次分组。可关闭「按星点保护缩星」重试。');
     if(opt.natural){
       const plan=StarSoft.naturalCurves(stars,opt.shrink,w,h);
       await setNaturalCurve(innerCurve,plan.inner);
       await setNaturalCurve(outerCurve,plan.outer);
     }
     await writeProtection(src,ctx,stars,[innerCurve,outerCurve]);
     progress(ctx,.99,'记录主星与中亮星的原始星色');
     try{fieldSaved=await rememberField(src,group,baseStar,stars)}catch(_){}
   }
   progress(ctx,1,stars.length&&!fieldSaved?'保护蒙版已建立，后续使用当前星层测色':'三层星点塑型组已建立');
   okay=true;
   return {group,innerLayer,outerLayer,baseStar,innerCurve,outerCurve,fieldSaved,protectedCount:stars.length};
 }finally{await ctrl.resumeHistory(sid,okay)}
}

function previewPixels(src,base,starBase,selBuf,bgField,box,stars,opt,on,solo=false,mask=false){
 const raw=new Uint8Array(base.length);
 if(mask){
   const gs=opt.gradSub===undefined?0:opt.gradSub;
   for(let y=0;y<box.h;y++)for(let x=0;x<box.w;x++){
     const p=y*box.w+x,j=p*3;
     const cr=base[j]/65535,cg=base[j+1]/65535,cb=base[j+2]/65535;
     const cy=.24*cr+.52*cg+.24*cb;
     const sy=starBase?(.24*starBase[j]+.52*starBase[j+1]+.24*starBase[j+2])/65535:0;
     const bgRaw=bgField&&bgField.finalized?StarSoft.sampleGrid(bgField.lum,bgField.gw,bgField.gh,bgField.w,bgField.h,box.x+x,box.y+y):Math.max(0,cy-sy);
     const gVal=bgField&&bgField.finalized?StarSoft.sampleGrid(bgField.grad,bgField.gw,bgField.gh,bgField.w,bgField.h,box.x+x,box.y+y):0;
     let w=StarSoft.levelsWeight(Math.max(0,bgRaw-gs*gVal),opt);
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
   if(solo){
     for(let i=0;i<base.length;i++)raw[i]=Math.min(255,Math.round(fx[i]*1020/65535));
   }else if(!fx){
     for(let i=0;i<base.length;i++)raw[i]=base[i]>>>8;
   }else{
     const bm=opt.blendMode||'screen';
     const lum=(r,g,b)=>.3*r+.59*g+.11*b;
     for(let j=0;j<base.length;j+=3){
       const br=base[j]/65535,bg=base[j+1]/65535,bb=base[j+2]/65535;
       const sr=fx[j]/65535,sg=fx[j+1]/65535,sb=fx[j+2]/65535;
       if(bm==='lighterColor'){
         const useS=lum(sr,sg,sb)>lum(br,bg,bb);
         raw[j]=Math.round(255*(useS?sr:br));raw[j+1]=Math.round(255*(useS?sg:bg));raw[j+2]=Math.round(255*(useS?sb:bb));
       }else{
         raw[j]=Math.round(255*StarSoft.blendPx(br,sr,bm));
         raw[j+1]=Math.round(255*StarSoft.blendPx(bg,sg,bm));
         raw[j+2]=Math.round(255*StarSoft.blendPx(bb,sb,bm));
       }
     }
   }
 }
 return raw;
}
async function encode(src,base,starBase,selBuf,bgField,box,stars,opt,on,solo=false,mask=false){
 const raw=previewPixels(src,base,starBase,selBuf,bgField,box,stars,opt,on,solo,mask);
 return jpeg(src,raw,box.w,box.h);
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
 const im=await createRgbImageSafe(src,raw,{width:gw,height:gh,components:3,componentSize:8,chunky:true,colorSpace:'RGB'},true);
 try{return 'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})}finally{im.dispose()}
}

// ---------- Step ② · Bright-star boost group (pass-through + graded 16-bit point mask) ----------
async function ensureMaskable(doc,layer){
 if(!ps.action||typeof ps.action.batchPlay!=='function')return false;
 await ps.action.batchPlay([
   {_obj:'select',_target:[{_ref:'layer',_id:layer.id}],makeVisible:false},
   {_obj:'make',new:{_class:'channel'},at:{_ref:'channel',_enum:'channel',_value:'mask'},using:{_enum:'userMaskEnabled',_value:'hideAll'}}
 ],{});
 return true;
}
async function writeBoostMask(doc,group,items,w,h,bitDepth,ctx,p0,pSpan){
 const tiles=Array.from(StarSoft.tiles(w,h));
 let mi=0,retried=false;
 for(const box of tiles){
   progress(ctx,p0+pSpan*mi/tiles.length,'写入强化组蒙版  '+(++mi)+' / '+tiles.length);
   await yieldUi(ctx);
   const buf=StarSoft.renderBoostMaskTile(items,box,bitDepth);
   const imOpt={width:box.w,height:box.h,components:1,componentSize:bitDepth,chunky:true,colorSpace:'Grayscale',colorProfile:''};
   if(bitDepth===16)imOpt.fullRange=true;
   const first=mi===1;
   const put=async()=>{
     const im=await imaging.createImageDataFromBuffer(buf,imOpt);
     try{await imaging.putLayerMask({documentID:doc.id,layerID:group.id,kind:'user',imageData:im,targetBounds:{left:box.x,top:box.y},replace:first})}
     finally{im.dispose()}
   };
   try{await put()}
   catch(e){
     if(ctx.isCancelled||retried||!(await ensureMaskable(doc,group)))throw e;
     retried=true;await put();
   }
 }
}
async function selectBrush(group){
 const action=async cmd=>{
   const [r]=await ps.action.batchPlay([Object.assign({_options:{dialogOptions:'dontDisplay'}},cmd)],{});
   if(!r||r._obj==='error')throw Error('画笔切换失败');
 };
 await action({_obj:'select',_target:[{_ref:'layer',_id:group.id}],makeVisible:false});
 await action({_obj:'select',_target:[{_ref:'channel',_enum:'channel',_value:'mask'}],makeVisible:false});
 await action({_obj:'select',_target:[{_ref:'paintbrushTool'}]});
 await action({_obj:'set',_target:[{_ref:'color',_property:'foregroundColor'}],to:{_obj:'RGBColor',red:255,grain:255,blue:255}});
 try{await action({_obj:'set',_target:[{_ref:'brush',_enum:'ordinal',_value:'targetEnum'}],to:{_obj:'brush',hardness:{_unit:'percentUnit',_value:0}}})}catch(_){}
}
// Pad both preview and output. A star crossing a tile edge must have the
// same reference peak on either side, including at the document boundary.
function coreBounds(src,b){
 const p=StarSoft.corePad,x=Math.max(0,b.x-p),y=Math.max(0,b.y-p);
 return {x,y,w:Math.min(src.w,b.x+b.w+p)-x,h:Math.min(src.h,b.y+b.h+p)-y};
}
function boostCopy(raw,b,box,opt){
 const rgb=StarSoft.boostPixels(raw,opt.keep,opt.core,b.w);
 if(b.w===box.w&&b.h===box.h)return rgb;
 const out=new Uint16Array(box.w*box.h*3);
 for(let y=0;y<box.h;y++){
   const start=3*((box.y-b.y+y)*b.w+box.x-b.x);
   out.set(rgb.subarray(start,start+3*box.w),3*y*box.w);
 }
 return out;
}
// The overview is for positioning only. Never run the nonlinear core
// or halo algorithm on resampled stars. Falls back to native bit depth if 16->8 scaled read fails (-32005).
async function locator(src,size){
 const scale=Math.min(1,size/Math.max(src.w,src.h));
 const w=Math.max(1,Math.round(src.w*scale)),h=Math.max(1,Math.round(src.h*scale));
 const baseQ={documentID:src.doc.id,sourceBounds:{left:0,top:0,width:src.w,height:src.h},targetSize:{width:w,height:h},colorSpace:'RGB',applyAlpha:true};
 try{
   const {imageData:im}=await getPixelsSafe(src,Object.assign({},baseQ,{componentSize:8}));
   check(im,'无法读取定位图');
   try{
     check(im.width>0&&im.height>0&&Math.abs(im.width-w)<=2&&Math.abs(im.height-h)<=2,'定位图尺寸异常，请选择局部倍率。');
     return {w:im.width,h:im.height,url:'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})};
   }finally{im.dispose()}
 }catch(err){
   if(src.bitDepth!==16)throw err;
   const {imageData:im}=await getPixelsSafe(src,Object.assign({},baseQ,{componentSize:16}));
   check(im,'无法读取定位图');
   try{
     check(im.width>0&&im.height>0&&Math.abs(im.width-w)<=2&&Math.abs(im.height-h)<=2,'定位图尺寸异常，请选择局部倍率。');
     const bits=im.componentSize||16,n=im.components||3,max=bits===16?65535:255;
     const raw=await im.getData(bits===16?{chunky:true,fullRange:true}:{chunky:true});
     const out=new Uint8Array(im.width*im.height*3);
     for(let p=0,j=0,o=0;p<im.width*im.height;p++,j+=n,o+=3){
       out[o]=Math.min(255,Math.round(raw[j]*255/max));
       out[o+1]=Math.min(255,Math.round(raw[j+1]*255/max));
       out[o+2]=Math.min(255,Math.round(raw[j+2]*255/max));
     }
     return {w:im.width,h:im.height,url:await jpeg(src,out,im.width,im.height)};
   }finally{im.dispose()}
 }
}
function samplePoint(src,res,c){
 const im=res.imageData,b=res.sourceBounds||{},scale=Math.pow(2,res.level||0);
 const axis=(p,n,start,end,len,total)=>{
   const extent=len||((end||0)-start)||total/scale;
   return Math.min(total-1,Math.max(0,Math.round(scale*(start+(p+.5)*extent/n)-.5)));
 };
 return {x:axis(c.x,im.width,b.left||0,b.right,b.width,src.w),
         y:axis(c.y,im.height,b.top||0,b.bottom,b.height,src.h)};
}
// Read at native depth. Converting a 16-bit thumbnail to 8-bit in getPixels
// can fail with -32005. applyAlpha:true would matte transparency onto white.
async function starThumbnailTargets(src,composite){
 const scale=Math.min(1,512/Math.max(src.w,src.h));
 const depth=src.bitDepth===8?8:16;
 const q={documentID:src.doc.id,sourceBounds:{left:0,top:0,width:src.w,height:src.h},
   targetSize:{width:Math.max(1,Math.round(src.w*scale)),height:Math.max(1,Math.round(src.h*scale))},
   colorSpace:'RGB',componentSize:depth,applyAlpha:false};
 if(!composite)q.layerID=src.layer.id;
 const res=await getPixelsSafe(src,q),im=res&&res.imageData;
 if(!im)return [];
 try{
   const {width:w,height:h,components:n}=im;
   if(!w||!h||(n!==3&&n!==4))return [];
   const bits=im.componentSize||depth;
   const raw=await im.getData(bits===16?{chunky:true,fullRange:true}:{chunky:true});
   const max=bits===16?65535:255,lum=new Uint8Array(w*h);
   for(let p=0,j=0;p<lum.length;p++,j+=n){
     const alpha=n===4?raw[j+3]/max:1;
     lum[p]=Math.round(Math.max(raw[j],raw[j+1],raw[j+2])*alpha*255/max);
   }
   const candidates=[];
   // A cropped sparse layer may have its brightest stars on its very edges.
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const p=y*w+x,v=lum[p];
     if(v<28||(x&&v<lum[p-1])||(x+1<w&&v<lum[p+1])||
        (y&&v<lum[p-w])||(y+1<h&&v<lum[p+w]))continue;
     let sum=0;
     for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++)
       for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++)sum+=lum[j*w+i];
     candidates.push({x,y,score:sum*v});
   }
   candidates.sort((a,b)=>b.score-a.score);
   const minD=Math.max(16,Math.min(w,h)*.08),sel=[];
   for(const c of candidates){
     if(sel.every(o=>Math.hypot(o.x-c.x,o.y-c.y)>=minD))sel.push(c);
     if(sel.length===6)break;
   }
   return sel.map(c=>samplePoint(src,res,c));
 }finally{im.dispose()}
}
function localPeak(rgb,b,point=null){
 const w=b.w,h=b.h;
 const lumAt=(x,y)=>{const j=3*(y*w+x);return Math.max(rgb[j],rgb[j+1],rgb[j+2])};
 let best=0,pick=null;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const v=lumAt(x,y);
   if(!v)continue;
   const dx=b.x+x-(point?point.x:b.x+w/2),dy=b.y+y-(point?point.y:b.y+h/2);
   const d2=dx*dx+dy*dy;
   if(point&&d2>196)continue;
   // 3x3 cross-energy prevents 1px hot pixels/noise from beating real bright stars.
   let nb=0,cnt=0;
   if(x>0){nb+=lumAt(x-1,y);cnt++}
   if(x+1<w){nb+=lumAt(x+1,y);cnt++}
   if(y>0){nb+=lumAt(x,y-1);cnt++}
   if(y+1<h){nb+=lumAt(x,y+1);cnt++}
   const e=v+.65*(cnt?nb/cnt:v);
   const score=e/(1+d2/(point?120:w*h));
   if(score>best){best=score;pick={x:b.x+x,y:b.y+y,lx:x,ly:y,peak:v}}
 }
 if(!pick)return null;
 // Estimate local half-max radius along 4 cardinal rays for adaptive trial-dab sizing.
 const half=pick.peak*.5;
 let rSum=0;
 for(const [rx,ry] of [[1,0],[-1,0],[0,1],[0,-1]]){
   let rr=1;
   for(let step=1;step<=24;step++){
     const nx=pick.lx+rx*step,ny=pick.ly+ry*step;
     if(nx<0||nx>=w||ny<0||ny>=h||lumAt(nx,ny)<=half){rr=step;break}
     rr=step+1;
   }
   rSum+=rr;
 }
 return {x:pick.x,y:pick.y,peak:pick.peak,r:Math.max(2,Math.min(24,rSum/4))};
}
// Export the exact dabs from preview, independently of the boost layers.
async function addDabMask(src,ctx,items){
 const {doc,w,h,bitDepth}=src,ctrl=ctx.hostControl;
 check(items.length,'没有可导出的圆斑。');
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:'StarSoft · 独立圆斑蒙版'});
 let ok=false;
 try{
   progress(ctx,.02,'建立独立圆斑蒙版组');
   await yieldUi(ctx,true);
   const anchor=src.topAnchor||src.layer;
   const group=await doc.createLayerGroup({name:'圆斑蒙版 · '+items.length+' 颗'});
   const placed=await placeAboveAnchor(doc,group,anchor);
   check(placed&&!group.isClippingMask,"定位独立蒙版组（应位于「"+String(anchor&&anchor.name||'')+"」上方）失败，请检查图层锁定状态。"+describePlaceState(doc,group,anchor));
   await writeBoostMask(doc,group,items,w,h,bitDepth,ctx,.05,.93);
   if(ctx&&typeof ctx.onBeforeCommit==='function'){try{await ctx.onBeforeCommit();}catch(_){}}
   progress(ctx,1,'已生成独立蒙版组');
   ok=true;
   return group;
 }finally{await ctrl.resumeHistory(sid,ok)}
}
// Baseline grayscale TIFF, one uncompressed strip. Write in bands so a
// panorama does not require a second full-resolution buffer in UXP.
function dabTiffHeader(w,h,depth){
 const bytes=w*h*(depth/8);
 check((depth===8||depth===16)&&w>0&&h>0&&bytes<=0xffffffff-176,'蒙版超出 TIFF 支持的尺寸，请改用独立蒙版组。');
 const tags=[[256,4,w],[257,4,h],[258,3,depth],[259,3,1],[262,3,1],[273,4,176],
   [277,3,1],[278,4,h],[279,4,bytes],[282,5,160],[283,5,168],[296,3,2]];
 const buf=new ArrayBuffer(176),d=new DataView(buf);
 d.setUint16(0,0x4949,true);d.setUint16(2,42,true);d.setUint32(4,8,true);
 d.setUint16(8,tags.length,true);
 tags.forEach(([tag,type,value],i)=>{
   const j=10+12*i;
   d.setUint16(j,tag,true);d.setUint16(j+2,type,true);
   d.setUint32(j+4,1,true);d.setUint32(j+8,value,true);
 });
 for(const j of [160,168]){d.setUint32(j,72,true);d.setUint32(j+4,1,true)}
 return buf;
}
async function saveDabTiff(src,ctx,items){
 const {w,h,bitDepth}=src,storage=require('uxp').storage;
 check(items.length,'没有可导出的圆斑。');
 const header=dabTiffHeader(w,h,bitDepth);
 const name=src.doc.name.replace(/\.[^.]+$/,'')+'-StarSoft-mask.tif';
 progress(ctx,.02,'请选择导出保存位置…');
 const file=await storage.localFileSystem.getFileForSaving(name,{types:['tif']});
 if(!file)return;
 const format=storage.formats.binary;
 const rows=Math.max(1,Math.floor(2097152/w));
 const totalBands=Math.max(1,Math.ceil(h/rows));
 progress(ctx,.04,'导出灰度蒙版  0 / '+totalBands);
 await file.write(header,{format});
 let bi=0;
 for(let y=0;y<h;y+=rows){
   progress(ctx,.04+.94*bi/totalBands,'导出灰度蒙版  '+(++bi)+' / '+totalBands);
   await yieldUi(ctx);
   const band=StarSoft.renderBoostMaskTile(items,{x:0,y,w,h:Math.min(rows,h-y)},bitDepth);
   await file.write(band.buffer,{format,append:true});
 }
 progress(ctx,1,'蒙版导出完成');
}
async function addBoostGroup(src,ctx,chosen,opt){
 const {doc,w,h,profile,bitDepth}=src;
 check(opt.manual||(chosen&&chosen.length>0),"没有入选的亮星，请选择手动点亮。");
 const ctrl=ctx.hostControl;
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:'StarSoft · 新建星点强化组'});
 let okay=false;
 try{
   if(!opt.allowBrightFloor){
     progress(ctx,.02,'检测独立星点源分布');
     const floorDiag=await diagnoseStarSource(src,ctx,{excludeBoost:true,withPreview:false});
     check(!floorDiag.suspect,floorDiag.summary+' 请在向导内点「检查星点源」确认或选择「仍然继续」。');
   }
   const items=StarSoft.prepareBoost(chosen,opt);
   const anchor=src.topAnchor||src.layer;
   const nLayers=Math.max(1,Math.min(10,Math.round(opt.layers||3)));
   const bKey=BLENDS[opt.blendMode]?opt.blendMode:'screen';
   const opacity=Math.round(100*Math.max(.05,Math.min(1,opt.opacity===undefined?1:opt.opacity)));
   const stamp=await doc.createLayer(C.LayerKind.NORMAL,{name:'星点强化 · 叠层 1',blendMode:C.BlendMode.NORMAL,opacity:100});
   const placedStamp=await placeAboveAnchor(doc,stamp,anchor);
   check(placedStamp&&!stamp.isClippingMask,"无法在星点组上方建立星点强化层，请检查图层锁定状态。"+describePlaceState(doc,stamp,anchor));
   const tiles=Array.from(StarSoft.tiles(w,h));
   const iso=multiPass(src);
   let wrote=0;
   const copyStars=async()=>{
     let ti=0;
     for(const box of tiles){
       progress(ctx,.04+.5*ti/tiles.length,'拷贝缩星后星点  '+(++ti)+' / '+tiles.length);
       await yieldUi(ctx);
       const b=opt.core>0?coreBounds(src,box):box;
       const raw=iso?await pixels(src,b,true):await pixels(src,b,false);
       const rgb=boostCopy(raw,b,box,opt);
       const any=rgb.some(v=>v!==0);
       await putRgbTileSafe(src,doc,stamp.id,box,3,rgb);if(any)wrote++
     }
   };
   if(iso)await withIsolatedStars(src,copyStars,{excludeBoost:true});else await copyStars();
   check(wrote>0,"未读取到缩星后的星点像素，请确认星点组 / 星点层可见。");
   const copyBlend=blendConst(bKey);
   stamp.blendMode=copyBlend;
   const copies=[stamp];
   for(let k=2;k<=nLayers;k++){
     progress(ctx,.55+.08*k/nLayers,'复制星点叠层  '+k+' / '+nLayers);
     const c=await stamp.duplicate();
     c.name='星点强化 · 叠层 '+k;
     if(c.blendMode!==copyBlend)c.blendMode=copyBlend;
     copies.push(c);
   }
   const ptMode=C.BlendMode.PASSTHROUGH||'passThrough';
   const group=await doc.createLayerGroup({
     name:'星点强化组 · '+nLayers+'层 · '+blendLabel(bKey),
     blendMode:ptMode,opacity,fromLayers:copies
   });
   const placedGroup=await placeAboveAnchor(doc,group,anchor);
   check(placedGroup&&!group.isClippingMask,"定位星点强化组（应位于「"+String(anchor&&anchor.name||'')+"」上方）失败，请检查图层锁定状态。"+describePlaceState(doc,group,anchor));
   if(group.blendMode!==ptMode)group.blendMode=ptMode;
   if(group.opacity!==undefined&&group.opacity!==opacity)group.opacity=opacity;
   await writeBoostMask(doc,group,items,w,h,bitDepth,ctx,.64,.35);
   if(src.allBoostGroups)for(const bg of src.allBoostGroups)if(bg&&bg.visible)bg.visible=false;
   if(src.boostGroup)src.boostGroup.visible=false;
   if(src.hiddenBoostGroup)src.hiddenBoostGroup.visible=false;
   if(opt.hideOldHalos&&Array.isArray(src.visibleHalos)){
     for(const hl of src.visibleHalos)if(hl&&hl.visible)hl.visible=false;
   }
   if(ctx&&typeof ctx.onBeforeCommit==='function'){try{await ctx.onBeforeCommit();}catch(_){}}
   progress(ctx,1,'星点强化组已建立');
   okay=true;
   return {group,copies,items};
 }finally{await ctrl.resumeHistory(sid,okay)}
}
async function withBoostHidden(src,fn){
 const g=src.boostGroup;
 if(!g||!g.visible)return await fn();
 g.visible=false;
 try{return await fn()}finally{g.visible=true}
}
// Read painted coverage at star centers. Never clip the wing to the brush edge.
async function followBoostMask(src,stars,cache,stopped=null,onProg=null){
 if(!src.boostGroup)return stars;
 const pending=new Map();
 for(const s of stars){
   const x=Math.min(src.w-1,Math.max(0,Math.round(s.x))),y=Math.min(src.h-1,Math.max(0,Math.round(s.y)));
   const id=y*src.w+x;
   if(cache.has(id))continue;
   const left=x-x%512,top=y-y%512,key=top*src.w+left;
   if(!pending.has(key))pending.set(key,{left,top,items:[]});
   pending.get(key).items.push({x,y,id});
 }
 let pi=0;
 const totalP=pending.size;
 for(const {left,top,items} of pending.values()){
   if(stopped&&stopped())throw Error('已取消');
   if(onProg&&totalP>=8)onProg((++pi)/totalP,'读取强化组蒙版  '+pi+' / '+totalP);
   const width=Math.min(512,src.w-left),height=Math.min(512,src.h-top);
   let res;
   try{
     res=await imaging.getLayerMask({documentID:src.doc.id,layerID:src.boostGroup.id,kind:'user',sourceBounds:{left,top,width,height}});
   }catch(err){
     if(ps.action&&typeof ps.action.batchPlay==='function'){
       try{
         const [mr]=await ps.action.batchPlay([{_obj:'get',_target:[{_property:'hasUserMask'},{_ref:'layer',_id:src.boostGroup.id}]}],{});
         if(mr&&mr.hasUserMask===false)return stars;
       }catch(_){}
     }
     throw err;
   }
   const im=res&&res.imageData,b=res&&res.sourceBounds;
   if(!im||!im.width||!im.height){
     if(im&&typeof im.dispose==='function')im.dispose();
     for(const p of items)cache.set(p.id,0);
     continue;
   }
   try{
     const max=im.componentSize===16?65535:im.componentSize===8?255:0;
     const ox=b&&typeof b.left==='number'?b.left:left,oy=b&&typeof b.top==='number'?b.top:top;
     check(max&&im.components===1&&ox>=left&&oy>=top&&ox+im.width<=left+width&&oy+im.height<=top+height,'强化组蒙版尺寸或位深不匹配。');
     const a=await im.getData(im.componentSize===16?{fullRange:true}:{});
     check(a.length>=im.width*im.height,'强化组蒙版读取不完整。');
     for(const p of items){
       const lx=p.x-ox,ly=p.y-oy;
       cache.set(p.id,(lx>=0&&lx<im.width&&ly>=0&&ly<im.height)?a[ly*im.width+lx]/max:0);
     }
   }finally{im.dispose()}
 }
 const filtered=[];
 for(const s of stars){
   const x=Math.min(src.w-1,Math.max(0,Math.round(s.x))),y=Math.min(src.h-1,Math.max(0,Math.round(s.y)));
   const w=cache.get(y*src.w+x);
   if(w>0)filtered.push(Object.assign({},s,{select:s.select*w}));
 }
 return filtered
}
async function jpeg(src,raw,w,h){
 const im=await createRgbImageSafe(src,raw,{width:w,height:h,components:3,componentSize:8,chunky:true,colorSpace:'RGB'},true);
 try{return 'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})}finally{im.dispose()}
}
async function encodeBoost(src,comp,star,box,items,opt,view,b=box){
 const raw=new Uint8Array(comp.length);
 if(view==='before'){
   for(let k=0;k<comp.length;k++)raw[k]=comp[k]>>>8;
 }else{
   const m=StarSoft.renderBoostMaskF(items,box);
   if(view==='mask'){
     for(let p=0,j=0;p<m.length;p++,j+=3){const v=Math.round(255*Math.max(0,Math.min(1,m[p])));raw[j]=v;raw[j+1]=v;raw[j+2]=v;}
   }else{
     const out=StarSoft.compositeBoost(comp,boostCopy(star,b,box,opt),m,opt.blendMode,opt.layers,opt.opacity);
     for(let k=0;k<out.length;k++)raw[k]=out[k]>>>8;
   }
 }
 return jpeg(src,raw,box.w,box.h);
}
async function encodeBgPreview(src,bgField){
 return jpeg(src,bgField.previewRgb,bgField.gw,bgField.gh);
}

// ---------- Guided 3-step panel ----------
const STEP_NAMES={1:'银河分区缩星',2:'亮星层次强化',3:'亮星光学柔焦'};
const ADV_NAMES={1:'高级微调（色阶灰场 / 白场 / 去渐变）',3:'高级微调（星色恢复 / 背景补偿 / 色阶）'};
async function unifiedDialog(src,data,runApply=null){
 let {all,bgField,selActive}=data;
 let guided=true,proManual=true,initSoftPreset='auto';
 try{guided=localStorage.getItem('starsoft.mode')!=='pro';}catch(_){}
 let manual=!guided;
 const isMultiPass=()=>multiPass(src);
 const isAdj=src.splitMode==='adjust'&&Boolean(src.adjustLayer);
 const isGroupMask=src.splitMode==='groupMask'&&Boolean(src.maskTarget);
 const isPair=src.splitMode==='difference';
 const canStars=src.canSoft&&!isPair;
 const done={1:Boolean(src.starGroup),2:Boolean(src.boostExists),3:Boolean(src.hasDupHalo)};
 const aspect=bgField.gh/bgField.gw;
 const pvW=aspect>1?Math.max(120,Math.round(278/aspect)):278;
 const pvH=aspect>1?278:Math.max(120,Math.round(278*aspect));
 const selTag=selActive?' · 选区':'';
 const sl=(id,label,min,max,val)=>`<sp-body size="S" id="${id}label" style="margin-top:2px">${label}</sp-body><sp-slider id="${id}" min="${min}" max="${max}" value="${val}" step="1" style="width:322px;"></sp-slider>`;
 const btn=(id,text,mr=4)=>`<sp-button size="s" variant="secondary" id="${id}" style="margin-right:${mr}px">${text}</sp-button>`;
 const row=(label,inner)=>`<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-top:6px;margin-bottom:4px"><sp-body size="S">${label}</sp-body><div style="display:flex;flex-direction:row;align-items:center">${inner}</div></div>`;
 const picker=(id,def)=>`<sp-picker id="${id}" size="s" style="width:186px"><sp-menu slot="options">${BLEND_ORDER.map(k=>`<sp-menu-item value="${k}"${k===def?' selected':''}>${blendLabel(k)}${k==='screen'?' (Screen)':(k==='dodge'?' (Color Dodge)':(k==='linearDodge'?' (Add)':''))}</sp-menu-item>`).join('')}</sp-menu></sp-picker>`;
 const advBtn=k=>`<sp-button size="s" variant="secondary" quiet id="adv${k}btn" style="margin-top:8px">▸ ${ADV_NAMES[k]}</sp-button>`;
 const eye=k=>`<sp-action-button id="hold${k}" title="按住查看处理前，松开恢复预览" aria-label="按住查看处理前" style="width:36px;height:28px;margin-right:6px">
   <svg slot="icon" width="20" height="20" viewBox="0 0 20 20"><path fill="currentColor" fill-rule="evenodd" d="M0 10 Q10 -4 20 10 Q10 24 0 10 M2.4 10 Q10 0 17.6 10 Q10 20 2.4 10"/><circle cx="10" cy="10" r="3" fill="currentColor"/></svg>
 </sp-action-button>`;
 const nav=k=>`<div style="display:flex;flex-direction:row;align-items:center;margin-top:6px">
   ${btn('map'+k,'全图')}${[1,2,4].map(z=>btn('z'+k+'x'+z,z*100+'%')).join('')}${btn('home'+k,'居中',0)}
 </div>
 <div style="display:flex;flex-direction:row;align-items:center;margin-top:5px">
   ${eye(k)}${btn('pan'+k,'平移')}${k===2?btn('v2_mask','蒙版'):btn('v3_solo','光晕×4')+btn('v3_mask','权重')}
   <sp-detail id="scale${k}" style="margin-left:6px"></sp-detail>
 </div>
 <sp-body size="XS" id="tool${k}" style="margin-top:3px">左拖放大 · 右拖缩小 · 按住眼睛对比</sp-body>`;
 const modeBar=k=>`<div id="mode${k}" style="display:flex;flex-direction:row;margin-bottom:12px">${btn('easy'+k,'自然星野 · 推荐',6)}${btn('pro'+k,'专业调整',0)}</div>`;
 let fieldProfile='auto';
 const defB1='linearDodge';
 const naturalBlend=!isPair&&src.layer.blendMode===blendConst('screen')?'screen':defB1;
 const d=document.createElement('dialog');
 if(d.style){d.style.padding='12px 16px';d.style.height='100%'}
 d.innerHTML=`<div id="work" style="padding:6px 16px;width:928px;height:768px;overflow:auto;">
 <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between">
  <sp-button variant="secondary" id="st1" style="width:200px">1  ${STEP_NAMES[1]}</sp-button>
  <sp-detail>›</sp-detail>
  <sp-button variant="secondary" id="st2" style="width:200px">2  ${STEP_NAMES[2]}</sp-button>
  <sp-detail>›</sp-detail>
  <sp-button variant="secondary" id="st3" style="width:200px">3  ${STEP_NAMES[3]}</sp-button>
 </div>
 <div style="margin-top:8px;padding:6px 10px;background-color:#27303a;border:1px solid #3a5679;border-radius:4px">
  <sp-body size="XS" id="guide" style="color:#b0d4f8"></sp-body>
 </div>
 <div id="boostWarn" style="display:none;margin-top:6px;padding:8px 10px;background-color:#35291c;border:1px solid #d29922;border-radius:4px;flex-direction:column">
  <sp-body size="S" id="boostWarnTitle" style="color:#ffd88a;font-weight:bold">检测到已有可见输出图层</sp-body>
  <sp-body size="XS" id="boostWarnTxt" style="color:#ffe4ad;margin-top:3px"></sp-body>
  <div style="display:flex;flex-direction:row;align-items:center;margin-top:6px">
   <sp-button size="s" variant="primary" id="boostHideContinue" style="margin-right:8px">隐藏并继续</sp-button>
   <sp-button size="s" variant="secondary" id="haloKeepContinue" style="display:none;margin-right:8px">暂不隐藏继续</sp-button>
   <sp-button size="s" variant="secondary" id="boostCancel">取消</sp-button>
  </div>
 </div>
 <div id="floorWarn" style="display:none;margin-top:6px;padding:7px 10px;background-color:#3a2a18;border:1px solid #d29922;border-radius:4px;flex-direction:row;align-items:center">
  <img id="starSrcImg" width="72" height="72" style="flex-shrink:0;margin-right:10px;background-color:#090c12;border:1px solid #5a4626">
  <div style="flex:1">
   <sp-body size="XS" id="floorWarnTxt" style="color:#ffd88a"></sp-body>
   <div style="display:flex;flex-direction:row;align-items:center;margin-top:6px">
    <sp-button size="s" variant="primary" id="floorContinue" style="margin-right:6px">忽略警告 · 仍然继续</sp-button>
    <sp-button size="s" variant="secondary" id="floorRecheck" style="margin-right:6px">重新检测</sp-button>
    <sp-button size="s" variant="secondary" quiet id="floorHide">收起</sp-button>
   </div>
  </div>
 </div>
 <div style="display:flex;flex-direction:row;justify-content:flex-end;align-items:center;margin-top:2px;margin-bottom:4px"><sp-button id="checkStarSrc" size="s" variant="secondary" quiet style="display:none;margin-right:8px">检查星点源</sp-button><sp-detail id="n"></sp-detail>${isPair?'<sp-button id="swapPair" size="s" variant="secondary">交换原图与去星图</sp-button>':''}</div>

 <div id="pane1" style="display:none;flex-direction:row;">
  <div id="left1" style="width:528px;flex-shrink:0;margin-right:18px">
   <div id="frame1" style="width:528px;height:480px;flex-shrink:0;overflow:hidden;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="mpv" width="${pvW}" height="${pvH}"></div>
   <div style="display:flex;flex-direction:row;margin-top:6px">${btn('v1_mask','黑白银河蒙版')}${btn('v1_bg','去星背景参考',0)}</div>
   <sp-body size="XS" id="mhint" style="margin-top:6px"></sp-body>
  </div>
  <div id="right1" style="width:348px;flex-shrink:0;max-height:568px;overflow-y:auto;padding-right:12px">
   ${modeBar(1)}
   <div id="simple1" style="display:none">
    <sp-heading size="XS">保留细星，收紧密集星野</sp-heading>
    ${sl('easeShrink','缩星力度',0,100,75)}
    <sp-body size="S">稀疏星野轻缩，密集星野多缩。自动保护亮星，生成后仍可在 PS 调整两条曲线。</sp-body>
    ${row('星点局部对比',btn('nextSample','换一处',0))}
    <div id="samplePair" style="display:none">
      <div style="display:flex;flex-direction:row;justify-content:space-around"><sp-detail>缩星前</sp-detail><sp-detail>缩星后 · 估算</sp-detail></div>
      <img id="sampleImg" width="316" height="158" style="background-color:#090c12;margin-top:4px">
    </div>
    <sp-body size="XS" id="sampleHint" style="margin-top:5px"></sp-body>
   </div>
   <div id="expert1">
   ${isAdj&&!src.starGroup?row('输出方式',btn('m_adj','写入缩星蒙版')+btn('m_split','三层星点分组',0)):''}
   <div id="prot_wrap" style="display:${isAdj?'block':'none'}">${sl('mprot','银河保护强度　78%',10,100,78)}</div>
   ${row('银河类型预设'+selTag,btn('mp_auto','通用')+btn('mp_summer','夏银拱')+btn('mp_winter','冬银拱',0))}
   <div style="margin-top:6px;margin-bottom:4px"><sp-checkbox id="replaceMask">允许替换已有蒙版（请先备份）</sp-checkbox></div>
   ${sl('mblk','银河范围（色阶黑场）　20%',0,75,20)}
   ${sl('msmo','蒙版羽化平滑　5',0,24,5)}
   <div id="protect_wrap">
    <sp-checkbox id="fieldProtect" checked>按星点保护缩星（新建曲线蒙版）</sp-checkbox>
    <div id="balance_wrap">
     ${row('细星保留',btn('field_auto','自适应')+btn('field_clean','C 精简')+btn('field_rich','D 丰富',0))}
     <div id="balance_control">${sl('balance','疏密平衡',0,100,65)}</div>
     <sp-body id="balance_hint" size="XS"></sp-body>
    </div>
   </div>
   <div id="blend_wrap" style="display:${(isAdj||isGroupMask)?'none':'flex'};flex-direction:row;justify-content:space-between;align-items:center;margin-top:8px">
    <sp-body size="S">星点组混合模式</sp-body>${picker('b1',defB1)}
   </div>
   ${advBtn(1)}
   <div id="adv1" style="display:none">
    ${sl('mgam','色阶灰场　1.22',40,250,122)}
    ${sl('mwht','色阶白场　58%',15,98,58)}
    ${sl('mgrad','蒙版地平渐变扣除　0%',0,100,0)}
   </div>
   </div>
  </div>
 </div>

 <div id="pane2" style="display:none;flex-direction:row;">
  <div id="left2" style="width:528px;flex-shrink:0;margin-right:18px">
   <div id="frame2" style="width:528px;height:412px;flex-shrink:0;overflow:hidden;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="bpv" width="320" height="320"></div>
   ${nav(2)}
   <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;margin-top:6px">
    <sp-button size="s" variant="secondary" id="bprev">上一颗</sp-button><sp-body size="S" id="bnum"></sp-body><sp-button size="s" variant="secondary" id="bnext">下一颗</sp-button></div>
   <sp-body size="XS" id="binfo1" style="margin-top:6px"></sp-body>
   <sp-body size="XS" id="binfo2" style="margin-top:2px"></sp-body>
  </div>
  <div id="right2" style="width:348px;flex-shrink:0;max-height:568px;overflow-y:auto;padding-right:12px">
   ${modeBar(2)}
   <div id="simple2" style="display:none">
    <sp-heading size="XS">突出主星 · 可选</sp-heading>
    ${sl('easeBoost','强化力度',10,100,65)}
    <sp-body size="S">按亮度自动分级，生成可用画笔修改的蒙版。主星已经够亮时，直接进入柔焦。</sp-body>
    ${btn('skipBoost','跳过强化，预览柔焦')}
   </div>
   <div id="expert2">
   ${row('蒙版',btn('manual','纯黑 · 手动点亮')+btn('autoDab','自动圆斑',0))}
   ${sl('blayers','复制叠层数量',1,10,5)}
   <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-top:4px;margin-bottom:4px"><sp-body size="S">叠层混合模式</sp-body>${picker('b2','screen')}</div>
   ${sl('core','星核强化',0,200,115)}
   ${sl('keep','高光保色',0,100,55)}
   ${sl('bop','强化组不透明度',10,100,100)}
   <div id="dabSettings">
    ${sl('bsel','最多点亮',1,150,140)}
    ${sl('bgrade','星等分级',0,100,60)}
    ${sl('bfea','圆斑半径',5,80,22)}
    ${sl('bgra','蒙版强度',1,100,100)}
   </div>
   <sp-body size="S" id="manualHint">点击星芯试涂，生成时蒙版仍为全黑。回到 PS 后，用白笔点亮、黑笔擦除。</sp-body>
   </div>
  </div>
 </div>

 <div id="pane3" style="display:none;flex-direction:row;">
  <div id="left3" style="width:528px;flex-shrink:0;margin-right:18px">
   <div id="frame3" style="width:528px;height:412px;flex-shrink:0;overflow:hidden;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="spot" width="320" height="320"></div>
   ${nav(3)}
   <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;margin-top:6px">
    <sp-button size="s" variant="secondary" id="prev">上一颗</sp-button><sp-body size="S" id="number"></sp-body><sp-button size="s" variant="secondary" id="next">下一颗</sp-button></div>
   <sp-body size="XS" id="pos" style="margin-top:6px"></sp-body>
   <sp-body size="XS" id="bginfo" style="margin-top:2px"></sp-body>


  </div>
  <div id="right3" style="width:348px;flex-shrink:0;max-height:568px;overflow-y:auto;padding-right:12px">
   ${modeBar(3)}
   <div id="simple3" style="display:none">
    <sp-heading size="XS">让亮星自然发光</sp-heading>
    ${sl('easeSoft','柔焦力度',1,100,50)}
    <div id="easyFollowBox"><sp-checkbox id="easyFollow" checked>仅柔焦强化蒙版内的星点</sp-checkbox></div>
    <sp-body size="S" id="easyScope"></sp-body>
    <sp-body size="XS">按住眼睛对比效果。生成后可调柔焦层不透明度和星色饱和度。</sp-body>
   </div>
   <div id="expert3">
   ${row('柔焦模型',btn('classic','经典柔焦',3)+btn('psf','PSF 星晕',3)+btn('filter','柔焦镜',0))}
   <div id="filterGradeBox" style="display:none">
    ${row('柔焦镜档位',btn('fg_1','1号',3)+btn('fg_2','2号',3)+btn('fg_3','3号',3)+btn('fg_4','4号',0))}
    ${sl('coreSwell','星核膨胀　100%',0,200,100)}
   </div>
   ${sl('amt','柔焦强度　290%',0,1000,290)}
   ${sl('size','扩散范围　1.45 ×',55,300,145)}
   ${sl('sel','亮星门槛　3.6',15,100,36)}
   <div id="s3BoostBox" style="display:none;margin-top:6px;margin-bottom:4px;padding:6px 8px;background-color:#232b35;border:1px solid #3a4f66;border-radius:4px">
    <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center">
     <sp-body size="XS" id="s3BoostTxt" style="flex:1;color:#c8dff5;margin-right:8px"></sp-body>
     <sp-button size="s" variant="secondary" id="s3BoostToggle" style="flex-shrink:0"></sp-button>
    </div>
   </div>
   <div id="followBox">
    <div><sp-checkbox id="followMask">跟随强化组蒙版</sp-checkbox></div>
    <div id="fullScanBox" style="margin-top:2px"><sp-checkbox id="fullScan">扫描全图星点（关闭仅扫蒙版白区）</sp-checkbox></div>
    <div id="transitionBox">${sl('transition','中亮星过渡',0,100,50)}</div>
   </div>
   <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-top:8px"><sp-body size="S">柔焦层混合模式</sp-body>${picker('b3','screen')}</div>
   ${row('银河亮星补偿'+selTag,btn('p_auto','通用',3)+btn('p_summer','夏银拱',3)+btn('p_winter','冬银拱',3)+btn('p_off','关闭',0))}
   <div style="margin-top:4px"><sp-checkbox id="only">仅看星点层（临时隐藏银河背景对比）</sp-checkbox></div>
   <div id="repairBox" style="margin-top:4px">
    <div><sp-checkbox id="repairHalo" checked>亮星过渡与偏色修复（自动评估）</sp-checkbox></div>
    <div id="repairAllBox" style="margin-left:18px;margin-top:2px"><sp-checkbox id="repairAll">全星修复（延伸至全部入选星）</sp-checkbox></div>
   </div>
   <div id="psfOptions" style="display:none">
    <div><sp-checkbox id="lockCore" checked>紧凑保护星核</sp-checkbox></div>
    <div id="adaptiveBox"><sp-checkbox id="adaptive" checked>已有星晕自动减量</sp-checkbox></div>
   </div>
   ${advBtn(3)}
   <div id="adv3" style="display:none">
    <div id="farBox">${sl('far','远晕占比',0,100,28)}</div>${sl('tint','光晕保色',0,100,85)}
    ${sl('starSat','星色恢复与饱和度',0,200,100)}
    <sp-body size="XS">100% 恢复星肩色，继续右拉增强色彩。0% 沿用原光晕。</sp-body>
    ${sl('bgboost','背景补偿　130%',0,200,130)}
    ${sl('bgblk','色阶黑场　20%',0,75,20)}
    ${sl('bggam','色阶灰场　1.22',40,250,122)}
    ${sl('bgwht','色阶白场　58%',15,98,58)}
    ${sl('grad','背景趋势扣除　0%',0,100,0)}
   </div>
   </div>
  </div>
 </div>

 <sp-divider size="S" style="margin-top:6px;margin-bottom:4px"></sp-divider>
 <div id="progWrap" style="display:none;flex-direction:row;align-items:center;margin-bottom:5px">
  <div style="flex:1;height:8px;background-color:#263244;border-radius:4px;overflow:hidden;margin-right:10px"><div id="progBar" style="width:0%;height:100%;background-color:#4aa8ff;border-radius:4px"></div></div>
  <sp-detail id="progTxt" style="min-width:196px;text-align:right;color:#b8ddff">0%</sp-detail>
 </div>
 <div id="cacheHint" style="display:none;margin-bottom:3px"><sp-body size="XS" id="cacheHintTxt" style="margin:0;color:#8cc4ff"></sp-body></div>
 <sp-body id="status" size="XS">正在读取…</sp-body>
 <div style="display:flex;flex-direction:row;justify-content:flex-end;margin-top:8px">
  <sp-button id="dabTiff" variant="secondary" style="display:none;margin-right:6px">导出蒙版 TIFF</sp-button>
  <sp-button id="dabGroup" variant="secondary" style="display:none;margin-right:8px">仅生成蒙版组</sp-button>
  <sp-button id="reset" variant="secondary" quiet>恢复默认</sp-button>
  <sp-button id="cancel" variant="secondary" style="margin-left:8px">取消</sp-button>
  <sp-button id="apply" variant="cta" style="margin-left:8px">生成</sp-button>
 </div></div>`;
 document.body.appendChild(d);
 const $=key=>d.querySelector('#'+key);
 let softModel='psf';
 const maskSamples=new Map();
 const bgEvalCache=new Map();
 let step=!canStars?1:(src.boostGroup?3:(isAdj&&src.defaultTab==='mask'?1:((src.starGroup||(src.clipped&&src.clipped.length))?2:1)));
 if(guided&&step===2&&src.starGroup)step=3;
 let i=0,chosen=[],bi=0,bChosen=[],bItems=[],value=null,token=0,busy=false,applied=0,alive=true,cache=null,bcache=null,bgUrl=null;
 let softPreset=initSoftPreset,maskPreset='auto',maskAction=isAdj?'adjust':(isGroupMask?'groupMask':src.splitMode);
 let ready=false,prevChoiceKey='',prevBoostKey='',prevItemsKey='',lastProgUi=0;
 let applying=false,applyCancelled=false,applyDone=false,applyClosed=false,applyHandled=false,applyResult=null,applyErr=null,applyPromise=null,previewRestored=false;
 const getScope=sc=>(typeof data.getScope==='function'?data.getScope(sc):data);
 const boostCandidate=src.boostCandidate||src.boostGroup||src.hiddenBoostGroup||null;
 const origBoostGroup=src.boostGroup||null;
 const origBoostVis=Boolean(origBoostGroup&&origBoostGroup.visible);
 const extraVisibleBoosts=(src.allBoostGroups||[]).filter(g=>g&&g.visible&&(!boostCandidate||g.id!==boostCandidate.id));
 const boostTargets=boostCandidate?[boostCandidate,...extraVisibleBoosts]:[];
 let boostEnabledOnStep3=origBoostVis,savedFollowMask=true,savedFullScan=false;
 const hasActiveBoost=()=>Boolean(boostCandidate&&boostEnabledOnStep3);
 const guidedSplit=()=>guided&&!isAdj&&!isGroupMask;
 const maskOnlyScan=()=>hasActiveBoost()&&(guided?$('easyFollow').checked:!$('fullScan').checked);
 let boostConfirmed=!origBoostVis;
 const origHaloList=(src.visibleHalos||[]).filter(l=>l&&l.visible);
 const origHaloTargets=[];
 {
   const seenH=new Set();
   for(const h of origHaloList){
     if(!seenH.has(h.id)){seenH.add(h.id);origHaloTargets.push(h);}
     const hs=siblingsOf(src.doc,h),hi=hs.findIndex(x=>x.id===h.id);
     for(let k=hi-1;k>=0&&hs[k]&&hs[k].isClippingMask;k--){
       if(hs[k].visible&&!seenH.has(hs[k].id)){seenH.add(hs[k].id);origHaloTargets.push(hs[k]);}
     }
   }
 }
 let haloDecision=origHaloTargets.length?'pending':'none';
 const needHaloPrompt=()=>haloDecision==='pending';
 const needBoostPrompt=()=>Boolean(step===2&&origBoostVis&&boostEnabledOnStep3&&!boostConfirmed);
 const needPreReadPrompt=()=>needHaloPrompt()||needBoostPrompt();
 const syncTempVisibility=()=>{
   src.keepOldHalo=haloDecision==='keep';
   if(boostCandidate){
     if(step===2){
       src.boostGroup=origBoostVis?boostCandidate:null;
       const keepVis=Boolean(origBoostVis&&boostEnabledOnStep3&&!boostConfirmed);
       for(const target of boostTargets)target.visible=keepVis;
     }else{
       src.boostGroup=boostEnabledOnStep3?boostCandidate:null;
       for(const target of boostTargets)target.visible=Boolean(boostEnabledOnStep3);
     }
   }
   for(const hl of origHaloTargets)hl.visible=(haloDecision!=='hide');
 };
 const allowBrightScopes=new Set();
 const isFloorAllowed=(sc=(step===2?'s2':'s3'))=>allowBrightScopes.has(sc);
 let floorDiag=null,floorPanelOpen=false,activeScanStep=0;
 function renderBoostPrompt(){
   const box=$('boostWarn');if(!box)return;
   const askHalo=needHaloPrompt(),askBoost=needBoostPrompt();
   const show=askHalo||askBoost;
   box.style.display=show?'flex':'none';
   if(!show)return;
   setProgress(false);
   const bName=String(boostCandidate&&boostCandidate.name||'星点强化组').slice(0,26);
   const hNames=origHaloList.map(l=>'「'+String(l.name||'柔光组').slice(0,24)+'」').slice(0,3).join('、')+(origHaloList.length>3?' 等 '+origHaloList.length+' 项':'');
   const titleEl=$('boostWarnTitle'),txtEl=$('boostWarnTxt'),hideBtn=$('boostHideContinue'),keepBtn=$('haloKeepContinue');
   if(askBoost&&askHalo){
     if(titleEl)titleEl.textContent='检测到已有可见强化组与柔焦层 / 柔光组';
     txtEl.textContent='读取前检查：当前可见的「'+bName+'」与 '+hNames+' 可能影响星点识别、背景判断与预览效果。建议先隐藏后再开始读取与计算。';
     hideBtn.textContent='全部隐藏并继续';
     if(keepBtn)keepBtn.style.display='none';
   }else if(askBoost){
     if(titleEl)titleEl.textContent='检测到已有星点强化组';
     txtEl.textContent='读取前检查：当前可见的「'+bName+'」可能影响星点识别及自动蒙版分级。建议暂时隐藏旧强化组后再重新计算。';
     hideBtn.textContent='隐藏并继续';
     if(keepBtn)keepBtn.style.display='none';
   }else{
     if(titleEl)titleEl.textContent='检测到已有可见柔焦层 / 柔光组';
     txtEl.textContent='检测到 '+hNames+'。重新制作柔焦请选「隐藏并继续」。选择保留时，旧柔焦将参与合成预览和最终叠加。';
     hideBtn.textContent='隐藏并继续';
     if(keepBtn)keepBtn.style.display='flex';
   }
 }
 function renderFloorPanel(){
   const box=$('floorWarn');if(!box)return;
   const curScope=step===2?'s2':'s3';
   const allowed=isFloorAllowed(curScope);
   const matchDiag=floorDiag&&(!floorDiag.scope||floorDiag.scope===curScope);
   const show=Boolean(step>1&&!needPreReadPrompt()&&floorPanelOpen&&matchDiag);
   box.style.display=show?'flex':'none';
   if(!show)return;
   const warn=Boolean(floorDiag.suspect&&!allowed);
   box.style.backgroundColor=warn?'#3a2a18':'#1d2a38';
   box.style.borderColor=warn?'#d29922':'#3a5679';
   const txt=$('floorWarnTxt');
   txt.style.color=warn?'#ffd88a':'#c5e1ff';
   txt.textContent=floorDiag.summary+(allowed&&floorDiag.suspect?'（已选择仍然继续）':'');
   const img=$('starSrcImg');
   if(floorDiag.previewUrl){img.style.display='block';img.src=floorDiag.previewUrl;}
   else img.style.display='none';
   $('floorContinue').style.display=warn?'flex':'none';
 }
 const restorePreviewState=()=>{
   if(previewRestored)return;
   previewRestored=true;
   if(boostCandidate)boostCandidate.visible=origBoostVis;
   for(const eb of extraVisibleBoosts)eb.visible=true;
   src.boostGroup=origBoostGroup;
   for(const hl of origHaloTargets)hl.visible=true;
 };
 function renderProgressUi(show,v=0,text='',force=false){
   const wrap=$('progWrap');if(!wrap)return;
   if(!show){wrap.style.display='none';return;}
   const pct=Math.max(0,Math.min(100,Math.round((v||0)*100)));
   const now=Date.now();
   if(!force&&pct<100&&now-lastProgUi<45&&wrap.style.display==='flex')return;
   lastProgUi=now;
   wrap.style.display='flex';
   const bar=$('progBar');bar.value=pct;if(bar.style)bar.style.width=Math.max(2,pct)+'%';
   $('progTxt').textContent=(text?text+'  ':'')+pct+'%';
   if(text)$('status').textContent=text+'（'+pct+'%）';
 }
 function setProgress(show,v=0,text=''){
   if(!alive||applying)return;
   renderProgressUi(show,v,text,false);
 }
 data.onProgress=p=>{if(p)setProgress(true,p.value,p.commandName||'');};
 let view1='mask',view2='fx',view3='on';
 let shrinkIndex=0,sample1=null,sampleField=null,sampleMaskUrl=null;
 const adv={1:false,2:false,3:false};
 let presetExact={},arch={hiProtect:.74,tailTrim:0,densityGate:0};
 const ports={2:{zoom:1},3:{zoom:1}};
 let area={w:528,h:412},resizeTimer=null;
 function layout(){
   if(!alive||!d.getBoundingClientRect)return;
   const rect=d.getBoundingClientRect();
   if(!rect.width||!rect.height)return;
   const w=Math.max(360,Math.floor(rect.width)-448),h=Math.max(270,Math.floor(rect.height)-408);
   if(area.w===w&&area.h===h&&area.height===rect.height)return;
   area={w,h,height:rect.height};
   $('work').style.width=(w+400)+'px';
   $('work').style.height=Math.max(300,rect.height-24)+'px';
   for(const k of [1,2,3]){
     $('left'+k).style.width=w+'px';
     $('frame'+k).style.width=w+'px';
     $('frame'+k).style.height=(k===1?h+68:h)+'px';
     $('right'+k).style.maxHeight=(h+156)+'px';
   }
   const m=Math.min(w,(h+68)/aspect);
   $('mpv').style.width=Math.round(m)+'px';$('mpv').style.height=Math.round(m*aspect)+'px';
   if(typeof setTimeout==='function'){
     if(resizeTimer!==null)clearTimeout(resizeTimer);
     resizeTimer=setTimeout(()=>{resizeTimer=null;if(alive)update()},200);
   }else update();
 }
 const probes=[[.5,.5],[.25,.25],[.75,.25],[.25,.75],[.75,.75]];
 let sampleIndex=0,dab=null,probeCache=null;
 function cropBox(s,k,n){
   const p=ports[k],c=n?s:(p.center||s);
   const w=Math.min(src.w,n||Math.max(1,Math.round(area.w/p.zoom)));
   const h=Math.min(src.h,n||Math.max(1,Math.round(area.h/p.zoom)));
   return {x:Math.min(src.w-w,Math.max(0,Math.round(c.x-w/2))),y:Math.min(src.h-h,Math.max(0,Math.round(c.y-h/2))),w,h};
 }
 function showView(k,url,box,w,h,before=null){
   const el=$(k===2?'bpv':'spot'),p=ports[k];
   el.width=w;el.height=h;
   el.style.width=w+'px';el.style.height=h+'px';
   if(el.style)el.style.transform='';
   p.box=box;p.before=before;p.after=url;
   el.style.visibility='visible';el.src=p.held&&before?before:url;
   $('hold'+k).disabled=!before;
 }
 function localView(k,url,box,before){
   const z=ports[k].zoom;
   showView(k,url,box,Math.min(area.w,Math.round(box.w*z)),Math.min(area.h,Math.round(box.h*z)),before);
 }
 async function showMap(k){
   const p=ports[k],size=Math.round(Math.min(area.w/src.w,area.h/src.h)*Math.max(src.w,src.h));
   if(!p.loc||p.locSize!==size){
     p.loc=await withPreviewStack(src,k,()=>locator(src,size));
     p.locSize=size;
   }
   if(!alive||applied!==token)return;
   showView(k,p.loc.url,{x:0,y:0,w:src.w,h:src.h},p.loc.w,p.loc.h);
   $(k===2?'binfo1':'pos').textContent='原图定位 · 点击查看局部效果';
   $(k===2?'binfo2':'bginfo').textContent='全图仅用于导航，不叠加新效果';
   $('status').textContent='点击定位或切回局部倍率查看效果。';
 }
 async function sampleStars(){
   const s2Data=getScope('s2');
   if(s2Data.loaded&&s2Data.all.length){
     const picked=StarSoft.choose(s2Data.all.filter(s=>s.sel!==0),{threshold:1.5}).slice(0,12);
     if(picked.length){
       probeCache=picked.map(s=>({x:Math.round(s.x),y:Math.round(s.y),peak:Math.round(65535*s.p),r:s.r,key:'scan'}));
       return probeCache;
     }
   }
   if(probeCache)return probeCache;
   const list=[];
   const probe=async()=>{
     let pts=[];
     const mp=isMultiPass();
     try{pts=await starThumbnailTargets(src,mp)}
     catch(_){/* Older hosts can reject a scaled read. Verify local peaks below. */}
     if(!pts.length)pts=probes.map(([fx,fy])=>({x:Math.round(fx*src.w),y:Math.round(fy*src.h)}));
     for(const center of pts){
       if(!alive||!manual||step!==2)return;
       const b=cropBox(center,2,240);
       if(list.some(p=>p.key===b.x+'/'+b.y))continue;
       const a=await pixels(src,b,mp);
       const s=localPeak(a,b);
       if(!s)continue;
       if(!list.some(p=>Math.hypot(p.x-s.x,p.y-s.y)<12))list.push({...s,key:b.x+'/'+b.y});
     }
   };
   if(isMultiPass())await withIsolatedStars(src,probe,{excludeBoost:true});else await probe();
   if(!list.length&&alive&&manual&&step===2)return [{x:Math.floor(src.w/2),y:Math.floor(src.h/2),peak:0,r:6}];
   if(list.length&&alive&&manual&&step===2)probeCache=list.sort((a,b)=>(b.peak*Math.pow(b.r||4,1.2))-(a.peak*Math.pow(a.r||4,1.2)));
   return list;
 }
 async function getPatch(box){
   const key=[box.x,box.y,box.w,box.h].join('/');
   if(!bcache||bcache.key!==key){
     const b=coreBounds(src,box);
     const comp=await withPreviewStack(src,2,()=>pixels(src,box,true));
     const star=isMultiPass()?await withIsolatedStars(src,()=>pixels(src,b,true),{excludeBoost:true}):await pixels(src,b,false);
     bcache={key,comp,star,b};
   }
   return bcache;
 }

 function pickVal(id,def){
   const el=$(id);if(!el)return def;
   const v=el.value;if(BLENDS[v])return v;
   const ix=el.selectedIndex;
   return (typeof ix==='number'&&ix>=0&&ix<BLEND_ORDER.length)?BLEND_ORDER[ix]:def;
 }
 function setPick(id,val){
   const el=$(id);if(!el)return;
   const ix=BLEND_ORDER.indexOf(val);
   el.value=val;
   if(ix>=0&&'selectedIndex' in el)el.selectedIndex=ix;
   const items=el.querySelectorAll('sp-menu-item');
   for(const it of Array.from(items))it.selected=(it.getAttribute('value')===val);
 }
 function guideText(){
   if(step===1&&guidedSplit())return (isPair?'核对上下两层后生成星点组。':'使用当前黑底星点层生成星点组。')+'再选中生成的组打开插件，直接预览柔焦。';
   if(step===2&&guided)return '强化可以跳过。只在主星不够突出时生成强化组，再打开插件做柔焦。';
   if(step===3&&guided)return '按住眼睛查看处理前的画面，松开恢复。满意后生成独立柔焦层。'+(src.hasDupHalo?(haloDecision==='keep'?'预览和输出均保留旧柔焦层。':'生成时将隐藏旧柔焦层。'):'');
   if(step===1){
     let t=(isAdj&&maskAction==='adjust')?'已选中「'+src.adjustLayer.name+'」→ 写入 16 位反向银河保护蒙版：银河内少缩星、银河外照常缩星，写入后可用画笔精修。'
       :(isGroupMask?'已识别「'+src.starGroup.name+'」→ 更新组内「'+src.maskTarget.name+'」的 16 位银河蒙版。'
       :(isPair?'去星图生成银河蒙版 → 两图差值分离原始星点 → 复制银河内、外星层。'
       :'建立「星点分层塑型组」：银河内轻缩保中星、银河外强缩压密星。完成后先在 PS 中调好缩星曲线，再打开插件进入第 2 步。'));
     if(!canStars)t+='（第 2、3 步暂不可用：'+(isPair?'请先完成第 1 步。':(data.softErr||'未检测到亮星。'))+'）';
     return t;
   }
   if(step===2)return manual?'白笔试涂仅供预览，生成全黑组蒙版。星核强化越高，越聚焦星芯并收紧外扩。':'自动圆斑按亮星分级。可导出灰度 TIFF、仅生成蒙版组，或连同星点叠层一起生成强化组。';
   const boostOn=hasActiveBoost();
   return (boostOn?'已汇聚「星点塑型组 + 星点强化组」':(boostCandidate?'当前已关闭「星点强化组」，仅读取下方星层（可在右侧一键重新开启） · ':'已读取'))+'全部可见星点（不含背景）→ 顶层新建独立柔焦层，保护亮星核心。'+(src.hasDupHalo?(haloDecision==='keep'?'（保留旧柔焦层参与合成）':'（生成新柔焦层时自动隐藏旧柔焦层）'):'');
 }
 function renderCacheHint(){
   const box=$('cacheHint'),txt=$('cacheHintTxt');
   if(!box||!txt)return;
   if(step===1||(step===2&&manual)||needPreReadPrompt()){box.style.display='none';return;}
   const sc=getScope(step===2?'s2':'s3');
   if(guided&&sc&&!sc.docOverflow){box.style.display='none';return;}
   if(!sc||(!sc.loaded&&!sc.maskedLoaded)){box.style.display='none';return;}
   const n=sc.all?sc.all.length:0;
   let color='#6bb5ff',msg='';
   if(sc.docOverflow){
     color='#eb984e';
     msg='● 文档缓存空间不足 · 使用内存缓存（'+n+' 颗）';
   }else if(sc.cacheStatus==='hit'){
     color='#58d68d';
     msg='● 已复用'+(sc.cacheSource==='mem'?'内存':'文档')+'星表 · '+n+' 颗';
   }else if(sc.cacheStatus==='partial'){
     color='#f5b041';
     msg='● '+(sc.pixelsChanged?'强化像素已修改':'蒙版已修改')+' · 已局部更新 '+(sc.updatedTiles||1)+' / '+(sc.totalTiles||1)+' 块（共 '+n+' 颗）';
   }else{
     const reasonMap={'stale-struct':'画布/图层已变化','stale-pixels':'星层已修改','stale-mask':'蒙版已大范围修改','stale-bg':'银河背景已变化'};
     const pre=reasonMap[sc.cacheStatus]||'首次分析';
     msg='● '+pre+' · 已建立星表（'+n+' 颗）';
   }
   txt.style.color=color;
   txt.textContent=msg;
   box.style.display='block';
 }
 function syncUI(){
   const psf=softModel==='psf',filt=softModel==='filter';
   const boostOn=hasActiveBoost();
   for(const k of [1,2,3]){
     const simple=k===1?guidedSplit():guided;
     $('easy'+k).variant=simple?'accent':'secondary';
     $('pro'+k).variant=simple?'secondary':'accent';
     $('simple'+k).style.display=simple?'block':'none';
     $('expert'+k).style.display=simple?'none':'block';
   }
   $('mode1').style.display=isAdj||isGroupMask?'none':'flex';
   for(const id of ['v3_solo','v3_mask','binfo1','binfo2','pos','bginfo']){
     $(id).style.display=guided?'none':(id.startsWith('v3_')?'flex':'block');
   }
   $('easyFollowBox').style.display=boostOn?'block':'none';
   $('easyScope').textContent=boostOn&&$('easyFollow').checked?'跟随蒙版灰度。取消勾选可让蒙版外的中亮星也参与柔焦。':'按整片星野的亮度分层，主星明显，中亮星带淡光。';
   for(const [id,label] of [['easeShrink','缩星力度'],['easeBoost','强化力度'],['easeSoft','柔焦力度']])
     $(id+'label').textContent=label+'　'+$(id).value+'%';
   $('classic').variant=(!psf&&!filt)?'accent':'secondary';
   $('psf').variant=psf?'accent':'secondary';
   if($('filter'))$('filter').variant=filt?'accent':'secondary';
   if($('filterGradeBox')){
     $('filterGradeBox').style.display=filt?'block':'none';
     const curAmt=Number($('amt').value),curSz=Number($('size').value),curSw=Number($('coreSwell')?$('coreSwell').value:100);
     for(const g of [1,2,3,4]){
       const fg=StarSoft.FILTER_GRADES&&StarSoft.FILTER_GRADES[g];
       const hit=Boolean(filt&&fg&&Math.abs(curAmt-fg.amt)<=8&&Math.abs(curSz-fg.size)<=4&&Math.abs(curSw-fg.swell)<=8);
       if($('fg_'+g))$('fg_'+g).variant=hit?'accent':'secondary';
     }
   }
   $('psfOptions').style.display=psf?'block':'none';
   if($('adaptiveBox'))$('adaptiveBox').style.display=psf?'block':'none';
   $('farBox').style.display=(!psf&&!filt)?'block':'none';
   const s3b=$('s3BoostBox');
   if(s3b){
     s3b.style.display=boostCandidate?'block':'none';
     if(boostCandidate){
       const bn=String(boostCandidate.name||'星点强化组').slice(0,14);
       s3b.style.backgroundColor=boostOn?'#232b35':'#352b1d';
       s3b.style.borderColor=boostOn?'#3a4f66':'#a67c2e';
       $('s3BoostTxt').style.color=boostOn?'#c8dff5':'#ffd88a';
       $('s3BoostTxt').textContent=boostTargets.length>1
         ?(boostOn?'已启用 ':'已关闭 ')+boostTargets.length+' 个强化组'+(boostOn?'，跟随蒙版取自「'+bn+'」':'')
         :(boostOn?('已启用：'+bn):('已关闭：'+bn));
       const tb=$('s3BoostToggle');
       tb.variant=boostOn?'secondary':'primary';
       tb.textContent=boostOn?'临时关闭':'重新开启强化组';
     }
   }
   $('followBox').style.display=boostOn?'block':'none';
   $('fullScanBox').style.display=boostOn?'block':'none';
   $('transitionBox').style.display=boostOn&&$('followMask').checked?'block':'none';
   $('repairAllBox').style.display=$('repairHalo').checked?'block':'none';
   renderBoostPrompt();
   $('checkStarSrc').style.display=(step>1&&canStars&&!needPreReadPrompt())?'flex':'none';
   renderFloorPanel();
   renderCacheHint();
   for(const k of [1,2,3]){
     const el=$('st'+k);
     el.variant=step===k?'cta':'secondary';
     el.textContent=(done[k]?'✓ ':'')+k+'  '+STEP_NAMES[k];
     el.disabled=k>1&&!canStars;
     $('pane'+k).style.display=step===k?'flex':'none';
     if(k===2)continue;
     $('adv'+k).style.display=adv[k]?'block':'none';
     $('adv'+k+'btn').textContent=(adv[k]?'▾ ':'▸ ')+ADV_NAMES[k];
   }
   if(isAdj&&!src.starGroup){
     $('m_adj').variant=maskAction==='adjust'?'accent':'secondary';
     $('m_split').variant=maskAction!=='adjust'?'accent':'secondary';
     $('prot_wrap').style.display=maskAction==='adjust'?'block':'none';
     $('blend_wrap').style.display=maskAction==='adjust'?'none':'flex';
   }
   $('protect_wrap').style.display=['adjust','groupMask'].includes(maskAction)?'none':'block';
   $('balance_wrap').style.display=$('fieldProtect').checked?'block':'none';
   for(const k of ['auto','clean','rich'])$('field_'+k).variant=fieldProfile===k?'accent':'secondary';
   $('balance_control').style.display=fieldProfile==='auto'?'block':'none';
   $('balance_hint').textContent=({auto:'稀疏区多留细星，密集区少留。',clean:'保护主星和中亮星，细星更多跟随缩星曲线。',rich:'额外保护细星，保留银河星野的颗粒感。'})[fieldProfile]+'在 PS 拉曲线后生效。';
   $('v1_mask').variant=view1==='mask'?'accent':'secondary';
   $('v1_bg').variant=view1==='bg'?'accent':'secondary';
   $('v2_mask').variant=view2==='mask'?'accent':'secondary';
   for(const v of ['solo','mask'])$('v3_'+v).variant=view3===v?'accent':'secondary';
   $('only').disabled=(view3==='solo'||view3==='mask');
   $('apply').textContent=step===1?(maskAction==='adjust'?'写入缩星保护蒙版':(maskAction==='groupMask'?'更新组内银河蒙版':'生成三层星点组')):(step===2?'生成星点强化组':'生成最终柔焦层');
   $('guide').textContent=(src.previewBg?'背景「'+String(src.previewBg.name).slice(0,24)+'」 · ':'')+guideText();
   $('replaceMask').style.display=['adjust','groupMask'].includes(maskAction)?'block':'none';
   $('manual').variant=manual?'accent':'secondary';
   $('autoDab').variant=manual?'secondary':'accent';
   $('manualHint').style.display=manual?'block':'none';
   $('dabSettings').style.display=manual?'none':'block';
   $('v2_mask').textContent=manual?'试涂蒙版':'圆斑蒙版';
   for(const k of [2,3]){
     const p=ports[k];
     $('scale'+k).textContent=p.map?'全图':Math.round(p.zoom*100)+'%';
     $('pan'+k).variant=p.pan?'accent':'secondary';
     $('tool'+k).textContent=p.map?'单击定位 · 左拖进入局部':(p.pan?'拖动平移 · 再点平移返回缩放':'左拖放大 · 右拖缩小 · 按住眼睛对比');
     $('map'+k).variant=ports[k].map?'accent':'secondary';
     for(const z of [1,2,4])$('z'+k+'x'+z).variant=!ports[k].map&&ports[k].zoom===z?'accent':'secondary';
   }
   for(const id of ['dabGroup','dabTiff'])$(id).style.display=step===2&&!manual&&!guided?'flex':'none';
   if(step===2)$('apply').textContent=manual?'生成纯黑蒙版组':'生成强化组';
   if(guided)$('st2').textContent=(done[2]?'✓ ':'')+'2  亮星强化（可选）';
   if(step===1&&guidedSplit())$('apply').textContent='缩星并建立星点组';
   $('reset').textContent=guided&&(step!==1||guidedSplit())?'恢复推荐值':'恢复默认';
   $('mhint').textContent=view1==='bg'?'去星背景参考：插件实际读取到的银河 / 天空亮度分布（星点已排除）。'
     :(maskAction==='adjust'?'白 = 保持强缩星（银河外），深灰 / 黑 = 减弱缩星（保护银河星点）。'
     :'白 = 银河内星层（轻缩），黑 = 银河外星层（强缩）。三层星点统一放入同一星点塑型组。');
 }
 function markSoftPreset(name){
   softPreset=name;
   for(const k of ['auto','summer','winter','off']){$('p_'+k).variant=(name===k?'accent':'secondary');}
 }
 function applySoftPreset(name){
   const refAll=getScope(step===2?'s2':'s3').all;
   const p=StarSoft.resolvePreset(name,refAll.length?refAll:bgField);
   presetExact={bgboost:p.bgBoost,bgblk:p.bgBlack,bggam:p.bgGamma,bgwht:p.bgWhite,grad:p.gradSub};
   arch={hiProtect:p.hiProtect,tailTrim:p.tailTrim,densityGate:p.densityGate};
   $('bgboost').value=Math.round(p.bgBoost*100);
   $('bgblk').value=Math.round(p.bgBlack*100);
   $('bggam').value=Math.round(p.bgGamma*100);
   $('bgwht').value=Math.round(p.bgWhite*100);
   $('grad').value=Math.round(p.gradSub*100);
   markSoftPreset(name);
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
   const filterScale=getScope('s3').filterScale;
   if(guided){
     const followMask=Boolean(hasActiveBoost()&&$('easyFollow').checked);
     return {...recommendedSky(step===2?'s2':'s3'),model:'filter',natural:true,blendMode:'screen',
       amount:Number($('easeSoft').value)*.048,range:1.05,coreSwell:1,tint:.85,starSat:1.5,
       threshold:followMask?3.6:1.9,transition:.5,followMask,repairHalo:true,repairAll:false,
       allowBrightFloor:allowBrightScopes.has('s3'),keepOldHalo:haloDecision==='keep',
       filterScale,boostTarget:boostCandidate,boostTargets,boostVisible:boostEnabledOnStep3};
   }
   const param=id=>presetExact[id]===undefined?Number($(id).value)/100:presetExact[id];
   const bgBlack=param('bgblk');
   const bgWhite=Math.max(bgBlack+.05,param('bgwht'));
   return {
     range:Number($('size').value)/100,amount:Number($('amt').value)/100,threshold:Number($('sel').value)/10,
     coreSwell:Number($('coreSwell')?$('coreSwell').value:100)/100,
     far:Number($('far').value)/100,tint:Number($('tint').value)/100,starSat:Number($('starSat').value)/100,model:softModel,bgBoost:param('bgboost'),bgBlack,bgGamma:param('bggam'),
     lockCore:Boolean($('lockCore').checked),adaptive:Boolean($('adaptive').checked),
     repairHalo:Boolean($('repairHalo').checked),
     repairAll:Boolean($('repairHalo').checked&&$('repairAll').checked),
     allowBrightFloor:allowBrightScopes.has('s3'),
     keepOldHalo:haloDecision==='keep',
     filterScale,boostTarget:boostCandidate,boostTargets,
     boostVisible:boostEnabledOnStep3,
     followMask:Boolean(hasActiveBoost()&&$('followMask').checked),
     transition:Number($('transition').value)/100,
     bgWhite,gradSub:param('grad'),hiProtect:arch.hiProtect,tailTrim:arch.tailTrim,densityGate:arch.densityGate,
     blendMode:pickVal('b3','screen')
   };
 }
 const recommendedCache=new Map();
 function recommendedSky(scope){
   const list=scope==='mask'?[]:getScope(scope).all,source=list.length?list:bgField;
   const prev=recommendedCache.get(scope);
   if(prev&&prev.source===source&&prev.count===list.length&&prev.finalized===bgField.finalized)return prev.opts;
   const opts=StarSoft.resolvePreset('auto',source);
   recommendedCache.set(scope,{source,count:list.length,finalized:bgField.finalized,opts});
   return opts;
 }
 function getBoostOpts(){
   if(guided)return {...recommendedSky('s2'),manual:false,threshold:2.8,limit:150,grade:.78,
     feather:2.2,strength:1,core:.65,keep:.7,layers:2,blendMode:'screen',opacity:Number($('easeBoost').value)/100,
     allowBrightFloor:allowBrightScopes.has('s2'),hideOldHalos:haloDecision==='hide'};
   const so=getSoftOpts();
   return {manual,threshold:1.5,limit:Number($('bsel').value),grade:Number($('bgrade').value)/100,feather:Number($('bfea').value)/10,strength:Number($('bgra').value)/100,
     core:Number($('core').value)/100,keep:Number($('keep').value)/100,layers:Math.max(1,Math.min(10,Math.round(Number($('blayers').value)))),blendMode:pickVal('b2','screen'),opacity:Number($('bop').value)/100,
     allowBrightFloor:allowBrightScopes.has('s2'),
     hideOldHalos:haloDecision==='hide',
     bgBoost:so.bgBoost,bgBlack:so.bgBlack,bgGamma:so.bgGamma,bgWhite:so.bgWhite,gradSub:so.gradSub,hiProtect:so.hiProtect,tailTrim:so.tailTrim,densityGate:so.densityGate};
 }
 function getMaskOpts(){
   if(guidedSplit())return {...recommendedSky('mask'),natural:true,fieldProfile:'rich',fieldProtect:true,
     shrink:Number($('easeShrink').value)/100,blendMode:naturalBlend,maskAction,protect:0,replaceMask:false};
   const bgBlack=Number($('mblk').value)/100;
   const bgWhite=Math.max(bgBlack+.05,Number($('mwht').value)/100);
   return {
     bgBlack,bgWhite,bgGamma:Number($('mgam').value)/100,replaceMask:Boolean($('replaceMask').checked),gradSub:Number($('mgrad').value)/100,
     smoothness:Number($('msmo').value),protect:maskAction==='adjust'?Number($('mprot').value)/100:0,
     fieldProfile,fieldProtect:Boolean($('fieldProtect').checked),balance:Number($('balance').value)/100,
     blendMode:pickVal('b1',defB1),maskAction
   };
 }
 async function showShrinkSample(mo){
   const hint=$('sampleHint'),pair=$('samplePair');
   try{
     if(sample1===null){
       pair.style.display='none';hint.textContent='正在读取局部星点…';
       const idx=shrinkIndex;
       const sample=await shrinkSample(src,bgField,mo,idx);
       if(!alive||idx!==shrinkIndex)return;
       sample1=sample||false;
     }
     if(!sample1){hint.textContent='该区域没有清晰星点，点「换一处」查看其他区域。';return;}
     const raw=StarSoft.shrinkPreview(sample1,mo.shrink);
     const url=await jpeg(src,raw,sample1.w*2,sample1.h);
     if(!alive||applied!==token)return;
     $('sampleImg').src=url;pair.style.display='block';
     hint.textContent='仅显示星点层。生成时根据全图密度计算曲线，局部效果可能略有差异。';
   }catch(e){
     if(!alive||applied!==token)return;
     pair.style.display='none';hint.textContent='局部预览不可用，可换一处重试。'+errorText(e);
   }
 }
 async function refreshMask(){
   const mo=getMaskOpts();
   if(sampleField!==bgField){sampleField=bgField;sampleMaskUrl=null;sample1=null;}
   let url;
   if(view1==='bg'){if(!bgUrl)bgUrl=await encodeBgPreview(src,bgField);url=bgUrl;}
   else if(mo.natural){if(!sampleMaskUrl)sampleMaskUrl=await encodeMaskBW(src,bgField,mo,false);url=sampleMaskUrl;}
   else url=await encodeMaskBW(src,bgField,mo,maskAction==='adjust');
   if(!alive||applied!==token)return;
   $('mpv').style.visibility='visible';
   $('mpv').src=url;
   if(mo.natural){
     await showShrinkSample(mo);
     if(!alive||applied!==token)return;
   }
   $('n').textContent=maskAction==='adjust'?'目标：'+src.adjustLayer.name:(maskAction==='groupMask'?'更新蒙版：'+src.maskTarget.name:(isPair?((src.pairCertain?'':'请核对 · ')+(src.starless.id===src.topAnchor.id?'上层去星图 · 下层有星原图':'上层有星原图 · 下层去星图')):'三层星点塑型组 · '+blendLabel(mo.blendMode)));
   $('status').textContent=maskAction==='adjust'?'反向银河保护蒙版写入曲线层，可继续用黑白画笔精修。':
     maskAction==='groupMask'?'仅更新银河分区蒙版，保留已有曲线及星点保护蒙版。':
     mo.natural?'生成后选中星点组，再打开 StarSoft 即可预览柔焦。':
     mo.fieldProtect?'生成时扫描全图星点。左侧仅预览银河分区，曲线蒙版在 PS 中可单独编辑。':
     '生成三层星点与两条剪贴曲线，保留原始星点备份。';
   ready=true;
 }
 async function refreshBoost(){
   const bo=getBoostOpts();
   if(manual){
     $('n').textContent='白笔试涂 · 输出全黑蒙版 · '+src.bitDepth+' 位';
     if(ports[2].map){await showMap(2);ready=true;return}
     if(!dab){
       const list=await sampleStars();
       if(!alive||applied!==token||!list.length)return;
       sampleIndex=(sampleIndex%list.length+list.length)%list.length;
       dab=list[sampleIndex];
     }
     const box=cropBox(dab,2),patch=await getPatch(box);
     if(!alive||applied!==token)return;
     if(dab.snap)dab=localPeak(patch.star,patch.b,dab)||{...dab,snap:false};
     const dabR=Math.round(Math.max(18,Math.min(72,(dab.r||6)*3.6)));
     const items=[{x:dab.x,y:dab.y,R:dabR,weight:1}];
     if(!patch.before)patch.before=await encodeBoost(src,patch.comp,patch.star,box,[],bo,'before');
     const url=await encodeBoost(src,patch.comp,patch.star,box,items,bo,view2,patch.b);
     if(!alive||applied!==token)return;
     localView(2,url,box,patch.before);
     $('bnum').textContent=dab.key&&probeCache?'取样 '+(sampleIndex+1)+' / '+probeCache.length:'自选位置';
     $('binfo1').textContent='试涂中心  X '+dab.x+'  Y '+dab.y+'  ·  柔边半径 '+dabR+' px';
     $('binfo2').textContent=dab.peak?'点击星芯试涂 · 在 PS 蒙版上绘制':'试涂位置未找到亮点，请点击星芯或切换取样。';
     $('status').textContent='模拟白笔效果，生成时不点亮任何星点。'+(origBoostVis?'已有强化组会被隐藏。':'')+(selActive?'当前选区会限制实际画笔。':'');
     ready=true;return;
   }
   const s2Data=getScope('s2'),s2All=s2Data.all;
   const key=[bo.threshold,bo.limit,bo.bgBoost,bo.bgBlack,bo.bgGamma,bo.bgWhite,bo.gradSub,bo.hiProtect,bo.tailTrim,bo.densityGate].join('/');
   if(key!==prevBoostKey){
     const prev=bChosen[bi];
     bChosen=StarSoft.choose(s2All.filter(s=>s.sel!==0),bo).slice(0,bo.limit);prevBoostKey=key;prevItemsKey='';bi=0;
     if(prev&&bChosen.length){const kk=bChosen.findIndex(s=>Math.hypot(s.x-prev.x,s.y-prev.y)<4);bi=kk>=0?kk:0;}
   }
   const ik=key+'|'+[bo.grade,bo.feather,bo.strength].join('/');
   if(ik!==prevItemsKey){bItems=StarSoft.prepareBoost(bChosen,bo);prevItemsKey=ik;}
   const cacheLabel2=s2Data.cacheStatus==='hit'?(s2Data.cacheSource==='mem'?' · 内存缓存':' · 文档缓存'):(s2Data.cacheStatus==='partial'?' · 局部更新':'');
   const cacheTag2=cacheLabel2+(bChosen.some(s=>s.reference)?' · 缩星前参考':'');
   $('n').textContent='入选 '+bChosen.length+' 颗亮星'+(origBoostVis?' · 仅新建强化组时隐藏旧组':'')+(guided?'':cacheTag2);
   renderCacheHint();
   if(!bChosen.length){
     $('status').textContent=guided?'没有适合强化的亮星，可跳过强化或切换专业调整手动点亮。':'没有达标亮星，请使用纯黑蒙版手动点亮。';
     $('bnum').textContent='0 / 0';$('binfo1').textContent='';$('binfo2').textContent='';$('bpv').style.visibility='hidden';ready=false;return;
   }
   bi=(bi+bChosen.length)%bChosen.length;
   if(ports[2].map){await showMap(2);ready=true;return}
   const s=bChosen[bi],it=bItems[bi],box=cropBox(s,2),patch=await getPatch(box);
   if(!patch.before)patch.before=await encodeBoost(src,patch.comp,patch.star,box,[],bo,'before');
   const url=await encodeBoost(src,patch.comp,patch.star,box,bItems,bo,view2,patch.b);
   if(!alive||applied!==token)return;
   localView(2,url,box,patch.before);
   $('bnum').textContent=(bi+1)+' / '+bChosen.length;
   const vc2={x:box.x+box.w/2,y:box.y+box.h/2};
   const inBox2=bChosen.map((st,idx)=>({st,it:bItems[idx]})).filter(({st})=>st.x>=box.x&&st.x<box.x+box.w&&st.y>=box.y&&st.y<box.y+box.h);
   const show2=(!ports[2].center||(s.x>=box.x&&s.x<box.x+box.w&&s.y>=box.y&&s.y<box.y+box.h))?{st:s,it}
     :(inBox2.length?inBox2.sort((a,b)=>Math.hypot(a.st.x-vc2.x,a.st.y-vc2.y)-Math.hypot(b.st.x-vc2.x,b.st.y-vc2.y))[0]:null);
   if(show2){
     $('binfo1').textContent=(ports[2].center&&show2.st!==s?'视野内星  X ':'入选星  X ')+Math.round(show2.st.x)+'  Y '+Math.round(show2.st.y)+'  ·  星半径 '+show2.st.r.toFixed(1)+' px';
     $('binfo2').textContent='中心强度 '+Math.round(show2.it.weight*100)+'% · 半径 '+show2.it.R.toFixed(1)+' px'+(ports[2].center?' · 视野内 '+inBox2.length+' 颗':'');
   }else{
     $('binfo1').textContent='自由浏览  ·  中心 X '+Math.round(vc2.x)+'  Y '+Math.round(vc2.y);
     $('binfo2').textContent='当前视野内无入选圆斑（点「居中」回到入选星）';
   }
   $('status').textContent=view2==='mask'?'圆斑重叠时取较高值。生成后可用黑白画笔修整。'
     :'将新建「星点强化组 · '+bo.layers+'层 · '+blendLabel(bo.blendMode)+'」（穿透 + '+src.bitDepth+' 位圆斑蒙版），保留下方星层。';
   ready=true;
 }
 async function refreshSoft(){
   const opt=getSoftOpts(),only=!guided&&$('only').checked,display=(view3==='on'),solo=(view3==='solo'),mask=(view3==='mask');
   const s3Data=getScope('s3'),s3All=s3Data.all;
   const choiceKey=[guided,opt.followMask,opt.transition,opt.threshold,opt.bgBoost,opt.bgBlack,opt.bgGamma,opt.bgWhite,opt.gradSub,opt.hiProtect,opt.tailTrim,opt.densityGate].join('/');
   if(choiceKey!==prevChoiceKey){
     const prevStar=chosen[i];
     const candidates=StarSoft.choose(s3All,opt);
     try{
       chosen=opt.followMask?await followBoostMask(src,candidates,maskSamples,()=>!alive||data.abortScan,(v,t)=>setProgress(true,v,t)):candidates;
     }finally{setProgress(false);}
     prevChoiceKey=choiceKey;
     if(prevStar&&chosen.length){
       const keep=chosen.findIndex(s=>Math.hypot(s.x-prevStar.x,s.y-prevStar.y)<4);
       i=keep>=0?keep:0;
     }else i=0;
   }
   const repCount=opt.repairHalo?chosen.reduce((acc,st)=>acc+(StarSoft.evaluateStarRepair(st,opt).active?1:0),0):0;
   const repTag=opt.repairHalo?(repCount>0?(' · 自动修复 '+repCount+' 颗'):' · 自动评估无需修复'):'';
   const boostOn=hasActiveBoost(),mpNow=isMultiPass();
   const cacheLabel3=s3Data.cacheStatus==='hit'?(s3Data.cacheSource==='mem'?' · 内存缓存':' · 文档缓存'):(s3Data.cacheStatus==='partial'?' · 局部更新':'');
   const cacheTag=cacheLabel3+(chosen.some(s=>s.reference)?' · 缩星前参考':' · 当前星色');
   const scanTag=(boostOn&&!s3Data.loaded&&s3Data.totalTiles?(' · 仅蒙版白区（跳过 '+(s3Data.skippedTiles||0)+'/'+s3Data.totalTiles+' 块）'):(boostOn?' · 含星点强化组':(boostCandidate?' · 强化组已关闭':(src.starGroup?' · 全星组':(mpNow?' · 含缩星':'')))))+cacheTag;
   $('n').textContent=guided?'柔焦 '+chosen.length+' 颗'+(opt.followMask?' · 仅蒙版内':(chosen.some(s=>s.reference)?' · 使用缩星前参考':' · 按当前星层选星')):'入选 '+chosen.length+' 颗'+repTag+scanTag;
   renderCacheHint();
   if(chosen.length===0){
     $('status').textContent=guided?(opt.followMask?'蒙版内没有入选星点。请用白笔点亮，或取消「仅柔焦强化蒙版内的星点」。':'未找到合适的亮星。请检查星点组或切换专业调整降低门槛。'):(maskOnlyScan()&&s3Data.maskedEmpty)
       ?'强化组蒙版当前为全黑（未点亮主星）。请回 PS 用白笔点亮主星，或开启「扫描全图星点」。'
       :(opt.followMask?'没有符合门槛的已涂星点，请点亮强化组蒙版、降低门槛或开启「扫描全图星点」。':'没有达到门槛的星点，请向左调低亮星门槛。');
     $('number').textContent='0 / 0';$('pos').textContent='';$('bginfo').textContent='';$('spot').style.visibility='hidden';ready=false;return;
   }
   i=(i+chosen.length)%chosen.length;
   if(ports[3].map){await showMap(3);ready=opt.amount>0;return}
   const s=chosen[i],box=cropBox(s,3);
   if(opt.repairHalo){
     await ensureStarBgEvaluated(src,chosen,opt,bgEvalCache,()=>!alive||data.abortScan,null,box);
     if(!alive||applied!==token)return;
   }
   const needComp=!only||mask,needStar=only||mask;
   const key=[box.x,box.y,box.w,box.h,needComp?1:0,needStar?1:0].join('/');
   if(!cache||cache.key!==key){
     const compData=needComp?await withPreviewStack(src,3,()=>pixels(src,box,true)):null;
     const starData=needStar?(isMultiPass()?await withIsolatedStars(src,()=>pixels(src,box,true)):await pixels(src,box,false)):null;
     const selData=mask&&selActive?await selectionTile(src,box,true):null;
     cache={key,compData,starData,selData};
   }
   const baseData=mask?cache.compData:(only?cache.starData:cache.compData);
   if(!cache.before)cache.before=await encode(src,baseData,null,null,bgField,box,[],opt,false);
   const url=await encode(src,baseData,cache.starData,cache.selData,bgField,box,chosen,opt,display,solo,mask);
   if(!alive||applied!==token)return;
   localView(3,url,box,cache.before);
   $('number').textContent=(i+1)+' / '+chosen.length;
   const vc3={x:box.x+box.w/2,y:box.y+box.h/2};
   const inBox3=chosen.filter(st=>st.x>=box.x&&st.x<box.x+box.w&&st.y>=box.y&&st.y<box.y+box.h);
   const show3=(!ports[3].center||(s.x>=box.x&&s.x<box.x+box.w&&s.y>=box.y&&s.y<box.y+box.h))?s
     :(inBox3.length?inBox3.sort((a,b)=>Math.hypot(a.x-vc3.x,a.y-vc3.y)-Math.hypot(b.x-vc3.x,b.y-vc3.y))[0]:null);
   if(show3){
     $('pos').textContent=(ports[3].center&&show3!==s?'视野内星  X ':'入选星  X ')+Math.round(show3.x)+'   Y '+Math.round(show3.y)+'   半径 '+show3.r.toFixed(1)+' px';
     const bgPct=Math.round((show3.bgEff===undefined?show3.bg||0:show3.bgEff)*100),lvlPct=Math.round((show3.bgWeight||0)*100),sg=(show3.screenGain||1).toFixed(2);
     const selT=selActive?' · 选区 '+Math.round((show3.sel||0)*100)+'%':'';
     $('bginfo').textContent=opt.bgBoost>0?'背景 '+bgPct+'% · 权重 '+lvlPct+'% · 增益 ×'+sg+selT:'背景 '+bgPct+'% · 背景补偿已关闭';
     if(opt.model==='psf'&&!mask)$('bginfo').textContent+=' · β '+(opt.adaptive?StarSoft.fitWing(show3).toFixed(2):'固定');
     if(opt.repairHalo&&!mask){
       const rev=StarSoft.evaluateStarRepair(show3,opt);
       $('bginfo').textContent+=rev.active?(' · 修复('+(rev.tags.length?rev.tags.join('+'):'微调')+')'):' · 修复(跳过)';
     }
   }else{
     $('pos').textContent='自由浏览  ·  中心 X '+Math.round(vc3.x)+'   Y '+Math.round(vc3.y);
     $('bginfo').textContent='当前视野内无入选星（点「居中」回到入选星）';
   }
   $('status').textContent=mask?'背景色阶权重预览 · 亮区表示补偿生效，青圈标出入选亮星。':(solo?'仅预览光晕 · 亮度放大 4 倍，实际输出按滑块强度。':(only?'星层':'合成')+'局部 · '+(display?'柔焦后':'原图')+'　'+(opt.amount===0?'强度为零，请提高强度。':'新建独立「'+blendLabel(opt.blendMode)+'」柔焦层（附剪贴「色相/饱和度」调整层可自由调饱和度'+(src.hasDupHalo?(opt.keepOldHalo?'，保留旧柔焦层':'，自动隐藏旧柔焦层'):'')+'），不包含背景、不修改下方任何组。'));
   if(guided)$('status').textContent=opt.amount>0?'生成独立柔焦层，可在 PS 调整星色饱和度。':'请提高柔焦力度。';
   ready=opt.amount>0;
 }
 let activePreview,loadErr=null;
 function refresh(){if(!busy)activePreview=runPreview()}
 async function runPreview(){
   if(busy||!alive)return;
   busy=true;
   if(isPair)$('swapPair').disabled=true;
   if(boostCandidate){$('fullScan').disabled=true;$('followMask').disabled=true;}
   while(alive&&applied!==token){
     applied=token;
     try{
       data.abortScan=false;
       syncTempVisibility();
       if(needPreReadPrompt()){
         $('n').textContent='读取前检查 · 等待确认图层显隐';
         $('mpv').style.visibility='hidden';
         $('bpv').style.visibility='hidden';
         $('spot').style.visibility='hidden';
         $('status').textContent='请选择上方的旧图层处理方式，再继续预览。';
         ready=false;continue;
       }
       activeScanStep=step;
       const curScope=step===2?'s2':'s3';
       const curData=getScope(curScope);
       const curAllowed=isFloorAllowed(curScope);
       const wantMasked=step===3&&maskOnlyScan();
       const needMode=step===1?'mask':(wantMasked?'masked':'full');
       const errKey=curScope+':'+needMode;
       const isReady=needMode==='mask'?data.maskLoaded:(needMode==='masked'?(curData.maskedLoaded||curData.loaded):curData.loaded);
       if(step===2&&manual&&!curAllowed&&!data.floorCheckedScopes.has('s2')&&typeof data.diagnose==='function'){
         if(!data.floorWarns.s2){
           const fd=await data.diagnose(true,false,'s2');
           if(!alive)break;
           if(fd.suspect){data.floorWarns.s2=fd;floorDiag=fd;floorPanelOpen=true;renderFloorPanel();}
           else data.floorCheckedScopes.add('s2');
         }
         if(data.floorWarns.s2&&!curAllowed){
           floorDiag=data.floorWarns.s2;floorPanelOpen=true;renderFloorPanel();
           $('status').textContent='检测到可疑亮底，请核对上方星点源预览后排查图层，或点「忽略警告 · 仍然继续」。';
           ready=false;continue;
         }
       }
       if(!(step===2&&manual)&&!isReady){
         const activeWarn=step>1?data.floorWarns[curScope]:null;
         if(activeWarn&&!curAllowed){
           floorDiag=activeWarn;floorPanelOpen=true;renderFloorPanel();
           $('status').textContent='检测到可疑亮底，请核对上方星点源预览后排查图层，或点「忽略警告 · 仍然继续」。';
           ready=false;continue;
         }
         if(loadErr&&loadErr.key===errKey){$('status').textContent='预览失败：'+loadErr.msg;ready=false;continue;}
         const firstLoad=!data.maskLoaded;
         setProgress(true,.02,needMode==='mask'?'正在分析银河背景…':(needMode==='masked'?'正在检测强化组蒙版白区…':'正在扫描全图星点…'));
         try{await data.load(needMode,curAllowed,curScope);loadErr=null;}
         catch(e){if(!data.abortScan||!cancelled(e))loadErr={key:errKey,msg:errorText(e)};throw e;}
         finally{setProgress(false);}
         if(!alive)break;
         const postWarn=step>1?data.floorWarns[curScope]:null;
         if(postWarn&&!curAllowed){
           floorDiag=postWarn;floorPanelOpen=true;renderFloorPanel();
           $('status').textContent='检测到可疑亮底，请核对上方星点源预览后排查图层，或点「忽略警告 · 仍然继续」。';
           ready=false;continue;
         }
         const activeScope=getScope(curScope);
         all=activeScope.all;bgField=data.bgField;
         if(curScope==='s3')prevChoiceKey='';
         else{prevBoostKey='';prevItemsKey='';}
         if(all.length)initSoftPreset=StarSoft.suggestPreset(all);
         if(firstLoad)applyMaskPreset('auto');
         if((activeScope.loaded||activeScope.maskedLoaded)&&softPreset!=='custom')applySoftPreset(maskPreset==='custom'||maskPreset==='auto'?initSoftPreset:maskPreset);
         update();continue;
       }
       if(step===3&&isReady&&!curAllowed&&!data.floorCheckedScopes.has('s3')&&typeof data.diagnose==='function'){
         if(!data.floorWarns.s3){
           const fd=await data.diagnose(!hasActiveBoost(),false,'s3');
           if(!alive)break;
           if(fd.suspect){data.floorWarns.s3=fd;floorDiag=fd;floorPanelOpen=true;renderFloorPanel();}
           else data.floorCheckedScopes.add('s3');
         }
         if(data.floorWarns.s3&&!curAllowed){
           floorDiag=data.floorWarns.s3;floorPanelOpen=true;renderFloorPanel();
           $('status').textContent='检测到可疑亮底，请核对上方星点源预览后排查图层，或点「忽略警告 · 仍然继续」。';
           ready=false;continue;
         }
       }
       if(step===1)await refreshMask();
       else if(step===2)await refreshBoost();
       else await refreshSoft();
     }catch(err){
       setProgress(false);
       if(data.abortScan&&cancelled(err)){data.abortScan=false;continue;}
       if(alive){$('status').textContent='预览失败：'+errorText(err);ready=false;}
     }
   }
   activeScanStep=0;data.abortScan=false;
   busy=false;
   if(alive&&isPair)$('swapPair').disabled=false;
   if(alive&&boostCandidate){$('fullScan').disabled=false;$('followMask').disabled=false;}
   if(alive)for(const id of ['apply','dabGroup','dabTiff'])$(id).disabled=!ready;
 }
 function update(){
   if(!alive)return;
   if(Number($('bgwht').value)<Number($('bgblk').value)+5)$('bgwht').value=Number($('bgblk').value)+5;
   if(Number($('mwht').value)<Number($('mblk').value)+5)$('mwht').value=Number($('mblk').value)+5;
   token++;ready=false;for(const id of ['apply','dabGroup','dabTiff'])$(id).disabled=true;
   const o=getSoftOpts(),mo=getMaskOpts(),bo=getBoostOpts();
   for(const [id,name] of Object.entries({core:'星核强化',keep:'高光保色',far:'远晕占比',tint:'光晕保色'}))$(id+'label').textContent=name+'　'+$(id).value+'%';
   $('amtlabel').textContent='柔焦强度　'+Math.round(o.amount*100)+'%';
   if($('coreSwelllabel'))$('coreSwelllabel').textContent='星核膨胀　'+Math.round(o.coreSwell*100)+'%';
   $('sizelabel').textContent='扩散范围　'+o.range.toFixed(2)+' ×';
   $('sellabel').textContent='亮星门槛　'+o.threshold.toFixed(1);
   $('transitionlabel').textContent='中亮星过渡　'+Math.round(o.transition*100)+'%　·　有效门槛 '+StarSoft.followThreshold(o).toFixed(2);
   $('bgboostlabel').textContent='背景补偿　'+Math.round(o.bgBoost*100)+'%';
   $('bgblklabel').textContent='色阶黑场　'+Math.round(o.bgBlack*100)+'%';
   $('bggamlabel').textContent='色阶灰场　'+o.bgGamma.toFixed(2);
   $('bgwhtlabel').textContent='色阶白场　'+Math.round(o.bgWhite*100)+'%';
   $('gradlabel').textContent='背景趋势扣除　'+Math.round(o.gradSub*100)+'%';
   $('blayerslabel').textContent='复制叠层数量　'+bo.layers+' 层';
   $('bsellabel').textContent='最多点亮　'+bo.limit+' 颗';
   $('bgradelabel').textContent='星等分级　'+Math.round(bo.grade*100)+'%';
   $('bfealabel').textContent='圆斑半径　'+bo.feather.toFixed(1)+' × 星半径';
   $('bgralabel').textContent='蒙版强度　'+Math.round(bo.strength*100)+'%';
   $('boplabel').textContent='强化组不透明度　'+Math.round(bo.opacity*100)+'%';
   if(isAdj)$('mprotlabel').textContent='银河保护强度　'+Math.round(Number($('mprot').value))+'%';
   $('mblklabel').textContent='银河范围（色阶黑场）　'+Math.round(mo.bgBlack*100)+'%';
   $('mgamlabel').textContent='色阶灰场　'+mo.bgGamma.toFixed(2);
   $('mwhtlabel').textContent='色阶白场　'+Math.round(mo.bgWhite*100)+'%';
   $('mgradlabel').textContent='蒙版地平渐变扣除　'+Math.round(mo.gradSub*100)+'%';
   $('balancelabel').textContent='疏密平衡　'+$('balance').value+'%';
   $('starSatlabel').textContent='星色恢复与饱和度　'+$('starSat').value+'%';
   $('msmolabel').textContent='蒙版羽化平滑　'+mo.smoothness;
   syncUI();
   refresh();
 }
 markSoftPreset('auto');
 const prefs=['balance','starSat','coreSwell','blayers','core','keep','far','tint','amt','size','sel','transition','bsel','bgrade','bop','bfea','bgra','mprot'];
 try{
   const p=JSON.parse(localStorage.getItem('starsoft.070')||localStorage.getItem('starsoft.060')||localStorage.getItem('starsoft.053')||localStorage.getItem('starsoft.052')||localStorage.getItem('starsoft.051')||'{}');
   if(p.model==='psf'||p.model==='moffat'||p.model==='filter')softModel=p.model;
   if(['auto','clean','rich'].includes(p.fieldProfile))fieldProfile=p.fieldProfile;
   $('fieldProtect').checked=p.fieldProtect!==false;
   $('lockCore').checked=p.lockCore!==false;$('adaptive').checked=p.adaptive!==false;
   $('repairHalo').checked=p.repairHalo!==false;$('repairAll').checked=Boolean(p.repairAll);
   for(const k of prefs)if(Number.isFinite(p[k])){
     const el=$(k);if(!el)continue;
     const mn=Number(el.min),mx=Number(el.max);
     el.value=(Number.isFinite(mn)&&Number.isFinite(mx)&&mx>mn)?Math.max(mn,Math.min(mx,p[k])):p[k];
   }
   if(!Number.isFinite(p.blayers)&&p.layers>=1&&p.layers<=10)$('blayers').value=p.layers;
   for(const id of ['b2','b3'])if(BLEND_ORDER.includes(p[id]))setPick(id,p[id]);
 }catch(_){}
 if(src.boostGroup){$('fullScan').checked=false;$('followMask').checked=true;}
 else{$('fullScan').checked=true;$('followMask').checked=false;}
 const on=(id,ev,fn)=>{const el=$(id);if(el)el.addEventListener(ev,fn)};
 function setGuided(next){
   if(next===guided||!alive||applying)return;
   if(!guided)proManual=manual;
   guided=next;manual=guided?false:proManual;
   loadErr=null;prevChoiceKey=prevBoostKey=prevItemsKey='';
   view2='fx';view3='on';cache=bcache=null;
   update();
 }
 for(const k of [1,2,3]){
   on('easy'+k,'click',()=>setGuided(true));
   on('pro'+k,'click',()=>setGuided(false));
 }
 for(const id of ['easeSoft','easeBoost','easeShrink']){
   on(id,'input',update);on(id,'change',update);
 }
 on('easyFollow','change',()=>{loadErr=null;prevChoiceKey='';update()});
 on('classic','click',()=>{softModel='moffat';update()});
 on('psf','click',()=>{softModel='psf';update()});
 on('filter','click',()=>{
   const was=softModel;
   softModel='filter';
   if(was!=='filter'&&StarSoft.FILTER_GRADES&&Number($('amt').value)===290&&Number($('size').value)===145){
     $('amt').value=StarSoft.FILTER_GRADES[2].amt;$('size').value=StarSoft.FILTER_GRADES[2].size;
     if($('coreSwell'))$('coreSwell').value=StarSoft.FILTER_GRADES[2].swell;
   }
   update();
 });
 for(const g of [1,2,3,4])on('fg_'+g,'click',()=>{
   const fg=StarSoft.FILTER_GRADES&&StarSoft.FILTER_GRADES[g];
   if(!fg)return;
   softModel='filter';$('amt').value=fg.amt;$('size').value=fg.size;
   if($('coreSwell'))$('coreSwell').value=fg.swell;
   update();
 });
 for(const id of ['lockCore','adaptive','repairHalo','repairAll'])on(id,'change',update);
 on('boostHideContinue','click',()=>{
   if(needHaloPrompt()){
     haloDecision='hide';
     bgUrl=null;cache=null;ports[3].loc=null;
   }
   if(needBoostPrompt()){
     boostConfirmed=true;
     if(typeof data.resetScope==='function')data.resetScope('s2');
     delete data.floorWarns.s2;data.floorCheckedScopes.delete('s2');allowBrightScopes.delete('s2');
     probeCache=null;bcache=null;dab=null;ports[2].loc=null;bChosen=[];bItems=[];prevBoostKey='';prevItemsKey='';
   }
   loadErr=null;
   update();
 });
 on('haloKeepContinue','click',()=>{
   if(!needHaloPrompt())return;
   haloDecision='keep';loadErr=null;update();
 });
 on('boostCancel','click',()=>{alive=false;data.abortScan=true;d.close('cancel')});
 on('floorContinue','click',()=>{
   const sc=step===2?'s2':'s3';
   allowBrightScopes.add(sc);floorPanelOpen=false;delete data.floorWarns[sc];loadErr=null;renderFloorPanel();update();
 });
 on('floorHide','click',()=>{floorPanelOpen=false;renderFloorPanel();});
 const runInspectStarSrc=async()=>{
   if(busy||!alive||needPreReadPrompt()||typeof data.diagnose!=='function')return;
   busy=true;
   try{
     syncTempVisibility();
     const sc=step===2?'s2':'s3';
     const curAllowed=isFloorAllowed(sc);
     $('status').textContent='正在读取全图独立星点源…';
     const fd=await data.diagnose(step===2||!hasActiveBoost(),true,sc);
     if(!alive)return;
     floorDiag=fd;floorPanelOpen=true;
     if(fd.suspect&&!curAllowed){data.floorWarns[sc]=fd;}
     else{delete data.floorWarns[sc];data.floorCheckedScopes.add(sc);}
     renderFloorPanel();
     $('status').textContent=fd.suspect&&!curAllowed?'检测到可疑亮底，请核对星点源预览后排查图层或点「仍然继续」。':'独立星点源检查完成。';
   }catch(e){if(alive)$('status').textContent='星点源检查失败：'+errorText(e);}
   finally{busy=false;if(alive)for(const id of ['apply','dabGroup','dabTiff'])$(id).disabled=!ready;}
   const scAfter=step===2?'s2':'s3';
   if(alive&&!ready&&(!floorDiag||!floorDiag.suspect||isFloorAllowed(scAfter)))update();
 };
 on('checkStarSrc','click',()=>{
   if(needPreReadPrompt())return;
   const curScope=step===2?'s2':'s3';
   if(floorPanelOpen&&floorDiag&&floorDiag.scope===curScope&&(!floorDiag.suspect||isFloorAllowed(curScope))){floorPanelOpen=false;renderFloorPanel();return;}
   runInspectStarSrc();
 });
 on('floorRecheck','click',()=>{
   const sc=step===2?'s2':'s3';
   allowBrightScopes.delete(sc);delete data.floorWarns[sc];data.floorCheckedScopes.delete(sc);runInspectStarSrc();
 });
 on('s3BoostToggle','click',()=>{
   if(!boostCandidate||!alive)return;
   if(busy)data.abortScan=true;
   if(boostEnabledOnStep3){
     savedFollowMask=Boolean($('followMask').checked);
     savedFullScan=Boolean($('fullScan').checked);
     boostEnabledOnStep3=false;
     $('followMask').checked=false;$('fullScan').checked=true;
   }else{
     boostEnabledOnStep3=true;
     $('followMask').checked=savedFollowMask;$('fullScan').checked=savedFullScan;
     if(!$('followMask').checked&&!$('fullScan').checked)$('fullScan').checked=true;
   }
   cache=null;ports[3].loc=null;maskSamples.clear();bgEvalCache.clear();prevChoiceKey='';loadErr=null;
   delete data.floorWarns.s3;data.floorCheckedScopes.delete('s3');allowBrightScopes.delete('s3');
   update();
 });
 on('followMask','change',()=>{
   if(hasActiveBoost()&&!$('followMask').checked&&!$('fullScan').checked)$('fullScan').checked=true;
   prevChoiceKey='';update();
 });
 on('fullScan','change',()=>{
   if(hasActiveBoost()&&!$('fullScan').checked)$('followMask').checked=true;
   loadErr=null;prevChoiceKey='';update();
 });
 if(isPair)on('swapPair','click',()=>{
   if(busy)return;
   swapPair(src);src.pairCertain=true;
   if(typeof data.resetAll==='function')data.resetAll();
   else{data.loaded=data.maskLoaded=data.maskedLoaded=false;data.scannedKeys=new Set();}
   bgEvalCache.clear();bgUrl=null;sample1=null;sampleMaskUrl=null;loadErr=null;update();
 });
 function goStep(k){
   if(k===1||canStars){
     if(busy&&activeScanStep&&activeScanStep!==k)data.abortScan=true;
     step=k;loadErr=null;
     if(k>1){
       const nextScope=k===2?'s2':'s3';
       if(data.floorWarns[nextScope]&&!isFloorAllowed(nextScope)){floorDiag=data.floorWarns[nextScope];floorPanelOpen=true;}
     }
     update();
   }
 }
 for(const k of [1,2,3])on('st'+k,'click',()=>goStep(k));
 on('skipBoost','click',()=>goStep(3));
 for(const k of [1,2,3])on('adv'+k+'btn','click',()=>{adv[k]=!adv[k];syncUI()});
 for(const mode of ['manual','autoDab'])on(mode,'click',()=>{manual=mode==='manual';view2='fx';resetPort(2);bi=0;update()});
 for(const k of ['auto','clean','rich'])on('field_'+k,'click',()=>{fieldProfile=k;update()});
 on('fieldProtect','change',update);
 for(const id of ['balance','starSat','coreSwell','blayers','core','keep','far','tint','amt','size','sel','transition','bsel','bgrade','bfea','bgra','bop']){on(id,'change',update);on(id,'input',update)}
 for(const id of ['only','b1','b2','b3'])on(id,'change',update);
 const onManualSoft=e=>{if(e&&e.target)delete presetExact[e.target.id];else presetExact={};if(softPreset!=='custom')markSoftPreset('custom');update()};
 for(const id of ['bgboost','bgblk','bggam','bgwht','grad']){on(id,'change',onManualSoft);on(id,'input',onManualSoft)}
 for(const k of ['auto','summer','winter','off']){
   on('p_'+k,'click',()=>{applySoftPreset(k);update()});
 }
 const onManualMask=()=>{if(maskPreset!=='custom'){maskPreset='custom';for(const k of ['auto','summer','winter'])$('mp_'+k).variant='secondary';}update()};
 for(const id of ['mprot','mblk','mgam','mwht','mgrad','msmo']){on(id,'change',onManualMask);on(id,'input',onManualMask)}
 // Match the optical compensation preset when selecting a sky season.
 for(const k of ['auto','summer','winter'])on('mp_'+k,'click',()=>{applyMaskPreset(k);if(canStars&&getScope('s3').loaded)applySoftPreset(k);update()});
 if(isAdj&&!src.starGroup){
   on('m_adj','click',()=>{maskAction='adjust';update()});
   on('m_split','click',()=>{maskAction='single';update()});
 }
 on('nextSample','click',()=>{shrinkIndex++;sample1=null;update()});
 on('v1_mask','click',()=>{view1='mask';update()});
 on('v1_bg','click',()=>{view1='bg';update()});
 on('v2_mask','click',()=>{ports[2].map=false;view2=view2==='mask'?'fx':'mask';update()});
 for(const v of ['solo','mask'])on('v3_'+v,'click',()=>{ports[3].map=false;view3=view3===v?'on':v;update()});
 function resetPort(k){
   ports[k].center=null;ports[k].map=false;
 }
 function setZoom(k,z){
   const p=ports[k];
   // Use the last rendered crop, never snap back to a previously chosen star.
   if(!p.map&&p.box)p.center={x:p.box.x+p.box.w/2,y:p.box.y+p.box.h/2};
   p.zoom=z;p.map=false;update();
 }
 for(const k of [2,3]){
   const id=k===2?'bpv':'spot',p=ports[k],img=$(id),eyeButton=$('hold'+k);
   for(const z of [1,2,4])on('z'+k+'x'+z,'click',()=>setZoom(k,z));
   on('map'+k,'click',()=>{p.map=!p.map;update()});
   on('home'+k,'click',()=>{resetPort(k);update()});
   on('pan'+k,'click',()=>{p.pan=!p.pan;syncUI()});
   let down=null;
   function hold(){
     if(p.map||!p.before||p.held||img.style.visibility==='hidden')return;
     p.held=true;eyeButton.selected=true;img.src=p.before;
   }
   function release(){
     if(!p.held)return;
     p.held=false;eyeButton.selected=false;img.src=p.after;
   }
   function start(e){
     if(down||!p.box||busy||img.style.visibility==='hidden'||e.button>0)return;
     const rect=img.getBoundingClientRect();
     if(!rect.width||!rect.height)return;
     const u=(e.clientX-rect.left)/rect.width,v=(e.clientY-rect.top)/rect.height;
     const b=p.box;
     down={x:e.clientX,y:e.clientY,b,rect,u,v,ax:b.x+u*b.w,ay:b.y+v*b.h,
       pan:!p.map&&(p.pan||e.shiftKey),map:p.map,z:p.zoom,drag:false,last:0};
     if(img.setPointerCapture&&e.pointerId!==undefined){
       try{img.setPointerCapture(e.pointerId);down.capture=true}catch(_){}
     }
   }
   function clearDragStyle(){if(img&&img.style)img.style.transform='';}
   function move(e,final=false){
     const a=down;
     if(!a||!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;
     const dx=e.clientX-a.x,dy=e.clientY-a.y;
     if(!a.drag&&Math.hypot(dx,dy)<5)return;
     if(!a.drag&&Math.abs(dy)>Math.abs(dx)&&!a.map)a.pan=true;
     a.drag=true;
     if(a.pan){
       p.center={x:a.b.x+a.b.w*(.5-dx/a.rect.width),y:a.b.y+a.b.h*(.5-dy/a.rect.height)};
       if(!final&&img&&img.style)img.style.transform='translate('+Math.round(dx)+'px,'+Math.round(dy)+'px)';
     }else{
       const min=Math.max(.5,Math.min(1,Math.sqrt(area.w*area.h/2304000)));
       p.zoom=Math.max(min,Math.min(8,a.z*Math.pow(2,-dx/145)));
       // Anchor the source pixel under the original pointer; preview via lightweight CSS transform
       // during drag and fetch the crisp Photoshop pixels once on release for zero-lag stability.
       p.center=a.map?{x:a.ax,y:a.ay}:{
         x:a.ax+(.5-a.u)*Math.min(src.w,area.w/p.zoom),
         y:a.ay+(.5-a.v)*Math.min(src.h,area.h/p.zoom)};
       p.map=false;
       $('scale'+k).textContent=Math.round(p.zoom*100)+'%';
       if(!final&&!a.map&&img&&img.style){
         const ratio=Math.max(.25,Math.min(6,p.zoom/Math.max(.05,a.z)));
         const ox=Math.round((.5-a.u)*(ratio-1)*a.rect.width),oy=Math.round((.5-a.v)*(ratio-1)*a.rect.height);
         img.style.transform='translate('+ox+'px,'+oy+'px) scale('+ratio.toFixed(3)+')';
       }
     }
     if(final){clearDragStyle();update();}
   }
   function end(e){
     if(!down)return;
     move(e,true);
     const a=down;down=null;
     if(a.drag)return;
     clearDragStyle();
     const point={x:Math.min(src.w-1,Math.max(0,Math.round(a.ax))),
       y:Math.min(src.h-1,Math.max(0,Math.round(a.ay)))};
     if(k===2&&manual)dab={...point,snap:true};
     if(p.map||k!==2||!manual)p.center=point;
     else p.center={x:a.b.x+a.b.w/2,y:a.b.y+a.b.h/2};
     p.map=false;update();
   }
   for(const ev of ['pointerdown','mousedown']){on('hold'+k,ev,hold);on(id,ev,start)}
   for(const ev of ['pointermove','mousemove'])on(id,ev,e=>move(e));
   for(const ev of ['pointerup','mouseup']){on('hold'+k,ev,release);on(id,ev,end)}
   for(const ev of ['pointerleave','mouseleave','pointercancel','lostpointercapture']){
     on('hold'+k,ev,release);
     on(id,ev,()=>{if(!down||!down.capture||ev==='pointercancel'||ev==='lostpointercapture'){down=null;clearDragStyle();}});
   }
   on('hold'+k,'blur',release);
   if(d.addEventListener)d.addEventListener('blur',()=>{down=null;clearDragStyle();release()});
 }
 on('prev','click',()=>{resetPort(3);i--;update()});on('next','click',()=>{resetPort(3);i++;update()});
 function browse(delta){
   resetPort(2);
   if(manual){sampleIndex+=delta;dab=null}else bi+=delta;
   update();
 }
 on('bprev','click',()=>browse(-1));on('bnext','click',()=>browse(1));
 on('reset','click',()=>{
   if(guided&&(step!==1||guidedSplit())){
     if(step===1){$('easeShrink').value=75;view1='mask';}
     if(step===2){$('easeBoost').value=65;view2='fx';}
     if(step===3){$('easeSoft').value=50;$('easyFollow').checked=true;view3='on';}
     loadErr=null;update();return;
   }
   if(step===1){applyMaskPreset('auto');setPick('b1',defB1);view1='mask';fieldProfile='auto';$('fieldProtect').checked=true;$('balance').value=65;if(isAdj)$('mprot').value=78;}
   else if(step===2){resetPort(2);ports[2].pan=false;ports[2].zoom=1;manual=true;dab=null;sampleIndex=0;$('blayers').value=5;$('core').value=115;$('keep').value=55;$('bsel').value=140;$('bgrade').value=60;$('bfea').value=22;$('bgra').value=100;$('bop').value=100;setPick('b2','screen');view2='fx';}
   else{resetPort(3);ports[3].pan=false;ports[3].zoom=1;softModel='psf';$('lockCore').checked=true;$('adaptive').checked=true;$('repairHalo').checked=true;$('repairAll').checked=false;if(hasActiveBoost()){$('followMask').checked=!$('fullScan').checked;}else{$('followMask').checked=false;}$('far').value=28;$('tint').value=85;$('starSat').value=100;if($('coreSwell'))$('coreSwell').value=100;$('amt').value=290;$('size').value=145;$('sel').value=36;$('transition').value=50;$('only').checked=false;setPick('b3','screen');view3='on';if(canStars){applySoftPreset(initSoftPreset);presetExact.bgboost=1.3;$('bgboost').value=130;}}
   update();
 });
 const applyLabelFor=choice=>{
   if(!choice)return '正在处理…';
   if(choice.action==='mask'){
     const m=choice.opt&&choice.opt.maskAction;
     return m==='adjust'?'正在写入缩星保护蒙版…':(m==='groupMask'?'正在更新组内银河蒙版…':'正在生成三层星点塑型组…');
   }
   if(choice.action==='dabGroup')return '正在生成独立圆斑蒙版组…';
   if(choice.action==='dabTiff')return '正在导出灰度蒙版 TIFF…';
   if(choice.action==='boost')return '正在生成星点强化组…';
   return '正在生成最终柔焦层…';
 };
 const startApply=choice=>{
   value=choice;
   if(typeof runApply!=='function'){d.close('apply');return;}
   applying=true;applyCancelled=false;applyDone=false;alive=false;data.abortScan=true;
   for(const id of ['apply','dabGroup','dabTiff','reset','st1','st2','st3','swapPair','s3BoostToggle','checkStarSrc']){
     const el=$(id);if(el)el.disabled=true;
   }
   if($('apply'))$('apply').textContent='正在生成…';
   if($('cancel')){$('cancel').disabled=false;$('cancel').textContent='取消生成';}
   const initTxt=applyLabelFor(choice);
   renderProgressUi(true,.02,initTxt,true);
   applyPromise=(async()=>{
     try{
       if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,16));
       try{await activePreview}catch(_){}
       restorePreviewState();
       const applyCtx={
         uiYield:true,
         get isCancelled(){return Boolean(applyCancelled);},
         reportProgress(p){
           if(!applyClosed&&p&&!applyCancelled)renderProgressUi(true,p.value,p.commandName||'',p.value>=1);
         }
       };
       applyResult=await runApply(choice,applyCtx);
       applyHandled=true;applyDone=true;
       if(!applyClosed){
         renderProgressUi(true,1,'已完成',true);
         d.close('apply');
       }
     }catch(err){
       applyDone=true;
       if(cancelled(err)){value=null;applyHandled=true;if(!applyClosed)d.close('cancel');}
       else{applyErr=err;if(!applyClosed)d.close('error');}
     }
   })();
 };
 for(const action of ['dabGroup','dabTiff'])on(action,'click',()=>{
   if(!ready||busy||applying||step!==2||manual||!bItems.length)return;
   startApply({action,items:bItems});
 });
 on('apply','click',()=>{
   if(!ready||busy||applying)return;
   let nextVal;
   if(step===1)nextVal={action:'mask',opt:getMaskOpts()};
   else if(step===2)nextVal={action:'boost',chosen:manual?[]:bChosen,opt:getBoostOpts()};
   else nextVal={action:'soft',chosen,opt:getSoftOpts()};
   if(!guided)try{const p={model:softModel,fieldProfile,fieldProtect:Boolean($('fieldProtect').checked),lockCore:Boolean($('lockCore').checked),adaptive:Boolean($('adaptive').checked),repairHalo:Boolean($('repairHalo').checked),repairAll:Boolean($('repairAll').checked),layers:Number($('blayers').value),b2:pickVal('b2','screen'),b3:pickVal('b3','screen')};for(const k of prefs)p[k]=Number($(k).value);localStorage.setItem('starsoft.070',JSON.stringify(p))}catch(_){}
   try{localStorage.setItem('starsoft.mode',guided?'guided':'pro')}catch(_){}
   startApply(nextVal);
 });
 on('cancel','click',()=>{
   if(applying){
     if(applyCancelled)return;
     applyCancelled=true;
     if($('cancel')){$('cancel').disabled=true;$('cancel').textContent='正在取消…';}
     if($('status'))$('status').textContent='正在取消并回滚更改…';
     return;
   }
   alive=false;data.abortScan=true;d.close('cancel');
 });
 try{
   const shown=d.uxpShowModal({title:'StarSoft  '+VERSION+'   /   '+String(src.doc.name).slice(0,24)+'   /   '+String(src.layer.name).slice(0,28),resize:'both',size:{width:976,height:792}});
   update();
   const watch=typeof setInterval==='function'?setInterval(layout,180):null;
   try{await shown}finally{if(watch!==null)clearInterval(watch);if(resizeTimer!==null)clearTimeout(resizeTimer);}
 }finally{
   applyClosed=true;alive=false;data.closed=true;data.abortScan=true;data.onProgress=null;
   if(applying&&!applyDone)applyCancelled=true;
   try{if(applyPromise)await applyPromise}catch(_){}
   try{await activePreview}finally{restorePreviewState();d.remove();}
 }
 if(applyErr)throw applyErr;
 if(applyHandled)return value?{__handled:true,choice:value,result:applyResult}:null;
 return value;
}

// Isolated previews temporarily change layer visibility and blend modes.
// Keep their history separate from the single user-facing output operation.
async function previewChoice(src,data,ctx,executeChoice=null){
 const ctrl=ctx.hostControl;
 const sid=await ctrl.suspendHistory({documentID:src.doc.id,name:'StarSoft · 临时预览'});
 let previewEnded=false;
 const endPreview=async()=>{
   if(previewEnded)return;
   previewEnded=true;
   await ctrl.resumeHistory(sid,false);
 };
 const runApply=typeof executeChoice==='function'?async(choice,uiCtx)=>{
   await endPreview();
   const execCtx={
     hostControl:ctrl,
     uiYield:Boolean(uiCtx&&uiCtx.uiYield),
     get isCancelled(){return Boolean((uiCtx&&uiCtx.isCancelled)||ctx.isCancelled);},
     reportProgress(p){
       if(uiCtx&&typeof uiCtx.reportProgress==='function')uiCtx.reportProgress(p);
       if(typeof ctx.reportProgress==='function')ctx.reportProgress(p);
     }
   };
   return await executeChoice(choice,execCtx);
 }:null;
 try{return await unifiedDialog(src,data,runApply)}
 finally{await endPreview()}
}

async function starMain(ctx){
 const src=detectContext();
 if(src.splitMode==='difference')await identifyPair(src,ctx);
 const mkScope=()=>({all:[],scannedKeys:new Set(),maskedLoaded:false,loaded:false,maskedEmpty:false,totalTiles:0,skippedTiles:0,softReady:false,softErr:'',cacheStatus:'none',cacheSource:'none',updatedTiles:0,docPersisted:false,docOverflow:false});
 const scopes={s2:mkScope(),s3:mkScope()};
 const resolveScope=sc=>{
   if(!src.boostCandidate)return 's3';
   return (sc==='s2'||!src.boostGroup)?'s2':'s3';
 };
 const data={all:scopes.s3.all,bgField:StarSoft.createBgField(src.w,src.h,256),selActive:hasSelection(src.doc),scannedKeys:scopes.s3.scannedKeys,maskedLoaded:false,loaded:false,maskLoaded:false,maskedEmpty:false,floorCheckedScopes:new Set(),floorWarns:{},totalTiles:0,skippedTiles:0,softReady:false,softErr:'',scopes,abortScan:false,onProgress:null};
 const mirrorScope=key=>{
   const s=scopes[key];
   data.all=s.all;data.scannedKeys=s.scannedKeys;data.maskedLoaded=s.maskedLoaded;data.loaded=s.loaded;
   data.maskedEmpty=s.maskedEmpty;data.totalTiles=s.totalTiles;data.skippedTiles=s.skippedTiles;
   data.softReady=s.softReady;data.softErr=s.softErr;
 };
 data.getScope=sc=>scopes[resolveScope(sc)];
 data.resetScope=sc=>{const k=resolveScope(sc);scopes[k]=mkScope();mirrorScope(k);};
 data.resetAll=()=>{scopes.s2=mkScope();scopes.s3=mkScope();data.maskLoaded=false;data.floorCheckedScopes.clear();data.floorWarns={};mirrorScope('s3');};
 const previewCtx={
   get isCancelled(){return Boolean(data.closed||ctx.isCancelled||data.abortScan)},
   reportProgress(p){
     if(typeof ctx.reportProgress==='function')ctx.reportProgress(p);
     if(typeof data.onProgress==='function')data.onProgress(p);
   }
 };
 data.diagnose=async(excludeBoost=false,withPreview=true,scope=null)=>diagnoseStarSource(src,previewCtx,{excludeBoost,withPreview,scope});
 data.load=async(mode='full',allowBrightFloor=false,scope='s3')=>{
   const req=mode===true?'mask':((mode===false||mode===undefined)?'full':mode);
   const eff=(req==='masked'&&(!src.boostGroup||scope==='s2'))?'full':req;
   const sk=resolveScope(scope);
   const sc=scopes[sk];
   const done=eff==='mask'?data.maskLoaded:(eff==='masked'?(sc.maskedLoaded||sc.loaded):sc.loaded);
   if(!done){
     const excludeBoost=(scope==='s2'||!src.boostGroup);
     const tryCache=eff!=='mask'&&!allowBrightFloor&&(sc.cacheStatus==='none'||(eff==='full'&&(sc.cacheStatus==='hit'||sc.cacheStatus==='partial')&&!sc.loaded));
     if(tryCache){
       const hit=await tryLoadCatalogCache(src,sk,excludeBoost,eff,data.maskLoaded?data.bgField:null,previewCtx);
       sc.cacheStatus=hit.status;
       sc.cacheSource=hit.source||'none';
       if(hit.bgField&&hit.bgField.finalized){data.bgField=hit.bgField;data.maskLoaded=true;}
       if(hit.status==='hit'||hit.status==='partial'){
         data.bgField=hit.bgField;data.maskLoaded=true;
         data.floorCheckedScopes.add(scope);delete data.floorWarns[scope];
         sc.all=hit.stars;sc.softReady=hit.softReady;sc.softErr='';
         sc.boostDigests=hit.boostDigests;sc.pixelsChanged=hit.pixelsChanged;sc.filterScale=hit.filterScale;
         sc.loaded=Boolean(hit.isFull);sc.maskedLoaded=true;
         sc.maskedEmpty=Boolean(hit.maskedEmpty);
         sc.scannedKeys=hit.scannedKeys||new Set();
         sc.totalTiles=hit.totalTiles||0;sc.skippedTiles=hit.skippedTiles||0;
         sc.updatedTiles=hit.updatedTiles||0;
         sc.docPersisted=Boolean(hit.docPersisted);
         sc.docOverflow=Boolean(hit.docOverflow);
         mirrorScope(sk);
         return data;
       }
     }
     const res=await analyzeAll(src,previewCtx,eff==='mask',data.maskLoaded?data.bgField:null,{
       maskedOnly:eff==='masked',prevAll:sc.all,scannedKeys:sc.scannedKeys,boostDigests:sc.boostDigests,
       allowBrightFloor,floorChecked:data.floorCheckedScopes.has(scope),excludeBoost,scope
     });
     data.bgField=res.bgField;data.selActive=res.selActive;
     if(res.floorWarn&&!allowBrightFloor){
       data.floorWarns[scope]=res.floorWarn;
       if(res.bgField&&res.bgField.finalized)data.maskLoaded=true;
       mirrorScope(sk);
       return data;
     }
     delete data.floorWarns[scope];
     if(eff!=='mask'){
       data.floorCheckedScopes.add(scope);
       sc.all=res.all;sc.scannedKeys=res.scannedKeys;sc.boostDigests=res.boostDigests;sc.filterScale=res.filterScale;
       sc.totalTiles=res.totalTiles;sc.skippedTiles=res.skippedTiles;
       sc.maskedEmpty=res.maskedEmpty;sc.softReady=res.softReady;sc.softErr=res.softErr;
       if(sc.cacheStatus==='hit'||sc.cacheStatus==='partial')sc.cacheStatus='upgraded';
       sc.docPersisted=false;
     }else{
       sc.softErr=res.softErr||'';
     }
     data.maskLoaded=true;
     if(eff==='masked')sc.maskedLoaded=true;
     if(eff==='full'||res.isFull){sc.loaded=true;sc.maskedLoaded=true;}
     if(eff!=='mask'&&sc.all.length>0){
       await warmMemCacheForScope(src,data,sk);
     }
   }
   mirrorScope(sk);
   return data;
 };
 const executeChoice=async(choice,execCtx)=>{
   // Probe capture + XMP write-back run strictly INSIDE the Apply function's own suspendHistory via onBeforeCommit,
   // targeting ONLY the active scope so Step 2 & Step 3 slots can never cross-contaminate each other!
   // The dialog restores the original layer visibility before executeChoice.
   // Persist the scope the user actually previewed, including the Step 3 toggle.
   const targetScope=choice.action==='soft'&&choice.opt.boostTarget
     ?(choice.opt.boostVisible?'s3':'s2'):resolveScope('s2');
   const commitCtx=(choice.action!=='dabTiff'&&choice.action!=='mask')?Object.create(execCtx,{
     onBeforeCommit:{value:()=>captureAndPersistCatalog(src,data,targetScope)}
   }):execCtx;
   if(choice.action==='mask')return await applyMaskOrSplit(src,execCtx,data.bgField,choice.opt);
   if(choice.action==='dabGroup')return await addDabMask(src,commitCtx,choice.items);
   if(choice.action==='dabTiff')return await saveDabTiff(src,execCtx,choice.items);
   if(choice.action==='boost')return await addBoostGroup(src,commitCtx,choice.chosen,choice.opt);
   return await addLayer(src,commitCtx,choice.chosen,choice.opt);
 };
 const out=await previewChoice(src,data,ctx,executeChoice);
 if(!out||ctx.isCancelled)return;
 let choice=out,result;
 if(out.__handled){
   choice=out.choice;result=out.result;
 }else{
   result=await executeChoice(choice,ctx);
 }
 if(choice&&choice.action==='boost'&&choice.opt&&choice.opt.manual&&result&&result.group){
   try{await selectBrush(result.group)}
   catch(_){await app.showAlert('强化组已生成。请选中组蒙版，用白色柔边画笔点亮主星。')}
 }
 return result;
}

require("uxp").entrypoints.setup({
 panels:{starSoftLauncher:{create:mountLauncher,show:mountLauncher}},
 commands:{
   starSoft:queueWizard
 }
});

// Return control to the Photoshop menu before opening a modal wizard.
// Always release the launch guard before showing an alert so a modal conflict never locks the UI.
let launching=false;
async function openWizard(){
 let err=null;
 try{
   await ps.core.executeAsModal(starMain,{commandName:"星点塑型 · 三步向导",interactive:true});
 }catch(e){
   err=e;
 }finally{launching=false}
 if(err)await reportStarError(err);
}
function queueWizard(){
 if(launching)return;
 launching=true;
 if(typeof setTimeout!=='function')return openWizard();
 try{setTimeout(()=>openWizard().catch(e=>console.error(e)),60)}
 catch(e){launching=false;throw e}
}
function mountLauncher(root){
 if(!root||root.querySelector('#launchStarSoft'))return;
 root.innerHTML='<div style="padding:12px">'+
   '<div style="display:flex;flex-direction:row;align-items:center;margin-bottom:6px">'+
   '<svg width="18" height="18" viewBox="0 0 24 24" style="margin-right:7px;flex-shrink:0"><path fill="#70bcff" d="M12 1.5 Q12.9 10.6 22.5 12 Q12.9 13.4 12 22.5 Q11.1 13.4 1.5 12 Q11.1 10.6 12 1.5 Z"/><circle cx="18.6" cy="5.4" r="1.45" fill="#9cd3ff"/></svg>'+
   '<sp-detail style="margin:0">StarSoft  '+VERSION+'</sp-detail></div>'+
   '<sp-body size="S">初次使用请同时选中原图和去星图。已有星点组时，选中组继续柔焦。</sp-body>'+
   '<sp-button id="launchStarSoft" variant="cta" style="width:100%;margin-top:8px">打开三步向导</sp-button></div>';
 root.querySelector('#launchStarSoft').addEventListener('click',queueWizard);
}
