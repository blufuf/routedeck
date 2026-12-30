// RouteDeckBridge - shared-memory frame source ("variant B").
//
// The RouteDeck application (publisher) renders its UI itself and publishes BGRA frames into a
// named file mapping, independent of whether its window is visible, minimized or covered. The plugin
// reads the mapping as the PRIMARY screen source and only falls back to window capture (WGC) when
// the mapping is missing/empty or its frames stop being updated.
//
// Contract (little-endian), mapping name "Local\\RouteDeckFrames":
//   Header, 64 bytes:
//      0  u32 magic       'RDFR' = 0x52464452
//      4  u32 version     1
//      8  u32 width       (1280)
//     12  u32 height      (720)
//     16  u32 format      1 = BGRA8, top-down
//     20  u32 stride      width * 4
//     24  u32 slotCount   2
//     28  u32 headerSize  64
//     32  u64 slotSize    >= stride * height
//     40  u64 latestFrame frame number, numbering starts at 1; the frame is in slot (latestFrame % 2)
//     48  u64 timestampMs GetTickCount64() of the publish
//     56  u32 flags       bit0 = publisher idle/minimized (no new frames, last frame in the slot stays valid)
//     60  u32 publisherPid
//   Data: 2 slots of slotSize bytes starting at offset 64.
//
// Publisher protocol: write the frame into slot (latestFrame % 2), then release-update latestFrame
// (and timestampMs, flags). When minimized it stops writing and sets flags bit0; the last valid frame
// remains readable.
//
// Reader protocol: read latestFrame (> 0), copy the slot, read latestFrame again; if it changed while
// copying, retry. A frame flagged idle (bit0) is still usable (it is the last valid frame).
#pragma once

#include "content_source.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace sources {

class SharedMemorySource : public IContentSource
{
public:
    static constexpr const wchar_t* kDefaultMappingName = L"Local\\RouteDeckFrames";
    static constexpr uint32_t kMagic = 0x52464452; // bytes 'R','D','F','R'
    static constexpr uint32_t kVersion = 1;
    static constexpr uint32_t kHeaderSize = 64;
    static constexpr uint32_t kFormatBgra8 = 1;
    static constexpr uint32_t kSlots = 2;

    // maxAgeMs: a non-idle shared-memory frame older than this is not used as the primary source
    // (the hybrid source then prefers the window-capture fallback).
    explicit SharedMemorySource(uint32_t maxAgeMs = 2000, const wchar_t* mappingName = kDefaultMappingName);
    ~SharedMemorySource() override;

    SharedMemorySource(const SharedMemorySource&) = delete;
    SharedMemorySource& operator=(const SharedMemorySource&) = delete;

    uint32_t GetWidth() const override { return m_width; }
    uint32_t GetHeight() const override { return m_height; }
    void SetFramerate(uint8_t) override {}

    // Reads the latest complete frame and converts BGRA -> RGBA (same pixel layout the WGC source
    // produces). Returns false when the mapping is absent, invalid or has no published frame yet.
    bool CopyLatestFrame(std::vector<uint8_t>& dst) override;

    // GetTickCount64() domain timestamp of the last read frame (publisher timestampMs).
    uint64_t LastFrameTimeMs() const override { return m_publisherTimestampMs; }

    // True when the frame just read may be used as the primary source: it is fresh (publisher
    // timestamp within maxAgeMs) or the publisher flagged itself idle/minimized (flags bit0) so the
    // last valid frame is still the intended picture.
    bool IsUsableAsPrimary() const;

    bool HasFrame() const { return m_haveFrame; }
    bool IsMapped() const { return m_view != nullptr; }
    uint32_t LastFlags() const { return m_lastFlags; }
    uint32_t LastPublisherPid() const { return m_publisherPid; }
    uint64_t LastTimestampMs() const { return m_publisherTimestampMs; }

private:
    bool EnsureMapped();
    void Unmap();

    std::wstring m_mappingName;
    uint32_t m_maxAgeMs{2000};

    HANDLE m_mapping{};
    const uint8_t* m_view{};
    uint64_t m_viewSize{};
    uint64_t m_lastOpenAttemptMs{};

    bool m_haveFrame{};
    uint32_t m_width{};
    uint32_t m_height{};
    uint64_t m_publisherTimestampMs{};
    uint32_t m_lastFlags{};
    uint32_t m_publisherPid{};
};

std::unique_ptr<IContentSource> CreateSharedMemorySource();

// Lightweight probe (reads only the header): true when the default mapping "Local\RouteDeckFrames"
// exists, is valid and currently carries a usable frame - fresh within maxAgeMs, or the publisher
// flagged itself idle/minimized (flags bit0) so its last valid frame is still the intended picture.
// Used by auto-attach when no RouteDeck window is available at all.
bool IsSharedMemoryPrimaryAvailable(uint32_t maxAgeMs = 2000);

} // namespace sources
