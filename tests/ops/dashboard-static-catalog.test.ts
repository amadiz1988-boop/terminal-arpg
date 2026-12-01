// F1: browser catalogs/URL builders are the independent oracle, NOT the static
// policy, generated manifest, tracked-file inventory, or files present on disk.
import {describe, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import * as valkyrie from '../../ops/ro-stack/dashboard/valkyrie-film.mjs';
import * as heimdall from '../../ops/ro-stack/dashboard/heimdall-media.mjs';
import * as service from '../../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
import * as alchemist from '../../ops/ro-stack/dashboard/card-alchemist-film.mjs';
import * as frozen from '../../ops/ro-stack/dashboard/krm-frozen-shared.mjs';
import {refineAssets} from '../../ops/ro-stack/dashboard/refine-assets.mjs';
import {kafraThemes, takeKafraFilm, takeKafraImage} from '../../ops/ro-stack/dashboard/kafra-themes.mjs';
import {cssReferences, discoverFrontendReferences, htmlReferences, referenceCollector, scriptReferences}
  from '../../scripts/lib/dashboard-catalog-references.mjs';

// Native loading intentionally preserves Node registerHooks mutation coverage;
// Vite's transformed policy import would otherwise bypass the mutation hook.
const {createDashboardStaticTarget} = createRequire(import.meta.url)('../../ops/ro-stack/dashboard-static-files.mjs');
const webRoot = fileURLToPath(new URL('../../ops/ro-stack/dashboard/', import.meta.url));
const read = (file: string) => readFileSync(join(webRoot, file), 'utf8');
const json = (file: string) => JSON.parse(read(file));
const order = (a: string, b: string) => a.localeCompare(b);
type Variant = {key: string; versions: Record<string, string>};
type Theme = {id: string; variants: Variant[]};
type UiThemeApi = {themes: Theme[]; assetUrl(theme: Theme, variant: Variant, kind: string): string};
type PetApi = {
  availableSources: string[]; availableSpecies: string[]; set(source: string): void;
  describe(species: string): {animations: Record<string, string>};
  resolve(animation: string, species: string): string | null;
};
type ShowcaseApi = {
  animations: string[]; createCharacterShowcase(input: object): object;
  render(container: object, showcase: object): void;
};
type NpcApi = {entries: Record<string, unknown>; resolve(key: string): {src: string | null}};

// Only the DOM/media sink is fake. The real forge/merchant builders, catalog
// evaluation and URL selection execute unchanged; no network or animation runs.
function browserSink(refs: ReturnType<typeof referenceCollector>, source: string) {
  const style = {setProperty: (_name: string, value: string) => {
    cssReferences(`x{value:${value}}`, source, refs.add, '/');
  }, removeProperty() {}};
  const node = () => ({
    dataset: {petsEnabled: 'true'}, style, classList: {add() {}, remove() {}, toggle() {}},
    append() {}, prepend() {}, addEventListener() {}, removeEventListener() {},
    setAttribute(name: string, value: string) { if (['src', 'poster'].includes(name)) refs.add(value, source); },
    removeAttribute() {}, pause() {}, load() {}, play: () => Promise.resolve(),
    set src(value: string) { refs.add(value, source); },
    set poster(value: string) { refs.add(value, source); },
  });
  const document = {documentElement: node(), createElement: node, addEventListener() {}, getElementById: () => null};
  const storage = {getItem: () => null, setItem() {}};
  function Audio(src: string) { const audio = node(); audio.src = src; return audio; }
  return {window: {}, document, localStorage: storage, sessionStorage: storage,
    location: {hostname: 'localhost', search: ''}, URLSearchParams,
    Audio, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
    CustomEvent: class {}, dispatchEvent() {}};
}

function runtimeCatalogs(refs: ReturnType<typeof referenceCollector>) {
  for (const [name, catalog] of Object.entries({valkyrie, heimdall, service, alchemist, refineAssets}))
    refs.catalog(catalog, `runtime:${name}`);

  const manifest = json('kafra-themes-manifest.json');
  for (const theme of kafraThemes(manifest)) {
    if (theme.kind === 'film') {
      for (let index = 0; index < theme.films.length; index++) {
        const selection = takeKafraFilm(manifest, theme.id, null, () => (index + 0.5) / theme.films.length);
        if (!selection) throw new Error(`Kafra film builder returned no selection: ${theme.id}/${index}`);
        refs.catalog([selection.url, selection.posterUrl, selection.ambientUrl, selection.shockUrl], `runtime:kafra:${theme.id}`);
      }
    } else {
      for (let index = 0; index < theme.images.length; index++) {
        const selection = takeKafraImage(manifest, theme.id, {theme: theme.id, next: index});
        if (!selection) throw new Error(`Kafra image builder returned no selection: ${theme.id}/${index}`);
        refs.catalog(selection.url, `runtime:kafra:${theme.id}`);
      }
    }
  }
  // This handoff catalog complements, rather than replaces, executing the real
  // frozen builders below (their FORGE_FILM/MERCHANT_FILM are not public tables).
  for (const asset of json('krm-ui-assets.json').assets) {
    const path = asset.deploy_path;
    refs.add(path.startsWith('public/') ? '/' + path.slice('public/'.length)
      : '/' + path.replace(/^ops\/ro-stack\/dashboard\//, ''), 'runtime:krm-ui-assets');
  }
  refs.catalog([frozen.FORGE_REACTION, frozen.REFINE_SOUND], 'runtime:krm-frozen');
  const sink = browserSink(refs, 'runtime:forge/merchant');
  for (const [key, value] of Object.entries(sink)) vi.stubGlobal(key, value);
  try {
    frozen.forgeFilm(sink.document.createElement());
    const merchant = frozen.merchantFilm();
    frozen.merchantCheer(merchant); // Includes the real coin/audio selection.
    merchant.merchantCleanup();
  } finally { vi.unstubAllGlobals(); }

  function classic(file: string) {
    const context = browserSink(refs, `runtime:${file}`);
    runInNewContext(read(file), context, {filename: file, timeout: 1000});
    return context.window as Record<string, unknown>;
  }
  const ui = classic('ui-theme.js').GhostIslandUiTheme as UiThemeApi;
  for (const theme of ui.themes) for (const variant of theme.variants)
    for (const kind of Object.keys(variant.versions)) refs.add(ui.assetUrl(theme, variant, kind), 'runtime:ui-theme');
  const pet = classic('pet-sprite-source.js').PetSpriteSource as PetApi;
  const animations = new Set<string>(pet.availableSpecies.flatMap((species: string) => Object.keys(pet.describe(species).animations)));
  for (const source of pet.availableSources) {
    pet.set(source);
    for (const species of pet.availableSpecies)
      for (const animation of animations)
        refs.catalog(pet.resolve(animation, species), `runtime:pet:${source}/${species}/${animation}`);
  }
  const showcase = classic('pet-showcase.js').PetShowcaseMode as ShowcaseApi;
  for (const species of pet.availableSpecies) for (const animation of showcase.animations) {
    const container = {dataset: {}, style: {set backgroundImage(value: string) {
      if (value) cssReferences(`x{background:${value}}`, 'runtime:pet-showcase', refs.add, '/');
    }}};
    showcase.render(container, showcase.createCharacterShowcase({pet: {species, displayEnabled: true, showcaseAnimation: animation}}));
  }
  const npc = classic('npc-visual-manifest.js').NpcVisualManifest as NpcApi;
  for (const key of Object.keys(npc.entries)) refs.catalog(npc.resolve(key).src, `runtime:npc:${key}`);
}

describe('dashboard publication covers actual browser resource references (F1)', () => {
  it('resolves all five Valkyrie films, posters and BGM from the actual runtime exports', () => {
    const refs = referenceCollector();
    refs.catalog([valkyrie.VALKYRIE_FILMS, valkyrie.VALKYRIE_BGM], 'runtime:valkyrie');
    const resolve = createDashboardStaticTarget(webRoot);
    const missing = [...refs.dashboard.keys()].filter(url => !resolve(join(webRoot, url))).sort(order);
    expect(missing, `Unpublished Valkyrie resources (${missing.length}):\n${missing.join('\n')}`).toEqual([]);
  });

  it('resolves every runtime catalog and HTML/script/CSS reference, including private assets absent from Git', () => {
    const refs = referenceCollector();
    runtimeCatalogs(refs);
    const scanned = discoverFrontendReferences(webRoot, refs);
    const resolve = createDashboardStaticTarget(webRoot);
    const missing = [...refs.dashboard].filter(([url]) => !resolve(join(webRoot, url)))
      .map(([url, sources]) => ({url, sources: [...sources].sort(order)})).sort((a, b) => a.url.localeCompare(b.url));
    console.info('F1 catalog coverage', JSON.stringify({
      parsedSources: scanned.size, htmlPages: [...scanned].filter(file => file.endsWith('.html')).length,
      dashboardUrls: refs.dashboard.size, publicRootUrls: refs.publicRoot.size, endpointUrls: refs.endpoints.size,
      valkyrieUrls: [...refs.dashboard].filter(([, sources]) => sources.has('runtime:valkyrie')).length,
      missing: missing.length,
    }));
    // Check publication, not disk existence: private assets are deliberately not
    // installed in a clean checkout. /ro never goes through this Map.
    expect(missing, `Unpublished browser resources (${missing.length}):\n${JSON.stringify(missing, null, 2)}`).toEqual([]);
  }, 30_000); // parses every reachable source with the TS AST; the vendored Legacy tree (app.js -> odin-rbl-stage.mjs) is ~350 of them

  it('discovers references from parsed resource syntax, not comments or policy entries', () => {
    const refs = referenceCollector();
    const html = (code: string, from: string, partial = false) => htmlReferences(code, from, refs.add, partial);
    scriptReferences(`
      import './native.mjs'; export {x} from './reexport.mjs'; export * from './star.mjs';
      import('./dynamic.mjs'); loadDeferredScript('/deferred.js?v=1');
      globalThis.loader.loadDeferredScript('/member.js');
      // import('./comment-only.mjs');
    `, '/admin/main.mjs', refs.add, html);
    html(`<!doctype html><base href="/poc/demo/">
      <!-- <script src="/comment.js"></script> -->
      <link href="theme.css?v=123" rel="stylesheet"><img src=unquoted.webp>
      <video src="movie.mp4" poster="poster.jpg"></video>
      <img srcset="small.webp 1x, big.webp 2x" data-src="lazy.webp">
      <object data="vector.svg"></object><template><img src="template.webp"></template>
      <div style="background:url('inline.webp')"></div>
      <style>.x{background:url(style.webp)}</style>
      <script>const comparison = 1 < 2; import('/inline.mjs');</script>
      <script type="importmap">{"imports":{"catalog":"/mapped.mjs"}}</script>
      <script src="/entry.js"></script><img src="/ro/client/private.webp">
      <img src="https://example.invalid/third-party.webp"><img src="/api/media/private.webp">
    `, '/poc/demo/index.html');
    cssReferences('@import "./nested.css"; x{background: url(../image.webp)}', '/css/main.css', refs.add);
    expect([...refs.dashboard.keys()].sort(order)).toEqual([
      '/admin/native.mjs', '/admin/reexport.mjs', '/admin/star.mjs', '/admin/dynamic.mjs',
      '/deferred.js', '/member.js', '/poc/demo/theme.css', '/poc/demo/unquoted.webp',
      '/poc/demo/movie.mp4', '/poc/demo/poster.jpg', '/poc/demo/small.webp', '/poc/demo/big.webp',
      '/poc/demo/lazy.webp', '/poc/demo/vector.svg', '/poc/demo/template.webp', '/poc/demo/inline.webp',
      '/poc/demo/style.webp', '/inline.mjs', '/mapped.mjs', '/entry.js', '/css/nested.css', '/image.webp',
    ].sort(order));
    expect([...refs.publicRoot.keys()]).toEqual(['/ro/client/private.webp']);
    expect([...refs.endpoints.keys()]).toEqual(['/api/media/private.webp']);
  });
});
