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

This project consults roBrowser as a behavior reference for how the Ragnarok Online client renders and sequences things (for example sprite/palette handling, damage effects, and waiting for map data).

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
  blob). Files keep their upstream headers and are not minified. The only changes are import strings (vite alias to relative path,
  `?raw` to a `.raw.js` module, environment-boundary modules to shells under __stubs__/); function bodies are verbatim.
  Regenerate with scripts/gen-rbl-vendor.mjs; the hand-written shells are in ops/ro-stack/dashboard/odin-rbl-env/.
  Private client assets (sprites, maps, sound) are not part of this code and are not covered by it.
  The Vendors/ folder carries third-party libraries bundled by roBrowserLegacy, each under its own terms: gl-matrix 2.2.0
  (BSD 2-Clause, Copyright (c) 2013 Brandon Jones, Colin MacKenzie IV), iconv-lite (MIT), libgif / SuperGif (as stated in its header),
  xmlparse (from Stefan Goessner's jsonxml, credit kept in its header) and a modified wasmoon Lua 5.1 build (MIT upstream; see its header).
- scripts/fixtures/rbl-*/ — unmodified upstream files used as test oracles (SOURCE.json pins blobs).
Other modules cite roBrowserLegacy as a behavior reference ("RBL <path>:<line>").

- Upstream: https://github.com/vthibault/roBrowser and https://github.com/MrAntares/roBrowserLegacy
- Reference commit noted in `docs/RO_OFFICIAL_UI_ASSET_POLICY.md`: roBrowserLegacy `5787945be9ccc61b2f3d641a198ab3fd5d8e6583`; copied code: roBrowserLegacy `00018f7458da9a43a2cfddd47c85891bcf3537c3`
- License: GNU General Public License version 3

We thank the roBrowser authors and contributors for their work.

## Phosphor Icons

The lobby and bottom-bar key icons (outline and solid pairs, inline in `ops/ro-stack/dashboard/ui-icons.js`) are copied from Phosphor Icons 2.1.1 (`@phosphor-icons/core`, assets/regular and assets/fill).

- Upstream: https://github.com/phosphor-icons/core
- License: MIT, Copyright (c) 2023 Phosphor Icons

Ragnarok Online names and identifiers referenced by compatibility data belong to their respective rights holders. This repository contains no official client artwork, sprites, music or sound effects.
