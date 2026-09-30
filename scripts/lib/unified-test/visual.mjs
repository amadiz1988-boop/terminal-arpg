import { decodePng } from '../../diagnose-merchant-catalog.mjs';
import { Blocked } from './contracts.mjs';

export function visualDiff(before,after,{mode='EXACT',region=null,masks=[],channelTolerance=0,maxDiffRatio=0}={}) {
  if(!['EXACT','REGION','MASK','TOLERANCE'].includes(mode))throw new Error('VISUAL_MODE_UNSUPPORTED');
  if(!Number.isFinite(channelTolerance)||channelTolerance<0||channelTolerance>255||!Number.isFinite(maxDiffRatio)||maxDiffRatio<0||maxDiffRatio>1)throw new Error('VISUAL_TOLERANCE_INVALID');
  if(mode==='EXACT'&&(region||masks.length||channelTolerance||maxDiffRatio))throw new Error('EXACT_VISUAL_OPTIONS_CONFLICT');
  const a=decodePng(before,{pixels:true}),b=decodePng(after,{pixels:true});
  if(a.width!==b.width||a.height!==b.height)return {ok:false,reason:'DIMENSIONS',before:{width:a.width,height:a.height},after:{width:b.width,height:b.height}};
  const box=region??{x:0,y:0,width:a.width,height:a.height};
  for(const r of [box,...masks])if(!['x','y','width','height'].every(k=>Number.isSafeInteger(r[k]))||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>a.width||r.y+r.height>a.height)throw new Error('VISUAL_REGION_INVALID');
  let different=0,total=0;
  for(let y=box.y;y<box.y+box.height;y++)for(let x=box.x;x<box.x+box.width;x++) {
    if(masks.some(m=>x>=m.x&&y>=m.y&&x<m.x+m.width&&y<m.y+m.height))continue;
    total++;const i=(y*a.width+x)*4;if([0,1,2,3].some(c=>Math.abs(a.rgba[i+c]-b.rgba[i+c])>channelTolerance))different++;
  }
  if(!total)throw new Blocked('VISUAL_ALL_PIXELS_MASKED');
  return {ok:different/total<=maxDiffRatio,different,total,ratio:different/total,mode,channelTolerance,maxDiffRatio};
}
export function structuralCheck(rows,{maxWidth=null}={}) {
  if(!Array.isArray(rows)||!rows.length)throw new Error('STRUCTURAL_ROWS_REQUIRED');
  const failures=rows.filter(r=>!r.exists||!r.visible||r.rect?.width<=0||r.rect?.height<=0||(maxWidth!=null&&(r.rect?.x<0||r.rect.x+r.rect.width>maxWidth+1)));
  return {ok:failures.length===0,checked:rows.length,failures,mode:'STRUCTURAL_ONLY'};
}
