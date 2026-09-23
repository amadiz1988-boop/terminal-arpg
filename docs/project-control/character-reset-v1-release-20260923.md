# Character Reset V1 release evidence, 2026-09-23

## Product rule and source

STAT_RESET and SKILL_RESET are free and have separate eight-hour character cooldowns. `FULL_RESET` has no active button, API action, or Reset Girl choice. rAthena owns the reset operation and the `last_stat_reset_at` / `last_skill_reset_at` character variables. Player Web reads the database projection and server clock; the browser clock only animates the displayed countdown.

- Native source checkpoint: `8e1db006f9725918571453b7f6e741c00a2f0428`.
- Web source checkpoint: `a3409deefe4d3cde9c09ad3206ff5dff54707517`.
- Clean production-compatible Web candidate: `79da65d695b24ad4ddf63bb814d7e41a3b3fbe4c`, followed by support-session compatibility checkpoint `9b7f74e59ba5121d632d24383e8b4539b25c494a`.
- Native map-server Release build passed; Native command contract passed 78 C++ cases and 468 PowerShell checks. Web JavaScript syntax checks, status allocation regression, and support-session test passed.

## Controlled Production activation

- Native EXE/PDB, command contract, and Reset Girl script were backed up and hash-checked, then activated through the sole canonical `ro-stack.ps1` lifecycle. Receipt: `C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\deploy-backups\character-reset-native-20260923-150322\deploy-receipt.json`.
- Five Web files passed read-only manifest precheck with 324 runtime dependencies and were deployed through `deploy-dashboard-manifest.ps1`. Receipt: `C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\dashboard\deploy-receipts\manifest-7133f03693fa4de8ad2db7790494ef9a\deploy-receipt.json`.
- The authorized support-session route was updated through a second one-file prechecked manifest. Receipt: `C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\dashboard\deploy-receipts\manifest-b1179d296f9b402c92a6f21370bb15b4\deploy-receipt.json`.
- After activation and the bounded restart checks, ports 6901, 6122, 5122, and 8788 each had one listener; `/api/health` returned `ok:true`; OpenKore runtime count was zero. The map log showed resident TEST_PLAYER 150105 and TEST_SUPERUSER 150106 after restart.
- The Production `npc/scripts_custom.conf` currently comments out `npc/custom/resetnpc.txt`. The Player Web invokes the native PA reset commands, so this release did not activate or exercise the NPC dialog.

## Live acceptance

TEST_PLAYER 150105 used a normal authenticated Player API session. Initial timestamps were both zero. A skill reset with no allocated skills was rejected `native_reset_rejected` and left the skill timestamp at zero. A stat reset was `CONFIRMED` by the native map-server, set `last_stat_reset_at=1790176131`, and left the skill timestamp at zero. Repeating its UUID returned the same confirmed command. A new stat request during cooldown returned HTTP 409. Logout/login, Dashboard restart, and rAthena restart preserved the stat timestamp and independent available skill state. The map log recorded `CHARACTER_RESET_CONFIRMED` for the test character.

On the actual Player Web, both reset controls, free cost, and eight-hour descriptions rendered on desktop and at 390×844. The stat and skill confirmation dialogs displayed their respective requested text. Both dialogs were cancelled. No reset was submitted for the existing authenticated non-test character.

## Acceptance limits

The canonical test characters currently have no allocated skill points. A successful skill reset and the reverse action order were not observed live. The 7h59m59s and 8h00m00s boundaries, clock manipulation, and an active PA safe-stop transition were not exercised live. Source guards and the native server-time comparison were inspected, but those scenarios remain `NOT MEASURED`. The observed skill rejection proves the failed-skill-no-cooldown case only. Formal deployment is active; full 15-scenario acceptance is pending a legal test state with allocated skill points and bounded cooldown boundary setup.

## Original RO reset confirmation window

The browser-native confirmation was replaced with an in-page window using the Client's `skin/default/win_msgbox.bmp` artwork, published as `public/ro/client/skin/default/win_msgbox.png`. The original 280×120 image has indexed SHA-256 `095e357d11010a4a4d69779935aa3655d6b2001fca9e3b336cd30f104571ffb3`. The OK and Cancel buttons use the indexed original Client button state images. Asset source is verified in `docs/ro-ui-asset-index.json`; original Client interaction behavior is not verified, so this is an original-asset Web adaptation rather than a 1:1 behavior claim.

- Source checkpoints: `349477766ae00bd6ec241023e0cb17c2afd12ae2` for the dialog and `fd17974e63ff4eac8acd413ff0db4b6b8b26575a` for responsive scaling.
- The three-file Web deployment receipt is `C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\dashboard\deploy-receipts\manifest-ae65edf3aa9e4e93a6f7cccfd66855c5\deploy-receipt.json`. The one-file scale update receipt is `C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\dashboard\deploy-receipts\manifest-4a7bae7e9d6a44399bd14f224ac32e8a\deploy-receipt.json`.
- Production `app.js`, `index.html`, and `styles.css` SHA-256 hashes matched the clean candidate after deployment. `/api/health` returned `ok:true`; ports 6901, 6122, 5122, and 8788 each had one listener; OpenKore process count was zero. Native PIDs stayed unchanged.
- Actual Player Web at the default desktop viewport and 390×844 displayed the RO artwork, exact stat or skill reset text, and bitmap OK/Cancel buttons. No browser JavaScript confirm appeared. Cancel on both reset dialogs and Escape on the stat dialog closed the window. The visible reset availability remained `可立即重置`; no real-account reset was submitted.
