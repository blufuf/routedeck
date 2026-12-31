#include "dx11.h"
#include "../win32/win32.h"
#include <MinHook/MinHook.h>
#include "../scs_logging.h"
#include <dxgi1_2.h>
using namespace scs_logging;

#include <ImGui/imgui.h>
#include <ImGui/imgui_impl_dx11.h>
#include <ImGui/imgui_impl_win32.h>

#include <vector>
#include <functional>
#include <atomic>
#include <cstring>

static std::vector<std::function<void()>> frame_callbacks{};
static std::vector<std::function<void()>> pending_callbacks{};

extern void new_frame();
static void* game_dxgi_present_address{};
typedef HRESULT(__fastcall* game_dxgi_present_t)(void*);
static game_dxgi_present_t original_game_dxgi_present{};
static std::atomic<unsigned long long> last_game_frame_copy_ms{};
HRESULT __fastcall hooked_game_dxgi_present(void* self)
{
    // Called by the game every frame through its own DXGI renderer object, so
    // it runs on the game thread and is not affected by the dxgi.dll wrapper.
    const unsigned long long now = GetTickCount64();
    if (now - last_game_frame_copy_ms.load(std::memory_order_relaxed) >= 16) {
        last_game_frame_copy_ms.store(now, std::memory_order_relaxed);
        new_frame();
    }
    return original_game_dxgi_present(self);
}

static ID3D11Device* device{};
static ID3D11DeviceContext* context{};
static ID3D11RenderTargetView* mainRenderTargetView{};

static void* present_function_address{};
static void* present1_function_address{};
static void* resize_buffers_function_address{};

typedef HRESULT(__stdcall* present_t)(IDXGISwapChain*, UINT, UINT);
static present_t original_present{};
typedef HRESULT(__stdcall* present1_t)(IDXGISwapChain1*, UINT, UINT, const DXGI_PRESENT_PARAMETERS*);
static present1_t original_present1{};
static bool present_initialized{};
HRESULT render_frame(IDXGISwapChain* SwapChain)
{
    if (!present_initialized) {
        DXGI_SWAP_CHAIN_DESC desc;
        HRESULT result = SwapChain->GetDesc(&desc);
        if (!SUCCEEDED(result)) {
            scs_log(2, "Failed to get description.");
            return result;
        }

        result = SwapChain->GetDevice(__uuidof(ID3D11Device), (void**)&device);
        if (!SUCCEEDED(result)) {
            scs_log(2, "Failed to get device.");
            return result;
        }

        device->GetImmediateContext(&context);


        // Create render target view
        ID3D11Texture2D* backBuffer{};
        result = SwapChain->GetBuffer(0, __uuidof(ID3D11Texture2D), (LPVOID*)&backBuffer);
        if (!SUCCEEDED(result)) {
            scs_log(2, "Failed to create back buffer.");
            return result;
        }

        result = device->CreateRenderTargetView(backBuffer, NULL, &mainRenderTargetView);
        if (!SUCCEEDED(result)) {
            scs_log(2, "Failed to create render target view.");
            backBuffer->Release();
            return result;
        }

        backBuffer->Release();

        win32::init(desc.OutputWindow);

        ImGuiContext* ctx = ImGui::CreateContext();
        ImGui::SetCurrentContext(ctx);

        ImGui_ImplWin32_Init(desc.OutputWindow);
        ImGui_ImplDX11_Init(device, context);

        ImGuiIO& io = ImGui::GetIO();
        io.FontDefault = io.Fonts->AddFontFromFileTTF("C:\\Windows\\Fonts\\Arial.ttf", 15.0f);
        io.Fonts->Build();

        present_initialized = true;
    }


    ImGui_ImplDX11_NewFrame();
    ImGui_ImplWin32_NewFrame();
    ImGui::NewFrame();

    if (!pending_callbacks.empty()) {
        for (auto& cb : pending_callbacks)
            frame_callbacks.push_back(std::move(cb));
        pending_callbacks.clear();
    }

    for (auto& cb : frame_callbacks)
        cb();

    ImGui::EndFrame();
    ImGui::Render();

    context->OMSetRenderTargets(1, &mainRenderTargetView, NULL);
    ImGui_ImplDX11_RenderDrawData(ImGui::GetDrawData());

    return S_OK;
}

HRESULT __stdcall hooked_present(IDXGISwapChain* SwapChain, UINT SyncInterval, UINT Flags)
{
    render_frame(SwapChain);
    return original_present(SwapChain, SyncInterval, Flags);
}

HRESULT __stdcall hooked_present1(IDXGISwapChain1* SwapChain, UINT SyncInterval, UINT Flags, const DXGI_PRESENT_PARAMETERS* PresentParameters)
{
    render_frame(SwapChain);
    return original_present1(SwapChain, SyncInterval, Flags, PresentParameters);
}


