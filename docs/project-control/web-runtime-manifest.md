# Web runtime Git manifest

```sh
REPO=/path/to/checkout bash scripts/make-web-manifest.sh <target-commit> <base-commit> > manifest.tsv
# Equivalent cross-platform entry:
node scripts/make-web-manifest.mjs <target-commit> <base-commit>
```

This replaces the historical task-local `g211-deploy-1029-web/scripts/make-web-manifest.sh`. It does not modify that evidence script. Both refs are required and resolved to immutable commit IDs. All payload bytes come from Git blobs, not the working tree. The command never reads Production, a private asset root, credentials or runtime configuration. The base is the caller's claimed source baseline, **not proof of Production identity**; deployment must still verify preimages and private asset admission separately.

## Sources and registration

- `ops/ro-stack/dashboard.mjs` is the server entry. TypeScript's parser follows static imports, re-exports, side-effect imports, literal `import()` and `require()`. Built-ins and npm dependencies are not copied into this source manifest; install dependencies from the separately reviewed lockfile. Computed module imports fail closed.
- `RUNTIME_FS_READS` in `ops/ro-stack/gacha-media.mjs` is the single repository-docs fs-read registry. Callers use `runtimeDocUrl(key)`. The generator parses the target commit's declaration as data; it never imports or evaluates target code. Add a literal JSON path there and reference the key at the read site. Missing files and unknown lookup keys refuse the manifest.
- This registry deliberately lives in the existing built-in-only gacha module: the pinned KRM source media loader stages exactly that module and its gacha record and forbids other imports. Keeping the declaration there preserves that security boundary and existing fixtures without changing expectations. Merely declaring another record does not read it or stage its private bytes in that loader.
- Reachable server modules may not contain raw `docs/` locations outside import specifiers or the registry, including inside lazy functions, string concatenations, templates, and `path.join` segments. This AST convention catches newly added docs reads even when the fs function is aliased. It is not a theorem about arbitrary JavaScript that synthesizes a path from encrypted/network/environment data; such runtime inputs are not Git payload authority.
- Existing literal `new URL(..., import.meta.url)` file dependencies also join the graph, stripping query/hash like import specifiers and failing closed if the file is missing. Trailing-slash directory roots are not Git file dependencies and are never swept. Existing directory/public serving remains separate: changed files under `ops/ro-stack/dashboard/` and `public/` are static candidates. Tests and POC directories are not admitted by the static sweep. A literal runtime import remains authoritative even if its name looks like tooling.
- Non-import runtime data and the launcher use the existing versioned `web-runtime-source-policy.mjs` classifications. The collector consumes required `DASHBOARD_WEB_RUNTIME_ASSET` data and present exact `DASHBOARD_WEB_SOURCE` registrations (including the launcher), with no second list or static-pattern sweep. The two-file runtime JSON class stays unchanged. Historical bases may predate the docs registry convention: they are traced without enforcing the new raw-docs prohibition, but any registry present still contributes removal candidates.
- Other changed `ops/ro-stack` files are inventory-only `TOOL`, not copy actions. Non-doc runtime-owned data, Native files, private assets and configuration must not be added merely because an fs operation exists.

## TSV contract

The eight historical columns are retained: category, status, path, base commit, base LF-sha256 prefix, target commit, target LF-sha256 prefix, PR. Hash normalization preserves the historical rule (remove CR bytes; first 16 SHA256 hex). PR is `-`; this tool does not infer publication authority from commit subject text.

| Category | Meaning |
|---|---|
| `SERVER`, `SERVER+STATIC`, `STATIC` | Existing target files eligible for a subsequent verified copy |
| `SKIP-已上` | Same Git blob at both refs; still inventoried for closure completeness, not proof of live equality |
| `REMOVE` | Target path absent, formerly runtime-reachable or static; **never a copy item**. Removal needs its own preimage verification/review. |
| `TOOL` | Out of runtime/static payload, including deleted maintenance tools |

Status is Git `A/M/D/T`, or `=` for unchanged closure members. Every runtime docs dependency appears even when unchanged. Missing imports/registry data, non-regular payload files, unsafe paths and parse errors fail before stdout, never after publishing a partial manifest. This is source inventory only, not an executable deployment plan, lease or permission to remove/copy files.

## Tests

`node --max-old-space-size=1024 --test --test-timeout=120000 scripts/test-web-manifest-runtime.mjs scripts/test-web-manifest-runtime-mutations.mjs`

Real Git fixture commits exercise unknown reads, current docs, target-vs-worktree authority, imports and removals. `registerHooks` changes collector code in memory and requires assertion failures for both registration bypass and omitted docs; syntax/load/timeout failures do not count as kills. Both new files are registered in the existing notify lane. No production or game runtime is needed.
