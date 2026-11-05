import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { isAppearanceStaticPath, serveAppearanceStatic } from '../../ops/ro-stack/dashboard/appearance-static.mjs';

it('serves raw originals and all r-* families from br-only storage with strict paths and object caps', async () => {
  const dir=mkdtempSync('E:/codex-task-data/g211-odin-a0v3/browser-static-');
  try {
    for(const rel of ['raw/0123456789abcdef.spr','raw/0123456789abcdef.act','raw/0123456789abcdef.pal',...['js-novice-male','hair','head','weapon-novice-male','shield-novice-male','trail-novice-male'].map(f=>`shard/r-${f}.0123456789abcdef.json`)]) {
      const path='/ro/client/appearance/'+rel,target=join(dir,path+'.br'),bytes=Buffer.from('independent static bytes'),encoded=brotliCompressSync(bytes);
      mkdirSync(dirname(target),{recursive:true});writeFileSync(target,encoded);
      expect(isAppearanceStaticPath(path)).toBe(true);
      for(const coding of ['br','identity']){
        let status=0,headers:Record<string,string|number>={},body:Buffer|undefined;
        const response={writeHead(s:number,h:Record<string,string|number>){status=s;headers=h;},end(b:Buffer){body=b;}};
        expect(await serveAppearanceStatic(path,dir,response,{url:path,method:'GET',headers:{'accept-encoding':coding}},{})).toBe(true);
        expect(status).toBe(200);expect(headers['content-length']).toBe(body!.length);expect(coding==='br'?brotliDecompressSync(body!):body).toEqual(bytes);
      }
    }
    for(const path of ['/ro/client/appearance/raw/0123456789abcdef.exe','/ro/client/appearance/raw/../0123456789abcdef.spr','/ro/client/appearance/shard/r-unsafe.0123456789abcdef.json','/ro/client/appearance/raw/0123456789abcdef.spr.br'])expect(isAppearanceStaticPath(path)).toBe(false);
    const bad='/ro/client/appearance/raw/0000000000000000.spr';writeFileSync(join(dir,bad+'.br'),Buffer.alloc(262145));
    expect(await serveAppearanceStatic(bad,dir,{}, {url:bad,method:'GET',headers:{}},{})).toBe(false);
  } finally {rmSync(dir,{recursive:true,force:true});}
},30000);
