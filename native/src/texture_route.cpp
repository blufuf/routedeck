// RouteDeck: our own minimal texture routing.
//
// The game stores .tobj/.dds pairs packed inside HashFS archives, so the live
// GPS texture has the same descriptor as many unrelated game textures
// (256x256 BC1 with a full mip chain) and cannot be told apart at
// CreateTexture2D time. Before loading, the engine puts pending textures into a
// queue of mem_tobj_t objects. We rewrite only the queue entry for the GPS
// screen (and its /video/gps.tobj alias) to point at our own small placeholder
// .tobj/.dds pair in Documents\Euro Truck Simulator 2\RouteDeckBridge.
// CreateTexture2D then recognizes the placeholder (64x2048 BC3) and swaps it
// for the live shared texture. No Prism runtime, no Present/DXGI hooks, no
// other mods' functions are touched.

#include <windows.h>
#include <shlobj.h>
#include <MinHook/MinHook.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <atomic>
#include <mutex>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

#include "autoconfig.h"
#include "bmem.h"
#include "prism/prism.h"
#include "screens.h"
#include "scs_logging.h"

#pragma comment(lib, "shell32.lib")

using namespace scs_logging;

namespace {

constexpr const char* kOverrideTobj = "/home/RouteDeckBridge/gps.tobj";
constexpr const char* kOverrideDds = "/home/RouteDeckBridge/gps.dds";

typedef char(__fastcall* memserver_texture_queue_processor_t)(uint8_t* memserver);
memserver_texture_queue_processor_t original_processor{};
void* hook_address{};
std::atomic<uint64_t> g_processor_calls{0};
std::atomic<uint64_t> g_redirect_count{0};
std::atomic<bool> g_logging_ready{false};
std::mutex g_path_log_mutex;
std::unordered_set<std::string> g_path_logged;

// 40-byte .tobj header (Tobj version 4, 2D texture, DXT5, default sampling)
// followed by a u64 path length and the .dds path. The original game file is
// 64x2048 BC3; keeping the same format and 1 mip gives CreateTexture2D a
// descriptor that no vanilla ETS2 texture uses.
const unsigned char kTobjHeader[40] = {
    0x01, 0x0A, 0xB1, 0x70, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x00, 0x03, 0x03, 0x02, 0x00, 0x02, 0x02,
    0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x01, 0x00
};

// DDS header: 64x2048, DXT5 (BC3), one mip, 131072 bytes of block data.
const unsigned char kDdsHeader[128] = {
    0x44, 0x44, 0x53, 0x20, 0x7C, 0x00, 0x00, 0x00, 0x07, 0x10, 0x0A, 0x00, 0x00, 0x08, 0x00, 0x00,
    0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00,
    0x04, 0x00, 0x00, 0x00, 0x44, 0x58, 0x54, 0x35, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
};

bool write_file(const std::wstring& path, const void* data, size_t size)
{
    HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                           CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE)
        return false;
    DWORD written = 0;
    const BOOL ok = WriteFile(h, data, static_cast<DWORD>(size), &written, nullptr);
    CloseHandle(h);
    return ok && written == size;
}

bool write_override_to_dir(const std::wstring& dir)
{
    std::vector<unsigned char> tobj;
    tobj.insert(tobj.end(), std::begin(kTobjHeader), std::end(kTobjHeader));
    const uint64_t pathLen = strlen(kOverrideDds);
    for (int i = 0; i < 8; ++i)
        tobj.push_back(static_cast<unsigned char>((pathLen >> (i * 8)) & 0xFF));
    tobj.insert(tobj.end(), kOverrideDds, kOverrideDds + pathLen);
    if (!write_file(dir + L"\\gps.tobj", tobj.data(), tobj.size()))
        return false;

    // 64x2048 BC3 block data: 16*512 blocks * 16 bytes = 131072.
    std::vector<unsigned char> dds(kDdsHeader, kDdsHeader + sizeof(kDdsHeader));
    dds.resize(dds.size() + 131072, 0);
    return write_file(dir + L"\\gps.dds", dds.data(), dds.size());
}

// Early variant for DLL load time (before the game's material queue can run):
// uses USERPROFILE instead of shell APIs to avoid loading shell32 under the
// loader lock.
bool write_override_assets_early()
{
    wchar_t profile[MAX_PATH]{};
    const DWORD n = GetEnvironmentVariableW(L"USERPROFILE", profile, MAX_PATH);
    if (n == 0 || n >= MAX_PATH)
        return false;
    std::wstring dir = std::wstring(profile) + L"\\Documents\\Euro Truck Simulator 2\\RouteDeckBridge";
    CreateDirectoryW((std::wstring(profile) + L"\\Documents").c_str(), nullptr);
    CreateDirectoryW((std::wstring(profile) + L"\\Documents\\Euro Truck Simulator 2").c_str(), nullptr);
    CreateDirectoryW(dir.c_str(), nullptr);
    return write_override_to_dir(dir);
}

