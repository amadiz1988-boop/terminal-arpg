# M1 fb2c74c deployment safety admission

Workline: `M1_FINAL_PRODUCTION_PLAYER_FLOW_ACCEPTANCE_V1`.
Authorization: user attachment `7b4d1989-a34c-4598-9b73-89f82941a709`.

## Confirmed release identity

- Deployment authorized: YES.
- Native SHA: `fb2c74c1ed61fa5bc9c96c9361ead3521d516191`.
- Tree: `54cc150bd1cd12732037a2e274860ce7f8f0bd1a`.
- Ref: `refs/heads/codex/m1-native-reconstructed-release-v1`.
- Candidate map SHA256: `6F4224620B7920397301CCC2F2F04DDDEAF2346AFCABF1BA955B54AF3C0CDB52`.
- Prior version verification PASS is retained. No lost-release reconstruction was repeated.
- Untracked test outputs are excluded and are not this blocker.

## First broken transition

`verified release -> existing Native shutdown safety admission`.

Executed the existing `shutdownContract` exported from
`ops/ro-stack/native-promotion-contract.mjs` against the exact released checkout
`C:/Users/Administrator/source/ghost-island-rathena-m1-reconstructed-release-v1`.
Result: `false`.

Exact candidate `src/map/map.cpp`, `MapServer::handle_shutdown()` still calls:

```cpp
ShowStatus("Shutting down...\n");
persistent_agent_prepare_shutdown();
// User iteration calls clif_GM_kick, followed by:
flush_fifos();
chrif_flush_fifo();
persistent_agent_confirm_shutdown();
```

The predicate requires the shutdown callback to request a handoff only and
the main-thread finalizer to perform begin, PA prepare, PA confirm, complete.
Actual predicate subresults:

| Check | Result |
| --- | --- |
| Handler requests `map_shutdown_handoff().request()` | absent |
| Finalizer `map_shutdown_handoff().begin()` | absent |
| Finalizer PA prepare / confirm | present |
| Finalizer `map_shutdown_handoff().complete()` | absent |
| PA `pa_lifecycle_stopped()` | absent |
| State mark-shutdown-pending / confirm-clean-shutdown calls | present |

This is a source safety-contract failure, not proof that the candidate crashed.
No candidate executable was started. The existing accepted shutdown protection
is documented in `active-native-candidate-amendment-v1.md`; its checks were not
relaxed to admit this release. D's reported gameplay suites/build PASS remains
separate evidence and does not establish this deployment contract.

Secondary admission facts: the existing same-lease amendment mechanism requires
descendant=true; Git merge-base of deployed `2eae2309` to `fb2c74c1` returned 1.
The registered reasons and release authority still target previous amendments.
These alone do not account for the failed shutdown safety predicate.

## Production and acceptance

At `2026-09-27T01:06:56.091Z`, the canonical health diagnostic reported healthy;
login PID 10752, char 34708, map 38252, Dashboard 38068, all five listeners up.
This sample is not a fresh full process-count or crash-dump census.
The unchanged F lease `869f1725-dbd0-452d-b9dd-37ee79cc3f9a` binds Web
`c514feca8042157393060c054631ab7f1c440221` and Native
`2eae230904970c7368e1d1f8752bf4b1033cb2cd`.

PRODUCTION_TOUCHED = NO
RUNTIME_RESTARTED = NO
PLAYER_STATE_MUTATED = NO
DEPLOYED_AUTHORIZED_BINARY = NO
PLAYER_FLOW / BROWSER / NORMAL_STOP_ACCEPTANCE = NOT_RUN
STOP_DURING_SUPPLY = OPEN / NOT_RUN
FIXED_501_FIXTURE = OPEN / NOT_REQUIRED
NEW_CRASH_DUMP_COUNT = NOT_MEASURED
M1_LOCAL_HUNTING_DONE = NO

Next required decision belongs to Native release ownership: provide a released
candidate preserving the accepted shutdown safety contract, or an explicit
reviewed replacement contract with equivalent safety evidence. F cannot change
the pinned Native tree/hash or remove this safety requirement under this deploy
task. No additional authorization to deploy the same unchanged candidate is
requested; the actual safety contract must first be resolved.
