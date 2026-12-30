#include "shared_memory_source.h"

#include <Windows.h>

#include <atomic>
#include <cstring>

namespace sources {
namespace {

#pragma pack(push, 1)
struct FrameHeader
{
    uint32_t magic;
    uint32_t version;
    uint32_t width;
    uint32_t height;
    uint32_t format;
    uint32_t stride;
    uint32_t slotCount;
    uint32_t headerSize;
    uint64_t slotSize;
    uint64_t latestFrame;
    uint64_t timestampMs;
    uint32_t flags;
    uint32_t publisherPid;
};
#pragma pack(pop)
static_assert(sizeof(FrameHeader) == 64, "RouteDeck shared-memory header must be exactly 64 bytes");

// The header fields are written by the publisher as plain words; latestFrame is the release store
// that publishes a frame. Reading it with acquire semantics makes the header fields and the slot
// contents visible to us on all supported CPUs.
template <typename T>
T load_acquire(const T* address)
{
    return reinterpret_cast<const std::atomic<T>*>(address)->load(std::memory_order_acquire);
}

constexpr uint32_t kMaxDimension = 8192;
constexpr uint64_t kMaxSlotBytes = 512ull * 1024 * 1024;
constexpr uint64_t kReopenIntervalMs = 500;

bool valid_dimensions(uint32_t width, uint32_t height)
{
    return width >= 1 && height >= 1 && width <= kMaxDimension && height <= kMaxDimension;
}

} // namespace

SharedMemorySource::SharedMemorySource(uint32_t maxAgeMs, const wchar_t* mappingName)
    : m_maxAgeMs(maxAgeMs), m_mappingName(mappingName ? mappingName : kDefaultMappingName)
{
}

SharedMemorySource::~SharedMemorySource()
{
    Unmap();
}

void SharedMemorySource::Unmap()
{
    if (m_view)
    {
        UnmapViewOfFile(m_view);
        m_view = nullptr;
    }
    if (m_mapping)
    {
        CloseHandle(m_mapping);
        m_mapping = nullptr;
    }
    m_viewSize = 0;
    m_haveFrame = false;
}

bool SharedMemorySource::EnsureMapped()
{
    const uint64_t now = GetTickCount64();

    if (m_view)
    {
        // A publisher that restarts creates a new mapping object under the same name, while our open
        // handle keeps the old (frozen) one alive. When frames stop being updated and the publisher
        // did NOT flag itself idle, drop the old view so the next attempt opens the new mapping.
        // A publisher flagged idle (bit0, e.g. minimized) keeps its last valid frame usable, so the
        // mapping is kept in that case.
        const bool idle = (m_lastFlags & 1u) != 0;
        const bool stale = m_publisherTimestampMs != 0 && now > m_publisherTimestampMs &&
                           now - m_publisherTimestampMs > static_cast<uint64_t>(m_maxAgeMs);
        if (stale && !idle)
        {
            Unmap();
            // The publisher may have restarted and created a new mapping under the same name: allow
            // one immediate reopen attempt. (The throttle below only limits failed opens.)
            m_lastOpenAttemptMs = 0;
        }
        else
        {
            return true;
        }
    }

    // Throttle failed/invalid open attempts so that a missing publisher costs nothing per frame.
    if (m_lastOpenAttemptMs != 0 && now >= m_lastOpenAttemptMs && now - m_lastOpenAttemptMs < kReopenIntervalMs)
        return false;
    m_lastOpenAttemptMs = now;

    HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, m_mappingName.c_str());
    if (!mapping)
        return false;

    void* view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    if (!view)
    {
        CloseHandle(mapping);
        return false;
    }

    MEMORY_BASIC_INFORMATION region{};
    if (VirtualQuery(view, &region, sizeof(region)) == 0 || region.RegionSize < kHeaderSize)
    {
        UnmapViewOfFile(view);
        CloseHandle(mapping);
        return false;
    }

    const auto* header = static_cast<const uint8_t*>(view);
    if (load_acquire(reinterpret_cast<const uint64_t*>(header + 40)) == 0)
    {
        // Magic/version may still be written by the publisher; without a published frame there is
        // nothing to use anyway. Keep the mapping only if the static header already looks sane,
        // otherwise retry later.
        const auto* h = reinterpret_cast<const FrameHeader*>(header);
        if (h->magic != kMagic || h->version != kVersion)
        {
            UnmapViewOfFile(view);
            CloseHandle(mapping);
            return false;
        }
    }

    m_mapping = mapping;
    m_view = static_cast<const uint8_t*>(view);
    m_viewSize = region.RegionSize;
    return true;
}

