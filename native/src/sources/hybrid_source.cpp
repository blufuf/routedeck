#include "hybrid_source.h"

#include "shared_memory_source.h"
#include "window.h"
#include "wgc_window.h"
#include "../scs_logging.h"

#include <Windows.h>

#include <algorithm>
#include <atomic>
#include <vector>

namespace sources {
namespace {

class HybridSource : public IContentSource
{
public:
    HybridSource(std::unique_ptr<SharedMemorySource> shared, std::unique_ptr<IContentSource> window)
        : m_shared(std::move(shared)), m_window(std::move(window))
    {
    }

    uint32_t GetWidth() const override { return m_width.load(); }
    uint32_t GetHeight() const override { return m_height.load(); }

    void SetFramerate(uint8_t framerate) override
    {
        if (m_window)
            m_window->SetFramerate(framerate);
    }

    bool CopyLatestFrame(std::vector<uint8_t>& dst) override
    {
        const uint64_t now = GetTickCount64();

        // 1. Shared memory is the primary source while its frames are fresh, or while the publisher
        //    flagged itself idle/minimized (last valid frame stays representative).
        bool shared_copied = false;
        if (m_shared)
        {
            shared_copied = m_shared->CopyLatestFrame(dst);
            if (shared_copied && m_shared->IsUsableAsPrimary())
            {
                m_width.store(m_shared->GetWidth());
                m_height.store(m_shared->GetHeight());
                m_lastDeliveryMs.store(now);
                m_sharedFrames.fetch_add(1);
                if (!m_loggedShared.exchange(true))
                    scs_logging::scs_log(0, "[RouteDeck] Shared-memory frame source active: %ux%u frames from Local\\RouteDeckFrames "
                                             "(shared memory is primary, window capture is fallback)",
                                         m_shared->GetWidth(), m_shared->GetHeight());
                return true;
            }
        }

        // 2. Fallback: the window capture (WGC keeps buffering its latest frame even when we did not
        //    consume it for a while, so this is current as soon as we need it).
        if (m_window && m_window->CopyLatestFrame(dst))
        {
            m_width.store(m_window->GetWidth());
            m_height.store(m_window->GetHeight());
            m_lastDeliveryMs.store(now);
            m_windowFrames.fetch_add(1);
            if (!m_loggedWindow.exchange(true))
                scs_logging::scs_log(0, "[RouteDeck] Window capture fallback active: shared-memory frames are unavailable or stale");
            return true;
        }

        // 3. Last resort: a stale shared-memory frame is still better than showing the game's red
        //    "GPS" placeholder when neither source has anything newer.
        if (shared_copied)
        {
            m_width.store(m_shared->GetWidth());
            m_height.store(m_shared->GetHeight());
            m_lastDeliveryMs.store(now);
            m_sharedFrames.fetch_add(1);
            if (!m_loggedStale.exchange(true))
                scs_logging::scs_log(0, "[RouteDeck] Shared-memory publisher is idle/minimized or stale; using its last frame");
            return true;
        }
        return false;
    }

    // Liveness for the autoconfig stall watchdog. A frame delivered through CopyLatestFrame counts, and
    // so does a frame captured by the WGC fallback on its own thread (even if nothing consumed it yet,
    // e.g. while the truck's screen texture is not loaded). Before anything was ever delivered the
    // source is not considered stalled - recreating it could not help.
    uint64_t LastFrameTimeMs() const override
    {
        uint64_t best = m_lastDeliveryMs.load();
        if (m_window)
            best = (std::max)(best, m_window->LastFrameTimeMs());
        return best == 0 ? GetTickCount64() : best;
    }

    uint64_t SharedFramesDelivered() const { return m_sharedFrames.load(); }
    uint64_t WindowFramesDelivered() const { return m_windowFrames.load(); }

private:
    std::unique_ptr<SharedMemorySource> m_shared;
    std::unique_ptr<IContentSource> m_window;

    std::atomic<uint32_t> m_width{};
    std::atomic<uint32_t> m_height{};
    std::atomic<uint64_t> m_lastDeliveryMs{};
    std::atomic<uint64_t> m_sharedFrames{};
    std::atomic<uint64_t> m_windowFrames{};
    std::atomic<bool> m_loggedShared{};
    std::atomic<bool> m_loggedWindow{};
    std::atomic<bool> m_loggedStale{};
};

} // namespace

std::unique_ptr<IContentSource> CreateHybridSource(HWND hwnd, const char* window_title, bool legacy_capture, uint8_t fps)
{
    std::unique_ptr<IContentSource> window;
    if (hwnd && IsWindow(hwnd))
    {
        if (legacy_capture)
            window = CreateWindowSource(hwnd, window_title, fps);
        else
            window = CreateWgcWindowSource(hwnd, window_title);
    }

    auto shared = std::make_unique<SharedMemorySource>();
    return std::make_unique<HybridSource>(std::move(shared), std::move(window));
}

} // namespace sources
