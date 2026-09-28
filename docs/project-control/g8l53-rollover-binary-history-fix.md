# G8L-53 rollover admission binary history fix

WORKLINE_ID = CI824_ROLLOVER_ADMISSION_BINARY_HISTORY_FIX_V1
PARENT = G8L-51

ROOT_CAUSE = BINARY_HUB_PACKAGE_FILE_JSON_PARSED

Successor05 is the first governed predecessor that sealed a Hub package. The
predecessor history inspection passed every sealed Hub file through
verifyReference, which checks the hash and then parses JSON. The binary
hub-package/db/import/map_cache.dat matched its hash and then failed UTF-8 JSON
decoding. Sealing the next bundle would have hit the same reader when it
re-verified the copied predecessor history.

The fix separates the two kinds of evidence:

- The sealed Hub manifest is governance JSON. It is still parsed and must be an
  ISOLATED_SOURCE_PACKAGE for g8l_hub (map index 1990) with productionAdmission
  false and exactly the canonical Hub file set.
- The listed Hub payload files are opaque bytes. Each must sit at the exact
  sealed path in manifest order and match the listed hash and byte size. They
  are never JSON-parsed.
- Copied predecessor history uses the same rule, classified by the original
  path under the predecessor bundle's hub-package directory. Every other
  reference, including hub-package/manifest.json, stays parsed JSON.

Journal, lease, fence, stage receipts, config identity, SQL identity and
capability gates are unchanged. Web and Native product sources, the Native build
receipt, config, SQL and assets are unchanged.
