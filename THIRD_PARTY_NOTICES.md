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

Ragnarok Online names and identifiers referenced by compatibility data belong to their respective rights holders. Imported client material is documented in the relevant source manifest and notice section.

## Ragnarok Online world map

The Dashboard world-map background and placement coordinates are extracted read-only from the user's authorized local Gravity RagnarokOnline client.

- Source image: `data.grf:data/texture/유저인터페이스/worldmap_mob.bmp`
- Source coordinates: `data.grf:data/luafiles514/lua files/worldviewdata/worldviewdata_table.lub`
- Converted outputs and source hashes: `public/ro/client/world-map/manifest.json`
- The original GRF is not modified.

## Stone Age client pet animation

The test Pet Companion species `terasoid` uses animation frames extracted from the user's legally authorized local Stone Age client. The original client files remain read-only.

- Display name: 帖拉所伊朵
- Client table: `lua/file.cf:19`
- Animation ID: `100374`
- Source resource group: `path/pet/adrn.bin`, `real.bin`, `spradrn.bin`, `spr.bin`
- Palette: `data/pal/Palet_4.sap`, stored as BGR and converted to RGB
- Converted output and source hashes: `ops/ro-stack/dashboard/assets/pets/terasoid/manifest.json`
- Authorization document and redistribution terms stored in this repository: `【資料不足，無法確認】`
