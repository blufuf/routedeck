// RouteDeckBridge - ETS2/ATS telemetry bridge based on PrismTextureStreamer by Baldywaldy09.
//
// Upstream: https://github.com/Baldywaldy09/PrismTextureStreamer (PrismTextureStreamerFB sources)
// RouteDeck additions:
//   * default GPS (and optionally dashboard) screen registration before truck textures load
//   * automatic capture source: WGC window of RouteDeck.exe, found by process name
//   * hardened screen-render patches (pattern/byte validation, never write to an unresolved address)
//   * localhost UDP JSON telemetry (see telemetry/telemetry.cpp and telemetry/telemetry_format.cpp)
//
// The Prism3D/DInput8/DX11 hooking code and the ImGui menu come from the upstream project.

#include <Windows.h>
#include <scs_sdk/scssdk_telemetry.h>
#include "scs_logging.h"

#include "version.h"

#include "sources/wgc_dispatcher.h"
#include <MinHook/MinHook.h>
#include "bmem.h"
#include "screens.h"
#include "win32/win32.h"
#include "dx11/dx11.h"
#include "dinput8/dinput8.h"
#include "prism/prism.h"
#include "menu/menu.h"
#include "autoconfig.h"
#include "texture_route.h"
#include "telemetry/telemetry.h"

#include <cstring>
#include <mutex>

using namespace scs_logging;
#pragma comment(lib, "minhook.x64.lib")

#ifdef _DEBUG
#pragma comment(lib, "ImGuiD.lib")
#else
#pragma comment(lib, "ImGuiR.lib")
#endif

namespace {

// Unconditionally forces (or stops forcing) the render path of one screen type.
//
// Upstream rewrote the conditional jump at a scan result directly. If a game update moves the
// signature, the scan returns 0 and the old code would have written to address 0x0A. Here every
// write is guarded: the pattern must resolve inside the game module, the address must be committed
// memory, the current bytes must be the expected JE/JMP pair, and the patch is disabled permanently
// on any mismatch.
class ScreenPatch
{
public:
    ScreenPatch(const char* name, const char* pattern, int offset)
        : m_name(name), m_pattern(pattern), m_offset(offset) {}

    void set_wanted(bool wanted)
    {
        if (wanted == m_patched || m_disabled)
            return;

        if (!m_resolved)
        {
            const uintptr_t found = bmem::patternScan(m_pattern);
            if (found == 0)
            {
                scs_log(2, "[RouteDeck] Screen patch '%s': pattern not found in this game build; forcing this screen is disabled "
                           "(texture redirection and telemetry keep working)", m_name);
                m_disabled = true;
                return;
            }
            m_address = found + static_cast<uintptr_t>(m_offset);
            m_resolved = true;
        }

        MEMORY_BASIC_INFORMATION region{};
        if (!bmem::isAddressValid(m_address) || !bmem::isAddressValid(m_address + 1) ||
            VirtualQuery(reinterpret_cast<LPCVOID>(m_address), &region, sizeof(region)) == 0 ||
            region.State != MEM_COMMIT || (region.Protect & (PAGE_NOACCESS | PAGE_GUARD)) != 0)
        {
            scs_log(2, "[RouteDeck] Screen patch '%s': address 0x%llX is not committed code; patch disabled", m_name,
                    static_cast<unsigned long long>(m_address));
            m_disabled = true;
            return;
        }

        uint8_t* target = reinterpret_cast<uint8_t*>(m_address);
        const uint8_t byte0 = target[0];
        const uint8_t byte1 = target[1];
        const bool is_original = (byte0 == 0x0F && byte1 == 0x84); // JE rel32
        const bool is_forced = (byte0 == 0x90 && byte1 == 0xE9);   // NOP + JMP rel32
        if (!is_original && !is_forced)
        {
            scs_log(2, "[RouteDeck] Screen patch '%s': unexpected bytes %02X %02X at 0x%llX; patch disabled", m_name, byte0,
                    byte1, static_cast<unsigned long long>(m_address));
            m_disabled = true;
            return;
        }

        DWORD old_protect = 0;
        if (!VirtualProtect(target, 2, PAGE_EXECUTE_READWRITE, &old_protect))
        {
            scs_log(2, "[RouteDeck] Screen patch '%s': VirtualProtect failed (%lu); patch disabled", m_name, GetLastError());
            m_disabled = true;
            return;
        }

        const uint16_t new_bytes = wanted ? 0xE990 : 0x840F; // little endian: 90 E9 / 0F 84
        std::memcpy(target, &new_bytes, sizeof(new_bytes));
        FlushInstructionCache(GetCurrentProcess(), target, 2);

        DWORD ignored = 0;
        VirtualProtect(target, 2, old_protect, &ignored);

        m_patched = wanted;
        scs_log(0, "[RouteDeck] Screen patch '%s' %s at 0x%llX", m_name, wanted ? "applied" : "restored",
                static_cast<unsigned long long>(m_address));
    }

private:
    const char* m_name;
    const char* m_pattern;
    int m_offset;
    uintptr_t m_address{};
    bool m_resolved{};
    bool m_patched{};
    bool m_disabled{};
};

// Patterns verified against ETS2 1.62.4.2 (eurotrucks2.exe, on-disk scan):
//   gps, dashboard and the two Prism3D signatures below resolve; the upstream "custom" pattern
//   does NOT resolve in 1.62.4.2, so custom screens are never auto-registered.
ScreenPatch g_gps_patch("gps", "49 8B 96 ?? ?? ?? ?? 48 85 D2 0F 84 ?? ?? ?? ?? 4D 8B 86", 10);
ScreenPatch g_dashboard_patch("dashboard", "4C 8D 3D ?? ?? ?? ?? 48 85 D2 0F 84", 10);
ScreenPatch g_custom_patch("custom", "0F 84 ?? ?? ?? ?? 45 84 E4 4D 0F 45 FD", 0);

} // namespace

