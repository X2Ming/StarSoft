const StarSoft = require("./engine.js");
// StarSoft | Photoshop 25+, selected stamped stars ONLY
const ps=require("photoshop"), {app,imaging,constants:C}=ps;
function check(test,msg){if(!test)throw new Error(msg)}
function source(){
 check(app.documents.length,"请先打开含有独立星点层的 RGB 文档。");
 const doc=app.activeDocument;
 check(doc.mode===C.DocumentMode.RGB,"需要 RGB 文档。");
 check([C.BitsPerChannelType.SIXTEEN,C.BitsPerChannelType.EIGHT].includes(doc.bitsPerChannel),"请使用 8 或 16 位 RGB，优先 16 位。");
 check(doc.activeLayers.length===1,"请只选一层缩星、调色后的星点盖印层。");
 const layer=doc.activeLayers[0];
 check(layer.kind===C.LayerKind.NORMAL&&!layer.isBackgroundLayer,"请选普通像素层。若当前是背景层，先复制该星点层。");
 check(!layer.isClippingMask,"请选独立的盖印星层，不要选择剪贴层。");
 const siblings=layer.parent?layer.parent.layers:doc.layers;
 const idx=Array.from(siblings).findIndex(l=>l.id===layer.id);
 check(idx>=0&&!(idx>0&&siblings[idx-1].isClippingMask),"所选层上方还有剪贴调整。请先把缩星和星色调整一起盖印到独立层。");
 check(!/^星点柔焦 ·/.test(layer.name),"当前是柔焦输出层，请重新选中盖印星点层。");
 check(layer.visible,"请先显示星点盖印层。");
 check(!Array.from(siblings).some(l=>l.name.indexOf('星点柔焦 · #'+layer.id+' ·')===0&&l.visible),"同一星层已有可见的柔焦结果。请先隐藏旧结果，再生成新版本。");
 const profile=doc.colorProfileName;
 check(profile&&profile.length>0&&!/untagged|未标记/i.test(profile),"请先为文档指定正确的 RGB 配置文件。");
 return {doc,layer,profile,w:doc.width,h:doc.height}
}
async function pixels(src,b,view=false){
 // Composite pixels are requested exclusively for the read-only preview.
 const q={documentID:src.doc.id,sourceBounds:{left:b.x,top:b.y,width:b.w,height:b.h},componentSize:16,colorSpace:"RGB",colorProfile:src.profile,applyAlpha:false};
 if(!view)q.layerID=src.layer.id;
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
function progress(ctx,v,text){
 if(ctx.isCancelled)throw Error("已取消");
 if(typeof ctx.reportProgress==="function")ctx.reportProgress({value:v,commandName:text})
}
async function analyze(src,ctx){
 const {w,h}=src;
 const blocks=Array.from(StarSoft.tiles(w,h)),all=[];
 let i=0,high=0,count=0;
 for(const box of blocks){
  progress(ctx,.53*i/blocks.length,"定位亮星  "+(++i)+" / "+blocks.length);
  const b=StarSoft.bounds(box,w,h),rgb=await pixels(src,b);
  for(let j=0;j<rgb.length;j+=3*113){count++;if(rgb[j]+rgb[j+1]+rgb[j+2]>3*65535*.095)high++}
  check(count<15000||high/count<.58,"亮底面积过大。请隐藏银河和地景，只盖印黑底或透明底的星点，并选中该层。");
  for(const a of StarSoft.scan(rgb,b.w,b.h,b.x,b.y,box))all.push(a)
 }
 check(high/count<.58,"检测到大面积亮底，可能选中了整张合成图。");
 check(StarSoft.choose(all,1.5).length>0,"未找到合适的亮星。请检查盖印内容、分辨率或星点层是否过暗。");
 return all
}
async function addLayer(src,ctx,stars,opt){
 const {doc,w,h,layer,profile}=src;
 check(stars.length>0,"没有选中亮星。请调低筛选门槛。");
 check(app.activeDocument.id===doc.id&&doc.activeLayers.length===1&&doc.activeLayers[0].id===layer.id,"当前文档或选区已变化，请重新运行。");
 const ctrl=ctx.hostControl;
 const sid=await ctrl.suspendHistory({documentID:doc.id,name:"星点柔焦 · 新增独立光晕"});
 let okay=false,output=null;
 try{
  const name='星点柔焦 · #'+layer.id+' · '+stars.length+' 颗';
  output=await doc.createLayer(C.LayerKind.NORMAL,{name,blendMode:C.BlendMode.SCREEN,opacity:100});
  const siblings=()=>Array.from(layer.parent?layer.parent.layers:doc.layers);
  const adjacent=()=>{const a=siblings();let k=a.findIndex(l=>l.id===layer.id);return k>0&&a[k-1].id===output.id};
  if(!adjacent())await output.move(layer,C.ElementPlacement.PLACEBEFORE);
  check(adjacent()&&!output.isClippingMask&&output.blendMode===C.BlendMode.SCREEN,"无法在星层上方建立独立滤色层，请检查组或图层锁定状态。");
  const tiles=Array.from(StarSoft.tiles(w,h));
  let count=0,i=0;
  for(const box of tiles){
   progress(ctx,.54+.45*i/tiles.length,'生成柔边  '+(++i)+' / '+tiles.length);
   if(!stars.some(s=>{const r=s.r*6.2*opt.range;return s.x+r>=box.x&&s.x-r<box.x+box.w&&s.y+r>=box.y&&s.y-r<box.y+box.h}))continue;
   const {rgb,touched}=StarSoft.paint(stars,box,opt);if(!touched)continue;
   // An untouched pixel must stay transparent, even on a standalone star plate.
   const rgba=new Uint16Array(box.w*box.h*4);
   for(let v=0,u=0;v<rgb.length;v+=3,u+=4){
     if(!(rgb[v]||rgb[v+1]||rgb[v+2]))continue;
     rgba[u]=rgb[v];rgba[u+1]=rgb[v+1];rgba[u+2]=rgb[v+2];rgba[u+3]=65535;
   }
   const im=await imaging.createImageDataFromBuffer(rgba,{width:box.w,height:box.h,components:4,chunky:true,colorSpace:'RGB',colorProfile:profile,fullRange:true});
   try{await imaging.putPixels({documentID:doc.id,layerID:output.id,imageData:im,targetBounds:{left:box.x,top:box.y},replace:false});count++}
   finally{im.dispose()}
  }
  check(count>0,"当前入选的星点强度太低，请调低门槛或增加强度。");
  progress(ctx,1,"星点柔焦");okay=true;return output;
 }finally{await ctrl.resumeHistory(sid,okay)}
}
async function encode(src,base,box,stars,opt,on,solo=false){
 const raw=new Uint8Array(base.length);
 const fx=(on||solo)?StarSoft.paint(stars,box,opt).rgb:null;
 for(let i=0;i<base.length;i++)raw[i]=solo?Math.min(255,Math.round(fx[i]*1020/65535)):Math.round(255*(1-(1-base[i]/65535)*(1-(fx?fx[i]/65535:0))));
 const im=await imaging.createImageDataFromBuffer(raw,{width:box.w,height:box.h,components:3,chunky:true,colorSpace:'RGB',colorProfile:src.profile});
 try{return 'data:image/jpeg;base64,'+await imaging.encodeImageData({imageData:im,base64:true})}finally{im.dispose()}
}
async function starDialog(src,all){
 const d=document.createElement('dialog');
 d.innerHTML=`<div style="padding:16px;width:600px;">
 <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;margin-bottom:10px">
 <sp-heading size="S">星点柔焦　/　StarSoft</sp-heading><sp-detail id="n"></sp-detail></div>
 <div style="display:flex;flex-direction:row;">
 <div style="width:284px;margin-right:18px">
 <div style="width:280px;height:280px;background-color:#090c12;display:flex;align-items:center;justify-content:center"><img id="spot" width="280" height="280"></div>
 <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;margin-top:8px">
 <sp-button variant="secondary" id="prev">上一颗</sp-button><sp-body id="number"></sp-body><sp-button variant="secondary" id="next">下一颗</sp-button></div>
 <sp-body size="XS" id="pos"></sp-body></div>
 <div style="width:263px;">
 <sp-body id="amtlabel">柔焦强度　240%</sp-body>
 <sp-slider id="amt" min="0" max="500" value="240" step="1" style="width:254px;"></sp-slider>
 <sp-body id="sizelabel">扩散范围　1.25 ×</sp-body>
 <sp-slider id="size" min="55" max="200" value="125" step="1" style="width:254px;"></sp-slider>
 <sp-body id="sellabel">亮星门槛　4.0</sp-body>
 <sp-slider id="sel" min="15" max="100" value="40" step="1" style="width:254px;"></sp-slider>
 <sp-body size="XS">门槛越高，入选的星越少。</sp-body>
 <div style="display:flex;flex-direction:row;justify-content:space-between"><sp-checkbox id="on" checked>预览柔焦效果</sp-checkbox><sp-checkbox id="only">仅看星点层</sp-checkbox></div>
 <div><sp-checkbox id="solo">只看新增光晕　× 4</sp-checkbox></div>
 <sp-button id="reset" variant="secondary" style="margin-top:9px;">恢复默认</sp-button>
 </div></div>
 <sp-divider size="S" style="margin-top:10px;margin-bottom:6px"></sp-divider>
 <sp-body id="status" size="XS">局部预览 · 正在读取星点…</sp-body>
 <div style="display:flex;flex-direction:row;justify-content:flex-end;margin-top:10px">
 <sp-button id="cancel" variant="secondary">取消</sp-button>
 <sp-button id="apply" variant="cta" style="margin-left:8px">生成柔焦层</sp-button></div></div>`;
 document.body.appendChild(d);
 const $=key=>d.querySelector('#'+key);
 let i=0,chosen=[],value=null,token=0,busy=false,applied=0,alive=true,cache=null;
 const cropSize=Math.min(src.w,src.h,280);
 $('spot').width=cropSize;$('spot').height=cropSize;
 $('on').checked=true;
 function getOpts(){return {range:Number($('size').value)/100,amount:Number($('amt').value)/100,threshold:Number($('sel').value)/10,model:"moffat"}}
 let prevThreshold=-1,ready=false;
 async function refresh(){
  if(busy||!alive)return;
  busy=true;
  while(alive&&applied!==token){
   applied=token;
   try{
    const opt=getOpts(),only=$('only').checked,display=$('on').checked,solo=$('solo').checked;
    $('on').disabled=solo;$('only').disabled=solo;
    if(opt.threshold!==prevThreshold){chosen=StarSoft.choose(all,opt.threshold);prevThreshold=opt.threshold;i=0}
    $('n').textContent='入选 '+chosen.length+' 颗';
    if(chosen.length===0){
      $('status').textContent='没有达到门槛的星点，请向左调低亮星门槛。';
      $('number').textContent='0 / 0';$('pos').textContent='';$('spot').style.visibility='hidden';continue
    }
    i=(i+chosen.length)%chosen.length;
    let s=chosen[i],r=cropSize;
    const box={x:Math.min(src.w-r,Math.max(0,Math.round(s.x-r/2))),y:Math.min(src.h-r,Math.max(0,Math.round(s.y-r/2))),w:r,h:r};
    let key=[only,box.x,box.y].join('/');
    if(!cache||cache.key!==key)cache={key,data:await pixels(src,box,!only)};
    const url=await encode(src,cache.data,box,chosen,opt,display,solo);
    if(!alive||applied!==token)continue;
    $('spot').style.visibility='visible';$('spot').src=url;
    $('number').textContent=(i+1)+' / '+chosen.length;
    $('pos').textContent='100%  ·  X '+Math.round(s.x)+'   Y '+Math.round(s.y)+'   半高半径 '+s.r.toFixed(1)+' px';
    $('status').textContent=solo?'仅预览光晕 · 亮度放大 4 倍，实际输出按滑块强度。':(only?'星层':'合成')+'局部 · '+(display?'柔焦后':'原图')+'　'+(opt.amount===0?'强度为零，请提高强度。':'新建独立滤色层，保持原星层不变。');
    ready=opt.amount>0;
   }catch(err){if(alive)$('status').textContent='预览失败：'+err.message}
  }
  busy=false;if(alive)$('apply').disabled=!ready;
 }
 function update(){
   if(!alive)return;
   token++;ready=false;$('apply').disabled=true;
   const o=getOpts();
   $('amtlabel').textContent='柔焦强度　'+Math.round(o.amount*100)+'%';
   $('sizelabel').textContent='扩散范围　'+o.range.toFixed(2)+' ×';
   $('sellabel').textContent='亮星门槛　'+o.threshold.toFixed(1);
   refresh()
 }
 for(const id of ['amt','size','sel','only','on','solo'])$(id).addEventListener('change',update);
 for(const id of ['amt','size','sel'])$(id).addEventListener('input',update);
 $('prev').addEventListener('click',()=>{i--;update()});$('next').addEventListener('click',()=>{i++;update()});
 $('reset').addEventListener('click',()=>{$('amt').value=240;$('size').value=125;$('sel').value=40;$('on').checked=true;$('only').checked=false;$('solo').checked=false;update()});
 $('apply').addEventListener('click',()=>{if(ready&&!busy){value={chosen,opt:getOpts()};d.close('apply')}});
 $('cancel').addEventListener('click',()=>d.close('cancel'));
 try{
   const shown=d.uxpShowModal({title:'StarSoft  0.1.2   /   '+String(src.doc.name).slice(0,24)+'   /   '+String(src.layer.name).slice(0,28),resize:'none',size:{width:650,height:575}});
   update();await shown;
 }finally{alive=false;d.remove()}
 return value;
}
async function starMain(ctx){
 const src=source(),stars=await analyze(src,ctx);
 const choice=await starDialog(src,stars);
 if(choice)return await addLayer(src,ctx,choice.chosen,choice.opt);
}

require("uxp").entrypoints.setup({commands:{starSoft:async()=>{try{await ps.core.executeAsModal(starMain,{commandName:"星点柔焦",interactive:true})}catch(e){if(e.number!==9&&e.message!=="已取消")await app.showAlert("StarSoft · "+e.message)}}}});
