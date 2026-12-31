#include "dx11.h"
#include <d3d11.h>

#include <MinHook/MinHook.h>

#include <atomic>
#include <chrono>
#include <thread>
#include <vector>
#include <mutex>
#include <cstring>

#include "../scs_logging.h"
using namespace scs_logging;

#include "../screens.h"
#include "../autoconfig.h"

static constexpr size_t kMaxLiveTexturesPerScreen = 12;

typedef HRESULT(__stdcall* CreateTexture2D_t)(ID3D11Device*, const D3D11_TEXTURE2D_DESC*, const D3D11_SUBRESOURCE_DATA*, ID3D11Texture2D**);
static CreateTexture2D_t CreateTexture2D_Original = nullptr;

// Frame delivery without Present/DXGI hooks or a private D3D device:
// the live texture is created on the game's own device and updated from the
// game's render thread inside lightweight hooks on the context's draw entry
// points. Drawing happens many times per frame regardless of the DXGI wrapper
// (ReShade/OptiScaler) and does not depend on Present or on any other mod.
typedef void(__stdcall* DrawIndexed_t)(ID3D11DeviceContext*, UINT, UINT, INT);
typedef void(__stdcall* Draw_t)(ID3D11DeviceContext*, UINT, UINT);
typedef void(__stdcall* DrawIndexedInstanced_t)(ID3D11DeviceContext*, UINT, UINT, UINT, INT, UINT);
typedef void(__stdcall* DrawInstanced_t)(ID3D11DeviceContext*, UINT, UINT, UINT, UINT);
static DrawIndexed_t DrawIndexed_Original = nullptr;
static Draw_t Draw_Original = nullptr;
static DrawIndexedInstanced_t DrawIndexedInstanced_Original = nullptr;
static DrawInstanced_t DrawInstanced_Original = nullptr;
static void* DrawIndexed_address = nullptr;
static void* Draw_address = nullptr;
static void* DrawIndexedInstanced_address = nullptr;
static void* DrawInstanced_address = nullptr;
static std::atomic<uint64_t> g_last_update_ms{0};
static std::atomic<bool> g_tick_stop{false};
static std::thread g_tick_thread;

// Fingerprints of the vanilla GPS textures' first mip, taken from the packed
// game archive entries (used only as a fallback; the primary path is our own
// routed placeholder, 64x2048 BC3, which no vanilla texture uses):
//   /vehicle/truck/share/gps.tobj : 256x256, DXGI 72 (BC1_UNORM_SRGB), 9 mips
//   /video/gps.tobj               : 512x512, DXGI 91 (B8G8R8A8_UNORM_SRGB), 1 mip
static constexpr unsigned long long kGpsMainFingerprint = 0x0C8C6922C8313694ULL;
static constexpr unsigned long long kGpsVideoFingerprint = 0x4DB969E1CC086737ULL;

static unsigned long long fnv1a64(const void* data, size_t len)
{
    const uint8_t* p = static_cast<const uint8_t*>(data);
    unsigned long long h = 0xCBF29CE484222325ULL;
    for (size_t i = 0; i < len; ++i) {
        h ^= p[i];
        h *= 0x100000001B3ULL;
    }
    return h;
}

static void drop_live_texture(screen_t::live_texture_t& live)
{
    if (live.texture) live.texture->Release();
    if (live.context) live.context->Release();
    live.texture = nullptr;
    live.workerTexture = nullptr;
    live.context = nullptr;
}

