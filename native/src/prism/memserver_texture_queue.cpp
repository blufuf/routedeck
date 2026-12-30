#include "prism.h"

#include "../bmem.h"

#include "../scs_logging.h"
using namespace scs_logging;

#include "../screens.h"
#include "../autoconfig.h"

#include <string>
#include <string_view>
#include <cstring>
#include <mutex>
#include <unordered_set>

typedef char(__fastcall* memserver_texture_queue_processor_t)(uint8_t* memserver);
static memserver_texture_queue_processor_t original_memserver_texture_queue_processor{};

namespace {
// Diagnostic (see autoconfig.h): with "tobjlog=1" in RouteDeckBridge.ini, log every unique .tobj path
// the game asks Prism3D to load. This is how the in-cab placeholder material was looked for; it is off
// by default and the production DLL writes nothing unless the ini switch is enabled.
std::mutex g_tobj_log_mutex;
std::unordered_set<std::string> g_tobj_logged_paths;

void log_tobj_path(const char* path)
{
    if (!path || !*path || !autoconfig::settings().log_tobj_paths)
        return;
    const std::string value(path);
    std::lock_guard<std::mutex> lock(g_tobj_log_mutex);
    if (!g_tobj_logged_paths.insert(value).second)
        return;
    scs_log(0, "[RouteDeck][tobj] %s", value.c_str());
}
} // namespace

char memserver_texture_queue_processor(uint8_t* memserver)
{
    prism::list_node_t<prism::mem_tobj_t>* first_node = *(prism::list_node_t<prism::mem_tobj_t>**)(memserver + 0x170);
    void* fake_node = (void*)(memserver + 0x180);

    if (first_node != fake_node)
    {
        prism::list_node_t<prism::mem_tobj_t>* target = first_node;
        while (target != fake_node)
        {
            prism::mem_tobj_t* tobj = target->m_item;
            if (!tobj || !tobj->m_file_path.m_string)
            {
                target = target->m_next;
                continue;
            }
            log_tobj_path(tobj->m_file_path.m_string);

            std::lock_guard<std::mutex> lock(g_screens_mutex);
            for (auto& screen : g_screens) {
                // Redirect when a capture source exists, or for auto screens while RouteDeck.exe is
                // running (so the live texture is bound at load time even before the window exists).
                const bool may_replace = screen.source.get() || (screen.replace_without_source && autoconfig::is_app_running());
                if (!may_replace) continue;

                // The screen's own .tobj plus aliases (e.g. /video/gps.tobj, the in-cab tablet's
                // standby/placeholder material) all resolve to the same live texture.
                const std::string_view queued_path(tobj->m_file_path.m_string);
                bool matches = (screen.original_texture == queued_path);
                if (!matches) {
                    for (const std::string& alias : screen.original_texture_aliases) {
                        if (alias == queued_path) {
                            matches = true;
                            break;
                        }
                    }
                }

                if (matches)
                {
                    tobj->m_file_path.allocate(screen.override_texture.size() + 1);
                    memcpy(tobj->m_file_path.m_string, screen.override_texture.data(), screen.override_texture.size());
                    tobj->m_file_path.m_string[screen.override_texture.size()] = '\0';

                    tobj->m_file_path.m_size = screen.override_texture.size();
                    screen.pending_override_binds++;

                    scs_log(0, "[prism::memserver_texture_queue] Replaced '%s' with '%s' (screen '%s')", std::string(queued_path).c_str(),
                            screen.override_texture.c_str(), screen.original_texture.c_str());
                }
            }

            target = target->m_next;
        }
    }

    return original_memserver_texture_queue_processor(memserver);
}


namespace prism::memserver_texture_queue {
	bool init() {
        // 1.60 / 1.62: 48 8D 68 ?? 48 81 EC ?? ?? ?? ?? 48 8B F9 4C
        const uint64_t found = bmem::patternScan("48 8D 68 ?? 48 81 EC ?? ?? ?? ?? 48 8B F9 4C");
        if (found == 0) {
            // RouteDeck: never hand MinHook an address derived from a failed scan (0 - 19).
            scs_log(2, "[RouteDeck] Prism3D texture queue signature not found in this game build; GPS texture redirection disabled");
            return false;
        }

        const uint64_t memserver_texture_queue_processor_address = found - 19;
        if (!bmem::isAddressValid(memserver_texture_queue_processor_address)) {
            scs_log(2, "[RouteDeck] Prism3D texture queue address is outside the game module; hook skipped");
            return false;
        }

        MH_STATUS status = MH_CreateHook(
            (LPVOID)memserver_texture_queue_processor_address,
            &memserver_texture_queue_processor,
            reinterpret_cast<void**>(&original_memserver_texture_queue_processor)
        );
        if (status != MH_OK) {
            scs_log(2, "[RouteDeck] MH_CreateHook(memserver_texture_queue) failed: %d", (int)status);
            return false;
        }

        status = MH_EnableHook((LPVOID)memserver_texture_queue_processor_address);
        if (status != MH_OK) {
            scs_log(2, "[RouteDeck] MH_EnableHook(memserver_texture_queue) failed: %d", (int)status);
            return false;
        }

        return true;
	}
}
