# G8L-51 Refine acceptance fixture release binding

WORKLINE_ID = CI824_REFINE_FIXTURE_IMPLEMENTATION_V1
PARENT = G8L-48

This tooling revision binds the fixture-only source tuple for the next governed
successor. The product surfaces are unchanged: Merchant, Kafra, Hub, Player UI,
CSS, assets and SQL keep their Successor05 identity.

| Identity | Value |
| --- | --- |
| Web | da0fa6ae8e7d7eeb467c8b17bdc97c006c8bbf0d (refs/heads/codex/refine-fixture-web-v1) |
| Native | 6daacfedd3f3291ed3024d0d303d682ba2808551 (refs/heads/codex/refine-fixture-native-v1) |
| Assets | 2ce7a69f6b2c5b99886656683431b8faeb8b8963 (unchanged) |
| Predecessor | CI824_KRM_SERVICE_SUCCESSOR_20260928_05, APPLIED revision 10 |

The Native build profile adds tools/pa-command-contract/test-refine-fixture.py.
It compiles the current fixture executor and fixed-action intake against rAthena
doubles and must print REFINE_FIXTURE_NATIVE checks=49 failed=0.

Successor05 already applied the Hub config stage. Config therefore adopts the
ten applied rows (stack config, launcher and eight Hub targets) without replay.
Each Hub target is pinned with its applied bytes as the adoption preimage, and
rollback of the successor restores those bytes instead of removing Hub files
that belong to the predecessor. A missing Hub row, an unpinned preimage or live
drift fails closed. SQL 0-3 and assets are adopted from the predecessor.

This document authorizes no Production action. Seal, rollover and apply belong
to G8L-52.