HRESULT HookedCreateTexture2D(ID3D11Device* pDevice, const D3D11_TEXTURE2D_DESC* pDesc, const D3D11_SUBRESOURCE_DATA* pInitialData, ID3D11Texture2D** ppTexture2D)
{
    bool gpsFingerprintMatch = false;
    if (pDesc && !g_screen_source_creation_in_progress.load()) {
        const bool mainCandidate =
            pDesc->Width == 256 && pDesc->Height == 256 &&
            pDesc->Format == DXGI_FORMAT_BC1_UNORM_SRGB && pDesc->MipLevels == 9 &&
            pDesc->ArraySize == 1 && pDesc->Usage == D3D11_USAGE_DEFAULT &&
            (pDesc->BindFlags & D3D11_BIND_SHADER_RESOURCE) != 0;
        const bool videoCandidate =
            pDesc->Width == 512 && pDesc->Height == 512 &&
            pDesc->Format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB &&
            pDesc->ArraySize == 1 && pDesc->Usage == D3D11_USAGE_DEFAULT &&
            (pDesc->BindFlags & D3D11_BIND_SHADER_RESOURCE) != 0;
        if (mainCandidate || videoCandidate) {
            static std::atomic<int> mainCandidates{0};
            static std::atomic<int> videoCandidates{0};
            const int n = (mainCandidate ? mainCandidates : videoCandidates).fetch_add(1) + 1;
            const void* initial = (pInitialData && pInitialData[0].pSysMem) ? pInitialData[0].pSysMem : nullptr;
            const size_t hashBytes = mainCandidate ? 32768u : 1048576u;
            const unsigned long long fp = initial ? fnv1a64(initial, hashBytes) : 0ULL;
            const unsigned long long expected = mainCandidate ? kGpsMainFingerprint : kGpsVideoFingerprint;
            const bool fingerprintMatch = initial != nullptr && fp == expected;
            // The texture queue redirect is timing-sensitive (the game can
            // process the truck material queue before the telemetry callback
            // registers our screens). The two vanilla GPS descriptors are
            // unique in ETS 2's texture list, so treat a descriptor match as
            // GPS even if the packed first-mip hash changed or the initial
            // data is unavailable. This keeps the cabin screen working on
            // the same game build where the queue hook misses the entry.
            // The descriptor is shared by other 256x256/512x512 game textures
            // which are recreated during gameplay (HUD/tablet helpers). Only
            // the first few candidates at world load belong to the GPS screen;
            // replacing later lookalikes fills the live-texture ring and makes
            // the actually displayed texture fall out of the update loop.
            const bool descriptorFallback = (mainCandidate && n <= 3) || (videoCandidate && n <= 2);
            gpsFingerprintMatch = fingerprintMatch || descriptorFallback;
            if (n <= 3) {
                scs_log(0, "[dx11::texture] %s candidate #%d fp=0x%016llX expected=0x%016llX %s",
                        mainCandidate ? "GPS-main(256x256 BC1 mips9)" : "GPS-video(512x512 BGRA)",
                        n, fp, expected, fingerprintMatch ? "MATCH" : (descriptorFallback ? "descriptor fallback" : "ignored extra lookalike"));
            }
        }
    }
    if (pDesc) {
        // Diagnostic: log each unique texture descriptor once.
        struct desc_key { uint32_t w, h, fmt, mips, array, usage, bind, cpu, misc, sample; };
        static std::mutex logMutex;
        static std::vector<desc_key> loggedKeys;
        static int loggedTotal = 0;
        std::lock_guard<std::mutex> llock(logMutex);
        desc_key key{ pDesc->Width, pDesc->Height, (uint32_t)pDesc->Format, pDesc->MipLevels, pDesc->ArraySize,
                      (uint32_t)pDesc->Usage, pDesc->BindFlags, pDesc->CPUAccessFlags, pDesc->MiscFlags, pDesc->SampleDesc.Count };
        bool seen = false;
        for (const auto& k : loggedKeys) if (memcmp(&k, &key, sizeof(key)) == 0) { seen = true; break; }
        if (!seen && loggedTotal < 4000) {
            loggedKeys.push_back(key);
            loggedTotal++;
            scs_log(0, "[dx11::texture] CreateTexture2D %ux%u fmt=%u mips=%u array=%u usage=%u bind=0x%X cpu=0x%X misc=0x%X samples=%u",
                    pDesc->Width, pDesc->Height, (unsigned)pDesc->Format, pDesc->MipLevels, pDesc->ArraySize,
                    (unsigned)pDesc->Usage, pDesc->BindFlags, pDesc->CPUAccessFlags, pDesc->MiscFlags, pDesc->SampleDesc.Count);
        }
    }
    if (!g_screen_source_creation_in_progress.load()) {
        std::lock_guard<std::mutex> lock(g_screens_mutex);
        for (screen_t& screen : g_screens)
        {
            if (!screen.auto_managed || screen.type != screen_type_t::GPS) continue;
            if (!pDesc) continue;
            // Our own routed placeholder: 64x2048 (or dashboard 2048x64), which
            // no vanilla ETS2 texture uses; or a vanilla GPS texture matched by
            // its first-mip fingerprint.
            // Match ONLY our own override texture (gps.dds: 64x2048 DXT5/BC3,
            // one mip, shader resource). A loose 64x2048 check also catches
            // ordinary game textures (BC3 sRGB / BC5 with 12 mips) and breaks
            // the dashboard, so the descriptor must be exact.
            const bool routedPlaceholder =
                pDesc->Width == 64 && pDesc->Height == 2048 &&
                pDesc->Format == DXGI_FORMAT_BC3_UNORM &&
                pDesc->MipLevels == 1 && pDesc->ArraySize == 1 &&
                pDesc->BindFlags == D3D11_BIND_SHADER_RESOURCE &&
                pDesc->MiscFlags == 0;
            if (!gpsFingerprintMatch && !routedPlaceholder) continue;
            if (pDesc->Usage != D3D11_USAGE_DEFAULT) continue;
            if ((pDesc->BindFlags & D3D11_BIND_SHADER_RESOURCE) == 0) continue;

            D3D11_TEXTURE2D_DESC liveDesc{};
            liveDesc.Width = screen.targetLiveTextureWidth;
            liveDesc.Height = screen.targetLiveTextureHeight;
            liveDesc.MipLevels = 1;
            liveDesc.ArraySize = 1;
            liveDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
            liveDesc.SampleDesc.Count = 1;
            // Dynamic + WRITE_DISCARD, the same usage the upstream Prism
            // texture streamer used for its live texture. A DEFAULT texture
            // updated with UpdateSubresource while bound in a draw hook made
            // the driver remove the device.
            liveDesc.Usage = D3D11_USAGE_DYNAMIC;
            liveDesc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
            liveDesc.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
            liveDesc.MiscFlags = 0;

            HRESULT hr = CreateTexture2D_Original(pDevice, &liveDesc, nullptr, ppTexture2D);
            if (FAILED(hr) || !ppTexture2D || !*ppTexture2D) {
                scs_log(2, "[dx11::texture] live texture creation failed hr=0x%08X", hr);
                return hr;
            }

            ID3D11DeviceContext* immediate = nullptr;
            pDevice->GetImmediateContext(&immediate);

            while (screen.liveTextures.size() >= kMaxLiveTexturesPerScreen) {
                drop_live_texture(screen.liveTextures.front());
                screen.liveTextures.erase(screen.liveTextures.begin());
            }
            screen_t::live_texture_t live;
            live.texture = *ppTexture2D;
            live.texture->AddRef();
            live.workerTexture = nullptr;
            live.context = immediate;
            live.width = liveDesc.Width;
            live.height = liveDesc.Height;
            screen.liveTextures.push_back(live);
            if (screen.pending_override_binds > 0) --screen.pending_override_binds;

            scs_log(0, "[dx11::texture] replaced GPS texture with live %ux%u (#%zu, source=%s)",
                    live.width, live.height, screen.liveTextures.size(),
                    screen.source.get() ? "attached" : "not attached");
            return S_OK;
        }
    }
    return CreateTexture2D_Original(pDevice, pDesc, pInitialData, ppTexture2D);
}

