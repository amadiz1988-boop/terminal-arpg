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

This project consults roBrowser as a behavior reference for how the Ragnarok Online client renders and sequences things (for example sprite/palette handling, damage effects, and waiting for map data). No roBrowser source code is copied into this repository.

- Upstream: https://github.com/vthibault/roBrowser and https://github.com/MrAntares/roBrowserLegacy
- Reference commit noted in `docs/RO_OFFICIAL_UI_ASSET_POLICY.md`: roBrowserLegacy `5787945be9ccc61b2f3d641a198ab3fd5d8e6583`
- License: GNU General Public License version 3

We thank the roBrowser authors and contributors for their work.

## Phosphor Icons

The lobby and bottom-bar key icons (outline and solid pairs, inline in `ops/ro-stack/dashboard/ui-icons.js`) are copied from Phosphor Icons 2.1.1 (`@phosphor-icons/core`, assets/regular and assets/fill).

- Upstream: https://github.com/phosphor-icons/core
- License: MIT, Copyright (c) 2023 Phosphor Icons

Ragnarok Online names and identifiers referenced by compatibility data belong to their respective rights holders. This repository contains no official client artwork, sprites, music or sound effects.
