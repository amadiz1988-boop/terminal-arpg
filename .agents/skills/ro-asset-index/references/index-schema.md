# RO Asset Index schema

All files use `schemaVersion`, `kind`, `updatedAt`, and `entries` at the top level.

Every entry must provide:

- Stable numeric ID or stable string key.
- `aegisName` or `internalName` when the source family defines one.
- `zhHantName`, `enName`, `canonicalZhHant`, `aliases`, and `translationStatus`.
- `assetStatus` with `ready`, `indexed`, or `missing`.
- `verificationGrade` with `A`, `B`, `C`, `D`, or `X`.
- `provenance` entries containing source tier, source type, source location, and verified date.

Original Client assets additionally provide:

```json
{
  "sourceType": "client",
  "container": "data.grf",
  "sourcePath": "data/...",
  "sourceSha256": "...",
  "sourceWidth": 32,
  "sourceHeight": 32,
  "assetRole": "item-icon",
  "conversion": "BMP to PNG with indexed transparency preserved",
  "webPath": "/ro/client/...",
  "webSha256": "...",
  "modified": true,
  "verified": true
}
```

`assetRole` uses a content semantic such as `item-icon` or `card-art`. A card may use `card-art` only when its verified Client source is the card illustration directory and the extracted dimensions match the indexed source. Generic unnamed-card or missing-art images remain `item-icon`.

Use `null` for an unverified field. Do not invent a label, path, sprite class, or image.
