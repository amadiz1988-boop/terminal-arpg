// Runs in the inspected page. No click, form submit, navigation or product mutation.
export async function inspectBrowserTarget(selector,{scroll=false}={}){
  const style=e=>{const s=getComputedStyle(e);return {position:s.position,z_index:s.zIndex,pointer_events:s.pointerEvents,visibility:s.visibility,display:s.display,opacity:s.opacity};};
  const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
  const describe=e=>e?{tag:e.tagName,id:e.id,class_name:typeof e.className==='string'?e.className:'',rect:rect(e),style:style(e)}:null;
  const viewport=()=>({width:innerWidth,height:innerHeight,scroll_x:scrollX,scroll_y:scrollY,visual_viewport:visualViewport?{width:visualViewport.width,height:visualViewport.height,offset_left:visualViewport.offsetLeft,offset_top:visualViewport.offsetTop,scale:visualViewport.scale}:null});
  try{
    const el=document.querySelector(selector);if(!el)return {classification:'TARGET_MISSING',selector,viewport:viewport(),target:null};
    const sample=()=>{
      const r=rect(el),s=style(el),v=viewport(),vv=v.visual_viewport;
      const left=vv?.offset_left??0,top=vv?.offset_top??0,right=left+(vv?.width??v.width),bottom=top+(vv?.height??v.height);
      const x=(Math.max(r.left,left)+Math.min(r.right,right))/2;
      const y=(Math.max(r.top,top)+Math.min(r.bottom,bottom))/2;
      const inside=r.width>0&&r.height>0&&r.right>left&&r.left<right&&r.bottom>top&&r.top<bottom;
      const stack=inside?document.elementsFromPoint(x,y):[],hit=inside?document.elementFromPoint(x,y):null;
      let classification=s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse'||Number(s.opacity)===0||r.width===0||r.height===0?'TARGET_HIDDEN':
        el.matches(':disabled')||el.getAttribute('aria-disabled')==='true'?'TARGET_DISABLED':!inside?'TARGET_OUTSIDE_VIEWPORT':
        hit&&(hit===el||el.contains(hit))?'TARGET_HITTABLE':'TARGET_OCCLUDED';
      return {classification,target:describe(el),point:{x,y},element_from_point:describe(hit),elements_from_point:stack.map(describe),
        overlays:stack.filter(e=>!el.contains(e)&&['fixed','sticky'].includes(style(e).position)).map(describe),viewport:v};
    };
    const before=sample();if(!scroll||!['TARGET_OUTSIDE_VIEWPORT','TARGET_OCCLUDED'].includes(before.classification))return {selector,...before,scrolled:false};
    el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const after=sample();return {selector,...after,classification:after.classification==='TARGET_HITTABLE'?'TARGET_HITTABLE_AFTER_SCROLL':after.classification,scrolled:true,before};
  }catch(e){return {classification:'DIAGNOSTIC_RUNTIME_EXCEPTION',selector,exception:{description:String(e),stack:e.stack??null},viewport:viewport()};}
}
export async function browserAcceptanceDoctor(session,{selector,scroll=false}){
  await session.send('Runtime.enable');
  const exceptions=[],listener=e=>exceptions.push(e.exceptionDetails);
  session.on?.('Runtime.exceptionThrown',listener);
  try{
    const result=await session.send('Runtime.evaluate',{expression:`(${inspectBrowserTarget.toString()})(${JSON.stringify(selector)},${JSON.stringify({scroll})})`,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)return {schema_version:'krm-browser-doctor-v1',classification:'DIAGNOSTIC_RUNTIME_EXCEPTION',exceptionDetails:result.exceptionDetails,exceptions};
    return {schema_version:'krm-browser-doctor-v1',...result.result.value,exceptions,browser_acceptance:'DIAGNOSTIC_ONLY'};
  }finally{session.off?.('Runtime.exceptionThrown',listener);}
}