bool write_override_assets()
{
    wchar_t docs[MAX_PATH]{};
    if (FAILED(SHGetFolderPathW(nullptr, CSIDL_PERSONAL, nullptr, SHGFP_TYPE_CURRENT, docs))) {
        scs_log(2, "[texture_route] cannot resolve Documents folder");
        return false;
    }
    std::wstring dir = std::wstring(docs) + L"\\Euro Truck Simulator 2\\RouteDeckBridge";
    SHCreateDirectoryExW(nullptr, dir.c_str(), nullptr);

    if (!write_override_to_dir(dir)) {
        scs_log(2, "[texture_route] failed to write override gps.tobj/gps.dds");
        return false;
    }
    return true;
}

char hooked_processor(uint8_t* memserver)
{
    const uint64_t call = g_processor_calls.fetch_add(1) + 1;
    prism::list_node_t<prism::mem_tobj_t>* first_node =
        *reinterpret_cast<prism::list_node_t<prism::mem_tobj_t>**>(memserver + 0x170);
    void* fake_node = memserver + 0x180;
    static std::atomic<uint64_t> logged_calls{0};
    if (g_logging_ready.load() && logged_calls.fetch_add(1) < 5) {
        scs_log(0, "[texture_route] processor call #%llu memserver=%p first=%p fake=%p %s",
                (unsigned long long)call, memserver, first_node, fake_node,
                first_node == fake_node ? "empty" : "has items");
    }

    if (first_node != fake_node) {
        prism::list_node_t<prism::mem_tobj_t>* target = first_node;
        while (target != fake_node) {
            prism::mem_tobj_t* tobj = target->m_item;
            if (tobj && tobj->m_file_path.m_string) {
                // Copy before we rewrite the buffer in place: logging through a
                // dangling string_view after the rewrite cut the last character.
                const std::string queued(tobj->m_file_path.m_string);
                const bool interesting = queued.find("gps") != std::string::npos ||
                    queued.find("video") != std::string::npos ||
                    queued.find("tablet") != std::string::npos;
                if (autoconfig::settings().log_tobj_paths || interesting) {
                    std::lock_guard<std::mutex> lock(g_path_log_mutex);
                    if (g_path_logged.insert(std::string(queued)).second)
                    if (g_logging_ready.load())
                        scs_log(0, "[texture_route][tobj] %s", queued.c_str());
                }
                bool redirect = false;
                bool hasGpsScreen = false;
                {
                    std::lock_guard<std::mutex> lock(g_screens_mutex);
                    for (const screen_t& screen : g_screens) {
                        if (screen.type != screen_type_t::GPS)
                            continue;
                        hasGpsScreen = true;
                        const bool may_replace = screen.source.get() ||
                            (screen.replace_without_source && autoconfig::is_app_running());
                        if (!may_replace)
                            continue;
                        if (queued == screen.original_texture) {
                            redirect = true;
                            break;
                        }
                        for (const std::string& alias : screen.original_texture_aliases) {
                            if (queued == alias) {
                                redirect = true;
                                break;
                            }
                        }
                        if (redirect)
                            break;
                    }
                    // Early startup: the game may process the material queue
                    // before scs_telemetry_init registers our screens (the DLL
                    // is loaded ~1.3 s earlier). Redirect the known GPS paths
                    // already at that point, otherwise the vanilla red "GPS"
                    // texture is loaded and stays for the whole session.
                    if (!redirect && !hasGpsScreen && autoconfig::is_app_running() &&
                        (queued == "/vehicle/truck/share/gps.tobj" || queued == "/video/gps.tobj")) {
                        redirect = true;
                    }
                }
                if (redirect) {
                    tobj->m_file_path.allocate(strlen(kOverrideTobj) + 1);
                    memcpy(tobj->m_file_path.m_string, kOverrideTobj, strlen(kOverrideTobj));
                    tobj->m_file_path.m_string[strlen(kOverrideTobj)] = '\0';
                    tobj->m_file_path.m_size = static_cast<uint32_t>(strlen(kOverrideTobj));
                    {
                        std::lock_guard<std::mutex> lock(g_screens_mutex);
                        for (screen_t& screen : g_screens) {
                            if (screen.type == screen_type_t::GPS)
                                screen.pending_override_binds++;
                        }
                    }
                    g_redirect_count.fetch_add(1);
                    if (g_logging_ready.load())
                        scs_log(0, "[texture_route] redirected '%s' to '%s'", queued.c_str(), kOverrideTobj);
                }
            }
            target = target->m_next;
        }
    }
    return original_processor(memserver);
}

