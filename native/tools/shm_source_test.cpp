// Unit test for SharedMemorySource (variant B) without the game or RouteDeck.
//
// Acts as the publisher: creates the frame mapping under a TEST name, writes BGRA frames following the
// contract from shared_memory_source.h, and checks that the plugin-side reader returns correct RGBA
// frames, honours the freshness rules and never returns a torn frame while a writer keeps publishing.
#include "../src/sources/shared_memory_source.h"

#include <Windows.h>

#include <atomic>
#include <cstdio>
#include <cstring>
#include <thread>
#include <vector>

namespace {

constexpr wchar_t kTestMapping[] = L"Local\\RouteDeckFrames_test";
constexpr uint32_t kWidth = 1280;
constexpr uint32_t kHeight = 720;
constexpr uint32_t kStride = kWidth * 4;
constexpr uint64_t kSlotSize = static_cast<uint64_t>(kStride) * kHeight;

#pragma pack(push, 1)
struct TestHeader
{
    uint32_t magic, version, width, height, format, stride, slotCount, headerSize;
    uint64_t slotSize, latestFrame, timestampMs;
    uint32_t flags, publisherPid;
};
#pragma pack(pop)
static_assert(sizeof(TestHeader) == 64, "header must be 64 bytes");

HANDLE g_mapping{};
uint8_t* g_base{};

void publish(uint64_t frame, uint8_t b, uint8_t g, uint8_t r, uint8_t a)
{
    auto* header = reinterpret_cast<TestHeader*>(g_base);
    uint8_t* slot = g_base + 64 + (frame % 2) * kSlotSize;
    for (uint32_t y = 0; y < kHeight; ++y)
    {
        uint8_t* row = slot + static_cast<size_t>(y) * kStride;
        for (uint32_t x = 0; x < kWidth; ++x)
        {
            row[x * 4 + 0] = b;
            row[x * 4 + 1] = g;
            row[x * 4 + 2] = r;
            row[x * 4 + 3] = a;
        }
    }
    header->timestampMs = GetTickCount64();
    header->flags = 0;
    reinterpret_cast<std::atomic<uint64_t>*>(&header->latestFrame)->store(frame, std::memory_order_release);
}

int g_failures = 0;
void check(bool ok, const char* what)
{
    std::printf("STEP %s %s\n", what, ok ? "PASS" : "FAIL");
    if (!ok)
        ++g_failures;
}

} // namespace

