// Test adapter only. Compile against the unmodified e5a39304 Native headers.
// No map-server, DB, player state or production configuration is loaded.
#include "persistent_agent_notify_tcp.hpp"
#include <atomic>
#include <iostream>
#include <thread>

int main() {
    pa_notify::TcpHubTransport hub;
    if (!hub.start(0)) return 2; // Native binds only 127.0.0.1, OS assigns a test port.
    pa_notify::Config config; config.enabled = true;
    pa_notify::Notifier notifier(config, &hub,
        [](uint32_t, uint32_t fields, pa_notify::Snapshot& s) {
            s.aid = 700000;
            if (fields & pa_notify::PHASE) s.fields["phase"] = "\"AUTO_FARM\"";
            if (fields & pa_notify::VITALS) {
                s.fields["hp"] = "[8,10]"; s.hp = 8; s.max_hp = 10;
            }
            return true; // Fixture data; wire parsing, ownership and full generation are Native.
        });
    notifier.set_epoch("native-e5a39304");
    std::cout << hub.bound_port() << std::endl;
    std::atomic<bool> done{false};
    std::thread input([&]() { std::string line; std::getline(std::cin, line); done = true; });
    while (!done) {
        notifier.flush();
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    input.join();
    // Native notifier is destroyed before its transport, which closes its listener.
    return 0;
}
