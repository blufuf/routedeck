#include "autoconfig.h"

#include "screens.h"
#include "scs_logging.h"
#include "sources/window.h"
#include "sources/wgc_window.h"
#include "sources/hybrid_source.h"
#include "sources/shared_memory_source.h"
#include "dx11/present.h"

#include <Windows.h>
#include <dwmapi.h>
#include <tlhelp32.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <cwctype>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <vector>

#pragma comment(lib, "dwmapi.lib")

namespace autoconfig {
namespace {

Settings g_settings;
std::atomic<bool> g_loaded{false};

std::chrono::steady_clock::time_point g_next_scan{};
std::chrono::steady_clock::time_point g_next_reconnect{};
std::chrono::seconds g_backoff{2};

std::atomic<uint64_t> g_process_cache_tick{0};
std::atomic<bool> g_process_cache_value{false};

// ---------------------------------------------------------------------------
// ini parsing

std::wstring module_directory()
{
    HMODULE module = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                            reinterpret_cast<LPCWSTR>(&module_directory), &module))
        return L".";

    wchar_t path[MAX_PATH]{};
    const DWORD length = GetModuleFileNameW(module, path, MAX_PATH);
    if (length == 0 || length >= MAX_PATH)
        return L".";
    std::wstring result(path, length);
    const size_t slash = result.find_last_of(L"\\/");
    if (slash == std::wstring::npos)
        return L".";
    return result.substr(0, slash);
}

std::string trim(const std::string& text)
{
    size_t begin = 0, end = text.size();
    while (begin < end && (text[begin] == ' ' || text[begin] == '\t' || text[begin] == '\r' || text[begin] == '\n'))
        ++begin;
    while (end > begin && (text[end - 1] == ' ' || text[end - 1] == '\t' || text[end - 1] == '\r' || text[end - 1] == '\n'))
        --end;
    return text.substr(begin, end - begin);
}

std::string lowercase(std::string text)
{
    for (char& c : text)
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return text;
}

std::vector<std::string> parse_path_list(const std::string& value)
{
    std::vector<std::string> result;
    if (lowercase(trim(value)) == "none")
        return result;
    size_t start = 0;
    while (start <= value.size())
    {
        const size_t comma = value.find(',', start);
        const std::string item = trim(value.substr(start, comma == std::string::npos ? std::string::npos : comma - start));
        if (!item.empty())
            result.push_back(item);
        if (comma == std::string::npos)
            break;
        start = comma + 1;
    }
    return result;
}

bool parse_bool(const std::string& value, bool fallback)
{
    const std::string v = lowercase(trim(value));
    if (v == "1" || v == "true" || v == "yes" || v == "on")
        return true;
    if (v == "0" || v == "false" || v == "no" || v == "off")
        return false;
    return fallback;
}

long parse_long(const std::string& value, long fallback)
{
    try
    {
        size_t used = 0;
        const long parsed = std::stol(trim(value), &used, 10);
        if (used == 0)
            return fallback;
        return parsed;
    }
    catch (...)
    {
        return fallback;
    }
}

std::wstring widen(const std::string& text)
{
    if (text.empty())
        return {};
    const int needed = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    if (needed <= 0)
        return {};
    std::wstring result(static_cast<size_t>(needed - 1), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, result.data(), needed);
    return result;
}

// ---------------------------------------------------------------------------
// window + process lookup

bool process_exists(const std::wstring& exe_name)
{
    if (exe_name.empty())
        return false;
    const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE)
        return false;

    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    bool found = false;
    if (Process32FirstW(snapshot, &entry))
    {
        do
        {
            if (_wcsicmp(entry.szExeFile, exe_name.c_str()) == 0)
            {
                found = true;
                break;
            }
        } while (Process32NextW(snapshot, &entry));
    }
    CloseHandle(snapshot);
    return found;
}

bool contains_case_insensitive(const std::wstring& haystack, const std::wstring& needle)
{
    if (needle.empty())
        return true;
    std::wstring h = haystack, n = needle;
    for (wchar_t& c : h) c = static_cast<wchar_t>(std::towlower(c));
    for (wchar_t& c : n) c = static_cast<wchar_t>(std::towlower(c));
    return h.find(n) != std::wstring::npos;
}

