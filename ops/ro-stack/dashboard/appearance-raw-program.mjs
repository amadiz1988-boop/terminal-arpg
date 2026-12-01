import { RAW_ACTIONS, rawLayerFrame } from './appearance-raw-binary.mjs';
import { rawCheck as check } from './appearance-raw-schema.mjs';

export const RAW_ROW_STRIDE = 13;
export const RAW_PAGE_EDGE = 512;
const HEAD = new Set(['hair','headMid','headTop','headBottom']);

/** Pure, file-level expansion of RBL EntityRender:766-789,868-875,1066-1154.
 * No canvas, download, or per-frame runtime state. Each part carries a parsed SPR/ACT. */
export function buildRawProgram(parts) {
  const cells=[], byCell=new Map(), groups=new Set(), frames=[], indexStart=new Uint32Array(104), indexCount=new Uint32Array(104);
  let skippedLayers=0;
  for(const [action,base] of Object.entries(RAW_ACTIONS))for(let dir=0;dir<8;dir++) {
    const behind=dir>1&&dir<6,front=dir>=3&&dir<=5;
    const order=[...(behind?['shield']:[]),...(!front?['robe']:[]),'body','hair','headMid','headTop','headBottom',...(front?['robe']:[]),'weapon','weapon_trail',...(!behind?['shield']:[])];
    const selected=parts.map(p=>{const a=p.act.actions[(base+dir)%p.act.actions.length];check(a?.frames.length,'ACTION_MISSING');return {...p,animation:a};});
    const count=Math.max(...selected.map(p=>p.animation.frames.length));indexStart[base+dir]=frames.length;indexCount[base+dir]=count;
    for(let frame=0;frame<count;frame++) {
      const rows=selected.map(p=>({...p,frame:p.animation.frames[Math.min(frame,p.animation.frames.length-1)]}));
      const depth={body:150,hair:300,headMid:350,headTop:450,headBottom:550,weapon:500,weapon_trail:500,shield:behind?-1:550,robe:front?(action==='sit'?800:650):(action==='sit'?-100:1)};
      const height=role=>{const p=rows.find(p=>p.role===role),l=p?.frame.l.filter(l=>rawLayerFrame(p.spr,l[0],l[1])>=0).at(-1);return l?p.spr.frames[rawLayerFrame(p.spr,l[0],l[1])].height*l[6]+(role==='robe'?l[3]:0):0;};
      if(height('robe')&&height('body')&&height('robe')+(action==='sit'?0:25)>height('body')+64)depth.robe=front?(action==='sit'?150:251):(action==='sit'?-450:-300);
      const commands=[];let anchor=null;
      for(const role of order) {
        const p=rows.find(p=>p.role===role);if(!p)continue;
        for(const l of p.frame.l) {
          const [index,type,x,y,mirror,scaleX,scaleY,rotation,color]=l,i=rawLayerFrame(p.spr,index,type);
          if(i<0){if(index!==-1)skippedLayers++;continue;}
          const sprite=p.spr.frames[i];if(!sprite.width||!sprite.height)continue;
          // A tint variant contains the whole SPR file in frame order. Different
          // ACT subsets therefore share identical SPR/PAL pages, not merely
          // coincidentally identical sets of frames used by one appearance.
          const group=`${p.sprHash}:${p.palKey}:${color.join(',')}`,key=`${group}:${i}`;
          if(!groups.has(group)){
            groups.add(group);
            for(let index=0;index<p.spr.frames.length;index++){
              const frame=p.spr.frames[index];if(!frame.width||!frame.height)continue;
              const key=`${group}:${index}`;byCell.set(key,cells.length);cells.push({key,group,index,spr:p.spr,palette:p.palette,color,width:frame.width,height:frame.height});
            }
          }
          const cell=byCell.get(key);
          const own=HEAD.has(role)&&p.frame.a&&anchor?p.frame.a:null;
          const a=rotation*Math.PI/180,sx=scaleX*(mirror?-1:1),cos=rotation%90===0?Math.round(Math.cos(a)):Math.cos(a),sin=rotation%90===0?Math.round(Math.sin(a)):Math.sin(a);
          const dx=x+(own?anchor[0]-own[0]:0),dy=y+(own?anchor[1]-own[1]:0);
          const plain=rotation===0&&!mirror&&scaleX===1&&scaleY===1;
          commands.push({role,cell,plain,a:cos*sx,b:sin*sx,c:-sin*scaleY,d:cos*scaleY,x:dx,y:dy,alpha:color[3]/255,depth:depth[role]});
        }
        if(!HEAD.has(role)&&p.frame.a)anchor=p.frame.a;
      }
      commands.sort((a,b)=>a.depth-b.depth);
      frames.push({dir,commands});
    }
  }
  return {cells,frames,indexStart,indexCount,skippedLayers};
}

/** Shelf packing, deterministic per SPR/PAL. Oversize and partial-alpha cells
 * get exact origin-zero pages: packed offsets alter Canvas source-over rounding.
 * Direction is included in a merged-head cell's group, so no page spans directions. */