bool SharedMemorySource::CopyLatestFrame(std::vector<uint8_t>& dst)
{
    if (!EnsureMapped())
        return false;

    const auto* header = reinterpret_cast<const FrameHeader*>(m_view);

    for (int attempt = 0; attempt < 4; ++attempt)
    {
        // latestFrame is the release-published word: a value > 0 guarantees the static header fields
        // below were written before the frame.
        const uint64_t latest = load_acquire(&header->latestFrame);
        if (latest == 0)
        {
            m_haveFrame = false;
            return false;
        }

        const uint32_t magic = header->magic;
        const uint32_t version = header->version;
        const uint32_t width = header->width;
        const uint32_t height = header->height;
        const uint32_t format = header->format;
        const uint32_t stride = header->stride;
        const uint32_t slotCount = header->slotCount;
        const uint32_t headerSize = header->headerSize;
        const uint64_t slotSize = header->slotSize;

        const bool valid = magic == kMagic && version == kVersion && format == kFormatBgra8 &&
                           valid_dimensions(width, height) && slotCount == kSlots && headerSize == kHeaderSize &&
                           stride >= width * 4 && stride <= width * 4 * 2 && slotSize >= static_cast<uint64_t>(stride) * height &&
                           slotSize <= kMaxSlotBytes;
        if (!valid)
        {
            // Not our layout (or a torn/foreign mapping): drop it and try again later.
            Unmap();
            return false;
        }

        const uint64_t slot = latest % slotCount;
        const uint64_t offset = static_cast<uint64_t>(headerSize) + slot * slotSize;
        const uint64_t needed = static_cast<uint64_t>(stride) * height;
        if (offset > m_viewSize || needed > m_viewSize - offset)
        {
            Unmap();
            return false;
        }

        const uint8_t* pixels = m_view + offset;
        const size_t rowBytes = static_cast<size_t>(width) * 4;
        dst.resize(rowBytes * height);

        for (uint32_t y = 0; y < height; ++y)
        {
            const uint8_t* srcRow = pixels + static_cast<size_t>(y) * stride;
            uint8_t* dstRow = dst.data() + static_cast<size_t>(y) * rowBytes;
            // The publisher's frames are BGRA; the live texture expects RGBA (same conversion the WGC
            // source does). Alpha is passed through.
            for (uint32_t x = 0; x < width; ++x)
            {
                dstRow[x * 4 + 0] = srcRow[x * 4 + 2];
                dstRow[x * 4 + 1] = srcRow[x * 4 + 1];
                dstRow[x * 4 + 2] = srcRow[x * 4 + 0];
                dstRow[x * 4 + 3] = srcRow[x * 4 + 3];
            }
        }

        // If the publisher advanced the frame while we were copying, our slot may have been (or be
        // about to be) reused for the next+2 frame; retry with the newer frame number.
        const uint64_t after = load_acquire(&header->latestFrame);
        if (after != latest)
            continue;

        m_width = width;
        m_height = height;
        m_haveFrame = true;
        m_publisherTimestampMs = load_acquire(&header->timestampMs);
        m_lastFlags = load_acquire(&header->flags);
        m_publisherPid = header->publisherPid;
        return true;
    }

    // The publisher is writing faster than we can copy four times in a row (practically impossible at
    // UI frame rates); let the caller try again on the next Present instead of returning torn data.
    return false;
}

bool SharedMemorySource::IsUsableAsPrimary() const
{
    if (!m_haveFrame)
        return false;
    // The publisher explicitly said "I am idle/minimized, the last frame is still valid".
    if ((m_lastFlags & 1u) != 0)
        return true;
    if (m_publisherTimestampMs == 0)
        return false;
    const uint64_t now = GetTickCount64();
    if (now < m_publisherTimestampMs)
        return false;
    return now - m_publisherTimestampMs <= static_cast<uint64_t>(m_maxAgeMs);
}

std::unique_ptr<IContentSource> CreateSharedMemorySource()
{
    return std::make_unique<SharedMemorySource>();
}

bool IsSharedMemoryPrimaryAvailable(uint32_t maxAgeMs)
{
    HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, SharedMemorySource::kDefaultMappingName);
    if (!mapping)
        return false;
    void* view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    if (!view)
    {
        CloseHandle(mapping);
        return false;
    }

    bool usable = false;
    MEMORY_BASIC_INFORMATION region{};
    if (VirtualQuery(view, &region, sizeof(region)) != 0 && region.RegionSize >= SharedMemorySource::kHeaderSize)
    {
        const auto* header = static_cast<const FrameHeader*>(view);
        const uint64_t latest = load_acquire(&header->latestFrame);
        const uint64_t timestamp = load_acquire(&header->timestampMs);
        const uint32_t flags = load_acquire(&header->flags);
        const bool valid = latest > 0 && header->magic == SharedMemorySource::kMagic &&
                           header->version == SharedMemorySource::kVersion && header->format == SharedMemorySource::kFormatBgra8 &&
                           header->slotCount == SharedMemorySource::kSlots && header->headerSize == SharedMemorySource::kHeaderSize &&
                           valid_dimensions(header->width, header->height) &&
                           header->slotSize >= static_cast<uint64_t>(header->stride) * header->height;
        if (valid)
        {
            const uint64_t now = GetTickCount64();
            const bool idle = (flags & 1u) != 0;
            const bool fresh = timestamp != 0 && now >= timestamp && now - timestamp <= maxAgeMs;
            usable = idle || fresh;
        }
    }

    UnmapViewOfFile(view);
    CloseHandle(mapping);
    return usable;
}

} // namespace sources