std::wstring window_process_exe(HWND hwnd)
{
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (!pid)
        return {};
    const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process)
        return {};
    wchar_t path[1024]{};
    DWORD length = static_cast<DWORD>(std::size(path));
    std::wstring exe;
    if (QueryFullProcessImageNameW(process, 0, path, &length))
    {
        exe.assign(path, length);
        const size_t slash = exe.find_last_of(L"\\/");
        if (slash != std::wstring::npos)
            exe = exe.substr(slash + 1);
    }
    CloseHandle(process);
    return exe;
}

struct FindWindowContext
{
    std::wstring exe;
    std::wstring title;
    bool includeCabin{true};
    HWND best{};
    int best_score{-1};
    long long best_area{-1};
};

BOOL CALLBACK enum_windows_proc(HWND hwnd, LPARAM lparam)
{
    auto* context = reinterpret_cast<FindWindowContext*>(lparam);

    if (!IsWindowVisible(hwnd))
        return TRUE;

    BOOL cloaked = FALSE;
    if (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked)
        return TRUE;

    RECT client{};
    if (!GetClientRect(hwnd, &client))
        return TRUE;
    const long long area = static_cast<long long>(client.right - client.left) * (client.bottom - client.top);
    if (area <= 0)
        return TRUE;

    wchar_t title_buffer[512]{};
    GetWindowTextW(hwnd, title_buffer, static_cast<int>(std::size(title_buffer)));

    const bool exe_match = !context->exe.empty() && _wcsicmp(window_process_exe(hwnd).c_str(), context->exe.c_str()) == 0;
    const bool title_match = !context->title.empty() && contains_case_insensitive(title_buffer, context->title);
    // RouteDeck's cabin mirror is a hidden-from-taskbar tool window placed
    // behind the main window. Prefer it when no explicit title filter is set,
    // so the in-game display gets the large-HUD cabin layout.
    const bool cabin_mirror = context->includeCabin && context->title.empty() && exe_match &&
                              contains_case_insensitive(title_buffer, L"RouteDeck Cabin");
    if (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW)
    {
        if (!cabin_mirror && !(title_match && !context->title.empty()))
            return TRUE;
    }

    int score = -1;
    if (!context->title.empty())
    {
        if (!title_match)
            return TRUE;
        score = 1;
        if (exe_match)
            score = 3;
        else if (!context->exe.empty())
            score = 1; // title-only fallback (e.g. the host process was renamed)
    }
    else
    {
        if (!exe_match)
            return TRUE;
        score = cabin_mirror ? 5 : 2;
    }

    if (score > context->best_score || (score == context->best_score && area > context->best_area))
    {
        context->best = hwnd;
        context->best_score = score;
        context->best_area = area;
    }
    return TRUE;
}

HWND find_window(bool includeCabin = true)
{
    FindWindowContext context;
    context.exe = widen(g_settings.window_exe);
    context.title = widen(g_settings.window_title);
    context.includeCabin = includeCabin;
    if (context.exe.empty() && context.title.empty())
        return nullptr;
    EnumWindows(&enum_windows_proc, reinterpret_cast<LPARAM>(&context));
    return context.best;
}

std::string window_title_utf8(HWND hwnd)
{
    wchar_t buffer[256]{};
    GetWindowTextW(hwnd, buffer, static_cast<int>(std::size(buffer)));
    char utf8[768]{};
    const int written = WideCharToMultiByte(CP_UTF8, 0, buffer, -1, utf8, sizeof(utf8), nullptr, nullptr);
    if (written <= 0 || utf8[0] == '\0')
        return "RouteDeck";
    return std::string(utf8);
}

} // namespace

const Settings& settings()
{
    return g_settings;
}

