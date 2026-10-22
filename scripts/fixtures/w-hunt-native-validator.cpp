// W-HUNT-a fix1: call Native's real shape validator, not a second implementation.
#include <iostream>
#include <map/persistent_agent_command_contract.hpp>

int main(int argc, char** argv) {
	std::string error;
	if (argc != 2 || !pa_contract::load_file(argv[1], error)) {
		std::cerr << "CONTRACT_LOAD_FAILED " << error;
		return 2;
	}
	try {
		nlohmann::json request;
		std::cin >> request;
		pa_contract::PayloadError shape;
		const auto outcome = pa_contract::validate(request.at("action").get<std::string>(),
			request.at("payload").dump(), shape);
		std::cout << nlohmann::json({{"ok", outcome == pa_contract::ValidateOutcome::PASS},
			{"class", shape.class_text()}, {"detail", shape.detail()}}).dump();
		return 0;
	} catch (const std::exception& ex) {
		std::cerr << ex.what();
		return 2;
	}
}
