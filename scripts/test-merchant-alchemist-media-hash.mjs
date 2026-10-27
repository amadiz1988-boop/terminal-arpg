// Merchant and card-alchemist media use the same content-hash filenames as Valkyrie:
// SHA256 prefix of the private bytes, 16 hex, between the stem and the extension.
// Unhashed names are no longer what the product requests or what publication admits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {CARD_ALCHEMIST_BGM, CARD_ALCHEMIST_FILM} from '../ops/ro-stack/dashboard/card-alchemist-film.mjs';

const HASHED = /^assets\/ui-themes\/(?:merchant-trump\/merchant-(?:loop|poster|voice)|card-alchemist\/wuteng-(?:loop|poster|bgm))\.[0-9a-f]{16}\.(?:mp4|jpg|mp3)$/;
const BARE = [
  'assets/ui-themes/merchant-trump/merchant-loop.mp4',
  'assets/ui-themes/merchant-trump/merchant-poster.jpg',
  'assets/ui-themes/merchant-trump/merchant-voice.mp3',
  'assets/ui-themes/card-alchemist/wuteng-loop.mp4',
  'assets/ui-themes/card-alchemist/wuteng-poster.jpg',
  'assets/ui-themes/card-alchemist/wuteng-bgm.mp3',
];

function merchantUrls() {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/krm-frozen-shared.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('const MERCHANT_HASH');
  const end = source.indexOf('const phoneLayout');
  assert.ok(start > 0 && end > start, 'merchant media constants moved');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(source.slice(start, end) + '\nthis.urls = [MERCHANT_FILM.src, MERCHANT_FILM.poster, MERCHANT_VOICE];', sandbox);
  return sandbox.urls.map(url => url.slice(1));
}

test('merchant and card-alchemist media URLs are content-hash names', () => {
  const css = readFileSync(new URL('../ops/ro-stack/dashboard/krm-frozen.css', import.meta.url), 'utf8')
    + readFileSync(new URL('../ops/ro-stack/dashboard/card-alchemist-film.css', import.meta.url), 'utf8');
  const urls = [
    ...merchantUrls(),
    CARD_ALCHEMIST_FILM.src.slice(1), CARD_ALCHEMIST_FILM.poster.slice(1), CARD_ALCHEMIST_BGM.src.slice(1),
    ...[...css.matchAll(/url\('(\/assets\/ui-themes\/(?:merchant-trump|card-alchemist)\/[^']+)'\)/g)].map(match => match[1].slice(1)),
  ];
  assert.equal(new Set(urls).size, 6, [...new Set(urls)].join('\n'));
  for (const url of urls) assert.match(url, HASHED, url);
  const manifest = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/service-media-manifest.json', import.meta.url), 'utf8'));
  const rows = manifest.assets.filter(row => row.service === 'merchant' || row.service === 'card-alchemist');
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.equal(row.hashed, true, row.file);
    assert.match(row.file, HASHED, row.file);
    assert.ok(urls.includes(row.file), row.file);
    assert.ok(row.sha256.startsWith(row.file.match(/\.([0-9a-f]{16})\./)[1]), row.file);
  }
  const publication = JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'));
  for (const bare of BARE) assert.equal(publication.files.includes(bare), false, bare);
  for (const row of rows) assert.ok(publication.files.includes(row.file), row.file);
  const krm = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/krm-ui-assets.json', import.meta.url), 'utf8'));
  for (const asset of krm.assets.filter(row => row.deploy_path.includes('merchant-trump'))) {
    const file = asset.deploy_path.replace(/^ops\/ro-stack\/dashboard\//, '');
    assert.match(file, HASHED, asset.deploy_path);
    assert.ok(urls.includes(file), asset.deploy_path);
  }
});