void load()
{
    if (g_loaded.exchange(true))
        return;

    Settings parsed; // start from defaults, never half-apply an old file
    const std::wstring path = module_directory() + L"\\RouteDeckBridge.ini";
    std::ifstream file(path);
    bool found = false;

    if (file)
    {
        found = true;
        std::string line;
        bool first_line = true;
        while (std::getline(file, line))
        {
            if (first_line)
            {
                first_line = false;
                if (line.size() >= 3 && static_cast<unsigned char>(line[0]) == 0xEF &&
                    static_cast<unsigned char>(line[1]) == 0xBB && static_cast<unsigned char>(line[2]) == 0xBF)
                    line.erase(0, 3);
            }
            const std::string stripped = trim(line);
            if (stripped.empty() || stripped[0] == '#' || stripped[0] == ';' || stripped[0] == '[')
                continue;
            const size_t equals = stripped.find('=');
            if (equals == std::string::npos)
                continue;

            const std::string key = lowercase(trim(stripped.substr(0, equals)));
            const std::string value = trim(stripped.substr(equals + 1));
            if (key.empty() || value.empty())
                continue;

            if (key == "window")
            {
                std::string name = value;
                const size_t slash = name.find_last_of("\\/");
                if (slash != std::string::npos)
                    name = name.substr(slash + 1);
                parsed.window_exe = name;
            }
            else if (key == "title") parsed.window_title = value;
            else if (key == "auto") parsed.auto_attach = parse_bool(value, parsed.auto_attach);
            else if (key == "screen")
            {
                const std::string screens = lowercase(value);
                parsed.screen_gps = screens.find("gps") != std::string::npos;
                parsed.screen_dashboard = screens.find("dashboard") != std::string::npos;
            }
            else if (key == "gps_aliases") parsed.gps_aliases = value;
            else if (key == "width") parsed.width = static_cast<uint32_t>(std::clamp<long>(parse_long(value, parsed.width), 160, 3840));
            else if (key == "height") parsed.height = static_cast<uint32_t>(std::clamp<long>(parse_long(value, parsed.height), 90, 2160));
            else if (key == "fps") parsed.fps = static_cast<uint8_t>(std::clamp<long>(parse_long(value, parsed.fps), 1, 60));
            else if (key == "flip") parsed.flip_vertical = parse_bool(value, parsed.flip_vertical);
            else if (key == "legacy") parsed.legacy_capture = parse_bool(value, parsed.legacy_capture);
            else if (key == "shm") parsed.use_shared_memory = parse_bool(value, parsed.use_shared_memory);
            else if (key == "telemetry") parsed.telemetry_enabled = parse_bool(value, parsed.telemetry_enabled);
            else if (key == "host") parsed.telemetry_host = value;
            else if (key == "port") parsed.telemetry_port = static_cast<uint16_t>(std::clamp<long>(parse_long(value, parsed.telemetry_port), 1, 65535));
            else if (key == "hz") parsed.telemetry_hz = static_cast<int>(std::clamp<long>(parse_long(value, parsed.telemetry_hz), 1, 60));
            else if (key == "reconnect") parsed.reconnect_seconds = static_cast<int>(std::clamp<long>(parse_long(value, parsed.reconnect_seconds), 0, 120));
            else if (key == "tobjlog") parsed.log_tobj_paths = parse_bool(value, parsed.log_tobj_paths);
        }
    }

    g_settings = parsed;

    if (found)
        scs_logging::scs_log(0, "[RouteDeck] RouteDeckBridge.ini loaded: window=%s title='%s' screen=%s%s %ux%u@%u legacy=%d telemetry=%s:%u@%dHz",
                             g_settings.window_exe.c_str(), g_settings.window_title.c_str(),
                             g_settings.screen_gps ? "gps" : "", g_settings.screen_dashboard ? "+dashboard" : "",
                             g_settings.width, g_settings.height, static_cast<unsigned>(g_settings.fps),
                             g_settings.legacy_capture ? 1 : 0, g_settings.telemetry_host.c_str(),
                             static_cast<unsigned>(g_settings.telemetry_port), g_settings.telemetry_hz);
    else
        scs_logging::scs_log(0, "[RouteDeck] RouteDeckBridge.ini not found next to the DLL; using defaults (window=RouteDeck.exe, gps, 1280x720@15, telemetry=127.0.0.1:48156)");
}

