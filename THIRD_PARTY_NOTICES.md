# Third-party notices

## rAthena

This project uses rAthena Renewal source code and database files as a compatibility reference.

- Upstream: https://github.com/rathena/rathena
- Pinned commit: `e985006171d2eb320ee512a653f4c83aea3d81b6`
- License: GNU General Public License version 3 or later

The root `LICENSE` contains the applicable GPL text. Source-derived modules retain file and symbol references in `game/ro`.

## OpenKore

This project uses OpenKore as the compatibility reference for field parsing and automated-client behavior.

- Upstream: https://github.com/OpenKore/openkore
- Pinned commit: `51de1ddfc4449ae5217f6886de702f87ca934030`
- License copy: `third_party/openkore/LICENSE`
- Bundled file: `public/ro/maps/prt_fild08.fld2.gz`
- Upstream path: `fields/prt_fild08.fld2.gz`
- SHA-256: `EDEEC0D618A5F8EB9F275CCD3FF5D38E86ED49266EF609F9193FC82148E7638E`

## roBrowser

This project consults roBrowser as a behavior reference for how the Ragnarok Online client renders and sequences things (for example sprite/palette handling, damage effects, and waiting for map data). Apart from the vendored roBrowserLegacy code listed below and the hat-effect (STR) player section, no roBrowser source code is copied into this repository.