// Runs on the game's render thread (inside a draw call) so the texture is only
// ever written through the context of the device that owns it.
void new_frame()
{
    std::lock_guard<std::mutex> lock(g_screens_mutex);
    for (auto& screen : g_screens) {
        if (!screen.source.get() || screen.liveTextures.empty()) continue;
        if (!screen.source->CopyLatestFrame(screen.frameScratch)) continue;
        const UINT srcWidth = screen.source->GetWidth();
        const UINT srcHeight = screen.source->GetHeight();
        if (!srcWidth || !srcHeight) continue;
        const uint8_t* src = screen.frameScratch.data();
        for (auto& live : screen.liveTextures) {
            if (!live.texture || !live.context) continue;
            const UINT dstWidth = live.width;
            const UINT dstHeight = live.height;
            D3D11_MAPPED_SUBRESOURCE mapped{};
            if (FAILED(live.context->Map(live.texture, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                static std::atomic<uint32_t> mapFailures{0};
                if (mapFailures.fetch_add(1) == 0)
                    scs_log(2, "[dx11::texture] Map(WRITE_DISCARD) of live GPS texture failed");
                continue;
            }
            uint8_t* dstBase = static_cast<uint8_t*>(mapped.pData);
            for (UINT y = 0; y < dstHeight; ++y) {
                const UINT srcY = (srcWidth == dstWidth && srcHeight == dstHeight)
                    ? y
                    : static_cast<UINT>(static_cast<uint64_t>(y) * srcHeight / dstHeight);
                const UINT dstRow = screen.flipVertical ? (dstHeight - 1 - y) : y;
                const uint8_t* srcRow = src + static_cast<size_t>(srcY) * srcWidth * 4;
                uint8_t* dstRowPtr = dstBase + static_cast<size_t>(dstRow) * mapped.RowPitch;
                if (srcWidth == dstWidth) {
                    memcpy(dstRowPtr, srcRow, static_cast<size_t>(dstWidth) * 4);
                } else {
                    for (UINT x = 0; x < dstWidth; ++x) {
                        const UINT srcX = static_cast<UINT>(static_cast<uint64_t>(x) * srcWidth / dstWidth);
                        memcpy(dstRowPtr + static_cast<size_t>(x) * 4, srcRow + static_cast<size_t>(srcX) * 4, 4);
                    }
                }
            }
            live.context->Unmap(live.texture, 0);
            static std::atomic<uint32_t> logged{0};
            if (logged.fetch_add(1) == 0)
                scs_log(0, "[dx11::texture] first WGC frame written into live GPS texture (%ux%u)", srcWidth, srcHeight);
        }
    }
}

static void pump_frame()
{
    const uint64_t now = GetTickCount64();
    uint64_t last = g_last_update_ms.load(std::memory_order_relaxed);
    // Update on every game frame (<=8 ms guard). The old 30 ms throttle made
    // the cabin mirror advance in coarse ~28 fps steps, which looked jerky at
    // high road speed.
    if (now - last < 8) return;
    if (!g_last_update_ms.compare_exchange_strong(last, now, std::memory_order_relaxed)) return;
    new_frame();
}

static void __stdcall HookedDrawIndexed(ID3D11DeviceContext* ctx, UINT count, UINT start, INT base)
{
    pump_frame();
    DrawIndexed_Original(ctx, count, start, base);
}

static void __stdcall HookedDraw(ID3D11DeviceContext* ctx, UINT count, UINT start)
{
    pump_frame();
    Draw_Original(ctx, count, start);
}

static void __stdcall HookedDrawIndexedInstanced(ID3D11DeviceContext* ctx, UINT indexCount, UINT instanceCount, UINT startIndex, INT baseVertex, UINT startInstance)
{
    pump_frame();
    DrawIndexedInstanced_Original(ctx, indexCount, instanceCount, startIndex, baseVertex, startInstance);
}

static void __stdcall HookedDrawInstanced(ID3D11DeviceContext* ctx, UINT vertexCount, UINT instanceCount, UINT startVertex, UINT startInstance)
{
    pump_frame();
    DrawInstanced_Original(ctx, vertexCount, instanceCount, startVertex, startInstance);
}

static void hook_context_slot(void** vtbl, int slot, void* detour, void** original, void*& address, const char* name)
{
    void* fn = vtbl[slot];
    MH_STATUS status = MH_CreateHook(fn, detour, original);
    if (status == MH_OK) {
        status = MH_EnableHook(fn);
        if (status == MH_OK) {
            address = fn;
            scs_log(0, "[dx11::texture] hooked ID3D11DeviceContext::%s", name);
            return;
        }
        MH_RemoveHook(fn);
    }
    scs_log(2, "[dx11::texture] failed to hook ID3D11DeviceContext::%s (status %d)", name, (int)status);
}

namespace dx11::create_texture_2d {
    void release_live_textures(screen_t& screen)
    {
        for (auto& live : screen.liveTextures) drop_live_texture(live);
        screen.liveTextures.clear();
    }

    bool init()
    {
        ID3D11Device* pDummyDevice = nullptr;
        ID3D11DeviceContext* pDummyContext = nullptr;
        if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION,
                                     &pDummyDevice, nullptr, &pDummyContext))) {
            scs_log(0, "[dx11::create_texture_2d] D3D11CreateDevice failed");
            return false;
        }
        void** deviceVtbl = *reinterpret_cast<void***>(pDummyDevice);
        void* createTexture2DAddr = deviceVtbl[5];
        MH_CreateHook(createTexture2DAddr, &HookedCreateTexture2D, reinterpret_cast<LPVOID*>(&CreateTexture2D_Original));
        MH_EnableHook(createTexture2DAddr);

        void** ctxVtbl = *reinterpret_cast<void***>(pDummyContext);
        hook_context_slot(ctxVtbl, 12, reinterpret_cast<void*>(&HookedDrawIndexed),
                          reinterpret_cast<void**>(&DrawIndexed_Original), DrawIndexed_address, "DrawIndexed");
        hook_context_slot(ctxVtbl, 13, reinterpret_cast<void*>(&HookedDraw),
                          reinterpret_cast<void**>(&Draw_Original), Draw_address, "Draw");
        hook_context_slot(ctxVtbl, 20, reinterpret_cast<void*>(&HookedDrawIndexedInstanced),
                          reinterpret_cast<void**>(&DrawIndexedInstanced_Original), DrawIndexedInstanced_address, "DrawIndexedInstanced");
        hook_context_slot(ctxVtbl, 21, reinterpret_cast<void*>(&HookedDrawInstanced),
                          reinterpret_cast<void**>(&DrawInstanced_Original), DrawInstanced_address, "DrawInstanced");
        pDummyContext->Release();
        pDummyDevice->Release();

        g_tick_stop.store(false);
        g_tick_thread = std::thread([] {
            while (!g_tick_stop.load(std::memory_order_relaxed)) {
                autoconfig::tick();
                std::this_thread::sleep_for(std::chrono::milliseconds(500));
            }
        });
        scs_log(0, "[dx11::texture] texture + draw hooks initialized; no Present/Prism hooks are used");
        return true;
    }

    void shutdown()
    {
        g_tick_stop.store(true);
        if (g_tick_thread.joinable()) g_tick_thread.join();
        void* hooks[] = { DrawIndexed_address, Draw_address, DrawIndexedInstanced_address, DrawInstanced_address };
        for (void* addr : hooks) {
            if (!addr) continue;
            MH_DisableHook(addr);
            MH_RemoveHook(addr);
        }
        DrawIndexed_address = Draw_address = DrawIndexedInstanced_address = DrawInstanced_address = nullptr;
    }
}