export function packRawCells(cells) {
  const pages=[], placements=Array.from({length:cells.length}),groups=new Map();
  cells.forEach((cell,index)=>{let rows=groups.get(cell.group);if(!rows)groups.set(cell.group,rows=[]);rows.push({cell,index});});
  for(const [group,rows] of groups) {
    let page,x=0,y=0,shelf=0;
    for(const {cell,index} of rows) {
      const {width:w,height:h}=cell;check(w>0&&h>0&&w<=2048&&h<=2048,'atlas cell dimensions');
      const isolated=cell.color?.[3]>0&&cell.color[3]<255;
      if(isolated||w>RAW_PAGE_EDGE||h>RAW_PAGE_EDGE){const p=pages.length;pages.push({group,width:w,height:h,cells:[{index,x:0,y:0}]});placements[index]={page:p,x:0,y:0,width:w,height:h};continue;}
      if(page&&x+w>RAW_PAGE_EDGE){x=0;y+=shelf;shelf=0;}
      if(!page||y+h>RAW_PAGE_EDGE){page={group,width:RAW_PAGE_EDGE,height:RAW_PAGE_EDGE,cells:[],index:pages.length};pages.push(page);x=y=shelf=0;}
      page.cells.push({index,x,y});placements[index]={page:page.index,x,y,width:w,height:h};
      x+=w;shelf=Math.max(shelf,h);
    }
  }
  for(const page of pages){
    // Head directions usually occupy a short tail page. Trim that tail rather
    // than wasting eight full MiB before the optional 6MiB admission check.
    if(page.group.startsWith('head:')&&page.width===RAW_PAGE_EDGE&&page.height===RAW_PAGE_EDGE){
      page.width=2**Math.ceil(Math.log2(Math.max(...page.cells.map(p=>p.x+cells[p.index].width))));
      page.height=2**Math.ceil(Math.log2(Math.max(...page.cells.map(p=>p.y+cells[p.index].height))));
    }
    page.key=`${page.group}|${page.cells.map(c=>cells[c.index].key).join('|')}`;
  }
  return {pages,placements};
}

export function compileRawProgram(plan,placements) {
  const starts=new Uint32Array(plan.frames.length+1);let count=0;
  for(let i=0;i<plan.frames.length;i++){starts[i]=count;count+=plan.frames[i].commands.length;}starts[plan.frames.length]=count;
  const rows=new Float64Array(count*RAW_ROW_STRIDE);let n=0;
  for(const frame of plan.frames)for(const c of frame.commands) {
    const p=placements[c.cell];
    rows.set([p.page,p.x,p.y,p.width,p.height,c.x,c.y,c.plain?0:1,c.a,c.b,c.c,c.d,c.alpha??1],n);n+=RAW_ROW_STRIDE;
  }
  return {indexStart:plan.indexStart.slice(),indexCount:plan.indexCount.slice(),starts,rows};
}

/** Only adjacent head rows may merge. Weapon depth 500 splits headBottom from top. */
export function planRawHeadMerges(plan,identity) {
  const cells=[],byKey=new Map(),frames=[];
  for(const frame of plan.frames) {
    const commands=[];
    for(let i=0;i<frame.commands.length;) {
      const first=frame.commands[i];
      if(!HEAD.has(first.role)){commands.push(first);i++;continue;}
      const run=[];while(i<frame.commands.length&&HEAD.has(frame.commands[i].role))run.push(frame.commands[i++]);
      // Precomposition may change Canvas rounding for translucent RGBA pixels,
      // fractional transforms or antialiased rotated edges. Keep those authored
      // rows verbatim; only an opaque indexed, pixel-lattice run is lossless.
      const lossless=c=>{const cell=plan.cells[c.cell];return c.alpha===1&&cell.spr.frames[cell.index].indexed&&[c.a,c.b,c.c,c.d,c.x-c.a*cell.width/2-c.c*cell.height/2,c.y-c.b*cell.width/2-c.d*cell.height/2].every(Number.isInteger);};
      if(run.length<2||!run.every(lossless)){commands.push(...run);continue;}
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for(const c of run){const cell=plan.cells[c.cell];for(const x of [-cell.width/2,cell.width/2])for(const y of [-cell.height/2,cell.height/2]){const px=c.x+c.a*x+c.c*y,py=c.y+c.b*x+c.d*y;left=Math.min(left,px);right=Math.max(right,px);top=Math.min(top,py);bottom=Math.max(bottom,py);}}
      left=Math.floor(left);top=Math.floor(top);right=Math.ceil(right);bottom=Math.ceil(bottom);
      const width=Math.max(1,right-left),height=Math.max(1,bottom-top),group=`head:${identity}:dir:${frame.dir}`;
      if(width>2048||height>2048){commands.push(...run);continue;}
      const key=`${group}:${run.map(c=>plan.cells[c.cell].key).join('|')}:${JSON.stringify(run)}`;let cell=byKey.get(key);
      if(cell===undefined){cell=plan.cells.length+cells.length;byKey.set(key,cell);cells.push({key,group,width,height,left,top,commands:run});}
      commands.push({role:'hair',cell,plain:true,a:1,b:0,c:0,d:1,x:left+width/2,y:top+height/2});
    }
    frames.push({dir:frame.dir,commands});
  }
  return {...plan,cells:[...plan.cells,...cells],frames,mergedCells:cells};
}

export function rawProgramBytes(program) {return program.indexStart.byteLength+program.indexCount.byteLength+program.starts.byteLength+program.rows.byteLength;}
