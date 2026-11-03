// Offline provenance emitter: compile against the pinned Native test fixture, never a map-server.
// cl /std:c++17 /EHsc /I <Native>/tools/pa-command-contract /I <Native>/3rdparty/json/include <this file>
#define main native_notify_test_main
#include "test-pa-notify.cpp"
#undef main
int main() {
  json transcript = json::object();
  for (bool delta : {false, true}) {
    World w; FakeTransport t; SkillFeed feed;
    auto initial = skill_rows(1641, 1, 0); initial.back() = SkillRow{65000, 0, 1}; initial.front().up = 1;
    feed.observe(initial);
    Config cfg = on_cfg(); cfg.continuation_cost_per_pass = 1; cfg.snapshot_debounce_ms = 0;
    Notifier n(cfg, &t, [&](uint32_t, uint32_t fields, Snapshot& out) {
      if (fields & SKILL) feed.prepare(fields == ALL_FIELDS, 700, out);
      out.fields["skp"] = "3"; return true;
    }, w.clock());
    own(n, t, 7);
    if (delta) {
      skill_drain(n);
      auto next = initial; next.erase(next.begin()); next[0] = SkillRow{2, 255, 0};
      feed.observe(next); n.mark(7, SKILL, Urgency::IMMEDIATE, "SKILL");
    }
    t.live_room = 0; t.room = 0;
    n.mark(7, ZENY, Urgency::IMMEDIATE, "NO_ROOM"); n.flush();
    t.live_room = SIZE_MAX; t.room = SIZE_MAX; n.flush();
    skill_drain(n);
    json frames = json::array(); for (const auto& frame : t.frames) frames.push_back(json::parse(frame.second));
    transcript[delta ? "delta" : "baseline"] = frames;
  }
  std::cout << transcript.dump() << std::endl;
  return 0;
}