Parts of roBrowserLegacy are copied under GPL-3.0 (compatible with this repository's LICENSE):
- ops/ro-stack/dashboard/vendor/robrowser-legacy/ — entity walk, action, animation and path-finding code
  from roBrowserLegacy 00018f7 (src/Renderer/Entity/EntityWalk.js, EntityAction.js, EntityAnimations.js,
  src/Utils/PathFinding.js, and excerpts of Renderer/Entity/Entity.js, EntityRender.js,
  Engine/MapEngine/Entity.js, Engine/MapEngine/Main.js). Function bodies are verbatim; each file
  lists its source path, git blob and changes. Regenerate with scripts/gen-rbl-entity-vendor.mjs.
- ops/ro-stack/dashboard/vendor/rbl/ — G8L-211 plan B (DECISIONS 11/27): the whole screen pipeline of the Odin eye, the import
  closure of roBrowserLegacy 00018f7 (MapRenderer, EntityManager, EffectManager, Damage, SoundManager, Entity, the MapEngine
  Entity/Skill packet handlers, the asset worker; 232 JS files plus 71 shader/text modules). Because this code runs inside the eye,
  everything the eye ships that links to it is distributed under GPL-3.0, and the corresponding source is available to any player
  who asks (this repository, scripts/fixtures/rbl-entity-00018f7/ holds the unmodified upstream files, SOURCE.json pins every git
  blob). Files keep their upstream headers and are not minified. The only changes are line endings (unified to LF) and import strings (vite alias to relative path,
  `?raw` to a `.raw.js` module, environment-boundary modules to shells under __stubs__/); function bodies are verbatim.
  Regenerate with scripts/gen-rbl-vendor.mjs; the hand-written shells are in ops/ro-stack/dashboard/odin-rbl-env/.
  Private client assets (sprites, maps, sound) are not part of this code and are not covered by it.
  The Vendors/ folder carries third-party libraries bundled by roBrowserLegacy, each under its own terms: gl-matrix 2.2.0
  (BSD 2-Clause, Copyright (c) 2013 Brandon Jones, Colin MacKenzie IV), iconv-lite (MIT), libgif / SuperGif (as stated in its header),
  xmlparse (from Stefan Goessner's jsonxml, credit kept in its header) and a modified wasmoon Lua 5.1 build (MIT upstream; see its header).
- scripts/fixtures/rbl-*/ — unmodified upstream files used as test oracles (SOURCE.json pins blobs).
- granny-ro-js 1.5.0 (npm; MIT, Copyright (c) 2026 Stitchuuuu, with MIT portions from Rasetsuu/blendergranny and magcius/noclip.website, see its
  LICENSE) — the Granny .gr2 decoder roBrowserLegacy depends on (package.json `"granny-ro-js": "~1.5.0"`) for the 3D monsters. The published
  dist/granny-ro.wasm.esm.js is shipped unmodified as ops/ro-stack/dashboard/odin-rbl-bundle/granny-ro.wasm.esm.js and
  vendor/rbl/__stubs__/npm/granny-ro-js/granny-ro.wasm.esm.js; scripts/fixtures/granny-ro-js-1.5.0/ keeps it with its LICENSE and package.json
  (SOURCE.json pins the npm integrity and every sha256). Upstream: https://github.com/stitchuuuu/granny-ro-js
Other modules cite roBrowserLegacy as a behavior reference ("RBL <path>:<line>").

- Upstream: https://github.com/vthibault/roBrowser and https://github.com/MrAntares/roBrowserLegacy
- Reference commit noted in `docs/RO_OFFICIAL_UI_ASSET_POLICY.md`: roBrowserLegacy `5787945be9ccc61b2f3d641a198ab3fd5d8e6583`; copied code: roBrowserLegacy `00018f7458da9a43a2cfddd47c85891bcf3537c3`
- License: GNU General Public License version 3

### Hat-effect (STR) player, ported from roBrowserLegacy

`ops/ro-stack/dashboard/hat-effect-player.mjs` contains code ported from roBrowserLegacy at commit `43c73a2235919acb26cdc383827c372b024bee82` (by Vincent Thibault and the roBrowserLegacy contributors, GPL-3.0); only the camera projection is replaced by a 2D origin/scale and the blend is rewritten for a premultiplied layer:

- `src/Renderer/Effects/StrEffect.js`: `calculateAnimation`, the persistent/attached branch of `render` (clock, `% maxKey`, blank-frame cache and reset), the attachment branch of `layout`, the corner order of `renderAnimation`, the `D3DBLEND` table.
- `src/Renderer/Effects/StrEffect.vs` and `StrEffect.fs`: corner rotation and the alpha-0 / pure-black discard.
- `src/Loaders/Str.js`: key fields and unit conversions (angle / (1024/360), color / 255).
- `src/Utils/WebGL.js`: power-of-two texture upload (`toPowerOfTwo`, LINEAR, CLAMP_TO_EDGE).

Test oracle copies (unmodified, used only by `tests/ops/hat-effect-player-*.test.ts`) are in `third_party/robrowserlegacy/` with the upstream `LICENSE`: `src/Renderer/Effects/StrEffect.js`, `StrEffect.vs`, `StrEffect.fs`, `src/Loaders/Str.js`, `src/Utils/BinaryReader.js`, `src/Utils/Struct.js`, `src/Utils/WebGL.js`, `src/Utils/Texture.js`. Their git blob ids at the pinned commit are checked by `tests/ops/hat-effect-player-structure.test.ts`.

We thank the roBrowser authors and contributors for their work.

## Phosphor Icons

The lobby and bottom-bar key icons (outline and solid pairs, inline in `ops/ro-stack/dashboard/ui-icons.js`) are copied from Phosphor Icons 2.1.1 (`@phosphor-icons/core`, assets/regular and assets/fill).

- Upstream: https://github.com/phosphor-icons/core
- License: MIT, Copyright (c) 2023 Phosphor Icons

## anime.js

The immersive mode's overlay (`ops/ro-stack/dashboard/odin-film.mjs`) is timed by a tree-shaken build of anime.js 4.5.0 (`animate`, `createTimeline`, `engine` only), vendored as `ops/ro-stack/dashboard/vendor/animejs/anime-film.mjs`.

- Upstream: https://github.com/juliangarnier/anime
- License: MIT, copy in `third_party/animejs/LICENSE.md`

## Yuji Boku, Zhi Mang Xing

The immersive mode's brush sound words use glyph subsets of two Google Fonts, `ops/ro-stack/dashboard/assets/fonts/yujiboku-sfx.woff2` (Yuji Boku) and `zhimangxing-sfx.woff2` (Zhi Mang Xing), subset to the few glyphs drawn.

- Upstream: https://github.com/Kinutafontfactory/Yuji, https://github.com/googlefonts/zhimangxing
- License: SIL Open Font License 1.1, copies in `third_party/odin-film-fonts/`

Ragnarok Online names and identifiers referenced by compatibility data belong to their respective rights holders. This repository contains no official client artwork, sprites, music or sound effects.
