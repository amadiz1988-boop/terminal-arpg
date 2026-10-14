// Frontend dependencies of one deploy item (G8L-216, user ruling 23:27).
// Starting only from the item's own frontend files, follow what the browser loads (<script src>,
// <link href>, static / dynamic import, CSS url()/@import, literal /ro/ asset paths). A dependency
// missing on the target is auto-included when the source commit has it (and followed in turn);
// otherwise it blocks with MISSING_FRONTEND_DEPENDENCY. Files already on the target are not
// opened, so the walk stays inside the item's dependency graph: no repo or target scan.
import path from 'node:path';

const P = path.posix;
// URL roots served by dashboard.mjs serveFile(): /ro/* from <repo>/public, everything else from
// ops/ro-stack/dashboard.
export const WEB_ROOT = 'ops/ro-stack/dashboard/';
export const PUBLIC_ROOT = 'public/';
const FRONTEND = /\.(html?|js|mjs|css)$/i;
export const isFrontend = (p) => FRONTEND.test(p) && (p.startsWith(WEB_ROOT) || p.startsWith(PUBLIC_ROOT));

const RULES = [
  [/\.html?$/i, /<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi, '<script src>'],
  [/\.html?$/i, /<link\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi, '<link href>'],
  [/\.(html?|m?js)$/i, /(?:^|[\s;}])(?:import|export)\s+(?:[\w$*\s{},]+?\s+from\s+)?["']([^"']+)["']/g, 'static import'],
  [/\.(html?|m?js)$/i, /\bimport\(\s*["']([^"']+)["']\s*\)/g, 'dynamic import'],
  [/\.css$/i, /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi, 'CSS @import'],
  [/\.(html?|css)$/i, /url\(\s*["']?([^"')\s]+)["']?\s*\)/gi, 'CSS url()'],
  // Only complete file paths (last segment has an extension); '/ro/client/damage' + name is a prefix.
  [/./, /["'`(](\/ro\/[^"'`()\s?#]*\/[^"'`()\s?#/]+\.\w+)(?=["'`)?#])/g, '/ro/ asset path'],
];

// URL -> repo path, or null for external, data, API and computed URLs.
function resolveUrl(from, url) {
  const u = url.split(/[?#]/)[0];
  if (!u || /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//') || u.includes('${') || u.endsWith('/')) return null;
  let rel;
  try { rel = decodeURIComponent(u); } catch { rel = u; }
  if (rel.startsWith('/api/')) return null;
  if (rel.startsWith('/ro/')) return PUBLIC_ROOT + rel.slice(1);
  if (rel.startsWith('/')) return WEB_ROOT + rel.slice(1);
  if (!rel.startsWith('./') && !rel.startsWith('../')) {
    // Bare specifiers are package imports in JS; in HTML/CSS a plain name is a relative URL.
    if (/\.m?js$/i.test(from) || !/^[\w.-]+(\/[\w.-]+)*$/.test(rel)) return null;
  }
  return P.normalize(P.join(P.dirname(from), rel));
}

export function frontendRefs(file, text) {
  if (text == null || !isFrontend(file)) return [];
  const out = new Map();
  for (const [fileRe, re, via] of RULES) {
    if (!fileRe.test(file)) continue;
    for (const m of text.matchAll(re)) {
      const target = resolveUrl(file, m[1]);
      if (target && target !== file && !out.has(target)) out.set(target, { path: target, url: m[1], via });
    }
  }
  return [...out.values()];
}

// entries: the item's file entries (mutated: auto-included files are appended).
// Returns { checked, dependencies, blocked, warnings }.
export function resolveFrontendDeps({ src, tgt, entries }) {
  const inScope = new Map(entries.filter((e) => e.kind === 'file').map((e) => [e.path, e]));
  const queue = entries.filter((e) => e.kind === 'file' && e.op !== 'delete' && isFrontend(e.path)).map((e) => e.path);
  const seen = new Set(queue), dependencies = [], blocked = [], warnings = [];
  let checked = 0;
  while (queue.length) {
    const file = queue.shift(), refs = frontendRefs(file, src.text(file));
    src.load(refs.map((r) => r.path).filter((p) => !inScope.has(p)));
    for (const r of refs) {
      checked++;
      const loadedBy = `loaded by ${file} via ${r.via} (${r.url})`;
      if (!r.path.startsWith(WEB_ROOT) && !r.path.startsWith(PUBLIC_ROOT)) { warnings.push({ code: 'FRONTEND_REF_OUTSIDE_WEB_ROOT', file, url: r.url }); continue; }
      const own = inScope.get(r.path);
      if (own) {
        if (own.op === 'delete') blocked.push({ code: 'MISSING_FRONTEND_DEPENDENCY', path: r.path, reason: `${loadedBy}; this item deletes it` });
        continue;
      }
      if (tgt.has(r.path)) continue;
      if (src.has(r.path)) {
        const entry = { kind: 'file', path: r.path, op: 'write', auto_included: true, reason: `auto-included: ${loadedBy}; missing on target, present in source ${src.sha.slice(0, 8)}` };
        entries.push(entry); inScope.set(r.path, entry);
        dependencies.push({ path: r.path, action: 'auto_include', reason: entry.reason });
        if (isFrontend(r.path) && !seen.has(r.path)) { seen.add(r.path); queue.push(r.path); }
      } else if (!blocked.some((b) => b.path === r.path)) {
        const reason = `${loadedBy}; missing on target and not in source ${src.sha.slice(0, 8)}`;
        blocked.push({ code: 'MISSING_FRONTEND_DEPENDENCY', path: r.path, reason });
        dependencies.push({ path: r.path, action: 'blocked', reason });
      }
    }
  }
  return { checked, dependencies, blocked, warnings };
}
