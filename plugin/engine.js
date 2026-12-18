// X_ming StarSoft · deterministic tiled analysis, encoded RGB [0..65535].
// No filesystem or host dependencies. Coordinates are global pixel indices.
const StarSoft = (()=>{
 const clip=x=>Math.max(0,Math.min(1,x));
 function smooth(a,b,x){x=clip((x-a)/(b-a));return x*x*(3-2*x)}
 const angles=Array.from({length:24},(_,i)=>[Math.cos((i+.33)*Math.PI/12),Math.sin((i+.33)*Math.PI/12)]);
 const pad=112;
 function scan(rgb,w,h,left,top,box){
  if(rgb.length!==w*h*3)throw Error("星层像素长度不符");
  let Y=new Float32Array(w*h),S=new Float32Array(w*h),V=new Float32Array(w*h);
  for(let i=0,j=0;i<Y.length;i++,j+=3)Y[i]=(.24*rgb[j]+.52*rgb[j+1]+.24*rgb[j+2])/65535;
  // Seven-pixel support suppresses isolated noise. Two passes retain sub-pixel centroids.
  for(let y=0;y<h;y++){
   let o=y*w,k=0;
   for(let x=0;x<w;x++){k+=Y[o+x];if(x>=7)k-=Y[o+x-7];if(x>=6)V[o+x-3]=k/7}
  }
  for(let x=3;x<w-3;x++){
   let k=0;for(let i=x;i<w*h;i+=w){k+=V[i];if(i>=7*w)k-=V[i-7*w];if(i>=6*w)S[i-3*w]=k/7}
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
  function med(x,y,r,c=-1,q=.5){let z=samples(x,y,r,c);return z.length>=10?z[Math.floor(q*z.length)]:0}
  function fit(X,T,peak){
    let x=X,y=T;
    // Resist clipped centres by refining the centroid on successively larger supports.
    let floor=med(x,y,28,-1,.29);
    if(peak-floor<.09)return;
    for(const k of [7,11,16,20]){
     let u=0,v=0,s=0;const a=Math.round(x),b=Math.round(y);
     const low=floor+.36*(peak-floor);
     for(let j=Math.max(0,b-k);j<=Math.min(h-1,b+k);j++)for(let i=Math.max(0,a-k);i<=Math.min(w-1,a+k);i++){
      let d2=(i-x)**2+(j-y)**2;
      if(d2>k*k)continue;
      let ww=Y[j*w+i]-low;if(ww<=0)continue;
      ww=Math.min(ww,.34)*(1-.52*d2/(k*k));u+=i*ww;v+=j*ww;s+=ww;
     }
     if(!s)return;
     x=u/s;y=v/s;
     if(k>=7&&med(x,y,k*.69)<floor+.31*(peak-floor))break;
    }
    if(Math.hypot(x-X,y-T)>18||Math.min(x,y,w-1-x,h-1-y)<3)return;
    floor=med(x,y,42,-1,.3);
    let center=med(x,y,1),p=center-floor;
    if(p<.145||p<.7*(peak-floor))return;
    const half=floor+.5*p;
    let last=center,r=0;
    for(let i=2;i<=28;i++){
     let m=med(x,y,i);
     if(m<=half){r=i-1+clip((last-half)/Math.max(.0001,last-m));break}
     last=m;
    }
    if(r<2.12||r>26)return;
    // Reject narrow trails, steps in the background, diffuse knots and low-coverage arcs.
    let inner=samples(x,y,.71*r),outer=samples(x,y,1.65*r);
    if(inner.length<17||outer.length<15||inner[Math.floor(inner.length*.2)]<floor+.32*p||outer[Math.floor(.68*outer.length)]>floor+.56*p)return;
    const score=r*Math.pow(p,.85);
    if(score<1.35)return;
    let ext=Math.max(0,(.6*med(x,y,2*r,-1,.4)+.4*med(x,y,2.7*r,-1,.4)-med(x,y,Math.min(68,4*r),-1,.25))/p);
    // Robust per-channel measures in the post-colour shoulder. Exclude clipped white.
    let rgbSum=[0,0,0],weight=0;
    for(const m of [.83,1,1.15,1.31,1.51]){
      const z=[0,1,2].map(c=>Math.max(0,med(x,y,m*r,c,.46)-med(x,y,Math.min(68,4*r),c,.25)));
      let hi=Math.max(...z);
      if(hi<.025||hi>.965)continue;
      const k=smooth(.03,.21,hi)*(1-smooth(.70,.965,hi));
      for(let c=0;c<3;c++)rgbSum[c]+=k*z[c]/hi;weight+=k;
    }
    let color=weight>.05?rgbSum.map(val=>.12+.88*val/weight):[1,1,1];
    const mx=Math.max(...color);color=color.map(c=>clip(c/mx));
    const chroma=1-Math.min(...color);
    const reliability=weight>.05?.62+.38*smooth(.025,.32,chroma):.34;
    stars.push({x:left+x,y:top+y,r,p,score,ext,color,reliability})
  }
  const y0=Math.max(5,box.y-top),y1=Math.min(h-5,box.y+box.h-top);
  const x0=Math.max(5,box.x-left),x1=Math.min(w-5,box.x+box.w-left);
  for(let y=y0;y<y1;y++) lo:for(let x=x0;x<x1;x++){
   const i=y*w+x,q=S[i];
   if(q<.119||q<S[i-1]||q<=S[i+1]||q<S[i-w]||q<=S[i+w])continue;
   for(let b=-4;b<=4;b++)for(let a=-4;a<=4;a++){
     let k=i+b*w+a;
     if(S[k]>q||S[k]===q&&k>i)continue lo;
   }
   fit(x,y,q);
  }
  return stars;
 }
 function choose(stars,threshold=4){
   const list=stars.slice().sort((a,b)=>b.score*b.p-a.score*a.p||a.y-b.y||a.x-b.x);
   const out=[],grid=new Map();
   for(let s of list){
     let i=Math.floor(s.x/64),j=Math.floor(s.y/64),min=1e6;
     for(let v=j-1;v<=j+1;v++)for(let u=i-1;u<=i+1;u++){
       for(let k of grid.get(u+','+v)||[]){
        let ratio=Math.hypot(s.x-k.x,s.y-k.y)/(s.r+k.r);
        if(ratio<min)min=ratio;
       }
     }
     if(min<.91)continue;
     const key=i+','+j;
     if(!grid.has(key))grid.set(key,[]);
     const a=Object.assign({},s,{select:smooth(threshold,threshold*1.8,s.score)});
     grid.get(key).push(a);out.push(a)
   }return out.filter(s=>s.score>threshold).sort((a,b)=>b.score-a.score||a.y-b.y||a.x-b.x);
 }
 function shape(x,model){
   if(model==='gaussian')return Math.exp(-.5*(x/1.52)**2);
   if(model==='multi')return .69*Math.exp(-.5*(x/1.02)**2)+.25*Math.exp(-.5*(x/1.98)**2)+.06*Math.exp(-.5*(x/3.32)**2);
   return Math.pow(1+(x/2.50)**2,-2.55);
 }
 function raw(t,range,model){
    return smooth(.45,.98,t)*shape(t/range,model)*(1-smooth(5.2,6.2,t/range));
 }
 function norm(range,model){
   if(model==='moffat')return 1;
   let a=0,b=0;
   for(let i=1;i<=620;i++){
     let r=i*.01*range;a+=r*raw(r,range,'moffat');b+=r*raw(r,range,model)
   }return a/Math.max(b,.001)
 }
 function paint(stars,box,options={}){
   const {x,y,w,h}=box;
   const amount=options.amount===undefined?1:options.amount,range=options.range||1,model=options.model||'moffat';
   const k=norm(range,model);
   let rgb=new Uint16Array(3*w*h),touched=false;
   for(const s of stars){
     const r=s.r,R=r*range*6.2;
     const u=s.x-x,v=s.y-y;
     if(u+R<0||v+R<0||u-R>=w||v-R>=h)continue;
     const a=amount*.16*k*s.select*s.reliability*(.58+.42*s.p)*(1-.84*smooth(.032,.225,s.ext));
     if(a<=0)continue;
     for(let j=Math.max(0,Math.ceil(v-R));j<=Math.min(h-1,v+R);j++){
      let yy=(j-v)*(j-v);
      for(let i=Math.max(0,Math.ceil(u-R));i<=Math.min(w-1,u+R);i++){
       let d2=(i-u)*(i-u)+yy;
       if(d2>R*R||d2<.2025*r*r)continue;
       const z=a*raw(Math.sqrt(d2)/r,range,model);
       if(z<.5/65535)continue;
       let b=(i+w*j)*3;touched=true;
       // Roll off high intensities before tinting, retaining the original RGB ratios.
       const gain=z<=.32?z:.32+.38*(1-Math.exp(- (z-.32)/.38));
       for(let c=0;c<3;c++)rgb[b+c]=Math.max(rgb[b+c],Math.round(65535*gain*s.color[c]));
      }
     }
   }
   // Shared hard stop at every selected core, including close pairs.
   if(touched)for(const s of stars){
     let r=.72*s.r,u=s.x-x,v=s.y-y;
     if(u+r<0||v+r<0||u-r>=w||v-r>=h)continue;
     for(let j=Math.max(0,Math.ceil(v-r));j<=Math.min(h-1,v+r);j++)for(let i=Math.max(0,Math.ceil(u-r));i<=Math.min(w-1,u+r);i++){
       const z=smooth(.45,.72,Math.hypot(i-u,j-v)/s.r);
       if(z<1)for(let c=0,b=(j*w+i)*3;c<3;c++)rgb[b+c]=Math.round(rgb[b+c]*z)
     }
   }
   return {rgb,touched}
 }
 function *tiles(w,h,edge=1024){
   for(let y=0;y<h;y+=edge)for(let x=0;x<w;x+=edge)yield {x,y,w:Math.min(edge,w-x),h:Math.min(edge,h-y)}
 }
 function bounds(box,w,h){
   const x=Math.max(0,box.x-pad),y=Math.max(0,box.y-pad);
   return {x,y,w:Math.min(w,box.x+box.w+pad)-x,h:Math.min(h,box.y+box.h+pad)-y}
 }
 return {scan,choose,paint,tiles,bounds};
})();
module.exports=StarSoft;