void register_screens()
{
    load();
    if (!g_settings.auto_attach)
        return;

    auto add_screen = [](screen_type_t type, const char* original_texture, const char* override_texture,
                         uint32_t override_width, uint32_t override_height, std::vector<std::string> aliases) {
        std::lock_guard<std::mutex> lock(g_screens_mutex);
        for (const screen_t& existing : g_screens)
        {
            if (existing.type == type)
                return; // already configured (for example by the user via the Ctrl+F8 menu)
        }

        screen_t screen;
        screen.type = type;
        screen.original_texture = original_texture;
        screen.override_texture = override_texture;
        screen.override_texture_size_w = override_width;
        screen.override_texture_size_h = override_height;
        screen.targetLiveTextureWidth = g_settings.width;
        screen.targetLiveTextureHeight = g_settings.height;
        screen.framerate = g_settings.fps;
        screen.legacyCapture = g_settings.legacy_capture;
        screen.flipVertical = g_settings.flip_vertical;
        screen.auto_managed = true;
        screen.replace_without_source = true;
        screen.original_texture_aliases = std::move(aliases);
        std::string alias_log;
        for (const std::string& alias : screen.original_texture_aliases)
            alias_log += (alias_log.empty() ? "" : ", ") + alias;
        g_screens.push_back(std::move(screen));
        scs_logging::scs_log(0, "[RouteDeck] Auto screen registered: %s -> %s (%ux%u @ %u fps, %s)%s%s", original_texture,
                             override_texture, g_settings.width, g_settings.height, static_cast<unsigned>(g_settings.fps),
                             g_settings.legacy_capture ? "GDI PrintWindow" : "WGC",
                             alias_log.empty() ? "" : "; aliases: ", alias_log.c_str());
    };

    if (g_settings.screen_gps)
        add_screen(screen_type_t::GPS, "/vehicle/truck/share/gps.tobj", "/home/RouteDeckBridge/gps.tobj", 64, 2048,
                   parse_path_list(g_settings.gps_aliases));
    if (g_settings.screen_dashboard)
        add_screen(screen_type_t::DASHBOARD, "/vehicle/truck/share/dashboard.tobj", "/home/PrismTextureStreamer/dashboard.tobj", 2048, 64, {});

    // Custom screens are intentionally not auto-registered: their game texture path has to be chosen
    // by the user and the upstream "custom" patch pattern does not exist in ETS2 1.62.4.2.
}

bool is_app_running()
{
    load();
    const uint64_t now = GetTickCount64();
    const uint64_t last = g_process_cache_tick.load(std::memory_order_relaxed);
    if (last != 0 && now - last < 1000)
        return g_process_cache_value.load(std::memory_order_relaxed);

    g_process_cache_tick.store(now, std::memory_order_relaxed);
    const bool running = process_exists(widen(g_settings.window_exe));
    g_process_cache_value.store(running, std::memory_order_relaxed);
    return running;
}

void attach_now()
{
    load();
    if (!g_settings.auto_attach)
        return;

    HWND hwnd = find_window();
    std::string display_name;
    bool shared_only = false;
    if (hwnd)
    {
        display_name = window_title_utf8(hwnd);
    }
    else if (g_settings.use_shared_memory && sources::IsSharedMemoryPrimaryAvailable())
    {
        // No RouteDeck window (minimized/hidden handle not found, renamed process, dev build under
        // dotnet.exe, ...) but the app is publishing frames into shared memory: attach without a window.
        display_name = "RouteDeck (shared memory)";
        shared_only = true;
    }
    else
    {
        return;
    }

    std::lock_guard<std::mutex> lock(g_screens_mutex);
    for (screen_t& screen : g_screens)
    {
        if (!screen.auto_managed || screen.source)
            continue;

        auto create_source_for = [&](HWND target) -> std::unique_ptr<IContentSource> {
            std::unique_ptr<IContentSource> created;
            // The WGC source creates its own D3D11 device/textures; the flag keeps our CreateTexture2D
            // hook out of those calls (they happen on the WGC thread while we wait here).
            g_screen_source_creation_in_progress = true;
            if (g_settings.use_shared_memory)
                created = sources::CreateHybridSource(target, display_name.c_str(), g_settings.legacy_capture, g_settings.fps);
            else if (g_settings.legacy_capture)
                created = sources::CreateWindowSource(target, display_name.c_str(), g_settings.fps);
            else
                created = sources::CreateWgcWindowSource(target, display_name.c_str());
            g_screen_source_creation_in_progress = false;
            return created;
        };
        std::unique_ptr<IContentSource> source = create_source_for(hwnd);

        // If the dedicated cabin-mirror window cannot be captured (for example an
        // older/broken WebView2), fall back to the main RouteDeck window so the
        // screen keeps working with the normal desktop layout.
        wchar_t chosenTitle[256]{};
        GetWindowTextW(hwnd, chosenTitle, static_cast<int>(std::size(chosenTitle)));
        if (!source && wcsstr(chosenTitle, L"RouteDeck Cabin") != nullptr)
        {
            HWND fallback = find_window(false);
            if (fallback && fallback != hwnd)
            {
                const std::string fallbackName = window_title_utf8(fallback);
                scs_logging::scs_log(0, "[RouteDeck] Cabin mirror could not be captured; falling back to main window '%s'",
                                     fallbackName.c_str());
                hwnd = fallback;
                display_name = fallbackName;
                shared_only = false;
                source = create_source_for(hwnd);
            }
        }

        if (source)
        {
            screen.source = std::move(source);
            screen.source_application_hwnd = hwnd;
            screen.source_application_name = g_settings.window_exe;
            screen.source_application_display_name = display_name;
            screen.legacyCapture = g_settings.legacy_capture;
            g_backoff = std::chrono::seconds(2);
            scs_logging::scs_log(0, "[RouteDeck] Stream source attached automatically: %s -> %s (%s)", g_settings.window_exe.c_str(),
                                 display_name.c_str(),
                                 shared_only ? "shared memory only, no window found"
                                             : (g_settings.use_shared_memory ? "shared-memory primary, window capture fallback"
                                                                             : (g_settings.legacy_capture ? "GDI PrintWindow" : "WGC")));
        }
        else
        {
            scs_logging::scs_log(2, "[RouteDeck] Could not attach capture source to window '%s'", display_name.c_str());
        }
    }
}