// Self-contained pattern scan for the early (DLL load time) install. bmem's
// scanner depends on a global std::string whose construction order is not
// guaranteed during static initialization, so do not use it here.
uintptr_t early_scan_queue_processor()
{
    const uintptr_t base = reinterpret_cast<uintptr_t>(GetModuleHandleA(nullptr));
    if (!base) return 0;
    const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
    const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
    const uintptr_t size = nt->OptionalHeader.SizeOfImage;
    const unsigned char pattern[] = { 0x48, 0x8D, 0x68, 0x00, 0x48, 0x81, 0xEC, 0, 0, 0, 0, 0x48, 0x8B, 0xF9, 0x4C };
    const bool wildcard[] = { false, false, false, true, false, false, false, true, true, true, true, false, false, false, false };
    const size_t plen = sizeof(pattern);
    for (uintptr_t p = base + 0x1000; p + plen < base + size; ++p) {
        const unsigned char* c = reinterpret_cast<const unsigned char*>(p);
        if (c[0] != pattern[0]) continue;
        bool ok = true;
        for (size_t i = 1; i < plen; ++i) {
            if (!wildcard[i] && c[i] != pattern[i]) { ok = false; break; }
        }
        if (ok) return p;
    }
    return 0;
}

bool early_install()
{
    write_override_assets_early();
    const uintptr_t found = early_scan_queue_processor();
    if (!found) return false;
    const uintptr_t address = found - 19;
    const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(GetModuleHandleA(nullptr));
    const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(reinterpret_cast<uintptr_t>(dos) + dos->e_lfanew);
    if (address < reinterpret_cast<uintptr_t>(dos) ||
        address >= reinterpret_cast<uintptr_t>(dos) + nt->OptionalHeader.SizeOfImage)
        return false;
    MH_STATUS status = MH_Initialize();
    if (status != MH_OK && status != MH_ERROR_ALREADY_INITIALIZED)
        return false;
    status = MH_CreateHook(reinterpret_cast<LPVOID>(address), &hooked_processor,
                           reinterpret_cast<void**>(&original_processor));
    if (status != MH_OK)
        return false;
    status = MH_EnableHook(reinterpret_cast<LPVOID>(address));
    if (status != MH_OK) {
        MH_RemoveHook(reinterpret_cast<LPVOID>(address));
        return false;
    }
    hook_address = reinterpret_cast<void*>(address);
    return true;
}

// Runs when the DLL is loaded by the game (~1.3 s before the SDK calls
// scs_telemetry_init), so the pending texture queue is already intercepted
// before the game can load /vehicle/truck/share/gps.tobj through it.
struct EarlyHookInstaller {
    EarlyHookInstaller() { early_install(); }
};
EarlyHookInstaller g_early_hook_installer;

} // namespace

namespace texture_route {

bool init()
{
    write_override_assets();
    g_logging_ready.store(true);

    if (hook_address) {
        scs_log(0, "[texture_route] texture queue hook was installed early at 0x%llX",
                (unsigned long long)reinterpret_cast<uintptr_t>(hook_address));
        return true;
    }

    // 1.60 / 1.62: 48 8D 68 ?? 48 81 EC ?? ?? ?? ?? 48 8B F9 4C
    const uint64_t found = bmem::patternScan("48 8D 68 ?? 48 81 EC ?? ?? ?? ?? 48 8B F9 4C");
    if (found == 0) {
        scs_log(2, "[texture_route] texture queue signature not found; GPS redirect disabled");
        return false;
    }
    const uintptr_t address = found - 19;
    if (!bmem::isAddressValid(address)) {
        scs_log(2, "[texture_route] texture queue address is outside the game module; hook skipped");
        return false;
    }
    MH_STATUS status = MH_CreateHook(reinterpret_cast<LPVOID>(address), &hooked_processor,
                                     reinterpret_cast<void**>(&original_processor));
    if (status != MH_OK) {
        scs_log(2, "[texture_route] MH_CreateHook(texture_queue) failed: %d", (int)status);
        return false;
    }
    status = MH_EnableHook(reinterpret_cast<LPVOID>(address));
    if (status != MH_OK) {
        MH_RemoveHook(reinterpret_cast<LPVOID>(address));
        scs_log(2, "[texture_route] MH_EnableHook(texture_queue) failed: %d", (int)status);
        return false;
    }
    hook_address = reinterpret_cast<void*>(address);
    scs_log(0, "[texture_route] texture queue hook installed at 0x%llX", (unsigned long long)address);
    return true;
}

void shutdown()
{
    scs_log(0, "[texture_route] shutdown: processor called %llu times, redirected %llu",
            (unsigned long long)g_processor_calls.load(), (unsigned long long)g_redirect_count.load());
    if (hook_address) {
        MH_DisableHook(hook_address);
        MH_RemoveHook(hook_address);
        hook_address = nullptr;
    }
}

} // namespace texture_route