typedef HRESULT(__stdcall* resize_buffers_t)(IDXGISwapChain*, UINT, UINT, UINT, DXGI_FORMAT, UINT);
static resize_buffers_t original_resize_buffers{};
HRESULT hooked_resize_buffers(IDXGISwapChain* SwapChain, UINT BufferCount, UINT Width, UINT Height, DXGI_FORMAT NewFormat, UINT SwapChainFlags)
{
    if (!device || !context) // We are not ready to handle this ourself
        return original_resize_buffers(SwapChain, BufferCount, Width, Height, NewFormat, SwapChainFlags);


    context->OMSetRenderTargets(0, nullptr, nullptr);
    if (mainRenderTargetView) {
        mainRenderTargetView->Release();
        mainRenderTargetView = nullptr;
    }

    HRESULT result = original_resize_buffers(SwapChain, BufferCount, Width, Height, NewFormat, SwapChainFlags);
    if (!SUCCEEDED(result)) {
        scs_log(2, "Original \"resize buffers\" function failed.");
        return result;
    }

    ID3D11Texture2D* backBuffer{};
    result = SwapChain->GetBuffer(0, __uuidof(ID3D11Texture2D), (LPVOID*)&backBuffer);
    if (!SUCCEEDED(result)) {
        scs_log(2, "Failed to create back buffer.");
        return result;
    }

    result = device->CreateRenderTargetView(backBuffer, NULL, &mainRenderTargetView);
    if (!SUCCEEDED(result)) {
        scs_log(2, "Failed to create render target view.");
        backBuffer->Release();
        return result;
    }

    backBuffer->Release();

    return result;
}



namespace dx11::present {
    static bool address_in_dxgi(const void* p)
    {
        if (!p) return false;
        HMODULE dxgi = GetModuleHandleA("dxgi.dll");
        if (!dxgi) return false;
        MEMORY_BASIC_INFORMATION mbi{};
        if (!VirtualQuery(p, &mbi, sizeof(mbi))) return false;
        return mbi.State == MEM_COMMIT && mbi.AllocationBase == dxgi;
    }

    // The game ships a DXGI wrapper (dxgi.dll). Its game swap chain uses a
    // different vtable/function instance than the throwaway swap chain above,
    // so Present/Present1 hooks on the throwaway never fired. TMRealWalk's log
    // confirms the game's static DXGI object is at exe+0x31225A0 for 1.62.4.2;
    // find its vtable and hook the function addresses actually used by the game.
    static void hook_game_swapchain()
    {
        auto gameBase = reinterpret_cast<uintptr_t>(GetModuleHandleA(nullptr));
        const uintptr_t slot = gameBase + 0x31225A0;
        MEMORY_BASIC_INFORMATION sm{};
        if (!VirtualQuery(reinterpret_cast<void*>(slot), &sm, sizeof(sm)) || sm.State != MEM_COMMIT) {
            scs_log(2, "[dx11::present] game DXGI slot 0x%llX is not readable", (unsigned long long)slot);
            return;
        }
        const uintptr_t slotValue = *reinterpret_cast<const uintptr_t*>(slot);
        void** vtables[3] = {};
        if (slotValue > 0x10000) {
            MEMORY_BASIC_INFORMATION om{};
            if (VirtualQuery(reinterpret_cast<void*>(slotValue), &om, sizeof(sm)) && om.State == MEM_COMMIT)
                vtables[0] = *reinterpret_cast<void***>(slotValue); // slot -> object -> vtable
        }
        vtables[1] = reinterpret_cast<void**>(slotValue);           // slot is vtable pointer
        vtables[2] = reinterpret_cast<void**>(slot);                // static object at the slot
        void** vtable = nullptr;
        for (void** candidate : vtables) {
            if (!candidate) continue;
            MEMORY_BASIC_INFORMATION vm{};
            if (!VirtualQuery(candidate, &vm, sizeof(vm)) || vm.State != MEM_COMMIT) continue;
            if (address_in_dxgi(candidate[8])) { vtable = candidate; break; }
        }
        if (!vtable) {
            scs_log(2, "[dx11::present] game swap chain vtable not found at static DXGI slot 0x%llX (slot value 0x%llX)", (unsigned long long)slot, (unsigned long long)slotValue);
            return;
        }
        auto hook_one = [](void* target, void* detour, void** original, void*& address, const char* what) {
            if (!target) return;
            if (address && address == target) return;
            MH_STATUS st = MH_CreateHook(target, detour, original);
            if (st == MH_OK) {
                MH_EnableHook(target);
                address = target;
                scs_log(0, "[dx11::present] hooked game %s at 0x%llX", what, (unsigned long long)target);
            } else {
                scs_log(2, "[dx11::present] MH_CreateHook(game %s) failed: %d", what, (int)st);
            }
        };
        hook_one(vtable[8], &hooked_present, reinterpret_cast<void**>(&original_present), present_function_address, "Present");
        MEMORY_BASIC_INFORMATION v22{};
        void* p1 = nullptr;
        if (VirtualQuery(reinterpret_cast<void*>(reinterpret_cast<uintptr_t>(vtable) + 22 * sizeof(void*)), &v22, sizeof(v22)) && v22.State == MEM_COMMIT)
            p1 = vtable[22];
        if (address_in_dxgi(p1))
            hook_one(p1, &hooked_present1, reinterpret_cast<void**>(&original_present1), present1_function_address, "Present1");
        scs_log(0, "[dx11::present] game DXGI object at 0x%llX, vtable 0x%llX, Present=%p, Present1=%p", (unsigned long long)slotValue, (unsigned long long)vtable, vtable[8], p1);
        if (p1 && !address_in_dxgi(p1)) present1_function_address = nullptr;
    }

