// RouteDeckBridge - SCS telemetry -> localhost UDP JSON sender.
#pragma once

#include <scs_sdk/scssdk_telemetry.h>

#include <cstdint>
#include <string>

namespace rd::telemetry {

struct Options {
    std::string host{"127.0.0.1"};
    uint16_t port{48156};
    int hz{10};
};

// Registers SDK channels/events, opens a non-blocking UDP socket and starts the 10 Hz sender thread.
bool start(const scs_telemetry_init_params_v101_t* params, const Options& options);
void stop();

} // namespace rd::telemetry