void tick()
{
    load();
    if (!g_settings.auto_attach)
        return;

    const auto now = std::chrono::steady_clock::now();
    if (now < g_next_scan)
        return;
    g_next_scan = now + std::chrono::milliseconds(1500);

    bool need_attach = false;
    bool frames_flowing = false;
    const uint64_t now_ms = GetTickCount64();
    const uint64_t stall_ms = static_cast<uint64_t>(g_settings.reconnect_seconds > 0 ? g_settings.reconnect_seconds : 0) * 1000ULL;

    {
        std::lock_guard<std::mutex> lock(g_screens_mutex);
        for (screen_t& screen : g_screens)
        {
            if (!screen.auto_managed)
                continue;

            if (!screen.source)
            {
                need_attach = true;
                continue;
            }

            const HWND hwnd = static_cast<HWND>(screen.source_application_hwnd);
            if (!hwnd)
            {
                // Shared-memory-only source (no RouteDeck window existed when it was attached). When a
                // window shows up later, re-attach so that the WGC fallback becomes available too.
                if (find_window() != nullptr)
                {
                    screen.source.reset();
                    need_attach = true;
                }
                continue;
            }
            if (!IsWindow(hwnd))
            {
                // RouteDeck closed or restarted: drop the dead source, attach to the new window later.
                screen.source.reset();
                screen.source_application_hwnd = nullptr;
                screen.source_application_name.clear();
                screen.source_application_display_name.clear();
                need_attach = true;
                continue;
            }

            // Nothing consumes frames until the truck's screen texture is bound (live texture list
            // non-empty). Recreating the source because a static window/absent publisher produces no
            // fresh frames would only churn WGC sessions for no benefit.
            if (screen.liveTextures.empty())
                continue;

            const uint64_t last_frame = screen.source->LastFrameTimeMs();
            if (stall_ms > 0 && now_ms >= last_frame && now_ms - last_frame >= stall_ms)
            {
                if (IsIconic(hwnd))
                    continue; // minimized windows produce no WGC frames; not an error

                if (now >= g_next_reconnect)
                {
                    scs_logging::scs_log(0, "[RouteDeck] Capture stalled for %llu ms; recreating source for %s",
                                         static_cast<unsigned long long>(now_ms - last_frame), g_settings.window_exe.c_str());
                    screen.source.reset();
                    need_attach = true;
                    g_next_reconnect = now + g_backoff;
                    g_backoff = (g_backoff * 2 < std::chrono::seconds(30)) ? g_backoff * 2 : std::chrono::seconds(30);
                }
            }
            else if (now_ms - last_frame < 2000)
            {
                frames_flowing = true;
            }
        }
    }

    if (frames_flowing)
        g_backoff = std::chrono::seconds(2);

    if (need_attach)
        attach_now();
}

} // namespace autoconfig