    static void hook_game_dxgi_present()
    {
        auto gameBase = reinterpret_cast<uintptr_t>(GetModuleHandleA(nullptr));
        const uintptr_t target = gameBase + 0x2C8240; // ETS2 1.62.4.2 dxgi_present
        MEMORY_BASIC_INFORMATION mbi{};
        if (!VirtualQuery(reinterpret_cast<void*>(target), &mbi, sizeof(mbi)) || mbi.State != MEM_COMMIT) {
            scs_log(2, "[dx11::present] game dxgi_present at 0x%llX is not committed; frame copy hook skipped", (unsigned long long)target);
            return;
        }
        // Do not require the original prologue bytes: another mod (for example
        // TMRealWalk) may already have replaced them with a 5-byte E9 detour.
        // MinHook chains safely on top of that, and without such a mod the
        // original bytes work just as well.
        scs_log(0, "[dx11::present] game dxgi_present prologue bytes: %02X %02X %02X %02X %02X",
                reinterpret_cast<unsigned char*>(target)[0], reinterpret_cast<unsigned char*>(target)[1],
                reinterpret_cast<unsigned char*>(target)[2], reinterpret_cast<unsigned char*>(target)[3],
                reinterpret_cast<unsigned char*>(target)[4]);
        MH_STATUS status = MH_CreateHook(reinterpret_cast<void*>(target), &hooked_game_dxgi_present,
                                         reinterpret_cast<void**>(&original_game_dxgi_present));
        if (status == MH_OK) {
            MH_EnableHook(reinterpret_cast<void*>(target));
            game_dxgi_present_address = reinterpret_cast<void*>(target);
            scs_log(0, "[dx11::present] hooked game dxgi_present at 0x%llX", (unsigned long long)target);
        } else {
            scs_log(2, "[dx11::present] MH_CreateHook(game dxgi_present) failed: %d", (int)status);
        }
    }

	bool init()
	{
        // Create fakes to grab real vtable
        IDXGISwapChain* swapChain{};
        ID3D11Device* device{};
        ID3D11DeviceContext* context{};

        DXGI_SWAP_CHAIN_DESC desc = {};
        desc.BufferCount = 1;
        desc.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.OutputWindow = GetForegroundWindow();
        desc.SampleDesc.Count = 1;
        desc.Windowed = TRUE;

        D3D_FEATURE_LEVEL level;
        if (FAILED(D3D11CreateDeviceAndSwapChain(
            nullptr,
            D3D_DRIVER_TYPE_HARDWARE,
            nullptr,
            0,
            nullptr,
            0,
            D3D11_SDK_VERSION,
            &desc,
            &swapChain,
            &device,
            &level,
            &context
        ))) {
            scs_log(0, "[dx11::present] D3D11CreateDeviceAndSwapChain failed.");
            return false;
        }

        void** vtable = *reinterpret_cast<void***>(swapChain);
        present_function_address = vtable[8];
        MH_CreateHook(
            present_function_address,
            &hooked_present,
            reinterpret_cast<void**>(&original_present)
        );
        MH_EnableHook(present_function_address);

        // Hook the game's own per-frame DXGI entry instead of the wrapper's
        // swap-chain vtable; this is the function the game calls every frame.
        hook_game_dxgi_present();

        resize_buffers_function_address = vtable[13];
        MH_CreateHook(
            resize_buffers_function_address,
            &hooked_resize_buffers,
            reinterpret_cast<void**>(&original_resize_buffers)
        );
        MH_EnableHook(resize_buffers_function_address);


        // Have vtable, just get rid of fakes
        context->Release();
        device->Release();
        swapChain->Release();

        return true;
	}

    void shutdown()
    {
        if (game_dxgi_present_address) {
            MH_DisableHook(game_dxgi_present_address);
            MH_RemoveHook(game_dxgi_present_address);
            game_dxgi_present_address = nullptr;
        }
        MH_DisableHook(present_function_address);
        MH_RemoveHook(present_function_address);
        if (present1_function_address) {
            MH_DisableHook(present1_function_address);
            MH_RemoveHook(present1_function_address);
        }

        MH_DisableHook(resize_buffers_function_address);
        MH_RemoveHook(resize_buffers_function_address);


        if (device) device->Release();
        if (context) context->Release();
        if (mainRenderTargetView) mainRenderTargetView->Release();
    }

    void on_frame(std::function<void()> callback)
    {
        pending_callbacks.push_back(callback);
    }
}