int main()
{
    const uint64_t mappingSize = 64 + 2 * kSlotSize;
    g_mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, static_cast<DWORD>(mappingSize >> 32),
                                   static_cast<DWORD>(mappingSize & 0xFFFFFFFF), kTestMapping);
    if (!g_mapping)
    {
        std::printf("STEP create_mapping FAIL (err %lu)\n", GetLastError());
        return 2;
    }
    g_base = static_cast<uint8_t*>(MapViewOfFile(g_mapping, FILE_MAP_ALL_ACCESS, 0, 0, 0));
    if (!g_base)
    {
        std::printf("STEP map_view FAIL (err %lu)\n", GetLastError());
        return 2;
    }
    auto* header = reinterpret_cast<TestHeader*>(g_base);
    std::memset(g_base, 0, 64);
    header->magic = 0x52464452; // 'RDFR'
    header->version = 1;
    header->width = kWidth;
    header->height = kHeight;
    header->format = 1;
    header->stride = kStride;
    header->slotCount = 2;
    header->headerSize = 64;
    header->slotSize = kSlotSize;
    header->latestFrame = 0;
    header->timestampMs = 0;
    header->flags = 0;
    header->publisherPid = GetCurrentProcessId();

    sources::SharedMemorySource reader(2000, kTestMapping);
    std::vector<uint8_t> frame;

    // 1. mapping exists, header valid, but no frame published yet
    check(!reader.CopyLatestFrame(frame), "T1_no_frame_before_publish");

    // 2. first published frame: BGRA -> RGBA conversion and dimensions
    publish(1, 0x11, 0x22, 0x33, 0xFF); // BGRA (0x11,0x22,0x33,0xFF) -> RGBA (0x33,0x22,0x11,0xFF)
    const bool got1 = reader.CopyLatestFrame(frame);
    check(got1, "T2_first_frame_copied");
    check(got1 && frame.size() == static_cast<size_t>(kWidth) * kHeight * 4, "T2_frame_size_1280x720x4");
    check(got1 && reader.GetWidth() == kWidth && reader.GetHeight() == kHeight, "T2_dimensions_1280x720");
    bool pixelsOk = got1;
    if (got1)
    {
        for (size_t i = 0; i < frame.size(); i += 4)
        {
            if (frame[i] != 0x33 || frame[i + 1] != 0x22 || frame[i + 2] != 0x11 || frame[i + 3] != 0xFF)
            {
                pixelsOk = false;
                break;
            }
        }
    }
    check(pixelsOk, "T2_bgra_to_rgba_conversion");
    check(reader.IsUsableAsPrimary(), "T2_fresh_frame_usable_as_primary");
    check(reader.IsMapped(), "T2_mapping_reported_mapped");

    // 3. a second frame goes to the other slot and replaces the first one
    publish(2, 0xAA, 0xBB, 0xCC, 0x80);
    const bool got2 = reader.CopyLatestFrame(frame);
    check(got2 && frame[0] == 0xCC && frame[1] == 0xBB && frame[2] == 0xAA && frame[3] == 0x80, "T3_second_frame_other_slot");

    // 4. stale publisher timestamp without the idle flag -> copied, but NOT usable as primary (hybrid
    //    then prefers WGC). With flags bit0 (publisher minimized) -> usable again.
    header->timestampMs = GetTickCount64() - 5000;
    header->flags = 0;
    const bool gotStale = reader.CopyLatestFrame(frame);
    check(gotStale, "T4_stale_frame_still_readable");
    check(!reader.IsUsableAsPrimary(), "T4_stale_not_primary_without_idle_flag");
    header->timestampMs = GetTickCount64() - 5000;
    header->flags = 1; // publisher minimized/idle, last frame stays valid
    const bool gotIdle = reader.CopyLatestFrame(frame);
    check(gotIdle && reader.IsUsableAsPrimary(), "T4_idle_flag_makes_last_frame_primary");

    // 5. resumed fresh frames
    publish(3, 0x01, 0x02, 0x03, 0xFF);
    const bool got3 = reader.CopyLatestFrame(frame);
    check(got3 && reader.IsUsableAsPrimary(), "T5_fresh_again_after_resume");

    // 6. tearing test: a writer keeps publishing two alternating solid colours; every frame the reader
    //    returns must be one complete colour, never a mix of the two.
    std::atomic<bool> stop{false};
    std::thread writer([&stop]() {
        uint64_t f = 10;
        while (!stop.load(std::memory_order_relaxed))
        {
            if ((f & 1) == 0)
                publish(f, 0x10, 0x20, 0x30, 0xFF);
            else
                publish(f, 0xA0, 0xB0, 0xC0, 0xFF);
            ++f;
            Sleep(1);
        }
    });

    int consistentEven = 0, consistentOdd = 0, torn = 0, failedCopies = 0;
    const ULONGLONG begin = GetTickCount64();
    while (GetTickCount64() - begin < 1500)
    {
        if (!reader.CopyLatestFrame(frame))
        {
            ++failedCopies;
            continue;
        }
        const uint8_t b = frame[0], g = frame[1], r = frame[2], a = frame[3];
        bool even = (b == 0x30 && g == 0x20 && r == 0x10 && a == 0xFF);
        bool odd = (b == 0xC0 && g == 0xB0 && r == 0xA0 && a == 0xFF);
        if (!even && !odd)
        {
            ++torn;
            continue;
        }
        bool uniform = true;
        for (size_t i = 0; i < frame.size(); i += 4)
        {
            if (frame[i] != b || frame[i + 1] != g || frame[i + 2] != r || frame[i + 3] != a)
            {
                uniform = false;
                break;
            }
        }
        if (!uniform)
            ++torn;
        else if (even)
            ++consistentEven;
        else
            ++consistentOdd;
    }
    stop.store(true);
    writer.join();
    std::printf("INFO tearing: even=%d odd=%d torn=%d failed=%d\n", consistentEven, consistentOdd, torn, failedCopies);
    check(torn == 0, "T6_no_torn_frames_under_load");
    check(consistentEven + consistentOdd > 10, "T6_frames_delivered_during_1.5s");

    // 7. invalid header (wrong magic) -> the reader must reject the mapping, not crash or return data
    header->magic = 0;
    header->timestampMs = GetTickCount64();
    reinterpret_cast<std::atomic<uint64_t>*>(&header->latestFrame)->store(999, std::memory_order_release);
    sources::SharedMemorySource badReader(2000, kTestMapping);
    std::vector<uint8_t> other;
    check(!badReader.CopyLatestFrame(other), "T7_bad_magic_rejected");

    UnmapViewOfFile(g_base);
    CloseHandle(g_mapping);

    std::printf("RESULT %s (%d failure(s))\n", g_failures == 0 ? "PASS" : "FAIL", g_failures);
    return g_failures == 0 ? 0 : 1;
}