SCSAPI_VOID telemetry_tick(const scs_event_t event, const void* const event_info, scs_context_t context)
{
    (void)event;
    (void)event_info;
    (void)context;

    bool has_gps{};
    bool has_dashboard{};
    bool has_custom{};

    {
        std::lock_guard<std::mutex> lock(g_screens_mutex);
        for (const auto& screen : g_screens)
        {
            if (screen.type == screen_type_t::GPS)
                has_gps = true;
            else if (screen.type == screen_type_t::DASHBOARD)
                has_dashboard = true;
            else if (screen.type == screen_type_t::CUSTOM)
                has_custom = true;
        }
    }

    // RouteDeck's own screen-render branch patch: makes the game render the
    // configured in-cab screen (GPS / dashboard) even when its navigation UI
    // would otherwise draw the stock Route Advisor in the tablet. Without this
    // the game loads and even replaces gps.tobj, yet keeps showing the vanilla
    // map because the GPS material branch is never activated.
    g_gps_patch.set_wanted(has_gps);
    g_dashboard_patch.set_wanted(has_dashboard);
    g_custom_patch.set_wanted(has_custom);
}

#pragma comment(linker, "/export:scs_telemetry_init=scs_telemetry_init")
SCSAPI_RESULT scs_telemetry_init(const scs_u32_t version, const scs_telemetry_init_params_t* const params)
{
    if (params == nullptr || (version >> 16) != 1)
        return SCS_RESULT_unsupported;

    scs_logging::init(params, "RouteDeckBridge v" + std::string(g_version));
    scs_log(0, "Starting RouteDeckBridge v%s (based on PrismTextureStreamer by Baldywaldy09)", g_version);

    const scs_telemetry_init_params_v101_t* version_params = reinterpret_cast<const scs_telemetry_init_params_v101_t*>(params);
    version_params->register_for_event(SCS_TELEMETRY_EVENT_frame_start, telemetry_tick, nullptr);

    // Read RouteDeckBridge.ini (optional) before screens are created so sizes/fps/source apply.
    autoconfig::load();

    const MH_STATUS mh_init = MH_Initialize();
    if (mh_init != MH_OK && mh_init != MH_ERROR_ALREADY_INITIALIZED)
    {
        scs_log(2, "Failed to initialize MinHook!");
        return SCS_RESULT_generic_error;
    }

    scs_log(0, "Starting RouteDeck texture hooks (no Present/Prism hooks)...");
    if (!dx11::init())
        scs_log(2, "[RouteDeck] texture hook init failed");

    // Register the default GPS (and optionally dashboard) screen BEFORE truck textures are queued.
    autoconfig::register_screens();
    // Our own minimal .tobj routing: points the GPS queue entry at our placeholder.
    texture_route::init();
    autoconfig::attach_now();

    const autoconfig::Settings& settings = autoconfig::settings();
    if (settings.telemetry_enabled)
    {
        rd::telemetry::Options options;
        options.host = settings.telemetry_host;
        options.port = settings.telemetry_port;
        options.hz = settings.telemetry_hz;
        if (!rd::telemetry::start(version_params, options))
            scs_log(2, "[RouteDeck] Failed to start UDP telemetry sender; the display bridge keeps working without telemetry");
    }

    scs_log(0, "Plugin Started");
    return SCS_RESULT_ok;
}

#pragma comment(linker, "/export:scs_telemetry_shutdown=scs_telemetry_shutdown")
SCSAPI_VOID scs_telemetry_shutdown()
{
    // Stop the UDP thread first: after this nothing else touches the telemetry SDK.
    rd::telemetry::stop();
    texture_route::shutdown();
    // Stop our texture worker before screens/live textures are released.
    dx11::shutdown();

    {
        std::lock_guard<std::mutex> lock(g_screens_mutex);
        for (auto& screen : g_screens)
        {
            dx11::create_texture_2d::release_live_textures(screen);
        }
        g_screens.clear(); // Stops the sources
    }

    sources::WgcDispatcher::Instance().Stop();

    win32::shutdown();

    MH_DisableHook(MH_ALL_HOOKS);
    MH_RemoveHook(MH_ALL_HOOKS);
    MH_Uninitialize();

    scs_log(0, "Plugin Shutdown");
}
