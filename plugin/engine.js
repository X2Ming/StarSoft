// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
// X_ming StarSoft 0.8.1 · deterministic tiled analysis, encoded RGB [0..65535].
// Pure math engine with zero filesystem or host dependencies.
const StarSoft = (()=>{
 const clip=x=>Math.max(0,Math.min(1,x));
 function smooth(a,b,x){x=clip((x-a)/(b-a));return x*x*(3-2*x)}
 function smoother(a,b,x){x=clip((x-a)/(b-a));return x*x*x*(x*(x*6-15)+10)}
 const HALO_CUT=9.5;
 // Ultra-silky C2 outer window: melts halo smoothly to 0 well before HALO_CUT even when stacked 4x in Screen mode.
 function haloTaper(u){return (1-smoother(.46,1,u))*Math.exp(-1.75*Math.max(0,u-.38)**2)}
 function lumRGB(r,g,b){return .24*r+.52*g+.24*b}
 function rgbHueSat(r,g,b){
   const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;
   let h=0;
   if(d>1e-6){
     if(mx===r)h=60*(((g-b)/d)%6);
     else if(mx===g)h=60*((b-r)/d+2);
     else h=60*((r-g)/d+4);
     if(h<0)h+=360;
   }
   return {h,s:mx>1e-6?d/mx:0,v:mx};
 }
 function hueDelta(h1,h2){const d=Math.abs(h1-h2)%360;return d>180?360-d:d}
 function medQ(arr,q=.5){if(!arr.length)return 0;arr.sort((a,b)=>a-b);return arr[Math.min(arr.length-1,Math.floor(arr.length*q))]}
 const angles=Array.from({length:24},(_,i)=>[Math.cos((i+.33)*Math.PI/12),Math.sin((i+.33)*Math.PI/12)]);
 const angles16=Array.from({length:16},(_,i)=>[Math.cos((i+.25)*Math.PI/8),Math.sin((i+.25)*Math.PI/8)]);
 const pad=128;

 // Preset baselines: 'auto' derives black/white dynamically from the photo's own sky distribution.
 const PRESETS={
   auto:{bgBoost:1.0,bgBlack:.06,bgGamma:1.22,bgWhite:.50,gradSub:0,hiProtect:.74,tailTrim:0,densityGate:0,smoothness:4},
   summer:{bgBoost:1.0,bgBlack:.09,bgGamma:1.25,bgWhite:.56,gradSub:.20,hiProtect:.72,tailTrim:.14,densityGate:0,smoothness:5},
   winter:{bgBoost:1.0,bgBlack:.03,bgGamma:1.38,bgWhite:.28,gradSub:.75,hiProtect:.62,tailTrim:0,densityGate:0,smoothness:7},
   off:{bgBoost:0,bgBlack:.10,bgGamma:1.00,bgWhite:.58,gradSub:0,hiProtect:1,tailTrim:0,densityGate:0,smoothness:4}
 };

 // Detect strong red H-alpha emission nebulae (R >> G, B) so softening is skipped there,
 // while leaving golden Milky Way core, cool Winter Milky Way, pink/blue M42, and dark sky untouched (0).
 function haFactor(r,g,b){
   const excess=r-Math.max(g,b);
   const ratio=r/Math.max(.04,.6*g+.4*b);
   return smooth(.14,.32,excess)*smooth(1.45,2.2,ratio);
 }

 // Coarse background field (<= 256px max edge) for low-freq horizon gradient estimation & smooth mask generation.
 function createBgField(w,h,maxEdge=256){
   const scale=Math.min(1,maxEdge/Math.max(w,h));
   const gw=Math.max(8,Math.round(w*scale)),gh=Math.max(8,Math.round(h*scale));
   const n=gw*gh;
   return {
     w,h,gw,gh,
     lum:new Float32Array(n),
     ha:new Float32Array(n),
     rSum:new Float32Array(n),gSum:new Float32Array(n),bSum:new Float32Array(n),
     cnt:new Uint32Array(n),
     allLum:new Float32Array(n),
     allR:new Float32Array(n),allG:new Float32Array(n),allB:new Float32Array(n),
     allCnt:new Uint32Array(n),
     grad:new Float32Array(n),
     sel:null,
     finalized:false
   };
 }
 function accumulateBgField(field,compRgb,starRgb,bx,by,bw,bh,box,selBuf=null){
   if(field.finalized)throw Error('不能重复累加已完成的银河背景');
   const {w,h,gw,gh}=field;
   if(selBuf&&!field.sel){field.sel=new Float32Array(gw*gh);field.selCnt=new Uint32Array(gw*gh);}
   const y0=Math.max(0,box.y-by),y1=Math.min(bh,box.y+box.h-by);
   const x0=Math.max(0,box.x-bx),x1=Math.min(bw,box.x+box.w-bx);
   const step=Math.max(1,Math.floor(Math.min(w/gw,h/gh)/2));
   for(let y=y0;y<y1;y+=step){
     const gy=Math.min(gh-1,Math.floor((by+y)*gh/h));
     for(let x=x0;x<x1;x+=step){
       const gx=Math.min(gw-1,Math.floor((bx+x)*gw/w));
       const gi=gy*gw+gx;
       const pi=y*bw+x,j=pi*3;
       const cr=compRgb[j]/65535,cg=compRgb[j+1]/65535,cb=compRgb[j+2]/65535;
       const cy=.24*cr+.52*cg+.24*cb;
       const sy=starRgb?(.24*starRgb[j]+.52*starRgb[j+1]+.24*starRgb[j+2])/65535:0;
       field.allLum[gi]+=cy;
       field.allR[gi]+=cr;field.allG[gi]+=cg;field.allB[gi]+=cb;
       field.allCnt[gi]++;
       if(sy<.05){
         field.lum[gi]+=cy;
         field.rSum[gi]+=cr;field.gSum[gi]+=cg;field.bSum[gi]+=cb;
         field.cnt[gi]++;
       }
       if(selBuf){field.sel[gi]+=selBuf[pi]/255;field.selCnt[gi]++;}
     }
   }
 }
 function blur1D(src,dst,w,h,rad,horiz){
   if(rad<=0){dst.set(src);return;}
   const win=2*rad+1;
   if(horiz){
     for(let y=0;y<h;y++){
       const o=y*w;let s=0;
       for(let k=-rad;k<=rad;k++)s+=src[o+Math.max(0,Math.min(w-1,k))];
       for(let x=0;x<w;x++){
         dst[o+x]=s/win;
         s+=src[o+Math.min(w-1,x+rad+1)]-src[o+Math.max(0,x-rad)];
       }
     }
   }else{
     for(let x=0;x<w;x++){
       let s=0;
       for(let k=-rad;k<=rad;k++)s+=src[Math.max(0,Math.min(h-1,k))*w+x];
       for(let y=0;y<h;y++){
         dst[y*w+x]=s/win;
         s+=src[Math.min(h-1,y+rad+1)*w+x]-src[Math.max(0,y-rad)*w+x];
       }
     }
   }
 }
 function blurGrid(src,w,h,rad){
   const r=Math.max(0,Math.round(rad));
   const a=new Float32Array(src),b=new Float32Array(src.length);
   if(r<=0)return a;
   for(let p=0;p<3;p++){blur1D(a,b,w,h,r,true);blur1D(b,a,w,h,r,false);}
   return a;
 }
 function finalizeBgField(field){
   if(field.finalized)return field;
   const {gw,gh}=field,n=gw*gh;
   const previewRgb=new Uint8Array(n*3);
   for(let i=0;i<n;i++){
     const c=field.cnt[i],ac=field.allCnt[i];
     let r=0,g=0,b=0;
     if(c>0){
       field.lum[i]/=c;
       r=field.rSum[i]/c;g=field.gSum[i]/c;b=field.bSum[i]/c;
     }else if(ac>0){
       field.lum[i]=field.allLum[i]/ac;
       r=field.allR[i]/ac;g=field.allG[i]/ac;b=field.allB[i]/ac;
     }
     field.ha[i]=0;
     previewRgb[i*3]=Math.round(255*clip(r));
     previewRgb[i*3+1]=Math.round(255*clip(g));
     previewRgb[i*3+2]=Math.round(255*clip(b));
     if(field.sel&&field.selCnt[i]>0)field.sel[i]/=field.selCnt[i];
   }
   field.previewRgb=previewRgb;
   // Estimate smooth vertical horizon / airglow floor via per-row 10th percentile + vertical smoothing.
   const rowFloor=new Float32Array(gh);
   const rowBuf=new Float32Array(gw);
   for(let y=0;y<gh;y++){
     rowBuf.set(field.lum.subarray(y*gw,(y+1)*gw));
     rowBuf.sort();
     rowFloor[y]=rowBuf[Math.floor(.10*gw)];
   }
   const vRad=Math.max(1,Math.round(gh*.06));
   const smoothRow=new Float32Array(gh),tmpRow=new Float32Array(gh);
   blur1D(rowFloor,tmpRow,1,gh,vRad,false);
   blur1D(tmpRow,smoothRow,1,gh,vRad,false);
   let sMin=1;
   for(let y=0;y<gh;y++)if(smoothRow[y]<sMin)sMin=smoothRow[y];
   for(let y=0;y<gh;y++){
     const excess=Math.max(0,smoothRow[y]-sMin);
     field.grad.fill(excess,y*gw,(y+1)*gw);
   }
   field.finalized=true;
   return field;
 }
 function sampleGrid(grid,gw,gh,w,h,x,y){
   const gx=Math.max(0,Math.min(gw-1,(x+.5)*gw/w-.5));
   const gy=Math.max(0,Math.min(gh-1,(y+.5)*gh/h-.5));
   const x0=Math.floor(gx),y0=Math.floor(gy),x1=Math.min(gw-1,x0+1),y1=Math.min(gh-1,y0+1);
   const fx=gx-x0,fy=gy-y0;
   const a=grid[y0*gw+x0]*(1-fx)+grid[y0*gw+x1]*fx;
   const b=grid[y1*gw+x0]*(1-fx)+grid[y1*gw+x1]*fx;
   return a*(1-fy)+b*fy;
 }
 function attachBgField(stars,field){
   if(!field||!field.finalized)return stars;
   const {gw,gh,w,h,grad,sel}=field;
   for(const s of stars){
     s.bgGrad=sampleGrid(grad,gw,gh,w,h,s.x,s.y);
     if(sel)s.sel=sampleGrid(sel,gw,gh,w,h,s.x,s.y);
   }
   return stars;
 }

 function levelsWeight(bg,opt={}){
   const black=opt.bgBlack===undefined?.06:clip(opt.bgBlack);
   const white=Math.max(black+.05,opt.bgWhite===undefined?.50:clip(opt.bgWhite));
   const gamma=Math.max(.25,Math.min(4,opt.bgGamma===undefined?1.22:opt.bgGamma));
   const u=clip((bg-black)/(white-black));
   return u<=0?0:Math.pow(u,1/gamma);
 }
 function buildMaskGrid(field,opt={}){
   const {gw,gh,lum,ha,grad,sel}=field;
   const n=gw*gh;
   const gs=opt.gradSub===undefined?0:clip(opt.gradSub);
   const raw=new Float32Array(n);
   for(let i=0;i<n;i++){
     const bg=Math.max(0,lum[i]-gs*grad[i]);
     let m=levelsWeight(bg,opt)*(1-ha[i]);
     if(sel)m*=sel[i];
     raw[i]=m;
   }
   const rad=opt.smoothness===undefined?4:Math.max(0,Math.min(24,Math.round(opt.smoothness)));
   return rad>0?blurGrid(raw,gw,gh,rad):raw;
 }
 function renderMaskTile(maskGrid,field,box,bitDepth=16,invertStrength=0){
   const {gw,gh,w,h}=field;
   const out=bitDepth===16?new Uint16Array(box.w*box.h):new Uint8Array(box.w*box.h);
   const scale=bitDepth===16?65535:255;
   const inv=clip(invertStrength);
   for(let y=0;y<box.h;y++){
     const gy=Math.max(0,Math.min(gh-1,(box.y+y+.5)*gh/h-.5));
     const y0=Math.floor(gy),y1=Math.min(gh-1,y0+1),fy=gy-y0,o0=y0*gw,o1=y1*gw,row=y*box.w;
     for(let x=0;x<box.w;x++){
       const gx=Math.max(0,Math.min(gw-1,(box.x+x+.5)*gw/w-.5));
       const x0=Math.floor(gx),x1=Math.min(gw-1,x0+1),fx=gx-x0;
       const a=maskGrid[o0+x0]*(1-fx)+maskGrid[o0+x1]*fx;
       const b=maskGrid[o1+x0]*(1-fx)+maskGrid[o1+x1]*fx;
       const m=clip(a*(1-fy)+b*fy);
       const val=inv>0?clip(1-inv*m):m;
       out[row+x]=Math.round(scale*val);
     }
   }
   return out;
 }

 // Photoshop Difference, per RGB channel. Keep the full 16-bit range.
 function differenceTile(a,b){
   if(a.length!==b.length)throw Error("有星图与去星图像素尺寸不符");
   const out=new Uint16Array(a.length);
   for(let i=0;i<a.length;i++)out[i]=Math.abs(a[i]-b[i]);
   return out;
 }

 function resolvePreset(name,starsOrField){
   const base=Object.assign({},PRESETS[name]||PRESETS.auto);
   if(name==='off')return base;
   let vals=[],allVals=[];
   if(Array.isArray(starsOrField)){
     const hasSel=starsOrField.some(s=>s.sel!==undefined&&s.sel<.99);
     for(const s of starsOrField){
       if((s.ha||0)>=.65)continue;
       const v=Math.max(0,(s.bg||0)-base.gradSub*(s.bgGrad||0));
       allVals.push(v);
       if(!hasSel||(s.sel===undefined?1:s.sel)>=.5)vals.push(v);
     }
   }else if(starsOrField&&starsOrField.lum){
     const {lum,ha,grad,sel}=starsOrField;
     for(let i=0;i<lum.length;i++){
       if(ha[i]>=.65)continue;
       const v=Math.max(0,lum[i]-base.gradSub*grad[i]);
       allVals.push(v);
       if(!sel||sel[i]>=.5)vals.push(v);
     }
   }
   if(vals.length<16&&allVals.length>vals.length)vals=allVals;
   if(!vals.length)return Object.assign({},PRESETS.off);
   vals.sort((a,b)=>a-b);
   const q=p=>vals[Math.min(vals.length-1,Math.floor(p*vals.length))];
   const bg25=q(.25),bg35=q(.35),bg92=q(.92),bg96=q(.96);
   if(bg96<.055){
     if(name==='auto')return Object.assign({},base,{bgBoost:0});
     return base;
   }
   // Support both stretched dark-sky frames (~5% floor) and flat pre-stretch TIFFs (~30-40% sky floor).
   if(name==='auto'){
     base.bgBlack=clip(Math.min(.55,Math.max(.03,bg25+.025)));
     base.bgWhite=clip(Math.min(.88,Math.max(base.bgBlack+.14,bg96)));
     return base;
   }
   if(name==='summer'){
     base.bgBlack=clip(Math.min(.58,Math.max(.06,bg35+.03)));
     base.bgWhite=clip(Math.min(.88,Math.max(base.bgBlack+.14,Math.max(.46,bg96))));
     return base;
   }
   if(name==='winter'){
     base.bgBlack=clip(Math.min(.45,Math.max(.025,bg25+.015)));
     base.bgWhite=clip(Math.min(.75,Math.max(base.bgBlack+.12,Math.min(.62,bg92))));
     return base;
   }
   return base;
 }
 function suggestPreset(starsOrField){
   const auto=resolvePreset('auto',starsOrField);
   return auto.bgBoost>0?'auto':'off';
 }

 function starComp(s,opt={}){
   const boost=opt.bgBoost===undefined?0:Math.max(0,Math.min(2,opt.bgBoost));
   const sel=s.sel===undefined?1:clip(s.sel);
   const nonHa=1-clip(s.ha||0);
   const bgRaw=s.bg||0;
   const gs=opt.gradSub===undefined?0:clip(opt.gradSub);
   const bg=Math.max(0,bgRaw-gs*(s.bgGrad||0));
   if(nonHa<=.02)return {bg,lvl:0,eff:0,pEff:s.p,scoreEff:0,screenGain:1,rangeScale:1,haKeep:0};
   if(boost<=0||bg<=0||sel<=0)return {bg,lvl:0,eff:0,pEff:s.p,scoreEff:s.score*nonHa,screenGain:1,rangeScale:1,haKeep:nonHa};
   const lvl=levelsWeight(bg,opt);
   const dg=opt.densityGate===undefined?0:clip(opt.densityGate);
   const gate=(1-dg)+dg*smooth(.003,.035,s.crowd||0);
   const eff=lvl*gate*sel*nonHa;
   // Physically bounded Unscreen peak recovery: scale smoothly up to 1.0x of (1 - B)
   // and gate by real peak prominence so dim/diffuse Milky Way star-cloud knots don't turn into white fog blobs.
   const bgCap=Math.min(.58,bgRaw);
   const prom=smooth(.18,.46,s.p);
   const boostNorm=boost<=1?boost:1+.55*(boost-1);
   const pDenom=1-Math.min(.56,boostNorm*eff*bgCap*(.35+.65*prom));
   const pEff=Math.min(1,s.p/pDenom);
   const scoreEff=s.score*Math.pow(pEff/Math.max(.001,s.p),.85)*(1+.14*boostNorm*eff*bgCap*prom)*nonHa;
   const hiP=opt.hiProtect===undefined?.74:clip(opt.hiProtect);
   const hiRoll=hiP<.99?(1-.48*smooth(hiP,Math.min(.99,hiP+.22),bgRaw)):1;
   const sDenom=1-Math.min(.58,.72*boostNorm*eff*bgCap*hiRoll*(.45+.55*prom));
   const screenGain=Math.min(1.85,Math.pow(sDenom,-.85));
   const trim=opt.tailTrim===undefined?0:opt.tailTrim;
   const rangeScale=Math.max(.75,Math.min(1.15,1-trim*eff));
   return {bg,lvl,eff,pEff,scoreEff,screenGain,rangeScale,haKeep:nonHa};
 }

 // Aperture photometry in encoded RGB. These are relative, not calibrated magnitudes.
 function measure(Y,w,h,x,y,r,floor){
   let flux=0,xx=0,yy=0,xy=0,ring=[];
   const R=Math.ceil(2.8*r);
   for(let j=Math.max(0,Math.floor(y)-R);j<=Math.min(h-1,Math.ceil(y)+R);j++)
    for(let i=Math.max(0,Math.floor(x)-R);i<=Math.min(w-1,Math.ceil(x)+R);i++){
     const a=i-x,b=j-y,d=(a*a+b*b)/(r*r),v=Y[j*w+i];
     if(d>=4&&d<=7.84)ring.push(v);
     if(d>2.25)continue;
     let z=Math.max(0,v-floor);flux+=z;xx+=z*a*a;yy+=z*b*b;xy+=z*a*b;
    }
   ring.sort((a,b)=>a-b);
   const q=t=>ring[Math.floor(ring.length*t)]||0;
   const noise=Math.max(.002,(q(.75)-q(.25))/1.349);
   const ratio=Math.min(1,Math.hypot(xx-yy,2*xy)/Math.max(.00001,xx+yy));
   return {flux,ecc:Math.sqrt(2*ratio/(1+ratio)),noise}
 }
 function protectRGB(rgb,keep){
   if(!keep)return rgb;
   const out=rgb.slice();
   for(let j=0;j<rgb.length;j+=3){
     const hi=Math.max(rgb[j],rgb[j+1],rgb[j+2])/65535;
     if(hi<=.55)continue;
     const k=1-keep*(hi-.55-.12*(1-Math.exp(-((hi-.55)/.12))))/hi;
     for(let c=j;c<j+3;c++)out[c]=Math.round(rgb[c]*k);
   }
   return out;
 }
 // Only shape the new copies. One RGB multiplier per pixel, relative to an
 // isotropic circular (L2) local peak so round stars stay round at all angles.
 const corePad=10;
 const coreDx=[],coreDy=[],coreWt=[];
 for(let dy=-corePad;dy<=corePad;dy++)for(let dx=-corePad;dx<=corePad;dx++){
   const d=Math.hypot(dx,dy);
   if(d<=corePad){
     const wt=1-smooth(3.5,corePad+.5,d);
     if(wt>0){coreDx.push(dx);coreDy.push(dy);coreWt.push(wt)}
   }
 }
 const kLen=coreDx.length,kDx=Int8Array.from(coreDx),kDy=Int8Array.from(coreDy),kWt=Float32Array.from(coreWt);
 function boostPixels(rgb,keep,core,w){
   if(!(core>0))return protectRGB(rgb,keep);
   const baseAmt=clip(core),extra=clip(core-1),h=rgb.length/(3*w);
   if(!(w>0&&Number.isInteger(h)))throw Error('强化区域尺寸不符');
   const n=w*h,hiBuf=new Uint16Array(n),out=new Uint16Array(rgb.length);
   for(let p=0,j=0;p<n;p++,j+=3){
     const a=rgb[j],b=rgb[j+1],c=rgb[j+2];
     hiBuf[p]=a>b?(a>c?a:c):(b>c?b:c);
   }
   const lowK=1-.74*baseAmt;
   const kOff=new Int32Array(kLen);
   for(let m=0;m<kLen;m++)kOff[m]=kDy[m]*w+kDx[m];
   for(let y=0;y<h;y++){
     const innerY=y>=corePad&&y<h-corePad;
     for(let x=0;x<w;x++){
       const p=y*w+x,hi=hiBuf[p];
       if(!hi)continue;
       const j=3*p,v=hi/65535;
       // Low-signal pixels (v <= 0.10) stay suppressed even at core > 100%, skipping 99%+ of star-layer pixels in O(1).
       if(v<=.1){
         for(let c=j;c<j+3;c++)out[c]=Math.round(rgb[c]*lowK);
         continue;
       }
       let peak=hi;
       if(innerY&&x>=corePad&&x<w-corePad){
         for(let m=0;m<kLen;m++){
           const val=hiBuf[p+kOff[m]]*kWt[m];
           if(val>peak)peak=val;
         }
       }else{
         for(let m=0;m<kLen;m++){
           const nx=x+kDx[m],ny=y+kDy[m];
           if(nx<0||nx>=w||ny<0||ny>=h)continue;
           const val=hiBuf[ny*w+nx]*kWt[m];
           if(val>peak)peak=val;
         }
       }
       const focus=smooth(.54,.98,hi/peak)*smooth(.1,.32,v);
       let k=1+baseAmt*(.95*(1-v)*focus-.74*(1-focus));
       if(extra>0){
         // Above 100%, smoothly lift core + inner colored shoulder asymptotically toward 1.0 while preserving exact RGB hue.
         const v1=clip(v*k);
         const zone=smooth(.32,.88,hi/peak)*smooth(.1,.28,v);
         const v2=v1+(1-v1)*(1-Math.exp(-2.2*extra*zone));
         k=v2/v;
       }
       for(let c=j;c<j+3;c++)out[c]=Math.min(65535,Math.round(rgb[c]*k));
     }
   }
   return protectRGB(out,keep);
 }
 function scan(rgb,w,h,left,top,box,bgRgb=null,selBuf=null,bgField=null){
  if(rgb.length!==w*h*3)throw Error("星层像素长度不符");
  if(bgRgb&&bgRgb.length!==w*h*3)throw Error("背景像素长度不符");
  if(selBuf&&selBuf.length!==w*h)throw Error("选区像素长度不符");
  let Y=new Float32Array(w*h),S=new Float32Array(w*h),V=new Float32Array(w*h);
  let BY=bgRgb?new Float32Array(w*h):null;
  for(let i=0,j=0;i<Y.length;i++,j+=3){
    Y[i]=(.24*rgb[j]+.52*rgb[j+1]+.24*rgb[j+2])/65535;
    if(BY)BY[i]=(.24*bgRgb[j]+.52*bgRgb[j+1]+.24*bgRgb[j+2])/65535;
  }
  for(let y=0;y<h;y++){
   let o=y*w,k=0;
   for(let x=0;x<w;x++){k+=Y[o+x];if(x>=5)k-=Y[o+x-5];if(x>=4)V[o+x-2]=k/5}
  }
  for(let x=2;x<w-2;x++){
   let k=0;for(let i=x;i<w*h;i+=w){k+=V[i];if(i>=5*w)k-=V[i-5*w];if(i>=4*w)S[i-2*w]=k/5}
  }
  let stars=[];
  function samples(x,y,r,channel=-1){
    const z=[];
    for(const a of angles){
      let u=Math.round(x+r*a[0]),v=Math.round(y+r*a[1]);
      if(u<0||u>=w||v<0||v>=h)continue;
      let i=u+w*v;z.push(channel<0?Y[i]:rgb[i*3+channel]/65535)
    }
    z.sort((a,b)=>a-b);return z;
  }
  function qAt(z,q){return z.length>=10?z[Math.floor(q*z.length)]:0}
  function med(x,y,r,c=-1,q=.5){return qAt(samples(x,y,r,c),q)}
  const hasField=!BY&&bgField&&bgField.finalized;
  function sampleBg(x,y,rRef,floor){
    if(hasField){
      const gx=left+x,gy=top+y;
      return {
        bg:sampleGrid(bgField.lum,bgField.gw,bgField.gh,bgField.w,bgField.h,gx,gy),
        ha:sampleGrid(bgField.ha,bgField.gw,bgField.gh,bgField.w,bgField.h,gx,gy)
      };
    }
    if(!BY)return {bg:0,ha:0};
    const cleanY=[],allY=[],cleanR=[],cleanG=[],cleanB=[],allR=[],allG=[],allB=[];
    const r1=Math.max(12,Math.min(48,2.8*rRef)),r2=Math.max(20,Math.min(64,4*rRef));
    for(const rad of [r1,r2]){
      for(const a of angles){
        let u=Math.round(x+rad*a[0]),v=Math.round(y+rad*a[1]);
        if(u<0||u>=w||v<0||v>=h)continue;
        let idx=u+w*v,j=idx*3,bv=BY[idx];
        let br=bgRgb[j]/65535,bg=bgRgb[j+1]/65535,bb=bgRgb[j+2]/65535;
        allY.push(bv);allR.push(br);allG.push(bg);allB.push(bb);
        if(Y[idx]<floor+.04){cleanY.push(bv);cleanR.push(br);cleanG.push(bg);cleanB.push(bb);}
      }
    }
    const useClean=cleanY.length>=10;
    const ay=useClean?cleanY:allY,ar=useClean?cleanR:allR,ag=useClean?cleanG:allG,ab=useClean?cleanB:allB;
    if(ay.length<8)return {bg:0,ha:0};
    ay.sort((a,b)=>a-b);ar.sort((a,b)=>a-b);ag.sort((a,b)=>a-b);ab.sort((a,b)=>a-b);
    const q=useClean?.35:.20,k=Math.floor(q*ay.length);
    return {bg:ay[k],ha:0};
  }
  function sampleCrowd(x,y,rRef,floor){
    let sum=0,cnt=0;
    const r1=Math.max(14,Math.min(44,2.5*rRef)),r2=Math.max(24,Math.min(62,3.8*rRef));
    for(const rad of [r1,r2]){
      for(const a of angles){
        let u=Math.round(x+rad*a[0]),v=Math.round(y+rad*a[1]);
        if(u<0||u>=w||v<0||v>=h)continue;
        let ex=Y[u+w*v]-floor;
        if(ex>.025)sum+=Math.min(1,ex);
        cnt++;
      }
    }
    return cnt?sum/cnt:0;
  }
  function fit(X,T,peak){
    let x=X,y=T,refX=X,refY=T;
    let floor=med(x,y,28,-1,.18);
    let pre=(BY||hasField)?sampleBg(x,y,6,floor):{bg:0,ha:0};
    let minDiff=pre.bg>.15?.055:.09;
    if(peak-floor<minDiff)return;
    // Locate true unblurred peak within +-2px on Y, then compute a bounded 4-connected core centroid
    // so nearby companion stars, coma tails, and asymmetric outer wings NEVER yank the star center off-axis!
    const si=T*w+X;
    const radMax=64,side=2*radMax+1,xMin=Math.max(0,X-radMax),xMax=Math.min(w-1,X+radMax),yMin=Math.max(0,T-radMax),yMax=Math.min(h-1,T+radMax);
    let sx=X,sy=T,rawPeak=Y[si];
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const ny=T+dy,nx=X+dx;
      if(nx>=xMin&&nx<=xMax&&ny>=yMin&&ny<=yMax&&Y[ny*w+nx]>rawPeak){rawPeak=Y[ny*w+nx];sx=nx;sy=ny;}
    }
    const isFlat=peak>=.45&&Math.max(S[si-2],S[si-2*w],S[si-2*w-2],S[si+2],S[si+2*w])>=peak-.025;
    const coreThr=floor+(isFlat?.86:.46)*(rawPeak-floor);
    const baseW=floor+(isFlat?.55:.34)*(rawPeak-floor);
    let centered=false;
    if(rawPeak-floor>=minDiff&&rawPeak>=coreThr){
      const vis=new Uint8Array(side*side);
      const qdx=new Int8Array(4600),qdy=new Int8Array(4600);
      let qh=0,qt=0,sumX=0,sumY=0,sumW=0,overflow=false;
      vis[(sy-T+radMax)*side+(sx-X+radMax)]=1;qdx[qt]=sx-X;qdy[qt++]=sy-T;
      while(qh<qt&&!overflow){
        const cx=X+qdx[qh],cy=T+qdy[qh++];
        const ww=Math.max(1e-4,Y[cy*w+cx]-baseW);
        sumX+=cx*ww;sumY+=cy*ww;sumW+=ww;
        for(let d=0;d<4;d++){
          const nx=cx+(d===0?1:d===1?-1:0),ny=cy+(d===2?1:d===3?-1:0);
          if(nx<xMin||nx>xMax||ny<yMin||ny>yMax)continue;
          const dx=nx-X,dy=ny-T,vi=(dy+radMax)*side+(dx+radMax);
          if(vis[vi]||Y[ny*w+nx]<coreThr)continue;
          if(qt>=4500){overflow=true;break;}
          vis[vi]=1;qdx[qt]=dx;qdy[qt++]=dy;
        }
      }
      if(overflow)return;
      if(qt>=4&&sumW>0){
        x=refX=sumX/sumW;y=refY=sumY/sumW;
        // Second-pass Gaussian-tapered polish strictly over the SAME connected core island (0% companion pull).
        const sig2=Math.max(4,1.35*qt/Math.PI);
        let u=0,v=0,sw=0;
        for(let idx=0;idx<qt;idx++){
          const cx=X+qdx[idx],cy=T+qdy[idx];
          const d2=(cx-x)*(cx-x)+(cy-y)*(cy-y);
          const ww=Math.max(1e-4,Y[cy*w+cx]-baseW)*Math.exp(-.5*d2/sig2);
          u+=cx*ww;v+=cy*ww;sw+=ww;
        }
        if(sw>0){x=u/sw;y=v/sw;centered=true;}
      }
    }
    if(!centered){
      // Tight 4px fallback for ultra-compact sub-2px stars
      const low=floor+.40*(rawPeak-floor);
      for(let iter=0;iter<2;iter++){
        let u=0,v=0,s=0;const a=Math.round(x),b=Math.round(y);
        for(let j=Math.max(0,b-4);j<=Math.min(h-1,b+4);j++)for(let i=Math.max(0,a-4);i<=Math.min(w-1,a+4);i++){
          const d2=(i-x)**2+(j-y)**2;if(d2>16)continue;
          const ww=Y[j*w+i]-low;if(ww<=0)continue;
          const g=ww*Math.exp(-.18*d2);u+=i*g;v+=j*g;s+=g;
        }
        if(!s)return;
        x=u/s;y=v/s;
      }
    }
    if(Math.hypot(x-refX,y-refY)>18||Math.min(x,y,w-1-x,h-1-y)<3)return;
    floor=med(x,y,42,-1,.18);
    let center=med(x,y,1),p=center-floor;
    let est=(BY||hasField)?sampleBg(x,y,6,floor):{bg:0,ha:0};
    let minP=.145*Math.max(.45,1-.85*est.bg);
    if(p<minP||p<.65*(peak-floor))return;
    const half=floor+.5*p;
    let last=center,r=0;
    for(let i=2;i<=38;i++){
     let m=med(x,y,i);
     if(m<=half){r=i-1+clip((last-half)/Math.max(.0001,last-m));break}
     last=m;
    }
    if(r<1.65||r>36)return;
    let inner=samples(x,y,.71*r),outer=samples(x,y,1.65*r);
    if(inner.length<17||outer.length<15||inner[Math.floor(inner.length*.2)]<floor+.32*p||outer[Math.floor(.56*outer.length)]>floor+.54*p)return;
    // Reject off-center giant wing/shoulder ghosts (r>=6) whose fitted disk hits a >=45-deg wedge brighter than their core peak.
    if(r>=6){
      const corePeak=Math.max(center,Y[Math.round(y)*w+Math.round(x)]);
      if(qAt(inner,.88)>corePeak+.06*p||qAt(outer,.88)>corePeak+.08*p)return;
    }
    const bgInfo=(BY||hasField)?sampleBg(x,y,r,floor):{bg:0,ha:0};
    const bg=bgInfo.bg,ha=bgInfo.ha;
    const crowd=sampleCrowd(x,y,r,floor);
    const {flux,ecc,noise}=measure(Y,w,h,x,y,r,floor),snr=p/noise,fwhm=2*r; const score=r*Math.pow(p,.85)*(.8+.2*Math.min(1.3,Math.sqrt(flux/(3.4*r*r*p))))*(1-.32*smooth(.7,.98,ecc));
    const pMax=Math.min(1,p/Math.max(.28,1-Math.min(.72,2*bg)));
    const scoreMax=r*Math.pow(pMax,.85)*(1+.33*Math.min(.75,bg));
    if(scoreMax<1.25)return;
    // Azimuthally symmetric halo test resists clumpy Milky Way neighbors.
    const rFar=Math.min(72,Math.max(28,4*r));
    const far=med(x,y,rFar,-1,.18);
    const s1=samples(x,y,Math.min(60,2*r)),s2=samples(x,y,Math.min(68,2.7*r));
    const e1Low=Math.max(0,qAt(s1,.22)-far),e1Hi=Math.max(0,qAt(s1,.72)-far);
    const e2Low=Math.max(0,qAt(s2,.22)-far),e2Hi=Math.max(0,qAt(s2,.72)-far);
    const sym1=e1Hi>1e-4?clip(e1Low/(.65*e1Hi+1e-4)):1;
    const sym2=e2Hi>1e-4?clip(e2Low/(.65*e2Hi+1e-4)):1;
    const ext=Math.max(0,(.6*e1Low*sym1+.4*e2Low*sym2)/Math.max(p,.12));
    // Robust per-channel color sampling with clipped-core tolerance.
    let rgbSum=[0,0,0],weight=0,maxHi=0;
    for(const m of [.75,.90,1.05,1.22,1.42,1.68,1.98]){
      const z=[0,1,2].map(c=>Math.max(0,med(x,y,m*r,c,.40)-med(x,y,rFar,c,.18)));
      let hi=Math.max(...z);
      if(hi>maxHi)maxHi=hi;
      if(hi<.02||hi>.98)continue;
      const k=smooth(.025,.20,hi)*(1-smooth(.74,.98,hi));
      for(let c=0;c<3;c++)rgbSum[c]+=k*z[c]/hi;weight+=k;
    }
    // Pure sampled star chromaticity without forced white floor (tint=100% adds zero white).
    let color=weight>.05?rgbSum.map(val=>val/weight):[1,1,1];
    const mx=Math.max(...color,1e-6);color=color.map(c=>clip(c/mx));
    const chroma=1-Math.min(...color);
    const reliability=weight>.05?.62+.38*smooth(.025,.32,chroma):(p>.65||maxHi>.94?.68:.38);
    const sel=selBuf?selBuf[Math.round(y)*w+Math.round(x)]/255:1;
    const wingSamples=[med(x,y,r*1.5,-1,.35),qAt(s1,.35),qAt(s2,.35)].map(v=>clip((v-far)/Math.max(p,.12)));
    const farC=[med(x,y,rFar,0,.18),med(x,y,rFar,1,.18),med(x,y,rFar,2,.18)];
    const repair=measureStarShoulder(rgb,w,h,x,y,r,farC,color);
    stars.push({x:left+x,y:top+y,r,p,score,flux,ecc,snr,fwhm,floor,ext,wingSamples,color,reliability,bg,ha,bgGrad:0,crowd,sel,repair})
  }
  const y0=Math.max(5,box.y-top),y1=Math.min(h-5,box.y+box.h-top);
  const x0=Math.max(5,box.x-left),x1=Math.min(w-5,box.x+box.w-left);
  for(let y=y0;y<y1;y++) lo:for(let x=x0;x<x1;x++){
   const i=y*w+x,q=S[i];
   const bgPx=BY?(BY[i]-Y[i]):(hasField?sampleGrid(bgField.lum,bgField.gw,bgField.gh,bgField.w,bgField.h,left+x,top+y):0);
   const qMin=bgPx>.10?.068:.119;
   if(q<qMin||q<S[i-1]||q<=S[i+1]||q<S[i-w]||q<=S[i+w])continue;
   for(let b=-4;b<=4;b++)for(let a=-4;a<=4;a++){
     let k=i+b*w+a;
     if(S[k]>q||S[k]===q&&k>i)continue lo;
   }
   fit(x,y,q);
  }
  return stars;
 }
 // Follow mode already has a spatial selection. Ease the second score gate
 // towards the boost detection floor; never replace the user's mask opacity.
 function followThreshold(opt){
   const t=opt.threshold===undefined?4:opt.threshold;
   const u=opt.followMask?clip(opt.transition||0):0;
   return t-Math.max(0,t-1.5)*(1-Math.pow(1-u,1.4));
 }
 function choose(stars,optOrThreshold=4){
   const opt=typeof optOrThreshold==='number'?{threshold:optOrThreshold}:(optOrThreshold||{});
   const threshold=followThreshold(opt);
   const transition=opt.followMask?clip(opt.transition||0):0;
   const scored=[];
   for(const s of stars){
     const c=starComp(s,opt);
     if(c.haKeep<.15)continue;
     if(c.scoreEff>threshold){
       // Smooth shoulder for middle scores. Do not drive saturated primaries
       // harder or spread close faint neighbors into the background.
       const middle=transition*smooth(1.5,3.3,c.scoreEff)*(1-smooth(4.2,8.5,c.scoreEff));
       scored.push(Object.assign({},s,{
         pEff:c.pEff,scoreEff:c.scoreEff,bgEff:c.bg,bgWeight:c.eff,bgLvl:c.lvl,
         screenGain:c.screenGain,rangeScale:c.rangeScale*(1+.32*middle),haKeep:c.haKeep,
         haloGain:1+1.15*middle,
         select:smooth(threshold,threshold*1.8,c.scoreEff)
       }));
     }
   }
   scored.sort((a,b)=>b.scoreEff-a.scoreEff||b.pEff-a.pEff||a.y-b.y||a.x-b.x);
   const out=[],grid=new Map();
   for(let s of scored){
     let i=Math.floor(s.x/80),j=Math.floor(s.y/80),min=1e6;
     for(let v=j-1;v<=j+1;v++)for(let u=i-1;u<=i+1;u++){
       for(let k of grid.get(u+','+v)||[]){
        let ratio=Math.hypot(s.x-k.x,s.y-k.y)/(s.r+k.r);
        if(ratio<min)min=ratio;
       }
     }
     if(min<.91)continue;
     const key=i+','+j;
     if(!grid.has(key))grid.set(key,[]);
     grid.get(key).push(s);out.push(s);
   }
   return out;
 }
 function shape(x,model){
   if(model==='gaussian')return Math.exp(-.5*(x/1.52)**2);
   if(model==='multi')return .69*Math.exp(-.5*(x/1.02)**2)+.25*Math.exp(-.5*(x/1.98)**2)+.06*Math.exp(-.5*(x/3.32)**2);
   return Math.pow(1+(x/2.50)**2,-2.55);
 }
 function raw(t,range,model,innerHi=.98,innerLo=.45){
    return smooth(innerLo,innerHi,t)*shape(t/range,model)*haloTaper(t/(HALO_CUT*range));
 }
 function norm(range,model){
   if(model==='moffat')return 1;
   let a=0,b=0;
   const steps=Math.round(HALO_CUT*100);
   for(let i=1;i<=steps;i++){
     let r=i*.01*range;a+=r*raw(r,range,'moffat');b+=r*raw(r,range,model)
   }return a/Math.max(b,.001)
 }
 // Effective Moffat profile in the current star layer, not a linear camera PSF.
 // t = radius / HWHM. Every candidate has the same half-maximum at t = 1.
 function wing(t,beta){return Math.pow(1+Math.expm1(Math.LN2/beta)*t*t,-beta)}
 function fitWing(s){
   if(!s.wingSamples)return 8;
   let best=Infinity,beta=8;
   for(const b of [1.12,1.25,1.45,1.7,2,2.4,3,4,5.5,8,12,24]){
     let err=0;
     for(let i=0;i<3;i++){
       const diff=wing([1.5,2,2.7][i],b)-s.wingSamples[i];
       err+=diff*diff*[.6,1,1.5][i];
     }
     if(err<best){best=err;beta=b}
   }
   return beta
 }
 // ---------- Automatic Star Transition & Color Discontinuity Evaluator ----------
 // Measures visible shoulder chromaticity vs curve-crushed outer rim & relative-Moffat shoulder cliff on starRgb.
 function measureStarShoulder(rgb,w,h,cx,cy,r,farC,engColor){
   const bands=[[.65,.85],[.85,1.05],[1.05,1.25],[1.25,1.50],[1.50,1.80],[1.80,2.20],[2.20,2.75]];
   const ys=[];
   let sumIn=[0,0,0],wIn=0,sumOut=[0,0,0],wOut=0;
   const small=r<5.5;
   for(const [m0,m1] of bands){
     const mMid=.5*(m0+m1);
     const rs=[],gs=[],bs=[];
     if(small){
       const rad=mMid*r;
       for(const a of angles16){
         const fx=cx+rad*a[0],fy=cy+rad*a[1];
         const x0=Math.floor(fx),y0=Math.floor(fy);
         if(x0<0||y0<0||x0+1>=w||y0+1>=h)continue;
         const tx=fx-x0,ty=fy-y0;
         const j00=(y0*w+x0)*3,j10=j00+3,j01=j00+w*3,j11=j01+3;
         const w00=(1-tx)*(1-ty),w10=tx*(1-ty),w01=(1-tx)*ty,w11=tx*ty;
         rs.push(Math.max(0,(w00*rgb[j00]+w10*rgb[j10]+w01*rgb[j01]+w11*rgb[j11])/65535-farC[0]));
         gs.push(Math.max(0,(w00*rgb[j00+1]+w10*rgb[j10+1]+w01*rgb[j01+1]+w11*rgb[j11+1])/65535-farC[1]));
         bs.push(Math.max(0,(w00*rgb[j00+2]+w10*rgb[j10+2]+w01*rgb[j01+2]+w11*rgb[j11+2])/65535-farC[2]));
       }
     }else{
       const r0=m0*r,r1=Math.max(r0+1.5,m1*r),r02=r0*r0,r12=r1*r1;
       const x0=Math.max(0,Math.floor(cx-r1)),x1=Math.min(w-1,Math.ceil(cx+r1));
       const y0=Math.max(0,Math.floor(cy-r1)),y1=Math.min(h-1,Math.ceil(cy+r1));
       const stride=r1>30?3:(r1>16?2:1);
       for(let y=y0;y<=y1;y+=stride){
         const dy2=(y-cy)*(y-cy);
         for(let x=x0;x<=x1;x+=stride){
           const d2=(x-cx)*(x-cx)+dy2;
           if(d2<r02||d2>=r12)continue;
           const j=(y*w+x)*3;
           rs.push(Math.max(0,rgb[j]/65535-farC[0]));
           gs.push(Math.max(0,rgb[j+1]/65535-farC[1]));
           bs.push(Math.max(0,rgb[j+2]/65535-farC[2]));
         }
       }
     }
     const mr=medQ(rs,.5),mg=medQ(gs,.5),mb=medQ(bs,.5);
     const my=lumRGB(mr,mg,mb),hi=Math.max(mr,mg,mb),mn=Math.min(mr,mg,mb);
     ys.push(my);
     // Visible colored rim right outside white core: dominant channel may approach 1.0 as long as min channel is unclipped.
     if(hi>=.30&&mn<.88&&mMid<=1.45){
       const k=smooth(.25,.65,hi)*(1-smooth(.62,.88,mn));
       if(k>0){sumIn[0]+=k*mr/hi;sumIn[1]+=k*mg/hi;sumIn[2]+=k*mb/hi;wIn+=k;}
     }
     // Curve-crushed outer fringe.
     if(hi>=.04&&hi<=.65&&mMid>=1.30){
       const k=smooth(.03,.15,hi)*(1-smooth(.45,.70,hi));
       if(k>0){sumOut[0]+=k*mr/hi;sumOut[1]+=k*mg/hi;sumOut[2]+=k*mb/hi;wOut+=k;}
     }
   }
   let rimColor=wIn>.05?sumIn.map(v=>v/wIn):engColor.slice();
   const rimMx=Math.max(...rimColor,1e-6);
   rimColor=rimColor.map(v=>clip(v/rimMx));
   let outColor=wOut>.05?sumOut.map(v=>v/wOut):engColor.slice();
   const outMx=Math.max(...outColor,1e-6);
   outColor=outColor.map(v=>clip(v/outMx));
   const hsvRim=rgbHueSat(rimColor[0],rimColor[1],rimColor[2]);
   const hsvEng=rgbHueSat(engColor[0],engColor[1],engColor[2]);
   const hsvOut=rgbHueSat(outColor[0],outColor[1],outColor[2]);
   const dHueRimEng=hueDelta(hsvRim.h,hsvEng.h);
   const dLumColor=Math.max(0,lumRGB(rimColor[0],rimColor[1],rimColor[2])-lumRGB(engColor[0],engColor[1],engColor[2]));
   const satRunaway=Math.max(0,hsvOut.s-hsvRim.s);
   const colorRiskRaw=clip(smooth(.06,.22,dLumColor)*.65+smooth(6,20,dHueRimEng)*.35+smooth(.10,.35,satRunaway)*.35);
   // Relative-Moffat cliff metric: natural unshrunk stars have rel165>=0.28 & rel200>=0.14 (-> cliffRaw≈0),
   // while curve-shrunk + boosted cliff stars drop to rel165<=0.12 & rel200<=0.03 (-> cliffRaw≈1).
   // Use max(ys[0], ys[1]) so ultra-steep small stars whose 0.95r ring already plunged still report true cliffRaw.
   const y075=ys[0]||0,y095=ys[1]||0,y165=ys[4]||0,y200=ys[5]||0;
   const yRef=Math.max(y075,y095);
   const rel165=yRef>.05?y165/yRef:1,rel200=yRef>.05?y200/yRef:1;
   const steep165=1-smooth(.10,.27,rel165),steep200=1-smooth(.025,.135,rel200);
   const cliffRaw=clip((.55*steep165+.45*steep200)*smooth(.12,.35,yRef));
   return {rimColor,cliffRaw,colorRiskRaw,dHueRimEng,dLumColor,satRunaway};
 }
 function evalBgBounds(star,docW,docH){
   const R=Math.min(188,Math.max(82,Math.ceil(6.4*star.r)));
   const x=Math.max(0,Math.floor(star.x-R)),y=Math.max(0,Math.floor(star.y-R));
   const x1=Math.min(docW,Math.ceil(star.x+R)+1),y1=Math.min(docH,Math.ceil(star.y+R)+1);
   return {x,y,w:Math.max(1,x1-x),h:Math.max(1,y1-y)};
 }
 // 8-octant dense 2D background residual evaluator on PURE starless bgRgb (zero stars).
 // Fits an outer linear sky plane to cancel Milky Way gradients, requires >=6/8 octant sign consistency,
 // and gates by post-plane azimuthal uniformity so structured nebulae & dust knots never false-trigger.
 function measureStarBgResidual(star,bgRgb,w,h,left=0,top=0){
   const cx=star.x-left,cy=star.y-top,r=star.r;
   const rOut1=Math.min(130,Math.max(48,4.2*r)),rOut2=Math.min(180,Math.max(76,6.2*r));
   const rOut1_2=rOut1*rOut1,rOut2_2=rOut2*rOut2;
   const octOuter=Array.from({length:8},()=>({r:[],g:[],b:[],sx:0,sy:0,n:0}));
   {
     const x0=Math.max(0,Math.floor(cx-rOut2)),x1=Math.min(w-1,Math.ceil(cx+rOut2));
     const y0=Math.max(0,Math.floor(cy-rOut2)),y1=Math.min(h-1,Math.ceil(cy+rOut2));
     const stride=rOut2>90?3:2;
     for(let y=y0;y<=y1;y+=stride){
       const dy=y-cy,dy2=dy*dy;
       for(let x=x0;x<=x1;x+=stride){
         const dx=x-cx,d2=dx*dx+dy2;
         if(d2<rOut1_2||d2>=rOut2_2)continue;
         let ang=Math.atan2(dy,dx);if(ang<0)ang+=Math.PI*2;
         const o=octOuter[Math.min(7,Math.floor(ang/(Math.PI*2)*8))];
         const j=(y*w+x)*3;
         o.r.push(bgRgb[j]/65535);o.g.push(bgRgb[j+1]/65535);o.b.push(bgRgb[j+2]/65535);
         o.sx+=dx;o.sy+=dy;o.n++;
       }
     }
   }
   const octPts=[],octOuterById=new Array(8).fill(null);
   for(let oct=0;oct<8;oct++){
     const o=octOuter[oct];
     if(o.n>=10){
       const pt={oct,dx:o.sx/o.n,dy:o.sy/o.n,rgb:[medQ(o.r,.5),medQ(o.g,.5),medQ(o.b,.5)]};
       octPts.push(pt);octOuterById[oct]=pt.rgb;
     }
   }
   if(octPts.length<5){
     return {bgRef:[0,0,0],planeSpread:1,bgUniform:0,chUniform:[0,0,0],maxNegAny:0,maxPosAny:0,maxNegRGB:[0,0,0],maxPosRGB:[0,0,0],prof:[]};
   }
   const plane=[0,1,2].map(c=>{
     let n=octPts.length,sx=0,sy=0,sz=0,sxx=0,syy=0,sxy=0,sxz=0,syz=0;
     for(const p of octPts){
       const z=p.rgb[c];
       sx+=p.dx;sy+=p.dy;sz+=z;sxx+=p.dx*p.dx;syy+=p.dy*p.dy;sxy+=p.dx*p.dy;sxz+=p.dx*z;syz+=p.dy*z;
     }
     const M=[[n,sx,sy,sz],[sx,sxx,sxy,sxz],[sy,sxy,syy,syz]];
     for(let i=0;i<3;i++){
       let piv=i;for(let k=i+1;k<3;k++)if(Math.abs(M[k][i])>Math.abs(M[piv][i]))piv=k;
       [M[i],M[piv]]=[M[piv],M[i]];
       const div=Math.abs(M[i][i])>1e-12?M[i][i]:1e-12;
       for(let j=i;j<4;j++)M[i][j]/=div;
       for(let k=0;k<3;k++)if(k!==i){const f=M[k][i];for(let j=i;j<4;j++)M[k][j]-=f*M[i][j];}
     }
     return {a:M[0][3],gx:M[1][3],gy:M[2][3]};
   });
   // Measure per-channel post-plane outer octant deviation so asymmetric H-alpha clouds (strong R only) or dust knots never tilt the plane into fake moats.
   const chSpread=[0,0,0];
   for(const p of octPts){
     for(let c=0;c<3;c++){
       const err=Math.abs(p.rgb[c]-(plane[c].a+plane[c].gx*p.dx+plane[c].gy*p.dy));
       if(err>chSpread[c])chSpread[c]=err;
     }
   }
   const planeSpread=Math.max(chSpread[0],chSpread[1],chSpread[2]);
   const chUniform=chSpread.map(sp=>1-smooth(.014,.036,sp));
   const bgUniform=Math.min(chUniform[0],chUniform[1],chUniform[2]);
   const bgBands=[[0,.75],[.75,1.25],[1.25,1.80],[1.80,2.45],[2.45,3.25],[3.25,4.15]];
   const prof=[];
   let maxNegAny=0,maxPosAny=0;
   const maxNegRGB=[0,0,0],maxPosRGB=[0,0,0];
   for(const [m0,m1] of bgBands){
     const r0=m0*r,r1=Math.max(r0+4,m1*r),r02=r0*r0,r12=r1*r1;
     const octs=Array.from({length:8},()=>({r:[],g:[],b:[],rawR:[],rawG:[],rawB:[]}));
     const x0=Math.max(0,Math.floor(cx-r1)),x1=Math.min(w-1,Math.ceil(cx+r1));
     const y0=Math.max(0,Math.floor(cy-r1)),y1=Math.min(h-1,Math.ceil(cy+r1));
     const stride=r1>55?2:1;
     for(let y=y0;y<=y1;y+=stride){
       const dy=y-cy,dy2=dy*dy;
       for(let x=x0;x<=x1;x+=stride){
         const dx=x-cx,d2=dx*dx+dy2;
         if(d2<r02||d2>=r12)continue;
         let ang=Math.atan2(dy,dx);if(ang<0)ang+=Math.PI*2;
         const o=octs[Math.min(7,Math.floor(ang/(Math.PI*2)*8))];
         const j=(y*w+x)*3;
         const br=bgRgb[j]/65535,bg=bgRgb[j+1]/65535,bb=bgRgb[j+2]/65535;
         o.rawR.push(br);o.rawG.push(bg);o.rawB.push(bb);
         o.r.push(br-(plane[0].a+plane[0].gx*dx+plane[0].gy*dy));
         o.g.push(bg-(plane[1].a+plane[1].gx*dx+plane[1].gy*dy));
         o.b.push(bb-(plane[2].a+plane[2].gx*dx+plane[2].gy*dy));
       }
     }
     const dOct=[[],[],[],[]];
     const rawOct=new Array(8).fill(null);
     for(let oct=0;oct<8;oct++){
       if(octs[oct].r.length>=4){
         const dr=medQ(octs[oct].r,.5),dg=medQ(octs[oct].g,.5),db=medQ(octs[oct].b,.5);
         dOct[0].push(dr);dOct[1].push(dg);dOct[2].push(db);dOct[3].push(lumRGB(dr,dg,db));
         rawOct[oct]=[medQ(octs[oct].rawR,.5),medQ(octs[oct].rawG,.5),medQ(octs[oct].rawB,.5)];
       }
     }
     // Opposite-octant pair differences cancel linear gradients independently per axis without cross-octant OLS leverage.
     const pairStat=c=>{
       const ps=[];
       for(let k=0;k<4;k++){
         const aIn=rawOct[k],bIn=rawOct[k+4],aOut=octOuterById[k],bOut=octOuterById[k+4];
         if(aIn&&bIn&&aOut&&bOut)ps.push(.5*((aIn[c]-aOut[c])+(bIn[c]-bOut[c])));
       }
       if(ps.length<3)return {neg:0,pos:0};
       ps.sort((a,b)=>a-b);
       // Require >=3/4 opposite pairs to agree on sign (strict immunity to one-sided nebulae & dust lanes).
       const neg=Math.max(0,-ps[ps.length-2]);
       const pos=Math.max(0,ps[1]);
       return {neg,pos};
     };
     const symStat=(arr,pair,uC)=>{
       if(arr.length<6||uC<=0)return {med:0,negUse:0,posUse:0};
       const sArr=arr.slice().sort((a,b)=>a-b),n=sArr.length;
       const neg6=Math.max(0,-sArr[Math.min(n-1,Math.floor((n-1)*.72))]);
       const pos6=Math.max(0,sArr[Math.max(0,Math.ceil((n-1)*.28))]);
       // Opposite-sign veto: a true 360-deg circular SXT moat never coexists with a bright +15m nebula octant in the same ring (and vice versa).
       const vetoNeg=1-smooth(.005,.014,Math.max(0,sArr[n-1]));
       const vetoPos=1-smooth(.005,.014,Math.max(0,-sArr[0]));
       const med=sArr[Math.floor(n/2)];
       const nPlane=neg6>0?Math.min(Math.max(0,-med),neg6*1.35):0;
       const pPlane=pos6>0?Math.min(Math.max(0,med),pos6*1.35):0;
       const negUse=uC*vetoNeg*(pair?Math.min(nPlane,pair.neg*1.35):nPlane);
       const posUse=uC*vetoPos*(pair?Math.min(pPlane,pair.pos*1.35):pPlane);
       return {med,negUse,posUse};
     };
     const stR=symStat(dOct[0],pairStat(0),chUniform[0]);
     const stG=symStat(dOct[1],pairStat(1),chUniform[1]);
     const stB=symStat(dOct[2],pairStat(2),chUniform[2]);
     const stY=symStat(dOct[3],null,bgUniform);
     const mMid=.5*(m0+m1);
     if(mMid>=1.0){
       maxNegAny=Math.max(maxNegAny,stY.negUse,stR.negUse,stG.negUse,stB.negUse);
       maxPosAny=Math.max(maxPosAny,stY.posUse,stR.posUse,stG.posUse,stB.posUse);
       maxNegRGB[0]=Math.max(maxNegRGB[0],stR.negUse);
       maxNegRGB[1]=Math.max(maxNegRGB[1],stG.negUse);
       maxNegRGB[2]=Math.max(maxNegRGB[2],stB.negUse);
       maxPosRGB[0]=Math.max(maxPosRGB[0],stR.posUse);
       maxPosRGB[1]=Math.max(maxPosRGB[1],stG.posUse);
       maxPosRGB[2]=Math.max(maxPosRGB[2],stB.posUse);
     }
     prof.push({m:mMid,negRGB:[stR.negUse,stG.negUse,stB.negUse],posRGB:[stR.posUse,stG.posUse,stB.posUse]});
   }
   return {
     bgRef:[clip(plane[0].a),clip(plane[1].a),clip(plane[2].a)],
     planeSpread,bgUniform,chUniform,maxNegAny,maxPosAny,maxNegRGB,maxPosRGB,prof
   };
 }
 function sampleRadial3(prof,t,field){
   if(!prof||!prof.length)return [0,0,0];
   if(t<=prof[0].m)return prof[0][field];
   const last=prof[prof.length-1];
   if(t>=last.m){const fade=1-smooth(last.m,last.m+.9,t);return last[field].map(v=>v*fade);}
   for(let i=0;i<prof.length-1;i++){
     const a=prof[i],b=prof[i+1];
     if(t>=a.m&&t<=b.m){
       const u=(t-a.m)/Math.max(1e-6,b.m-a.m);
       return [
         a[field][0]+u*(b[field][0]-a[field][0]),
         a[field][1]+u*(b[field][1]-a[field][1]),
         a[field][2]+u*(b[field][2]-a[field][2])
       ];
     }
   }
   return [0,0,0];
 }
 function evaluateStarRepair(s,opt={}){
   if(!opt||!opt.repairHalo||!s||!s.repair){
     return {active:false,repairW:0,cliffW:0,colorW:0,moatW:0,posW:0,tags:[]};
   }
   const allStars=Boolean(opt.repairAll);
   const sizeFactor=allStars?1:smooth(5.2,12.5,s.r);
   const bgSizeFactor=allStars?smooth(4.5,9.8,s.r):smooth(5.5,12.5,s.r);
   // Auto-seal genuine steep shoulder cliffs (including curve-shrunk + boosted small stars) with zero extra bg reads,
   // while leaving natural smooth stars (cliffRaw < 0.20, colorRiskRaw < 0.20) completely untouched.
   const cRaw=s.repair.cliffRaw||0,cRisk=s.repair.colorRiskRaw||0;
   const smallCliff=Math.max(cRaw,.55*smooth(.42,.78,cRisk));
   const cliffSize=Math.max(sizeFactor,smooth(.22,.52,smallCliff));
   const cliffW=clip(cliffSize*smallCliff);
   const colSize=allStars?1:Math.max(sizeFactor,.72*smooth(.28,.60,smallCliff)*smooth(.50,.82,cRisk));
   const colorW=clip(colSize*cRisk);
   const bgEv=s.bgEval||null;
   const bgScale=bgEv?bgSizeFactor*(bgEv.bgUniform===undefined?1:bgEv.bgUniform):0;
   const moatW=bgEv?clip(bgScale*smooth(.0045,.015,bgEv.maxNegAny||0)):0;
   const posW=bgEv?clip(bgScale*smooth(.006,.025,bgEv.maxPosAny||0)):0;
   const repairW=clip(Math.max(cliffW,colorW,moatW,posW));
   const active=repairW>.02;
   const tags=[];
   if(cliffW>=.20)tags.push('过渡');
   if(colorW>=.18)tags.push('偏色');
   if(moatW>=.20)tags.push('暗沟');
   if(posW>=.20)tags.push('青斑');
   return {active,repairW,cliffW,colorW,moatW,posW,tags};
 }
 function repairBlendDenom(bm,bgRefC){
   if(bm==='linearDodge')return 1;
   if(bm==='dodge')return Math.max(.35,bgRefC+.15);
   if(bm==='lighten'||bm==='lighterColor')return 0;
   return Math.max(.22,1-Math.min(.78,bgRefC));
 }
 function repairColorPair(s,tint,ev){
   const cEng=s.color.map(c=>1-tint*(1-c));
   if(!ev||ev.colorW<=.08||!s.repair||!s.repair.rimColor)return {cNear:cEng,cFar:cEng};
   const cw=clip(ev.colorW*1.15);
   const cRim=s.repair.rimColor.map(c=>1-tint*(1-c));
   const cNear=[0,1,2].map(c=>cEng[c]+cw*(cRim[c]-cEng[c]));
   const cFar=[0,1,2].map(c=>cEng[c]+(.72*cw)*(cRim[c]-cEng[c]));
   return {cNear,cFar};
 }
 function paintPSF(stars,{x,y,w,h},opt){
   const acc=new Float32Array(3*w*h),rgb=new Uint16Array(acc.length);
   const amount=opt.amount===undefined?1:opt.amount,tint=opt.tint===undefined?1:clip(opt.tint);
   const lock=opt.lockCore!==false,adaptive=opt.adaptive!==false;
   const bm=opt.blendMode||'screen',isAdd=bm==='linearDodge';
   if(amount<=0)return {rgb,touched:false};
   for(const s of stars){
     const range=(opt.range||1)*(s.rangeScale||1),R=HALO_CUT*range*s.r;
     const u=s.x-x,v=s.y-y;
     if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;
     const ev=opt.repairHalo?evaluateStarRepair(s,opt):null;
     const useRep=Boolean(ev&&ev.active);
     const cliffW=useRep?ev.cliffW:0;
     const beta=adaptive?fitWing(s):12;
     const adaptW=adaptive?(.20+.80*smooth(1.25,4.5,beta)):1;
     const peakBase=s.p;
     const peak=s.pEff===undefined?peakBase:Math.min(peakBase*1.32,s.pEff);
     const keep=s.haKeep===undefined?1-clip(s.ha||0):s.haKeep;
     const extBase=adaptive?(1-.45*smooth(.06,.28,s.ext||0)):(1-.84*smooth(.032,.225,s.ext||0));
     const extAtten=useRep?(extBase+(1-extBase)*.45*cliffW):extBase;
     // Component 1: exact crisp PSF optics up to ~260% (preserving PSF FWHM advantage over Classic);
     // Component 2: tight high-strength PSF extension across 260%..1000% (never bloats wider than Classic Soft).
     const factor=s.select*(s.haloGain||1)*s.reliability*keep*(s.screenGain||1)*adaptW*extAtten;
     const drive=amount*.20*factor;
     if(!(drive>0)||!(peak>0))continue;
     const hiAmt=smooth(.28,1.15,drive);
     const knee=lock?.25:.31,span=lock?.33:.40;
     const effAmp=(drive<=knee?drive:knee+span*(1-Math.exp(-(drive-knee)/span)))*peak;
     const hiOver=Math.max(0,amount-2.6)*.20*factor;
     const wideAmp=(lock?.22:.26)*(1-Math.exp(-hiOver/1.05))*peak;
     // Steep cliff stars complete halo ramp inside the bright core so Screen(S,H) & 4x stacking have 0.0000 crack while preserving PSF core crispness.
     const coreIn=lock?(.52-.16*cliffW):.40;
     const coreOutBase=lock?(1.24+.34*hiAmt):(.90+.28*hiAmt);
     const coreOut=coreOutBase+cliffW*(.72-coreOutBase);
     const wideOut=1.60+cliffW*(.76-1.60);
     const s1=2.10*range,s2=3.35*range,w2=.18+.06*hiAmt;
     const sWide=(2.60+.45*smooth(2.6,10,amount))*range;
     const lutLen=Math.ceil(HALO_CUT*range*64)+2;
     if(!useRep){
       const color=s.color.map(c=>1-tint*(1-c));
       // Crisp steep Moffat optics + tight high-strength PSF extension, melted smoothly to 0 by HALO_CUT=9.5.
       const lut=new Float32Array(lutLen);
       for(let k=0;k<lutLen;k++){
         const t=k/64;
         if(t<=coreIn)continue;
         const p1=Math.pow(1+(t/s1)*(t/s1),-2.75);
         const p2=Math.pow(1+(t/s2)*(t/s2),-2.10);
         const prof=(1-w2)*p1+w2*p2;
         const taper=haloTaper(t/(HALO_CUT*range));
         const hBase=effAmp*prof*smooth(coreIn,coreOut,t)*taper;
         if(wideAmp>0){
           const pW=Math.pow(1+(t/sWide)*(t/sWide),-2.45);
           const hWide=wideAmp*pW*smooth(coreIn,wideOut,t)*taper;
           lut[k]=1-(1-hBase)*(1-hWide);
         }else lut[k]=hBase;
       }
       for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
         const dy2=(j-v)*(j-v);
         for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
           const d2=(i-u)*(i-u)+dy2;if(d2>=R*R)continue;
           const t=Math.sqrt(d2)/s.r*64,k=Math.floor(t);
           const gain=lut[k]+(t-k)*(lut[k+1]-lut[k]);
           if(gain<=0)continue;
           for(let c=0,b=3*(j*w+i);c<3;c++)acc[b+c]+=(1-acc[b+c])*gain*color[c];
         }
       }
     }else{
       const {cNear,cFar}=repairColorPair(s,tint,ev);
       const bridgeAmp=cliffW*Math.min(isAdd?.09:.13,effAmp*(isAdd?.20:.26));
       const bridgeSig=.80*Math.pow(range,.25);
       const bgEv=s.bgEval||null;
       const bgRef=bgEv&&bgEv.bgRef?bgEv.bgRef:[.3,.3,.3];
       const moatW=ev.moatW*smooth(.15,.90,amount);
       const posW=ev.posW;
       const moatCap=bm==='dodge'?.04:.065;
       const lutR=new Float32Array(lutLen),lutG=new Float32Array(lutLen),lutB=new Float32Array(lutLen);
       for(let k=0;k<lutLen;k++){
         const t=k/64;
         if(t<=coreIn)continue;
         const p1=Math.pow(1+(t/s1)*(t/s1),-2.75);
         const p2=Math.pow(1+(t/s2)*(t/s2),-2.10);
         const prof=(1-w2)*p1+w2*p2;
         const taper=haloTaper(t/(HALO_CUT*range));
         const hBase=effAmp*prof*smooth(coreIn,coreOut,t)*taper;
         const baseGain=wideAmp>0?(1-(1-hBase)*(1-wideAmp*Math.pow(1+(t/sWide)*(t/sWide),-2.45)*smooth(coreIn,wideOut,t)*taper)):hBase;
         const brGate=cliffW>0?(smooth(coreIn,.62,t)*Math.exp(-.5*(Math.max(0,t-.62)/bridgeSig)**2)*taper):0;
         const totalGain=baseGain+bridgeAmp*brGate;
         const colMix=smooth(1.25,2.80,t);
         let hr=totalGain*(cNear[0]+colMix*(cFar[0]-cNear[0]));
         let hg=totalGain*(cNear[1]+colMix*(cFar[1]-cNear[1]));
         let hb=totalGain*(cNear[2]+colMix*(cFar[2]-cNear[2]));
         if(bgEv&&(moatW>.05||posW>.05)&&t>=.75){
           const gate=smooth(.75,1.25,t)*(1-smooth(3.6,4.8,t));
           const d0=repairBlendDenom(bm,bgRef[0]),d1=repairBlendDenom(bm,bgRef[1]),d2=repairBlendDenom(bm,bgRef[2]);
           if(d0>0){
             if(moatW>.05){
               const neg=sampleRadial3(bgEv.prof,t,'negRGB');
               hr+=Math.min(moatCap,(neg[0]/d0)*moatW*gate);
               hg+=Math.min(moatCap,(neg[1]/d1)*moatW*gate);
               hb+=Math.min(moatCap,(neg[2]/d2)*moatW*gate);
             }
             if(posW>.05){
               const pos=sampleRadial3(bgEv.prof,t,'posRGB');
               hr=Math.max(0,hr-(pos[0]/d0)*posW*gate*.85);
               hg=Math.max(0,hg-(pos[1]/d1)*posW*gate*.85);
               hb=Math.max(0,hb-(pos[2]/d2)*posW*gate*.85);
             }
           }
         }
         lutR[k]=clip(hr);lutG[k]=clip(hg);lutB[k]=clip(hb);
       }
       for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
         const dy2=(j-v)*(j-v);
         for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
           const d2=(i-u)*(i-u)+dy2;if(d2>=R*R)continue;
           const tf=Math.sqrt(d2)/s.r*64,k=Math.floor(tf),fr=tf-k;
           const vr=lutR[k]+fr*(lutR[k+1]-lutR[k]);
           const vg=lutG[k]+fr*(lutG[k+1]-lutG[k]);
           const vb=lutB[k]+fr*(lutB[k+1]-lutB[k]);
           if(vr<=0&&vg<=0&&vb<=0)continue;
           const b=3*(j*w+i);
           acc[b]+=(1-acc[b])*vr;acc[b+1]+=(1-acc[b+1])*vg;acc[b+2]+=(1-acc[b+2])*vb;
         }
       }
     }
   }
   // Protect bright selected inner cores from neighbor halo spill without carving cliff-repaired shoulders.
   for(const s of stars){
     const selW=clip(s.select===undefined?1:s.select);
     if(selW<=0)continue;
     const sEv=opt.repairHalo?evaluateStarRepair(s,opt):null;
     const sCliff=sEv&&sEv.active?sEv.cliffW:0;
     const u=s.x-x,v=s.y-y,r=s.r,inner=lock?(.52-.16*sCliff):.40,outer=lock?(.74-.22*sCliff):.58,R=r*outer;
     if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;
     for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
       for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
         const z=smooth(inner,outer,Math.hypot(i-u,j-v)/r);
         const keepHalo=1-selW*(1-z);
         if(keepHalo<1)for(let c=0,b=3*(j*w+i);c<3;c++)acc[b+c]*=keepHalo;
       }
     }
   }
   let touched=false;
   for(let i=0;i<rgb.length;i++){
     rgb[i]=Math.round(clip(acc[i])*65535);
     if(rgb[i])touched=true;
   }
   return {rgb,touched}
 }
 function paint(stars,box,options={}){
   // Stable accumulation for overlapping Float32 halos, independent of selection order.
   if(stars.length>1)stars=stars.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
   if(options.model==='psf')return paintPSF(stars,box,options);
   const {x,y,w,h}=box;
   const amount=options.amount===undefined?1:options.amount,baseRange=options.range||1,model=options.model||'moffat';
   const tint=options.tint===undefined?1:clip(options.tint);
   const bm=options.blendMode||'screen',add=bm==='linearDodge';
   const acc=new Float32Array(3*w*h);
   const coreMeta=[];
   let touched=false;
   for(const s of stars){
     const range=baseRange*(s.rangeScale===undefined?1:s.rangeScale);
     const r=s.r,R=r*range*HALO_CUT;
     const u=s.x-x,v=s.y-y;
     if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;
     const ev=options.repairHalo?evaluateStarRepair(s,options):null;
     const useRep=Boolean(ev&&ev.active);
     const cliffW=useRep?ev.cliffW:0;
     const k=norm(range,model);
     const pUse=s.pEff===undefined?s.p:s.pEff;
     const gUse=s.screenGain===undefined?1:s.screenGain;
     const haKeep=s.haKeep===undefined?(1-clip(s.ha||0)):s.haKeep;
     const extBase=1-.84*smooth(.032,.225,s.ext);
     const extAtten=useRep?(extBase+(1-extBase)*.55*cliffW):extBase;
     const a=amount*.16*k*s.select*(s.haloGain||1)*s.reliability*(.58+.42*pUse)*gUse*haKeep*extAtten;
     if(a<=0)continue;
     // Wide-headroom optical compression (0..1000%) with crack-free inner shoulder for steep shrunk/boosted stars.
     const knee=add?.18:.38,span=add?.36:.58;
     const amplitude=a<=knee?a:knee+span*(1-Math.exp(-(a-knee)/span));
     const innerBase=add?(1.02+.22*smooth(.20,.75,amplitude)):(.98+.72*smooth(.38,1.45,a));
     const coreIn=.45-.10*cliffW;
     const innerHi=innerBase+cliffW*(.62-innerBase);
     const coreEnd=.72-.18*cliffW;
     const farW=add?.38:.62,farRng=add?1.85:2.08;
     coreMeta.push({s,coreIn,coreEnd});
     if(!useRep){
       for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
        let yy=(j-v)*(j-v);
        for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
         let d2=(i-u)*(i-u)+yy;
         if(d2>R*R||d2<.2025*r*r)continue;
         const t=Math.sqrt(d2)/r,far=options.far||0,z=amplitude*((1-far)*raw(t,range,model,innerHi)+far*farW*raw(t,range*farRng,model,innerHi)*haloTaper(t/(HALO_CUT*range)));
         if(z<.5/65535)continue;
         let b=(i+w*j)*3;touched=true;
         const gain=z;
         for(let c=0;c<3;c++){
           const val=gain*(1-(1-s.color[c])*tint);
           acc[b+c]=1-(1-acc[b+c])*(1-val);
         }
        }
       }
     }else{
       const {cNear,cFar}=repairColorPair(s,tint,ev);
       const bridgeAmp=cliffW*Math.min(add?.15:.24,amplitude*(add?.34:.45));
       const bridgeSig=1.28*Math.pow(range,.35);
       const bgEv=s.bgEval||null;
       const bgRef=bgEv&&bgEv.bgRef?bgEv.bgRef:[.3,.3,.3];
       const moatW=ev.moatW*smooth(.15,.90,amount);
       const posW=ev.posW;
       const moatCap=bm==='dodge'?.04:.065;
       const far=options.far||0;
       const lutLen=Math.ceil(HALO_CUT*range*64)+2;
       const lutR=new Float32Array(lutLen),lutG=new Float32Array(lutLen),lutB=new Float32Array(lutLen);
       for(let ki=0;ki<lutLen;ki++){
         const t=ki/64;
         if(t<=coreIn)continue;
         const taper=haloTaper(t/(HALO_CUT*range));
         const baseGain=amplitude*((1-far)*raw(t,range,model,innerHi,coreIn)+far*farW*raw(t,range*farRng,model,innerHi,coreIn)*taper);
         const brGate=cliffW>0?(smooth(coreIn,.62,t)*Math.exp(-.5*(Math.max(0,t-.62)/bridgeSig)**2)*taper):0;
         const totalGain=baseGain+bridgeAmp*brGate;
         const colMix=smooth(1.25,2.80,t);
         let hr=totalGain*(cNear[0]+colMix*(cFar[0]-cNear[0]));
         let hg=totalGain*(cNear[1]+colMix*(cFar[1]-cNear[1]));
         let hb=totalGain*(cNear[2]+colMix*(cFar[2]-cNear[2]));
         if(bgEv&&(moatW>.05||posW>.05)&&t>=.75){
           const gate=smooth(.75,1.25,t)*(1-smooth(3.6,4.8,t));
           const d0=repairBlendDenom(bm,bgRef[0]),d1=repairBlendDenom(bm,bgRef[1]),d2=repairBlendDenom(bm,bgRef[2]);
           if(d0>0){
             if(moatW>.05){
               const neg=sampleRadial3(bgEv.prof,t,'negRGB');
               hr+=Math.min(moatCap,(neg[0]/d0)*moatW*gate);
               hg+=Math.min(moatCap,(neg[1]/d1)*moatW*gate);
               hb+=Math.min(moatCap,(neg[2]/d2)*moatW*gate);
             }
             if(posW>.05){
               const pos=sampleRadial3(bgEv.prof,t,'posRGB');
               hr=Math.max(0,hr-(pos[0]/d0)*posW*gate*.85);
               hg=Math.max(0,hg-(pos[1]/d1)*posW*gate*.85);
               hb=Math.max(0,hb-(pos[2]/d2)*posW*gate*.85);
             }
           }
         }
         lutR[ki]=clip(hr);lutG[ki]=clip(hg);lutB[ki]=clip(hb);
       }
       const minD2=coreIn*coreIn*r*r;
       for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
         const dy2=(j-v)*(j-v);
         for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
           const d2=(i-u)*(i-u)+dy2;
           if(d2>=R*R||d2<minD2)continue;
           const tf=Math.sqrt(d2)/r*64,ki=Math.floor(tf),fr=tf-ki;
           const vr=lutR[ki]+fr*(lutR[ki+1]-lutR[ki]);
           const vg=lutG[ki]+fr*(lutG[ki+1]-lutG[ki]);
           const vb=lutB[ki]+fr*(lutB[ki+1]-lutB[ki]);
           if(vr<.5/65535&&vg<.5/65535&&vb<.5/65535)continue;
           const b=(i+w*j)*3;touched=true;
           acc[b]=1-(1-acc[b])*(1-vr);
           acc[b+1]=1-(1-acc[b+1])*(1-vg);
           acc[b+2]=1-(1-acc[b+2])*(1-vb);
         }
       }
     }
   }
   if(touched)for(const {s,coreIn,coreEnd} of coreMeta){
     let r=coreEnd*s.r,u=s.x-x,v=s.y-y;
     if(u+r<0||v+r<0||u-r>=w||v-r>=h)continue;
     for(let j=Math.max(0,Math.ceil(v-r));j<=Math.min(h-1,v+r);j++)for(let i=Math.max(0,Math.ceil(u-r));i<=Math.min(w-1,u+r);i++){
       const z=smooth(coreIn,coreEnd,Math.hypot(i-u,j-v)/s.r);
       if(z<1)for(let c=0,b=(j*w+i)*3;c<3;c++)acc[b+c]*=1-clip(s.select===undefined?1:s.select)*(1-z);
     }
   }
   const rgb=new Uint16Array(3*w*h);
   if(touched){
     for(let i=0;i<rgb.length;i++)rgb[i]=Math.min(65535,Math.round(65535*acc[i]));
   }
   return {rgb,touched}
 }
  // ---------- Step 2 · Bright-star boost: graded 16-bit soft point mask + blend simulation ----------
  const BLEND_KEYS=['screen','dodge','linearDodge','lighten','lighterColor'];
  function blendPx(b,s,mode){
    if(mode==='dodge')return s>=1?(b>0?1:0):Math.min(1,b/(1-s));
    if(mode==='linearDodge')return Math.min(1,b+s);
    if(mode==='lighten')return Math.max(b,s);
    return 1-(1-b)*(1-s);
  }
  // Overlap uses the strongest dab. No holes, no accumulation.
  // Optional log-flux magnitude grading (grade in [0..1]) uses 95th-percentile anchor
  // so one ultra-bright star/planet never crushes the rest of the bright stars.
  function prepareBoost(chosen,opt={}){
    if(opt.manual)return [];
    const radius=opt.feather||1.5,weight=clip(opt.strength===undefined?.70:opt.strength);
    const grade=clip(opt.grade===undefined?0:opt.grade);
    const list=chosen.slice(0,opt.limit||30);
    if(!list.length)return [];
    let hi=0,lo=0,span=1;
    const logScore=s=>Math.log(Math.max(1e-3,s.scoreEff===undefined?(s.score||1):s.scoreEff));
    if(grade>0){
      const logs=list.map(logScore).sort((a,b)=>a-b);
      const n=logs.length;
      hi=n>=3?logs[Math.min(n-2,Math.floor((n-1)*.95))]:logs[n-1];
      lo=Math.min(logs[0],Math.log(Math.max(.5,opt.threshold||1.5)));
      span=Math.max(.35,hi-lo);
    }
    const floor=Math.max(.10,1-1.15*grade),gamma=1+1.1*grade;
    return list.map(s=>{
      const u=(grade>0&&list.length>1)?clip(1-(hi-logScore(s))/span):1;
      const magScale=grade>0?(floor+(1-floor)*Math.pow(u,gamma)):1;
      // 1.55x outer support compensates the silky C2 Gaussian*cubic taper so FWHM matches 0.7.2 without clipping Step 3 halos.
      return {
        x:Math.round(s.x),y:Math.round(s.y),r:s.r,R:Math.max(2,s.r*radius*1.55),
        weight:weight*magScale*(s.sel===undefined?1:clip(s.sel)),
        rank:u
      };
    });
  }
  function renderBoostMaskF(items,box){
    const out=new Float32Array(box.w*box.h);
    for(const it of items){
      const u=it.x-box.x,v=it.y-box.y,R=it.R;
      if(u+R<0||v+R<0||u-R>=box.w||v-R>=box.h)continue;
      for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(box.h-1,Math.floor(v+R));j++){
        for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(box.w-1,Math.floor(u+R));i++){
          const d=Math.hypot(i-u,j-v);
          if(d>=R)continue;
          const p=j*box.w+i;
          // Silky C2 Gaussian * cubic window (PS 0%-hardness soft airbrush): zero hard edge even under 5x-7x layer stacking.
          const q=d/R,ww=1-q*q;
          const val=it.weight*Math.exp(-2.8*q*q)*ww*ww*ww;
          if(val>out[p])out[p]=val;
        }
      }
    }
    return out;
  }
  function renderBoostMaskTile(items,box,bitDepth=16){
    const f=renderBoostMaskF(items,box);
    const scale=bitDepth===16?65535:255;
    const out=bitDepth===16?new Uint16Array(f.length):new Uint8Array(f.length);
    for(let i=0;i<f.length;i++)out[i]=Math.round(scale*clip(f[i]));
    return out;
  }
  // Simulate PS pass-through group: N star copies (blend mode) over composite, mixed by group mask * opacity.
  function compositeBoost(comp,star,maskF,mode='screen',layers=3,opacity=1){
    const out=new Uint16Array(comp.length);
    const n=Math.max(1,Math.min(10,Math.round(layers)));
    const lum=(r,g,b)=>.3*r+.59*g+.11*b;
    for(let p=0,j=0;p<maskF.length;p++,j+=3){
      const m=clip(maskF[p]*opacity);
      if(m<=0){out[j]=comp[j];out[j+1]=comp[j+1];out[j+2]=comp[j+2];continue;}
      let r=comp[j]/65535,g=comp[j+1]/65535,b=comp[j+2]/65535;
      const sr=star[j]/65535,sg=star[j+1]/65535,sb=star[j+2]/65535;
      for(let k=0;k<n;k++){
        if(mode==='lighterColor'){if(lum(sr,sg,sb)>lum(r,g,b)){r=sr;g=sg;b=sb;}}
        else{r=blendPx(r,sr,mode);g=blendPx(g,sg,mode);b=blendPx(b,sb,mode);}
      }
      out[j]=Math.round(comp[j]+m*(65535*r-comp[j]));
      out[j+1]=Math.round(comp[j+1]+m*(65535*g-comp[j+1]));
      out[j+2]=Math.round(comp[j+2]+m*(65535*b-comp[j+2]));
    }
    return out;
  }

 function floorProbeBoxes(w,h){
   const pw=Math.min(128,Math.max(1,w)),ph=Math.min(128,Math.max(1,h));
   const xs=w<=pw?[0]:[.15,.50,.85].map(f=>Math.max(0,Math.min(w-pw,Math.round(f*w-pw/2))));
   const ys=h<=ph?[0]:[.15,.50,.85].map(f=>Math.max(0,Math.min(h-ph,Math.round(f*h-ph/2))));
   const out=[],seen=new Set();
   for(const y of ys)for(const x of xs){
     const k=x+','+y;
     if(!seen.has(k)){seen.add(k);out.push({x,y,w:pw,h:ph});}
   }
   return out;
 }
 // Full-frame star-source floor analyzer: splits full-res probe patches into 16x16 micro-cells,
 // measuring each cell's p05 dark floor and p95-p05 high-frequency star contrast to distinguish
 // real merged backgrounds / lifted Curves black points from ultra-dense pure star fields.
 function analyzeStarFloor(patches){
   const cellFloors=[],cellContrasts=[];
   let rawBright=0,rawTotal=0,smoothBgCells=0;
   for(const p of (patches||[])){
     if(!p||!p.rgb||!p.w||!p.h)continue;
     const {rgb,w,h}=p;
     const cell=Math.max(4,Math.min(16,w,h));
     const yBuf=new Float32Array(w*h);
     for(let i=0,j=0;i<yBuf.length;i++,j+=3){
       const y=(.24*rgb[j]+.52*rgb[j+1]+.24*rgb[j+2])/65535;
       yBuf[i]=y;
       rawTotal++;
       if(y>.095)rawBright++;
     }
     const blk=new Float32Array(cell*cell);
     for(let r=0;r+cell<=h;r+=cell){
       for(let c=0;c+cell<=w;c+=cell){
         let k=0;
         for(let dy=0;dy<cell;dy++){
           const row=(r+dy)*w+c;
           for(let dx=0;dx<cell;dx++)blk[k++]=yBuf[row+dx];
         }
         blk.sort();
         const fl=blk[Math.floor(k*.05)];
         const pk=blk[Math.min(k-1,Math.floor(k*.95))];
         const con=pk-fl;
         cellFloors.push(fl);
         cellContrasts.push(con);
         if((fl>.10&&con<.25)||fl>=.22)smoothBgCells++;
       }
     }
   }
   if(!cellFloors.length){
     return {rawFrac:0,bgFrac:0,p20:0,p50:0,spread:0,medContrast:0,suspect:false,reason:'ok'};
   }
   const cf=cellFloors.slice().sort((a,b)=>a-b);
   const cc=cellContrasts.slice().sort((a,b)=>a-b);
   const q=(arr,t)=>arr[Math.min(arr.length-1,Math.floor(arr.length*t))];
   const p15=q(cf,.15),p20=q(cf,.20),p50=q(cf,.50),p85=q(cf,.85);
   const spread=p85-p15;
   const bgFrac=smoothBgCells/cellFloors.length;
   const rawFrac=rawTotal?rawBright/rawTotal:0;
   const medContrast=q(cc,.50);
   const suspect=(bgFrac>=.52&&p20>=.085)||(bgFrac>=.58&&p50>=.115)||(p50>=.16&&bgFrac>=.45);
   const reason=suspect?(spread>=.035?'background':'liftedFloor'):'ok';
   return {rawFrac,bgFrac,p20,p50,spread,medContrast,suspect,reason};
 }

 function *tiles(w,h,edge=1024){
   for(let y=0;y<h;y+=edge)for(let x=0;x<w;x+=edge)yield {x,y,w:Math.min(edge,w-x),h:Math.min(edge,h-y)}
 }
 function bounds(box,w,h){
   const x=Math.max(0,box.x-pad),y=Math.max(0,box.y-pad);
   return {x,y,w:Math.min(w,box.x+box.w+pad)-x,h:Math.min(h,box.y+box.h+pad)-y}
 }
 return {
   protectRGB,boostPixels,corePad,HALO_CUT,PRESETS,haFactor,createBgField,accumulateBgField,finalizeBgField,attachBgField,sampleGrid,
   levelsWeight,buildMaskGrid,renderMaskTile,differenceTile,
   resolvePreset,suggestPreset,starComp,scan,choose,followThreshold,fitWing,
   evalBgBounds,measureStarBgResidual,evaluateStarRepair,floorProbeBoxes,analyzeStarFloor,paint,tiles,bounds,
    BLEND_KEYS,blendPx,prepareBoost,renderBoostMaskF,renderBoostMaskTile,compositeBoost
 };
})();
module.exports=StarSoft;
