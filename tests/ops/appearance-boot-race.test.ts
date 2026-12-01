import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parse} from 'acorn';

// Real app.js boot statement + the resolver loaders it uses (AST extraction), run in a fake page realm where
// the paperdoll module resolves BEFORE the classic ro-asset-resolver.js script defines window.roAssetResolver.
const source = readFileSync(new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const ast = parse(source, {ecmaVersion: 'latest', sourceType: 'script'});
const slice = (node: {start: number; end: number}) => source.slice(node.start, node.end);
function bootSource(mutate?: (code: string) => string) {
  const boot = ast.body.find(node => node.type === 'IfStatement' && slice(node.test) === 'window.RoAppearanceEnabled');
  if (!boot) throw Error('missing app appearance boot statement');
  const names = ['loadDeferredScript', 'loadRoAssetResolver', 'loadCharacterSelectionAssets'];
  const functions = ast.body.filter(node => node.type === 'FunctionDeclaration' && names.includes(node.id.name)).map(slice);
  // Dynamic import() is the only seam: the test controls which module settles first.
  const code = [...functions, slice(boot)].join('\n')
    .replace("import('./appearance-paperdoll.mjs')", '__import.paperdoll()')
    .replace("import('./ro-look-assets.mjs')", '__import.look()');
  return mutate ? mutate(code) : code;
}

async function bootWithPaperdollFirst(mutate?: (code: string) => string) {
  const mounts: unknown[] = [], warnings: unknown[] = [];
  let finishScript!: () => void;
  const scriptLoaded = new Promise<void>(resolve => { finishScript = resolve; });
  const context: Record<string, unknown> = {
    RoAppearanceEnabled: true,
    renderCharacterShowcase() {},
    prefetchMapInfo() {},
    console: {warn: (...args: unknown[]) => warnings.push(args)},
    __import: {
      paperdoll: async () => ({mountAppearancePaperdoll: (options: unknown) => (mounts.push(options), {mounted: true})}),
      look: async () => ({createLookAssets: () => ({lookAsset: () => ({})})}),
    },
    CommandTracking: {
      // The classic resolver script finishes later than the already-resolved module import.
      loadDeferredScript: async () => {
        await scriptLoaded;
        (context.window as Record<string, unknown>).roAssetResolver = {
          configureLookAssets() {}, load: async () => {}, appearanceLookAssets: async () => ({lookAsset: () => ({})}),
        };
      },
    },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(bootSource(mutate), context);
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(context.roAssetResolver).toBeUndefined();
  finishScript();
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
  return {mounts, warnings, mounted: context.RoAppearancePaperdoll};
}

it('mounts the paperdoll when the module resolves before the resolver script is defined', async () => {
  const result = await bootWithPaperdollFirst();
  expect(result.warnings).toEqual([]);
  expect(result.mounted).toEqual({mounted: true});
  expect(result.mounts).toHaveLength(1);
});

// Mutant: dropping the wait for the resolver must be caught by the behavior above.
it('mutant: boot without waiting for the resolver script leaves no paperdoll', async () => {
  const result = await bootWithPaperdollFirst(code => {
    const wait = 'await loadRoAssetResolver();';
    const at = code.lastIndexOf(wait); // the boot statement is last in the extracted program
    if (at < 0) throw Error('mutation anchor missing');
    return code.slice(0, at) + code.slice(at + wait.length);
  });
  expect(result.mounted).toBeUndefined();
  expect(String(result.warnings[0])).toContain('Cannot read properties of undefined');
});
