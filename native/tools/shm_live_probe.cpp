// Live probe: reads frames from the real RouteDeck publisher mapping (Local\RouteDeckFrames) with the
// plugin's SharedMemorySource for ~2 seconds, reports the contract state and dumps the last frame as raw
// RGBA (1280x720x4, top-down) for conversion to PNG (see tools/raw_to_png.py).
// Exit codes: 0 = frames read and dumped, 2 = mapping/frames unavailable, 3 = write error.
#include "../src/sources/shared_memory_source.h"

#include <Windows.h>

#include <cstdio>
#include <vector>

int wmain(int argc, wchar_t** argv)
{
    const wchar_t* output_path = argc > 1 ? argv[1] : L"shm-live-frame.rgba";

    sources::SharedMemorySource source(2000);
    std::vector<uint8_t> frame, last;
    int frames = 0;
    const ULONGLONG begin = GetTickCount64();
    while (GetTickCount64() - begin < 2000)
    {
        if (source.CopyLatestFrame(frame))
        {
            last = frame;
            ++frames;
        }
        Sleep(50);
    }

    std::printf("frames_read=%d width=%u height=%u mapped=%d has_frame=%d usable_as_primary=%d flags=%u publisher_pid=%u\n",
                frames, source.GetWidth(), source.GetHeight(), source.IsMapped() ? 1 : 0, source.HasFrame() ? 1 : 0,
                source.IsUsableAsPrimary() ? 1 : 0, source.LastFlags(), source.LastPublisherPid());
    if (source.HasFrame())
    {
        const unsigned long long now = GetTickCount64();
        const unsigned long long ts = source.LastTimestampMs();
        std::printf("publisher_timestamp_age_ms=%lld\n", static_cast<long long>(now >= ts ? now - ts : 0));
    }
    if (last.empty())
    {
        std::printf("RESULT NO_FRAMES (mapping missing, empty or invalid)\n");
        return 2;
    }

    FILE* file = nullptr;
    if (_wfopen_s(&file, output_path, L"wb") != 0 || !file)
    {
        std::printf("RESULT WRITE_FAILED\n");
        return 3;
    }
    std::fwrite(last.data(), 1, last.size(), file);
    std::fclose(file);
    std::printf("saved=%zu bytes to %ls\nRESULT OK\n", last.size(), output_path);
    return 0;
}
