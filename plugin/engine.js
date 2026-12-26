// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Copyright (c) 2026 X2Ming
// X_ming StarSoft · deterministic tiled analysis, encoded RGB [0..65535].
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
       const sr=starRgb?starRgb[j]/65535:0,sg=starRgb?starRgb[j+1]/65535:0,sb=starRgb?starRgb[j+2]/65535:0;
       const sy=starRgb?(.24*sr+.52*sg+.24*sb):0;
       const br=starRgb?Math.max(0,cr-sr):cr,bg=starRgb?Math.max(0,cg-sg):cg,bb=starRgb?Math.max(0,cb-sb):cb;
       field.allLum[gi]+=.24*br+.52*bg+.24*bb;
       field.allR[gi]+=br;field.allG[gi]+=bg;field.allB[gi]+=bb;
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
 function attachBgField(stars,field,refreshBg=false){
   if(!field||!field.finalized)return stars;
   const {gw,gh,w,h,lum,ha,grad,sel}=field;
   for(const s of stars){
     if(refreshBg){
       if(lum)s.bg=sampleGrid(lum,gw,gh,w,h,s.x,s.y);
       if(ha)s.ha=sampleGrid(ha,gw,gh,w,h,s.x,s.y);
     }
     s.bgGrad=sampleGrid(grad,gw,gh,w,h,s.x,s.y);
     // A real center sample takes precedence over the coarse background grid.
     if(sel&&s.sel===undefined)s.sel=sampleGrid(sel,gw,gh,w,h,s.x,s.y);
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
 function scan(rgb,w,h,left,top,box,bgRgb=null,selBuf=null,bgField=null,compact=true){
  if(rgb.length!==w*h*3)throw Error("星层像素长度不符");
  // Retain compact candidates in the shared scan. Only a matched guided
  // reference may promote them, never the ordinary score or a painted mask.
  const minR=compact&&bgField?1.46+.19*smooth(.5,1,fieldScale(bgField.w,bgField.h)):1.65;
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
    if(r<minR||r>36)return;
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
    // The fitted centroid can cross the boundary of the tile that detected the peak.
    const owner=left+x<box.x||top+y<box.y||left+x>=box.x+box.w||top+y>=box.y+box.h?box.x+','+box.y:undefined;
    stars.push({x:left+x,y:top+y,owner,r,p,score,flux,ecc,snr,fwhm,floor,ext,wingSamples,color,reliability,bg,ha,bgGrad:0,crowd,sel,repair})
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
 // Reference measurements come exclusively from the uncurved star layer. Keep the
 // galaxy mask and the two protection masks independent, including at tile edges.
 // D was tuned at 45 MP. Work in fractions of the whole frame (never of
 // the current tile). Bound the correction on tiny crops and very large mosaics.
 function fieldScale(w,h){
   return w>0&&h>0?Math.max(.35,Math.min(2.8,Math.sqrt(w*h/(8256*5504)))):1;
 }
 function measureReferences(rgb,b,box,field,maskGrid,starry=null,starless=null,natural=false){
   const list=scan(rgb,b.w,b.h,b.x,b.y,box,starry,null,field,natural),out=[];
   const {gw,gh,w,h}=field;
   const measureMin=natural?10*Math.max(.20,Math.min(1,fieldScale(w,h)**2)):10;
   const at=(x,y)=>Math.round(y)*b.w+Math.round(x);
   const value=(i,c)=>starry&&starless?(starry[3*i+c]-starless[3*i+c])/65535:rgb[3*i+c]/65535;
   const signal=i=>lumRGB(value(i,0),value(i,1),value(i,2));
   const inFrame=(x,y)=>x>=0&&y>=0&&x<=b.w-1&&y<=b.h-1;
   // 5-point cross smoothed luminance resists high-ISO shot noise & SXT speckle along radial rays.
   const smoothSig=(ux,uy)=>{
     const ix=Math.round(ux),iy=Math.round(uy);
     let s=2*signal(iy*b.w+ix),wt=2;
     if(ix>0){s+=signal(iy*b.w+ix-1);wt++;}
     if(ix<b.w-1){s+=signal(iy*b.w+ix+1);wt++;}
     if(iy>0){s+=signal((iy-1)*b.w+ix);wt++;}
     if(iy<b.h-1){s+=signal((iy+1)*b.w+ix);wt++;}
     return s/wt;
   };
   for(const s of list){
     if(s.snr<4||s.ecc>.895)continue;
     const x=s.x-b.x,y=s.y-b.y,r=s.r;
     let peak=0;
     for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)peak=Math.max(peak,signal(at(x+i,y+j)));
     if(peak<=0)continue;
     const bg=starless?lumRGB(...[0,1,2].map(c=>starless[3*at(x,y)+c]/65535)):s.bg;
     const pt=clip(peak/Math.max(.28,1-bg));
     const power=Math.pow(s.flux/Math.max(.32,1-bg),.82)*Math.pow(3.45*r*r*pt,.18)*
       (.75+.25*pt)*(1-.30*smooth(.73,.92,s.ecc));
     if(!(power>1.25))continue;
     const zone=sampleGrid(maskGrid,gw,gh,w,h,s.x,s.y);
     const ref={x:s.x,y:s.y,r,score:s.score,pt,power,zone,trust:.62,color:null,quality:0};
     out.push(ref);
     if(power<=measureMin)continue;
     // Estimate a local floor and noise with a ring. A nearby peak only reduces
     // our confidence if the valley between the two is too shallow.
     const ring=[[],[],[]],outer=[];
     for(let k=0;k<32;k++){
       const a=k*Math.PI/16,u=x+3.1*r*Math.cos(a),v=y+3.1*r*Math.sin(a);
       if(!inFrame(u,v))continue;
       const i=at(u,v);outer.push(signal(i));
       for(let c=0;c<3;c++)ring[c].push(value(i,c));
     }
     const floor=medQ(outer),noise=Math.max(.003,1.4826*medQ(outer.map(a=>Math.abs(a-floor))));
     const base=ring.map(a=>medQ(a)),center=Math.max(.001,smoothSig(x,y)-floor);
     const sectors=Array.from({length:8},()=>[]),sum=[0,0],mass=[0,0];
     let fill=0,n=0;
     for(let j=Math.max(0,Math.ceil(y-2.35*r));j<=Math.min(b.h-1,Math.floor(y+2.35*r));j++){
       for(let i=Math.max(0,Math.ceil(x-2.35*r));i<=Math.min(b.w-1,Math.floor(x+2.35*r));i++){
         const t=Math.hypot(i-x,j-y)/r;
         if(t>2.35)continue;
         const p=j*b.w+i,v=signal(p)-floor;
         if(t<.95){n++;if(v>.22*center)fill++}
         for(let k=0;k<2;k++){
           const a=Math.exp(-.5*(t/(k?1.35:.57))**2);
           sum[k]+=a*v;mass[k]+=a;
         }
         if(t<.54||v<Math.max(.015,2.5*noise)||v>1.22*center)continue;
         const raw=starry||rgb;
         if(Math.max(raw[3*p],raw[3*p+1],raw[3*p+2])>=.975*65535)continue;
         const col=[0,1,2].map(c=>Math.max(0,value(p,c)-base[c])),mx=Math.max(...col);
         if(mx<.025)continue;
         const sector=Math.floor((Math.atan2(j-y,i-x)+Math.PI)*4/Math.PI)%8;
         sectors[sector].push(col.map(a=>a/mx));
       }
     }
     // Reject genuinely contaminated sectors using 5-point smoothed rays (immune to ISO noise & distant background stars beyond 2.45r).
     // Keep saddle double-star penalty active out to 3.4r.
     let saddle=1;
     const sectorHits=new Uint8Array(8);
     for(let k=0;k<32;k++){
       const a=k*Math.PI/16,dx=Math.cos(a),dy=Math.sin(a);
       let low=center,streak=0;
       for(let d=1;d<=3.4*r;d++){
         if(!inFrame(x+dx*d,y+dy*d))break;
         const v=smoothSig(x+dx*d,y+dy*d)-floor;
         if(v<low){low=v;streak=0;}
         else if(d>1.45*r&&v>low+.22*center){
           streak++;
           if(streak>=2||v>=center){
             if(d<=2.45*r)sectorHits[Math.floor((k+16)%32/4)]++;
             if(v>=center)saddle=Math.min(saddle,1-low/center);
             break;
           }
         }else streak=0;
       }
     }
     for(let sIdx=0;sIdx<8;sIdx++)if(sectorHits[sIdx]>=2)sectors[sIdx].length=0;
     const snr=(sum[0]/mass[0]-sum[1]/mass[1])/noise;
     ref.trust=smooth(1.2,4.5,snr)*smooth(.23,.73,fill/Math.max(1,n))*
       (1-.86*smooth(.76,.92,s.ecc))*smooth(.04,.39,saddle);
     const medianRGB=rows=>[0,1,2].map(c=>medQ(rows.map(row=>row[c])));
     const colors=sectors.filter(a=>a.length).map(medianRGB);
     if(colors.length<4)continue;
     const col=medianRGB(colors),m=Math.max(...col);
     if(m<.1)continue;
     ref.color=col.map(c=>c/m);
     const scatter=medQ(colors.map(row=>Math.hypot(...row.map((v,k)=>v-ref.color[k]))));
     ref.quality=ref.trust*smooth(3,7,colors.length)*(1-smooth(.11,.44,scatter));
   }
   return out;
 }
 // Bilinear splatting + interpolation avoids discontinuous cell boundaries. Compare
 // stars only to the occupied sky and mix a local baseline into the global one.
 function prepareField(refs,w,h,balance=.65,profile='auto',natural=false){
   const sparse=profile==='clean',rich=profile==='rich';
   const scale=natural?fieldScale(w,h):1,cell=192*scale;
   const gw=Math.max(1,Math.round(w/cell)),gh=Math.max(1,Math.round(h/cell));
   // A cropped frame need not have smaller stars. Only compensate lost flux
   // when the measured bright-star radii also indicate smaller sampling.
   let fluxScale=1;
   if(scale<1){
     const anchors=refs.filter(s=>s.trust>.5).sort((a,b)=>b.power-a.power).slice(0,256);
     if(anchors.length>=32){
       // Median radius of the 256 brightest reference stars on the 45 MP D frame.
       const measured=medQ(anchors.map(s=>s.r))/4.48;
       fluxScale=Math.max(.20,Math.min(1,Math.max(scale,measured)**2));
     }
   }
   const grid=new Float32Array(gw*gh),seen=new Map(),stars=[];
   for(const raw of refs.slice().sort((a,b)=>b.score-a.score||a.y-b.y||a.x-b.x)){
     const s=natural?{...raw,power:raw.power/fluxScale}:raw;
     const gx=Math.floor(s.x/80),gy=Math.floor(s.y/80);
     let duplicate=false;
     for(let j=gy-1;j<=gy+1;j++)for(let i=gx-1;i<=gx+1;i++){
       for(const t of seen.get(i+','+j)||[]){
         if(Math.hypot(t.x-s.x,t.y-s.y)<.89*(t.r+s.r))duplicate=true;
       }
     }
     if(duplicate)continue;
     const key=gx+','+gy;
     if(!seen.has(key))seen.set(key,[]);
     seen.get(key).push(s);stars.push(s);
     const x=(s.x+.5)*gw/w-.5,y=(s.y+.5)*gh/h-.5;
     const weight=(.5+.5*s.trust)*(1-.8*smooth(30,120,s.power));
     for(let j=Math.floor(y);j<=Math.floor(y)+1;j++)for(let i=Math.floor(x);i<=Math.floor(x)+1;i++){
       const p=Math.max(0,Math.min(gh-1,j))*gw+Math.max(0,Math.min(gw-1,i));
       grid[p]+=weight*(1-Math.abs(i-x))*(1-Math.abs(j-y));
     }
   }
   const typical=medQ(Array.from(grid).filter(a=>a>0)),broad=blurGrid(grid,gw,gh,2);
   const strength=sparse||rich?0:clip(balance)*smooth(12,60,stars.length);
   const localD=natural&&rich?.10*smooth(32,160,stars.length):0;
   for(const s of stars){
     const density=sampleGrid(grid,gw,gh,w,h,s.x,s.y);
     const target=.65*typical+.35*sampleGrid(broad,gw,gh,w,h,s.x,s.y);
     const local=clip(.5+.5*Math.log2((target+4)/(density+4)))*2-1;
     const hi=smooth(Math.log(27),Math.log(126),Math.log(s.power));
     const mid=smooth(Math.log(10),Math.log(60),Math.log(s.power));
     const fine=1-smooth(14,48,s.power);
     s.balance=local*strength*(1-hi);
     let keep=.925*hi+(1-hi)*mid*(.63+.12*s.zone);
     // Dense fields lose some faint-star protection. Sparse fields keep their
     // genuine small stars. Neither branch fabricates stars or changes positions.
     // C and D follow the two fixed 4283 proofs. Auto keeps its spatial adjustment.
     if(!sparse)keep+=(1-keep)*(rich?.70:clip(.62+.38*s.balance))*smooth(.14,.95,s.pt)*fine;
     keep+=.16*s.balance*mid*(1-hi);
     // Adjust only the protection mask, not rank or position. Fade to the
     // original D decision before reaching bright stars.
     if(localD)keep+=localD*local*fine*smooth(.10,.60,s.pt)*smooth(.25,.7,s.trust);
     s.keep=clip(keep)*(.52+.48*smooth(.05,.65,s.trust));
     s.sigma=s.r*(.60+.14*hi+.055*s.zone+(sparse?0:.20*(1-smooth(12,45,s.power))));
   }
   return stars;
 }
 // Count in occupied sky cells, so empty borders and foreground do not
 // dilute the estimate. Scale the existing D curves towards identity in
 // sparse fields. This never allocates a quota or moves a star.
 function naturalCurves(stars,amount=.75,w=0,h=0,sampleArea=0){
   const cell=192*fieldScale(w,h);
   const cells=new Map();
   for(const s of stars){
     if(!(s.trust>.25))continue;
     const key=Math.floor(s.x/cell)+','+Math.floor(s.y/cell);
     cells.set(key,(cells.get(key)||0)+1);
   }
   // The small preview intersects partial cells and cannot stand in for
   // the entire catalog. Estimate per-cell counts from its measured area.
   const density=sampleArea>0?stars.filter(s=>s.trust>.25).length*cell*cell/sampleArea:
     (cells.size?medQ(Array.from(cells.values())):0);
   const mix=clip(amount)*(.42+.58*smooth(5,48,density))*(sampleArea>0?1:smooth(0,16,stars.length));
   const curve=points=>points.map(([x,y])=>[x,Math.round(x+(y-x)*mix)]);
   return {density,mix,
     inner:curve([[0,0],[24,0],[88,28],[156,88],[216,172],[255,255]]),
     outer:curve([[0,0],[38,0],[96,10],[168,48],[224,132],[255,255]])};
 }
 // Side-by-side guide in the dialog. PS writes native Curves on Apply.
 // Interpolate the same control points here without touching the document.
 function shrinkPreview(sample,amount){
   const {rgb,protection,zone,stars,w,h,width,height}=sample;
   const plan=naturalCurves(stars,amount,width,height,sample.sampleArea);
   const lut=points=>{
     const table=new Float32Array(256);
     for(let j=1;j<points.length;j++){
       const [x0,y0]=points[j-1],[x1,y1]=points[j];
       for(let i=x0;i<=x1;i++)table[i]=y0+(y1-y0)*(i-x0)/(x1-x0);
     }
     return table;
   };
   const a=lut(plan.inner),b=lut(plan.outer),out=new Uint8Array(6*w*h);
   for(let p=0;p<w*h;p++){
     const k=3*(p+Math.floor(p/w)*w),q=protection[p]/65535,t=zone[p]/65535;
     for(let c=0;c<3;c++){
       const v=Math.round(rgb[3*p+c]/257);
       out[k+c]=v;
       out[k+3*w+c]=Math.round(v+q*(b[v]+t*(a[v]-b[v])-v));
     }
   }
   return out;
 }
 function protectionTile(stars,box,depth=16){
   const {x,y,w,h}=box,max=depth===8?255:65535;
   const out=depth===8?new Uint8Array(w*h):new Uint16Array(w*h);
   out.fill(max);
   for(const s of stars){
     const rad=2.65*s.sigma,cx=s.x-x,cy=s.y-y;
     if(!s.keep||cx+rad<0||cy+rad<0||cx-rad>=w||cy-rad>=h)continue;
     for(let j=Math.max(0,Math.ceil(cy-rad));j<=Math.min(h-1,Math.floor(cy+rad));j++){
       for(let i=Math.max(0,Math.ceil(cx-rad));i<=Math.min(w-1,Math.floor(cx+rad));i++){
         const d=((i-cx)**2+(j-cy)**2)/(s.sigma*s.sigma);
         if(d>=7)continue;
         const a=s.keep*Math.exp(-.5*d)*(1-smooth(3.8,7,d));
         out[j*w+i]=Math.min(out[j*w+i],Math.round(max*(1-a)));
       }
     }
   }
   return out;
 }
 // Compact reference rows are distinct from the post-curve scan cache. Only
 // matched, still-visible peaks may inherit rank and chromaticity.
 const MAX_REFERENCE_ROWS=12288;
 function referenceRows(stars){
   const candidates=stars.filter(s=>s.power>10&&s.trust>.25).sort((a,b)=>b.power-a.power);
   // Retain the old storage footprint on typical frames. Grow only for
   // peaks that can enter guided soft focus, ahead of the scan cache.
   const limit=Math.min(MAX_REFERENCE_ROWS,Math.max(4096,candidates.filter(s=>s.power>28).length));
   return candidates.slice(0,limit)
     .map(s=>[rDec(s.x,100),rDec(s.y,100),rDec(s.r,100),rDec(s.power,10),
       rDec(s.trust,1000),rDec(s.quality,1000),rDec(s.balance,1000),
       ...(s.color||[1,1,1]).map(c=>rDec(c,1000))]);
 }
 function matchReferences(stars,rows,field=null){
   if(!Array.isArray(rows)||!rows.length||rows.length>MAX_REFERENCE_ROWS)return 0;
   const grid=new Map();
   for(const a of rows){
     if(!Array.isArray(a)||a.length!==10||!a.every(Number.isFinite)||a[0]<0||a[1]<0||
       a[2]<1||a[2]>64||a[3]<=0||Math.abs(a[6])>1||[4,5,7,8,9].some(k=>a[k]<0||a[k]>1))return 0;
     const key=Math.floor(a[0]/32)+','+Math.floor(a[1]/32);
     if(!grid.has(key))grid.set(key,[]);
     grid.get(key).push(a);
   }
   // Calibrate once from the validated pre-shrink field, independent of the
   // current selection, threshold, scanned tiles and painted boost mask.
   if(field)field.filterScale=filterScale(rows.map(a=>a[3]).filter(power=>power>28));
   const pairs=new Map();
   for(const s of stars){
     const ix=Math.floor(s.x/32),iy=Math.floor(s.y/32);
     let best=null,min=Infinity;
     for(let j=iy-1;j<=iy+1;j++)for(let i=ix-1;i<=ix+1;i++){
       for(const a of grid.get(i+','+j)||[]){
         const d=Math.hypot(s.x-a[0],s.y-a[1]);
         if(d>Math.max(1.6,Math.min(7,.55*a[2]))||s.r<a[2]*.3||s.r>2.4*a[2]||d>=min)continue;
         best=a;min=d;
       }
     }
     if(best&&(!pairs.has(best)||pairs.get(best).d>min))pairs.set(best,{s,d:min});
   }
   for(const [a,{s}] of pairs){
     s.reference={power:a[3],trust:a[4],quality:a[5],balance:a[6],color:a.slice(7)};
   }
   return pairs.size;
 }
 function haloStar(s,opt){
   const amount=clip((opt.starSat||0)/2)*2;
   if(!amount)return s;
   const ref=s.reference,col=ref?ref.color:s.color;
   const quality=ref?ref.quality:(s.reliability||0)*.84;
   const mix=smooth(.50,.87,quality)*smooth(.075,.205,1-Math.min(...col))*Math.min(1,amount);
   if(!mix)return s;
   // Retain luminance as far as the RGB gamut allows. Tint and repair stay live.
   const Y=lumRGB(...col),gain=Math.max(1,amount);
   const adjust=orig=>{
     const l=lumRGB(...orig);
     const target=col.map(c=>Math.max(0,l*(1+gain*(c/Math.max(.01,Y)-1))));
     const scale=1/Math.max(1,...target);
     return orig.map((c,i)=>clip(c+mix*(target[i]*scale-c)));
   };
   const out={...s,color:adjust(s.color)};
   if(s.repair&&s.repair.rimColor)out.repair={...s.repair,rimColor:adjust(s.repair.rimColor)};
   return out;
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
     // In guided mode use the pre-curve signal to admit softer shoulders
     // even when their post-curve score is low. Keep the existing rejection
     // of nebulosity, the current detection and any painted mask authoritative.
     const refPower=opt.natural&&s.reference&&s.reference.trust>.25?s.reference.power:0;
     const byPower=refPower>0&&!opt.followMask;
     if(s.r<1.65&&!byPower)continue;
     if(s.sel===0)continue;
     if(byPower?refPower>28:c.scoreEff>threshold){
       // Do not change eligibility or the user's painted mask. Re-rank competing
       // automatic dabs gently and preserve contrast among clipped bright peaks.
       const ref=s.reference;
       const level=ref?smooth(Math.log(24),Math.log(520),Math.log(ref.power)):1;
       const rank=ref?1+ref.trust*(.13*ref.balance+.13*(level-.5)):1;
       const contrast=ref?1-.32*ref.trust*(1-level)*smooth(.55,.93,s.p):1;
       // Smooth shoulder for middle scores. Do not drive saturated primaries
       // harder or spread close faint neighbors into the background.
       const middle=transition*smooth(1.5,3.3,c.scoreEff)*(1-smooth(4.2,8.5,c.scoreEff));
       scored.push(Object.assign({},s,{
         pEff:c.pEff,scoreEff:c.scoreEff*rank,contrast,bgEff:c.bg,bgWeight:c.eff,bgLvl:c.lvl,
         screenGain:c.screenGain,rangeScale:c.rangeScale*(1+.32*middle),haKeep:c.haKeep,
         haloGain:1+1.15*middle,
          select:clip(s.sel===undefined?1:s.sel)*(byPower?smooth(0,.39,Math.log(refPower/28)/Math.log(645/28))*
            (.38+.62*smooth(.05,.65,ref.trust)):smooth(threshold,threshold*1.8,c.scoreEff))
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
     const effAmp=(s.contrast||1)*(drive<=knee?drive:knee+span*(1-Math.exp(-(drive-knee)/span)))*peak;
     const hiOver=Math.max(0,amount-2.6)*.20*factor;
     const wideAmp=(s.contrast||1)*(lock?.22:.26)*(1-Math.exp(-hiOver/1.05))*peak;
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
 // Calibrated LEE-style Optical Diffusion Filter grade presets (#1..#4 -> amount%, range%, coreSwell%)
 const FILTER_GRADES={
   1:{amt:140,size:100,swell:80},
   2:{amt:240,size:105,swell:100},
   3:{amt:340,size:115,swell:110},
   4:{amt:480,size:125,swell:120}
 };
 // Without a verified pre-shrink field, keep the same absolute anchors even
 // when a manual mask adds the fourth star or the user changes the threshold.
 const DEFAULT_FILTER_SCALE={loLog:Math.log(20),logSpan:Math.log(580)-Math.log(20)};
 function filterScale(energies){
   const logs=energies.filter(e=>Number.isFinite(e)&&e>0).map(e=>Math.log(e)).sort((a,b)=>a-b);
   if(logs.length<4)return DEFAULT_FILTER_SCALE;
   const hi=logs[Math.floor((logs.length-1)*.96)];
   const loLog=Math.min(logs[Math.floor((logs.length-1)*.08)],hi-1.8);
   return {loLog,logSpan:Math.max(1.8,hi-loLog)};
 }
 // Optical Diffusion Filter ("柔焦镜" / LEE Soft #1-#4 physics):
 // Deliberately allows magnitude-graded pearly core swelling (controllable via coreSwell 0..200%),
 // paired with resolution-invariant log-energy hierarchy, vivid zero-white-wash jewel star shoulders,
 // and seamless repair/starSat/bgBoost/blend integration.
 function paintFilter(stars,{x,y,w,h},opt={}){
   const acc=new Float32Array(3*w*h),rgb=new Uint16Array(acc.length);
   const amount=opt.amount===undefined?2.4:opt.amount;
   if(amount<=0||!stars.length)return {rgb,touched:false};
   const tint=opt.tint===undefined?.90:clip(opt.tint);
   const baseRange=opt.range||1;
   const swellCtrl=opt.coreSwell===undefined?1:Math.max(0,Math.min(2,opt.coreSwell));
   const bm=opt.blendMode||'screen';

   const energyOf=s=>s.reference&&s.reference.power>0
     ?s.reference.power
     :Math.max(1,(s.flux||(s.r*s.r*Math.max(.1,s.p)*3.4))/Math.max(.32,1-clip(s.bg||0)));
   const {loLog,logSpan}=opt.filterScale||DEFAULT_FILTER_SCALE;
   // Fade the whole profile, including its nonzero optical floors, below grade 1.
   const lowFade=1-(1-clip(amount/1.4))**2;
   const openCore=smooth(0,.45,swellCtrl);

   const f=clip(amount/4.8);
   const over=Math.max(0,amount-4.8);
   const hiBoost=1+.35*(1-Math.exp(-over/3.5));
   const swellF=clip(f*Math.pow(swellCtrl,.85));
   const swellAmp=clip((.28+.72*Math.pow(f,.85))*swellCtrl)*hiBoost;
   const kShoulder=(.16+.44*Math.pow(f,1.05))*hiBoost;
   const kOuter=(.03+.17*Math.pow(f,1.28))*hiBoost;
   const wScale=(.74+.50*Math.pow(f,.90))*baseRange;
   const cutMult=Math.max(7.5,Math.min(10.5,6.8+2.6*f));

   for(const s of stars){
     const range=wScale*(s.rangeScale||1);
     const R=cutMult*range*s.r;
     const u=s.x-x,v=s.y-y;
     if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;

     const ev=opt.repairHalo?evaluateStarRepair(s,opt):null;
     const useRep=Boolean(ev&&ev.active);
     const cliffW=useRep?ev.cliffW:0;

     const uMag=clip((Math.log(Math.max(1,energyOf(s)))-loLog)/logSpan);
     const selW=clip(s.select===undefined?1:s.select);
     const keep=s.haKeep===undefined?1-clip(s.ha||0):s.haKeep;
     const sg=Math.min(1.85,s.screenGain||1);
     const coreWeight=(.08+.92*Math.pow(uMag,1.10))*Math.sqrt(selW);
     const haloPower=(.16+.84*Math.pow(uMag,.88))*Math.sqrt(selW);
     const relKeep=(s.reliability||.85)*keep*(s.contrast||1);
     const envBody=coreWeight*relKeep*Math.pow(sg,.40);
     const envHalo=haloPower*relKeep*Math.pow(sg,.65);
     if(!(envHalo>1e-4))continue;

     const rBody=(.72+swellF*(.34+.80*coreWeight))*Math.pow(baseRange,.65);
     const sigSh=(1.15+.68*haloPower+.30*rBody)*range;
     const sigOut=(2.15+.55*haloPower)*range;

     const {cNear,cFar}=useRep?repairColorPair(s,tint,ev):{cNear:s.color.map(c=>1-tint*(1-c)),cFar:s.color.map(c=>1-tint*(1-c))};
     const bgEv=useRep?(s.bgEval||null):null;
     const bgRef=bgEv&&bgEv.bgRef?bgEv.bgRef:[.3,.3,.3];
     const moatW=useRep?ev.moatW*smooth(.15,.90,amount):0;
     const posW=useRep?ev.posW:0;
     const moatCap=bm==='dodge'?.04:.065;
     const gateIn=.48-.12*cliffW;
     const gateOut=.96+cliffW*(.70-.96);
     const lutLen=Math.ceil(cutMult*range*64)+2;
     const lutR=new Float32Array(lutLen),lutG=new Float32Array(lutLen),lutB=new Float32Array(lutLen);
     for(let k=0;k<lutLen;k++){
       const t=k/64;
       if(!openCore&&t<=gateIn)continue;
       const taper=haloTaper(t/(cutMult*range));
       let gBody=0;
       if(swellCtrl>0){
         const uB=t/Math.max(.35,rBody);
         gBody=clip(swellAmp*envBody*.96*Math.exp(-.693*Math.pow(uB,2.25))*taper);
       }
       const hGate=openCore+(1-openCore)*smooth(gateIn,gateOut,t);
       const gSh=clip(kShoulder*envHalo*Math.exp(-.5*(t/sigSh)**2)*hGate*taper);
       const gOut=clip(kOuter*Math.pow(haloPower,.22)*envHalo*Math.pow(1+(t/sigOut)**2,-2.15)*hGate*taper);
       // Natural pearly-white hot center inside swollen core, transitioning promptly to 100% pure vivid star color on the shoulder!
       const pearlWhite=(1-smooth(.32*rBody,.90*rBody,t))*(1-.26*tint);
       const colMix=smooth(1.25,2.80,t);
       const c0=cNear[0]+colMix*(cFar[0]-cNear[0]);
       const c1=cNear[1]+colMix*(cFar[1]-cNear[1]);
       const c2=cNear[2]+colMix*(cFar[2]-cNear[2]);
       let hr=1-(1-gBody*(c0+pearlWhite*(1-c0)))*(1-gSh*c0)*(1-gOut*c0);
       let hg=1-(1-gBody*(c1+pearlWhite*(1-c1)))*(1-gSh*c1)*(1-gOut*c1);
       let hb=1-(1-gBody*(c2+pearlWhite*(1-c2)))*(1-gSh*c2)*(1-gOut*c2);
       if(bgEv&&(moatW>.05||posW>.05)&&t>=.75){
         const mGate=smooth(.75,1.25,t)*(1-smooth(3.6,4.8,t));
         const d0=repairBlendDenom(bm,bgRef[0]),d1=repairBlendDenom(bm,bgRef[1]),d2=repairBlendDenom(bm,bgRef[2]);
         if(d0>0){
           if(moatW>.05){
             const neg=sampleRadial3(bgEv.prof,t,'negRGB');
             hr+=Math.min(moatCap,(neg[0]/d0)*moatW*mGate);
             hg+=Math.min(moatCap,(neg[1]/d1)*moatW*mGate);
             hb+=Math.min(moatCap,(neg[2]/d2)*moatW*mGate);
           }
           if(posW>.05){
             const pos=sampleRadial3(bgEv.prof,t,'posRGB');
             hr=Math.max(0,hr-(pos[0]/d0)*posW*mGate*.85);
             hg=Math.max(0,hg-(pos[1]/d1)*posW*mGate*.85);
             hb=Math.max(0,hb-(pos[2]/d2)*posW*mGate*.85);
           }
         }
       }
       lutR[k]=lowFade*clip(hr);lutG[k]=lowFade*clip(hg);lutB[k]=lowFade*clip(hb);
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
   if(openCore<1){
     for(const s of stars){
       const selW=clip(s.select===undefined?1:s.select);
       if(selW<=0)continue;
       const sEv=opt.repairHalo?evaluateStarRepair(s,opt):null;
       const sCliff=sEv&&sEv.active?sEv.cliffW:0;
       const u=s.x-x,v=s.y-y,r=s.r,inner=.48-.12*sCliff,outer=.72-.18*sCliff,R=r*outer;
       if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;
       for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
         for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
           const z=smooth(inner,outer,Math.hypot(i-u,j-v)/r);
           const keepHalo=1-(1-openCore)*selW*(1-z);
           if(keepHalo<1)for(let c=0,b=3*(j*w+i);c<3;c++)acc[b+c]*=keepHalo;
         }
       }
     }
   }
   let touched=false;
   for(let i=0;i<rgb.length;i++){
     rgb[i]=Math.round(clip(acc[i])*65535);
     if(rgb[i])touched=true;
   }
   return {rgb,touched};
 }
 function paint(stars,box,options={}){
   // Stable accumulation for overlapping Float32 halos, independent of selection order.
   if(stars.length>1)stars=stars.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
   if(options.starSat>0)stars=stars.map(s=>haloStar(s,options));
   if(options.model==='psf')return paintPSF(stars,box,options);
   if(options.model==='filter')return paintFilter(stars,box,options);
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
     const amplitude=(s.contrast||1)*(a<=knee?a:knee+span*(1-Math.exp(-(a-knee)/span)));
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

 // ---------- Document-Persistent Star Catalog Cache (Schema v3) ----------
 // Zero-dependency 52-byte planar binary + pure-JS LZSS/RLE codec (~38 B/star, PS 25.0+ UXP safe),
 // FNV-1a fingerprinting, position-sensitive spatial probes, exact per-tile boost-mask hashing,
 // background-drift threshold guard, and Photoshop-merged-RDF safe XMP helpers.
 const CATALOG_VERSION=3;
 const CATALOG_MAX_STARS=65000;
 const CATALOG_MAX_SLOTS=4;
 const CATALOG_MAX_BYTES=2400000;
 const CATALOG_NS='https://github.com/X2Ming/StarSoft/ns/catalog/1.0/';
 const B64_ALPHA='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 const B64_INV=new Int16Array(128).fill(-1);
 for(let i=0;i<64;i++)B64_INV[B64_ALPHA.charCodeAt(i)]=i;
 function bytesToB64(u8){
   const n=u8.length,parts=[];
   for(let i=0;i<n;i+=3){
     const a=u8[i],b=i+1<n?u8[i+1]:0,c=i+2<n?u8[i+2]:0;
     const v=(a<<16)|(b<<8)|c;
     parts.push(B64_ALPHA[(v>>>18)&63],B64_ALPHA[(v>>>12)&63],i+1<n?B64_ALPHA[(v>>>6)&63]:'=',i+2<n?B64_ALPHA[v&63]:'=');
   }
   return parts.join('');
 }
 function b64ToBytes(s){
   if(typeof s!=='string'||!s.length||(s.length&3))return null;
   const len=s.length,padC=(s[len-1]==='='?1:0)+(s[len-2]==='='?1:0);
   const out=new Uint8Array((len>>>2)*3-padC);
   let o=0;
   for(let i=0;i<len;i+=4){
     const c0=s.charCodeAt(i),c1=s.charCodeAt(i+1),c2=s.charCodeAt(i+2),c3=s.charCodeAt(i+3);
     if(c0>127||c1>127||c2>127||c3>127)return null;
     const a=B64_INV[c0],b=B64_INV[c1],c=c2===61?0:B64_INV[c2],d=c3===61?0:B64_INV[c3];
     if(a<0||b<0||c<0||d<0)return null;
     const v=(a<<18)|(b<<12)|(c<<6)|d;
     out[o++]=(v>>>16)&255;
     if(o<out.length)out[o++]=(v>>>8)&255;
     if(o<out.length)out[o++]=v&255;
   }
   return out;
 }
 function lzPackBytes(src){
   const n=src.length,out=[],head=new Int32Array(4096).fill(-1);
   let i=0,lit=0;
   const flush=end=>{
     let p=lit;
     while(p<end){
       const k=Math.min(127,end-p);
       out.push(k);
       for(let j=0;j<k;j++)out.push(src[p++]);
     }
   };
   while(i<n){
     let rl=1;const b0=src[i];
     while(i+rl<n&&rl<67&&src[i+rl]===b0)rl++;
     if(rl>=4){flush(i);out.push(0x80|(rl-4),b0);i+=rl;lit=i;continue;}
     let bl=0,bo=0;
     if(i+4<=n){
       const h=((b0<<4)^(src[i+1]<<2)^src[i+2])&0xfff;
       const prev=head[h];head[h]=i;
       if(prev>=0&&i-prev<=4095){
         let m=0,mm=Math.min(67,n-i);
         while(m<mm&&src[prev+m]===src[i+m])m++;
         if(m>=4){bl=m;bo=i-prev;}
       }
     }
     if(bl>=4){flush(i);out.push(0xC0|(bl-4),bo&255,(bo>>8)&15);i+=bl;lit=i;}
     else i++;
   }
   flush(n);
   return new Uint8Array(out);
 }
 function lzUnpackBytes(src,expectedLen){
   if(!src||!(expectedLen>=0))return null;
   const out=new Uint8Array(expectedLen);
   let i=0,o=0;
   while(i<src.length){
     const tag=src[i++];
     if((tag&0x80)===0){
       if(tag===0||o+tag>expectedLen||i+tag>src.length)return null;
       for(let k=0;k<tag;k++)out[o++]=src[i++];
     }else if((tag&0xC0)===0x80){
       const len=(tag&63)+4,val=src[i++];
       if(o+len>expectedLen||val===undefined)return null;
       for(let k=0;k<len;k++)out[o++]=val;
     }else{
       const len=(tag&63)+4;
       if(i+1>=src.length)return null;
       const off=src[i++]|(src[i++]<<8);
       if(off<=0||off>o||o+len>expectedLen)return null;
       for(let k=0;k<len;k++)out[o]=out[o-off],o++;
     }
   }
   return o===expectedLen?out:null;
 }
 function catalogHash(str){
   const s=String(str||'');
   let h=0x811c9dc5;
   for(let i=0;i<s.length;i++){
     h^=s.charCodeAt(i);
     h=Math.imul(h,0x01000193)>>>0;
   }
   return h.toString(16).padStart(8,'0');
 }
 const rDec=(v,m)=>{const n=Number(v);return Number.isFinite(n)?Math.round(n*m)/m:0;};
 const STAR_BIN_STRIDE=52;
 // Compact quantized records. Preserve both tile membership and the pixel sampled
 // by Math.round() for follow-mask, including values just below a half pixel.
 function catalogCoord(v){
   const x=Math.max(0,Number(v)||0);
   return Math.min(Math.round(x*1000),Math.floor(x)*1000+999,Math.round(x)*1000+499);
 }
 function packStarsBinary(stars){
   if(!Array.isArray(stars)||!stars.length)return null;
   const n=stars.length,raw=new Uint8Array(n*STAR_BIN_STRIDE);
   const f32=new Float32Array(1),u32=new Uint32Array(f32.buffer);
   const u16=v=>Math.max(0,Math.min(65535,Math.round(Number.isFinite(v)?v:0)));
   const u8=v=>Math.max(0,Math.min(255,Math.round(Number.isFinite(v)?v:0)));
   const p16=(c,i,v)=>{raw[c*n+i]=v&255;raw[(c+1)*n+i]=(v>>>8)&255;};
   const p32=(c,i,v)=>{raw[c*n+i]=v&255;raw[(c+1)*n+i]=(v>>>8)&255;raw[(c+2)*n+i]=(v>>>16)&255;raw[(c+3)*n+i]=(v>>>24)&255;};
   let px=0,py=0;
   const owners=[];
   for(let i=0;i<n;i++){
     const s=stars[i];
     if(s.owner)owners.push([i,s.owner]);
     const xi=catalogCoord(s.x),yi=catalogCoord(s.y);
     const dx=xi-px,dy=yi-py;px=xi;py=yi;
     p32(0,i,((dx<<1)^(dx>>31))>>>0);
     p32(4,i,((dy<<1)^(dy>>31))>>>0);
     f32[0]=Number(s.score)||0;p32(8,i,u32[0]);
     p16(12,i,u16((Number(s.r)||0)*1000));
     p16(14,i,u16(clip(s.p)*65535));
     p16(16,i,u16(2500*Math.log(1+Math.max(0,Number(s.flux)||0))));
     p16(18,i,u16(clip(s.ext)*10000));
     const ws=Array.isArray(s.wingSamples)?s.wingSamples:[0,0,0];
     const col=Array.isArray(s.color)?s.color:[1,1,1];
     const rep=s.repair,rc=rep&&Array.isArray(rep.rimColor)?rep.rimColor:col;
     p16(20,i,u16(clip(ws[0])*10000));p16(22,i,u16(clip(ws[1])*10000));p16(24,i,u16(clip(ws[2])*10000));
     p16(26,i,u16(clip(col[0])*1000));p16(28,i,u16(clip(col[1])*1000));p16(30,i,u16(clip(col[2])*1000));
     p16(32,i,u16(clip(s.reliability)*1000));
     p16(34,i,u16(clip(s.bg)*65535));
     p16(36,i,u16(clip(s.ha)*65535));
     p16(38,i,u16(clip(s.crowd)*65535));
     p16(40,i,u16(clip(s.sel===undefined?1:s.sel)*1000));
     raw[42*n+i]=u8(128+Math.max(-127,Math.min(127,Math.round((clip(rc[0])-clip(col[0]))*127))));
     raw[43*n+i]=u8(128+Math.max(-127,Math.min(127,Math.round((clip(rc[1])-clip(col[1]))*127))));
     raw[44*n+i]=u8(128+Math.max(-127,Math.min(127,Math.round((clip(rc[2])-clip(col[2]))*127))));
     p16(45,i,u16(clip(rep?rep.cliffRaw:0)*1000));
     p16(47,i,u16(clip(rep?rep.colorRiskRaw:0)*1000));
     raw[49*n+i]=u8(clip(s.ecc)*250);
     raw[50*n+i]=u8(clip(s.floor)*250);
     raw[51*n+i]=u8((Number(s.snr)||0)*2);
   }
   const b64=bytesToB64(lzPackBytes(raw));
   return {fmt:'b3',scale:1000,length:n,b64,owners,check:catalogHash(b64+JSON.stringify(owners))};
 }
 function unpackStarsBinary(packed){
   const n=packed&&(Number.isInteger(packed.length)?packed.length:packed.n);
   if(!packed||packed.fmt!=='b3'||!Number.isInteger(n)||n<=0||n>CATALOG_MAX_STARS||typeof packed.b64!=='string')return null;
   if(packed.check!==undefined&&(!Array.isArray(packed.owners)||catalogHash(packed.b64+JSON.stringify(packed.owners))!==packed.check))return null;
   const scale=packed.scale===undefined?100:packed.scale;
   if(scale!==100&&scale!==1000)return null;
   const comp=b64ToBytes(packed.b64);
   if(!comp)return null;
   const raw=lzUnpackBytes(comp,n*STAR_BIN_STRIDE);
   if(!raw)return null;
   const f32=new Float32Array(1),u32=new Uint32Array(f32.buffer);
   const g16=(c,i)=>raw[c*n+i]|(raw[(c+1)*n+i]<<8);
   const g32=(c,i)=>(raw[c*n+i]|(raw[(c+1)*n+i]<<8)|(raw[(c+2)*n+i]<<16)|(raw[(c+3)*n+i]<<24))>>>0;
   const out=new Array(n);
   let px=0,py=0;
   for(let i=0;i<n;i++){
     const zdx=g32(0,i),zdy=g32(4,i);
     const dx=(zdx>>>1)^-(zdx&1),dy=(zdy>>>1)^-(zdy&1);
     px+=dx;py+=dy;
     if(px<0||py<0)return null;
     u32[0]=g32(8,i);const score=f32[0];
     if(!Number.isFinite(score))return null;
     const r=g16(12,i)/1000,p=g16(14,i)/65535;
     const flux=Math.expm1(g16(16,i)/2500);
     const ext=g16(18,i)/10000;
     const wingSamples=[g16(20,i)/10000,g16(22,i)/10000,g16(24,i)/10000];
     const color=[g16(26,i)/1000,g16(28,i)/1000,g16(30,i)/1000];
     const reliability=g16(32,i)/1000,bg=g16(34,i)/65535,ha=g16(36,i)/65535;
     const crowd=g16(38,i)/65535,sel=g16(40,i)/1000;
     const rimColor=[
       clip(color[0]+(raw[42*n+i]-128)/127),
       clip(color[1]+(raw[43*n+i]-128)/127),
       clip(color[2]+(raw[44*n+i]-128)/127)
     ];
     const cliffRaw=g16(45,i)/1000,colorRiskRaw=g16(47,i)/1000;
     const ecc=raw[49*n+i]/250,floor=raw[50*n+i]/250,snr=raw[51*n+i]/2;
     out[i]={
       x:px/scale,y:py/scale,r,p,score,flux,ecc,snr,fwhm:2*r,floor,ext,wingSamples,color,
       reliability,bg,ha,bgGrad:0,crowd,sel,
       repair:{rimColor,cliffRaw,colorRiskRaw,dHueRimEng:0,dLumColor:0,satRunaway:0}
     };
   }
   if(packed.owners){
     if(!Array.isArray(packed.owners))return null;
     for(const pair of packed.owners){
       if(!Array.isArray(pair)||!Number.isInteger(pair[0])||!out[pair[0]]||typeof pair[1]!=='string'||!/^\d+,\d+$/.test(pair[1]))return null;
       out[pair[0]].owner=pair[1];
     }
   }
   return out;
 }
 function serializeStars(stars,maxCount=CATALOG_MAX_STARS){
   if(!Array.isArray(stars)||!stars.length)return [];
   const list=stars.length>maxCount
     ?stars.slice().sort((a,b)=>(b.score||0)-(a.score||0)||(b.p||0)-(a.p||0)||a.y-b.y||a.x-b.x).slice(0,maxCount)
     :stars;
   const out=new Array(list.length);
   for(let i=0;i<list.length;i++){
     const s=list[i];
     const ws=Array.isArray(s.wingSamples)?s.wingSamples:[0,0,0];
     const col=Array.isArray(s.color)?s.color:[1,1,1];
     const rep=s.repair;
     const rc=rep&&Array.isArray(rep.rimColor)?rep.rimColor:col;
     out[i]=[
       rDec(s.x,100),rDec(s.y,100),rDec(s.r,1000),rDec(s.p,10000),rDec(s.score,1000),
       rDec(s.flux,100),rDec(s.ecc,1000),rDec(s.snr,100),rDec(s.fwhm,1000),rDec(s.floor,10000),
       rDec(s.ext,10000),rDec(ws[0],10000),rDec(ws[1],10000),rDec(ws[2],10000),
       rDec(col[0],1000),rDec(col[1],1000),rDec(col[2],1000),
       rDec(s.reliability,1000),rDec(s.bg,10000),rDec(s.ha,10000),rDec(s.crowd,1000),
       s.sel===undefined?1:rDec(s.sel,1000),
       rDec(rc[0],1000),rDec(rc[1],1000),rDec(rc[2],1000),
       rDec(rep?rep.cliffRaw:0,1000),rDec(rep?rep.colorRiskRaw:0,1000),
       rDec(rep?rep.dHueRimEng:0,10),rDec(rep?rep.dLumColor:0,1000),rDec(rep?rep.satRunaway:0,1000)
     ];
   }
   return out;
 }
 function deserializeStars(rows){
   if(rows&&!Array.isArray(rows)&&rows.fmt==='b3')return unpackStarsBinary(rows);
   if(!Array.isArray(rows))return null;
   const out=new Array(rows.length);
   for(let i=0;i<rows.length;i++){
     const t=rows[i];
     if(!Array.isArray(t)||t.length<22)return null;
     for(let k=0;k<22;k++)if(typeof t[k]!=='number'||!Number.isFinite(t[k]))return null;
     const repair=t.length>=30?{
       rimColor:[t[22],t[23],t[24]],
       cliffRaw:t[25],colorRiskRaw:t[26],dHueRimEng:t[27],dLumColor:t[28],satRunaway:t[29]
     }:{rimColor:[t[14],t[15],t[16]],cliffRaw:0,colorRiskRaw:0,dHueRimEng:0,dLumColor:0,satRunaway:0};
     out[i]={
       x:t[0],y:t[1],r:t[2],p:t[3],score:t[4],
       flux:t[5],ecc:t[6],snr:t[7],fwhm:t[8],floor:t[9],
       ext:t[10],wingSamples:[t[11],t[12],t[13]],
       color:[t[14],t[15],t[16]],
       reliability:t[17],bg:t[18],ha:t[19],bgGrad:0,crowd:t[20],sel:t[21],
       repair
     };
   }
   return out;
 }
 // Exact per-tile boost-mask FNV-1a digest (quantized to 8-bit so 1-LSB save jitter never misfires, while catching ANY single brushed star!).
 // Returns null if the tile has no active mask pixels (>0.4%), or "<8hex>:<edgeBits>" where edgeBits marks non-zero pixels within pad(128px) of L/R/T/B borders.
 function maskTileDigest(buf,w,h,maxVal=65535,margin=pad){
   if(!buf||!w||!h||buf.length<w*h)return null;
   const is16=maxVal>255,thr=is16?262:1;
   let hash=0x811c9dc5,active=0,edge=0;
   const rx=w-margin,by=h-margin;
   for(let y=0,i=0;y<h;y++){
     const topEdge=y<margin,botEdge=y>=by;
     for(let x=0;x<w;x++,i++){
       const raw=buf[i];
       if(raw<=thr)continue;
       active++;
       const q=is16?(raw>>>8):raw;
       hash^=(i&255);hash=Math.imul(hash,0x01000193)>>>0;
       hash^=((i>>>8)&255);hash=Math.imul(hash,0x01000193)>>>0;
       hash^=((i>>>16)&255);hash=Math.imul(hash,0x01000193)>>>0;
       hash^=q;hash=Math.imul(hash,0x01000193)>>>0;
       if(x<margin)edge|=1;
       if(x>=rx)edge|=2;
       if(topEdge)edge|=4;
       if(botEdge)edge|=8;
     }
   }
   if(!active)return null;
   hash^=(active&255);hash=Math.imul(hash,0x01000193)>>>0;
   hash^=((active>>>8)&255);hash=Math.imul(hash,0x01000193)>>>0;
   return hash.toString(16).padStart(8,'0')+':'+edge;
 }
 // Compare previous and current sparse tile-digest maps; expand any tile whose changed pixels touch within pad(128px)
 // of a tile border into adjacent tiles so partial re-scans stay 100% mathematically identical to full scans.
 function diffMaskTiles(prevMap,curMap,blocks,edge=1024){
   const prev=prevMap||{},cur=curMap||{};
   const byKey=new Map();
   for(const b of blocks)byKey.set(b.x+','+b.y,b);
   const dirty=new Set();
   const parseEdge=s=>typeof s==='string'?Number(s.split(':')[1]||0):15;
   const addBox=(x,y)=>{const k=x+','+y;if(byKey.has(k))dirty.add(k);};
   for(const b of blocks){
     const k=b.x+','+b.y;
     const p=prev[k]||null,c=cur[k]||null;
     if(p===c)continue;
     dirty.add(k);
     const e=(p?parseEdge(p):0)|(c?parseEdge(c):0);
     if(e&1)addBox(b.x-edge,b.y);
     if(e&2)addBox(b.x+edge,b.y);
     if(e&4)addBox(b.x,b.y-edge);
     if(e&8)addBox(b.x,b.y+edge);
     if((e&1)&&(e&4))addBox(b.x-edge,b.y-edge);
     if((e&2)&&(e&4))addBox(b.x+edge,b.y-edge);
     if((e&1)&&(e&8))addBox(b.x-edge,b.y+edge);
     if((e&2)&&(e&8))addBox(b.x+edge,b.y+edge);
   }
   const changedBoxes=[];
   for(const k of dirty)changedBoxes.push(byKey.get(k));
   return {identical:dirty.size===0,changedBoxes,changedKeys:dirty};
 }
 // scan() also uses continuous minP and scoreMax gates. Even a small local
 // luminance change can introduce a star that a cached list cannot recover.
 function bgGridDigest(field){
   if(!field||!field.finalized||!field.lum||!field.gw||!field.gh)return null;
   const a=field.lum,words=new Uint32Array(a.buffer,a.byteOffset,a.length);
   let hash=0x811c9dc5;
   for(let i=0;i<words.length;i++)hash=Math.imul(hash^words[i],0x01000193);
   return [field.gw,field.gh,hash>>>0];
 }
 function bgDriftCheck(prev,cur){
   const ok=Array.isArray(prev)&&Array.isArray(cur)&&prev.length===3&&cur.length===3&&prev.every((x,i)=>Number.isFinite(x)&&x===cur[i]);
   return {ok,reason:ok?'ok':'shift'};
 }
 // Position-sensitive patch digest: [meanR, meanG, meanB, q50, q95, cx, cy, qTL, qTR, qBL, qBR].
 // Catches 1px layer moves, flips, rotations, equal-size crops, and subtle Curve/mask edits.
 function probeDigest(rgb,w,h){
   if(!rgb||!w||!h||rgb.length<w*h*3)return null;
   const n=w*h,ys=new Float32Array(n);
   let sr=0,sg=0,sb=0,sy=0,sx=0,syy=0;
   const qSum=[0,0,0,0],qCnt=[0,0,0,0];
   const hx=w*.5,hy=h*.5;
   for(let y=0,i=0,j=0;y<h;y++){
     const qb=y<hy?0:2;
     for(let x=0;x<w;x++,i++,j+=3){
       const r=rgb[j]/65535,g=rgb[j+1]/65535,b=rgb[j+2]/65535;
       const lum=.24*r+.52*g+.24*b;
       sr+=r;sg+=g;sb+=b;ys[i]=lum;
       sy+=lum;sx+=(x+.5)*lum;syy+=(y+.5)*lum;
       const qi=qb+(x<hx?0:1);
       qSum[qi]+=lum;qCnt[qi]++;
     }
   }
   ys.sort();
   const q=f=>ys[Math.min(n-1,Math.floor(n*f))];
   const cx=sy>1e-5?sx/(sy*w):.5;
   const cy=sy>1e-5?syy/(sy*h):.5;
   return [
     rDec(sr/n,10000),rDec(sg/n,10000),rDec(sb/n,10000),rDec(q(.50),10000),rDec(q(.95),10000),
     rDec(cx,10000),rDec(cy,10000),
     rDec(qCnt[0]?qSum[0]/qCnt[0]:0,10000),rDec(qCnt[1]?qSum[1]/qCnt[1]:0,10000),
     rDec(qCnt[2]?qSum[2]/qCnt[2]:0,10000),rDec(qCnt[3]?qSum[3]/qCnt[3]:0,10000)
   ];
 }
 function probesMatch(expected,actual,tol=.004){
   if(!Array.isArray(expected)||!Array.isArray(actual)||!expected.length||expected.length!==actual.length)return false;
   for(let i=0;i<expected.length;i++){
     const e=expected[i],a=actual[i];
     if(!e||!a||!Array.isArray(e.d)||!Array.isArray(a.d)||e.d.length!==11||a.d.length!==11)return false;
     if(e.x!==a.x||e.y!==a.y||e.w!==a.w||e.h!==a.h)return false;
     for(let k=0;k<11;k++){
       const limit=(k===5||k===6)?Math.max(tol,.008):tol;
       if(Math.abs(e.d[k]-a.d[k])>limit)return false;
     }
   }
   return true;
 }
 // Full-frame 8x8 spatial thumbnail digest (for RGB star stack or 1-channel boost mask).
 // Catches local brush strokes, clone/heal edits, crops, flips, or curve changes ANYWHERE on the canvas.
 function thumbDigest(buf,w,h,ch=3,maxVal=65535,grid=8){
   if(!buf||!w||!h||buf.length<w*h*ch)return null;
   const cells=grid*grid;
   const sum=new Float64Array(cells),cnt=new Uint32Array(cells),mx=new Float64Array(cells);
   let sr=0,sg=0,sb=0;
   const inv=1/Math.max(1,maxVal);
   for(let y=0;y<h;y++){
     const gy=Math.min(grid-1,Math.floor(y*grid/h))*grid;
     for(let x=0;x<w;x++){
       const gx=Math.min(grid-1,Math.floor(x*grid/w));
       const ci=gy+gx;
       let lum;
       if(ch>=3){
         const j=(y*w+x)*ch;
         const r=buf[j]*inv,g=buf[j+1]*inv,b=buf[j+2]*inv;
         sr+=r;sg+=g;sb+=b;
         lum=.24*r+.52*g+.24*b;
       }else{
         lum=buf[y*w+x]*inv;
         sr+=lum;
       }
       sum[ci]+=lum;cnt[ci]++;
       if(lum>mx[ci])mx[ci]=lum;
     }
   }
   const n=w*h;
   const out=ch>=3?[rDec(sr/n,10000),rDec(sg/n,10000),rDec(sb/n,10000)]:[rDec(sr/n,10000)];
   for(let i=0;i<cells;i++)out.push(rDec(cnt[i]?sum[i]/cnt[i]:0,10000));
   for(let i=0;i<cells;i++)out.push(rDec(mx[i],10000));
   return out;
 }
 function thumbsMatch(a,b,meanTol=.0035,peakTol=.015){
   if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length||a.length<10)return false;
   const header=Number.isInteger(Math.sqrt((a.length-1)/2))?1:3;
   const cells=(a.length-header)/2;
   for(let i=0;i<header+cells;i++)if(Math.abs(a[i]-b[i])>meanTol)return false;
   for(let i=header+cells;i<a.length;i++)if(Math.abs(a[i]-b[i])>peakTol)return false;
   return true;
 }
 function catalogProbeBoxes(stars,w,h){
   const sz=Math.min(32,Math.max(1,w),Math.max(1,h));
   const out=[],seen=new Set(),quads=new Set();
   const push=(cx,cy)=>{
     const x=Math.max(0,Math.min(w-sz,Math.round(cx-sz/2)));
     const y=Math.max(0,Math.min(h-sz,Math.round(cy-sz/2)));
     const k=x+','+y;
     if(!seen.has(k)){seen.add(k);out.push({x,y,w:sz,h:sz});quads.add((cx>=w*.5?1:0)+(cy>=h*.5?2:0));return true;}
     return false;
   };
   if(Array.isArray(stars)&&stars.length){
     const top=stars.slice().sort((a,b)=>(b.score||0)-(a.score||0)||a.y-b.y||a.x-b.x);
     for(const s of top){
       push(s.x,s.y);
       if(out.length>=3)break;
     }
     for(const s of top){
       if(out.length>=5)break;
       const q=(s.x>=w*.5?1:0)+(s.y>=h*.5?2:0);
       if(!quads.has(q))push(s.x,s.y);
     }
   }
   for(const [fx,fy] of [[.18,.18],[.82,.82],[.82,.18],[.18,.82]]){
     if(out.length>=5)break;
     push(w*fx,h*fy);
   }
   return out;
 }
 function xmlEscape(s){
   return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 }
 function xmlUnescape(s){
   return String(s).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
 }
 function findCatalogPrefix(xmp){
   if(typeof xmp!=='string')return 'starsoft';
   const m=xmp.match(/xmlns:([A-Za-z0-9_.-]+)="https:\/\/github\.com\/X2Ming\/StarSoft\/ns\/catalog\/1\.0\/"/);
   return m?m[1]:'starsoft';
 }
 function extractCatalogJson(xmp){
   if(typeof xmp!=='string'||!xmp)return null;
   const pref=findCatalogPrefix(xmp).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   let m=xmp.match(new RegExp('<'+pref+':Catalog\\b[^>]*>([\\s\\S]*?)<\\/'+pref+':Catalog>'));
   if(!m)m=xmp.match(new RegExp('\\b'+pref+':Catalog="([^"]*)"'));
   if(!m)return null;
   try{return JSON.parse(xmlUnescape(m[1]));}catch(_){return null;}
 }
 // Surgically replaces ONLY the StarSoft Catalog property while preserving 100% of existing EXIF / CameraRaw / xmpMM / IPTC metadata,
 // even after Photoshop merges all namespaces into a single <rdf:Description> on save.
 function buildCatalogXml(existingXmp,catalogObj){
   const json=JSON.stringify(catalogObj);
   if(json.length>CATALOG_MAX_BYTES)return null;
   const esc=xmlEscape(json);
   const block='<rdf:Description rdf:about="" xmlns:starsoft="'+CATALOG_NS+'"><starsoft:Catalog>'+esc+'</starsoft:Catalog></rdf:Description>';
   if(typeof existingXmp==='string'&&existingXmp.includes('</rdf:RDF>')){
     const pref=findCatalogPrefix(existingXmp).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
     let cleaned=existingXmp
       .replace(new RegExp('\\s*<'+pref+':Catalog\\b[^>]*>[\\s\\S]*?<\\/'+pref+':Catalog>','g'),'')
       .replace(new RegExp('\\s+'+pref+':Catalog="[^"]*"','g'),'');
     // Remove any now-empty StarSoft-only rdf:Description wrapper left from an earlier write (never touch merged blocks with other xmlns!).
     cleaned=cleaned.replace(/<rdf:Description\s+rdf:about=""\s+xmlns:starsoft="https:\/\/github\.com\/X2Ming\/StarSoft\/ns\/catalog\/1\.0\/"\s*>\s*<\/rdf:Description>\s*/g,'');
     const idx=cleaned.lastIndexOf('</rdf:RDF>');
     if(idx>=0)return cleaned.slice(0,idx)+block+'\n'+cleaned.slice(idx);
   }
   return '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'+block+'\n</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';
 }

 function *tiles(w,h,edge=1024){
   for(let y=0;y<h;y+=edge)for(let x=0;x<w;x+=edge)yield {x,y,w:Math.min(edge,w-x),h:Math.min(edge,h-y)}
 }
 function bounds(box,w,h){
   const x=Math.max(0,box.x-pad),y=Math.max(0,box.y-pad);
   return {x,y,w:Math.min(w,box.x+box.w+pad)-x,h:Math.min(h,box.y+box.h+pad)-y}
 }
 return {
   measureReferences,prepareField,naturalCurves,shrinkPreview,protectionTile,referenceRows,matchReferences,filterScale,
   protectRGB,boostPixels,corePad,HALO_CUT,FILTER_GRADES,PRESETS,haFactor,createBgField,accumulateBgField,finalizeBgField,attachBgField,sampleGrid,
   levelsWeight,buildMaskGrid,renderMaskTile,differenceTile,
   resolvePreset,suggestPreset,starComp,scan,choose,followThreshold,fitWing,
   evalBgBounds,measureStarBgResidual,evaluateStarRepair,floorProbeBoxes,analyzeStarFloor,paint,tiles,bounds,
   BLEND_KEYS,blendPx,prepareBoost,renderBoostMaskF,renderBoostMaskTile,compositeBoost,
   CATALOG_VERSION,CATALOG_MAX_STARS,CATALOG_MAX_SLOTS,CATALOG_MAX_BYTES,
   catalogHash,packStarsBinary,unpackStarsBinary,serializeStars,deserializeStars,
   maskTileDigest,diffMaskTiles,bgGridDigest,bgDriftCheck,
   probeDigest,probesMatch,thumbDigest,thumbsMatch,catalogProbeBoxes,
   extractCatalogJson,buildCatalogXml
 };
})();
module.exports=StarSoft;
