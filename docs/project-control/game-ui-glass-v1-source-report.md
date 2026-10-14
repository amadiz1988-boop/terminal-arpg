# GAME_UI_GLASS_V1 source candidate

WORKLINE_ID = GAME_UI_GLASS_V1
ISSUE = G8L-95
PHASE = SOURCE_CHECKPOINT / DEPLOYMENT_ADMISSION_BLOCKED
DEPLOYED = NO
READY / DONE = NO

## Source and protected authority

Integration starts from `86430f46d8ca3623af22688beeccb2277c2cf7f5`, the published
`codex/login-select-live-canonical` source. The live core files and r017 shadow
were rechecked against that source, with the recorded CRLF/LF normalization.
Production state still names S15 and `c8232daf7809d90a7147fd5ebaa2d4a8fd47f5c6`;
the live-canonical amendment is preserved rather than replacing it with the old
receipt bytes. Preview HEAD `cbb4770c` is not the candidate baseline.

The six original untracked preview files were copied and hashed before changes.
Production files are `game-glass.css`, `mobile-nav.css/js`,
`game-background.css/js`, and `compact-bar.css`. Only the approved floating
navigation and window-clipped character-theme design remain. Obsolete proposal
styles and overridden duplicate rules were removed. HTML no longer loads the
floor theme, renders the old account/title block, or includes its settings menu.
The existing twelve tab elements and gameplay handlers remain intact. `app.js`
only loses the three writes to the removed account-name element.

Protected: auth/select HTML, `styles.css`, `ro-ui-kit.css` including r017,
`login-ambient.js`, and all gameplay/service modules. No Merchant classification,
Odin Eye, Native, SQL, deployment contract or Production source is changed.
The equipment-page sprite viewport now follows the responsive stage center;
the separate protected character-selection paperdoll is unchanged.

## Verification and limits

- Affected source tests: 55/55 PASS; active Web entrypoint and syntax checks PASS.
- Login fixture regression: PASS, zero browser errors.
- Isolated real Chromium matrix: 1440, 390 and 360 widths, default and Roxy themes,
  all twelve pages, 72/72 PASS, zero page errors. Includes navigation repetition,
  More/Escape/backdrop, no horizontal overflow, centered equipment sprite,
  background persistence and audio toggle. This is fixture presentation proof.
- Candidate frontend routed over the live API: TEST_PLAYER 150105 equipment
  unequip/equip both CONFIRMED, revisions 1097/1098; visible controls updated.
  Inventory, equipment and Zeny returned to baseline.
- Live Kafra entry reached READY. One Apple deposit was terminally REJECTED with
  `STORAGE_SCRIPT_NOT_READY` at revision 1104. No inventory, storage or Zeny change.
  Withdraw was not submitted. No storage PASS is claimed.
- The rejected storage attempt left SERVICE_FAILED and changed the test position.
  Ordinary Player stop then same-map navigation restored PERSISTENT_IDLE and
  `g8l_hub (18,18)`. Final baseline comparison PASS, navigation receipt CONFIRMED.
- Stat allocation and Merchant buy/sell remain NOT EXECUTED. Exact stat/cooldown
  and economic restoration has not been established; these are open acceptance
  items, not backend PASS. No direct DB fixture or Native promotion was attempted.
- No post-deployment Browser acceptance exists. Chromium device-width testing
  does not claim physical iOS/Safari acceptance.

## Private assets and rollback preparation

132 Lo-fi files were verified and materialized from private Git
`591f755faef9cc235c2d4d5f009ca072dbcbf7e9`, ref
`refs/heads/codex/krm-service-assets-v3`. The original 132-file manifest is unchanged.
32 character-theme derivatives match the current live files and the immutable
private `web-runtime-assets-v1.2.0` package. All 5,139 package entries passed the
fetcher's hash check. Package SHA256:
`3d756f09a31bd0f254b6a1296b6850848bf96918fe1c416c48cd63b1aadf3f34`;
manifest SHA256:
`17744c6acf75363d819b4b5b4e996da874fde87569559b45e7d7e6696f3eb787`.
Licensed bytes remain ignored and are not committed.

External `release-inputs.json` records all eight frontend delta files: two exact
Production preimages (HTML and app), six currently absent new modules/styles,
candidate hashes, and protected sections. Rollback restores HTML and app together,
removes only unchanged newly owned files, and retains existing asset references.
This patch input is explicitly NON_DEPLOYABLE. A complete canonical payload
manifest, full preimage coverage and fresh seal are still required. Rolling back
only `game-glass.css` is not sufficient.

## Admission blocker and continuation

Fresh read: S16 FAILED_CLOSED / rev7 / fence13, FAILED_NOT_APPLIED; S15 retained;
lease RELEASED, pending null, drift CLOSED, executor claims absent. Native PIDs
13824/34348/24776 unchanged; Dashboard 42040, MariaDB 22792, OpenKore 0, health PASS.

Registered `krm-composite-predecessor-review` returns STOP_RECOVER /
`KRM_COMPOSITE_PREDECESSOR_STATE_CHANGED`. `assertCompositeState` still requires
the last S15 overlay's fence 12; durable state is correctly fence 13 after S16
closure. The published closure checkpoint `843c3dc3a57db986f7ab5418243cfe0f09918b39`
contains the same predecessor comparison. The historical Web-only login delta
gate also has a fixed login scope; it does not authorize this eight-file release.

Required PC decision: designate a published canonical Web-only admission and
executor contract for this new owner, preserving S15 plus the live amendment,
recognizing S16 failed closure at fence13, and admitting this complete UI payload
without Native restart. No fence, journal, lock or lease was rewritten here.
After that decision: finish open Player acceptance, create the complete pinned
manifest, refresh all preimages and health, acquire a new lease through the
canonical executor, seal/apply/accept/finalize/release, then record the successful
SHA and assets as the next integration baseline. This source candidate alone is
not an accepted base for Merchant classification or Odin Eye deployment.

Local evidence: `C:/Users/Administrator/.codex/artifacts/g8l95-game-ui-glass-v1/`.
Key files: `preview-manifest.json`, `source-tests-release.tap`,
`browser-release/report.json`, `login-test-final.json`,
`live-equipment-receipts.json`, `live-storage-roundtrip.json`,
`test-baseline-restored.json`, `asset-verification.json`, `release-inputs.json`,
`composite-precheck-final.json`, `runtime-final.json`, `health-final.txt`.
