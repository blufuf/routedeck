#include <Windows.h>
#include <cstdio>

// Smoke test: loads RouteDeckBridge.dll into a harmless process and resolves its two SCS exports.
// It deliberately does NOT call scs_telemetry_init (that function hooks the host game's Prism3D code).
int wmain(int argc, wchar_t** argv)
{
    if (argc < 2)
    {
        std::printf("usage: loadtest <path-to-dll>\n");
        return 2;
    }

    HMODULE module = LoadLibraryW(argv[1]);
    if (!module)
    {
        std::printf("LoadLibrary FAILED, GetLastError=%lu\n", GetLastError());
        return 1;
    }

    const FARPROC init = GetProcAddress(module, "scs_telemetry_init");
    const FARPROC shutdown = GetProcAddress(module, "scs_telemetry_shutdown");
    std::printf("LoadLibrary OK; scs_telemetry_init=%s; scs_telemetry_shutdown=%s\n",
                init ? "present" : "MISSING", shutdown ? "present" : "MISSING");
    FreeLibrary(module);
    return (init && shutdown) ? 0 : 1;
}
