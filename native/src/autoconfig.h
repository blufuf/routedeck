// RouteDeckBridge - automatic configuration:
//   * registers the GPS (and optionally dashboard) screen before truck textures load
//   * finds the RouteDeck window by process name (optional title filter) and attaches a WGC source
//   * keeps the source attached across app restarts / stalled captures
//   * telemetry endpoint + screen settings come from RouteDeckBridge.ini next to the DLL
#pragma once

#include <cstdint>
#include <string>

namespace autoconfig {

struct Settings
{
    bool auto_attach{true};            // "auto=1"
    std::string window_exe{"RouteDeck.exe"}; // "window="
    std::string window_title{};        // "title=" optional substring filter

    bool screen_gps{true};             // "screen=gps,dashboard" ("none" disables)
    bool screen_dashboard{false};
    // Extra .tobj paths treated as the same live screen as the GPS screen. "/video/gps.tobj" is the
    // tablet standby/placeholder material of ETS2 1.62 trucks (Scania S 2016); redirecting it makes the
    // tablet show RouteDeck even when the game does not activate the navigation screen. "none" disables.
    std::string gps_aliases{"/video/gps.tobj"};

    uint32_t width{1280};              // "width="
    uint32_t height{720};              // "height="
    uint8_t fps{15};                   // "fps="
    bool flip_vertical{true};          // "flip="
    bool legacy_capture{false};        // "legacy=" 0 = WGC, 1 = PrintWindow/GDI
    // "shm=" 1 (default): frames published by the RouteDeck app in Local\RouteDeckFrames are the
    // primary screen source (works while the app window is visible, covered or minimized); window
    // capture (WGC, or GDI when legacy=1) is the automatic fallback. 0 = window capture only.
    bool use_shared_memory{true};

    bool telemetry_enabled{true};      // "telemetry="
    std::string telemetry_host{"127.0.0.1"}; // "host="
    uint16_t telemetry_port{48156};    // "port="
    int telemetry_hz{10};              // "hz="

    int reconnect_seconds{5};          // "reconnect=" stalled-capture watchdog

    // Diagnostic only (default off): "tobjlog=1" logs every unique .tobj path that passes the Prism
    // texture queue. Candidate screen-like paths (gps/video/tablet/...) are always logged once.
    bool log_tobj_paths{false};
};

const Settings& settings();

// Loads RouteDeckBridge.ini from the DLL directory (idempotent). Safe to call from any thread.
void load();

// Adds the default screens (no-op if a screen of that type already exists or auto screens are off).
void register_screens();

// One-shot attempt: find the RouteDeck window and attach a source to every auto-managed screen without one.
void attach_now();

// Called from the Present hook. Throttled window scan, attach and stalled-capture watchdog.
void tick();

// True if a process with the configured executable name currently exists (cached ~1 s).
bool is_app_running();

} // namespace autoconfig
