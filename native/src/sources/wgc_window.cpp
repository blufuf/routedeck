#define _CRT_SECURE_NO_WARNINGS // Thanks microsoft

#include "wgc_window.h"

#include "../scs_logging.h"
using namespace scs_logging;

#include "../dx11/dx11.h"

#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Foundation.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
using namespace winrt::Windows;

#include "wgc_dispatcher.h"

#include <vector>
#include <mutex>

#pragma comment(lib, "dxgi.lib")

static Graphics::Capture::GraphicsCaptureItem CreateCaptureItemForWindow(HWND application_hwnd)
{
    auto interopFactory = winrt::get_activation_factory<Graphics::Capture::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();

    Graphics::Capture::GraphicsCaptureItem item{ nullptr };
    winrt::check_hresult(interopFactory->CreateForWindow(
        application_hwnd,
        winrt::guid_of<ABI::Windows::Graphics::Capture::IGraphicsCaptureItem>(),
        winrt::put_abi(item))
    );
    return item;
}

static Graphics::DirectX::Direct3D11::IDirect3DDevice CreateD3DDeviceForWgc(ID3D11Device* d3dDevice)
{
    winrt::com_ptr<IDXGIDevice> dxgiDevice;
    d3dDevice->QueryInterface(IID_PPV_ARGS(dxgiDevice.put()));

    winrt::com_ptr<::IInspectable> inspectable;
    winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgiDevice.get(), inspectable.put()));
    return inspectable.as<Graphics::DirectX::Direct3D11::IDirect3DDevice>();
}

winrt::com_ptr<IDXGIAdapter> GetAdapterForWindow(HWND application_hwnd)
{
    HMONITOR monitor = MonitorFromWindow(application_hwnd, MONITOR_DEFAULTTONEAREST);

    winrt::com_ptr<IDXGIFactory1> factory;
    winrt::check_hresult(CreateDXGIFactory1(IID_PPV_ARGS(factory.put())));

    winrt::com_ptr<IDXGIAdapter1> adapter;
    for (UINT i = 0; factory->EnumAdapters1(i, adapter.put()) != DXGI_ERROR_NOT_FOUND; ++i, adapter = nullptr)
    {
        winrt::com_ptr<IDXGIOutput> output;
        for (UINT j = 0; adapter->EnumOutputs(j, output.put()) != DXGI_ERROR_NOT_FOUND; ++j, output = nullptr)
        {
            DXGI_OUTPUT_DESC desc;
            output->GetDesc(&desc);
            if (desc.Monitor == monitor)
                return adapter.as<IDXGIAdapter>();
        }
    }

    return nullptr; // caller falls back to default adapter
}

winrt::com_ptr<ID3D11Device> CreateWgcCaptureDevice(HWND application_hwnd)
{
    winrt::com_ptr<ID3D11Device> device;
    winrt::com_ptr<ID3D11DeviceContext> context;

    D3D_FEATURE_LEVEL featureLevel;
    UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
#if defined(_DEBUG)
    flags |= D3D11_CREATE_DEVICE_DEBUG;
#endif

    auto adapter = GetAdapterForWindow(application_hwnd);
    D3D_DRIVER_TYPE driverType = adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE;

    HRESULT hr = D3D11CreateDevice(
        adapter.get(),
        driverType,
        nullptr,
        flags,
        nullptr, 0,
        D3D11_SDK_VERSION,
        device.put(),
        &featureLevel,
        context.put());

    winrt::check_hresult(hr);
    return device;
}

namespace sources {
    class WgcWindowSource : public IContentSource
    {
    private:
        HWND m_apphwnd{};
        char* m_apptitle{};
        std::atomic<uint32_t> m_width{};
        std::atomic<uint32_t> m_height{};

        winrt::com_ptr < ID3D11Device> m_d3dDevice{};
        Graphics::DirectX::Direct3D11::IDirect3DDevice m_wgcDevice{ nullptr };

        Graphics::Capture::GraphicsCaptureItem m_item{ nullptr };
        Graphics::Capture::Direct3D11CaptureFramePool m_framePool{ nullptr };
        Graphics::Capture::GraphicsCaptureSession m_session{ nullptr };
        Graphics::Capture::Direct3D11CaptureFramePool::FrameArrived_revoker m_frameArrivedRevoker;

        Graphics::SizeInt32 m_lastSize{};

        std::vector<uint8_t> m_frameBuffer;
        std::mutex m_bufferMutex;
        std::mutex m_frameMutex; // Stops the frame arrived running for things like destruction

        std::atomic<bool> m_haveFrame{};
        std::atomic<bool> m_stopping{};
        std::atomic<uint64_t> m_lastFrameTimeMs{};


        void OnFrameArrived(Graphics::Capture::Direct3D11CaptureFramePool const& sender, Foundation::IInspectable const&)
        {
            std::lock_guard<std::mutex> lockFrame(m_frameMutex);
            if (m_stopping.load())
                return;

            try {
                auto frame = sender.TryGetNextFrame();
                if (!frame) return;

                // Any delivered frame proves the capture session is alive, even if it only
                // carries a size change and is dropped below.
                m_lastFrameTimeMs = GetTickCount64();

                auto contentSize = frame.ContentSize();

                if (contentSize.Width != m_lastSize.Width || contentSize.Height != m_lastSize.Height)
                {
                    m_lastSize = contentSize;
                    m_framePool.Recreate(m_wgcDevice, Graphics::DirectX::DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, contentSize);
                    return; // next frame arrives at the correct size
                }

                auto access = frame.Surface().as<Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
                winrt::com_ptr<ID3D11Texture2D> gpuTexture;
                access->GetInterface(IID_PPV_ARGS(gpuTexture.put()));

                D3D11_TEXTURE2D_DESC desc;
                gpuTexture->GetDesc(&desc);
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
                desc.MiscFlags = 0;

                winrt::com_ptr<ID3D11Texture2D> staging;
                m_d3dDevice->CreateTexture2D(&desc, nullptr, staging.put());

                winrt::com_ptr<ID3D11DeviceContext> ctx;
                m_d3dDevice->GetImmediateContext(ctx.put());
                ctx->CopyResource(staging.get(), gpuTexture.get());

                D3D11_MAPPED_SUBRESOURCE mapped;
                if (SUCCEEDED(ctx->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped)))
                {
                    // mapped.pData is BGRA. RowPitch may not equal width*4, so walk rows manually.
                    // We also swap B/R here so the output is RGBA to match liveTexture's format.
                    const auto rowBytes = desc.Width * 4;
                    std::lock_guard<std::mutex> lock(m_bufferMutex);
                    m_frameBuffer.resize(rowBytes * desc.Height);

                    int minX = (int)desc.Width, minY = (int)desc.Height, maxX = -1, maxY = -1;
                    for (UINT y = 0; y < desc.Height; ++y)
                    {
                        const uint8_t* srcRow = static_cast<uint8_t*>(mapped.pData) + y * mapped.RowPitch;
                        uint8_t* dstRow = m_frameBuffer.data() + y * rowBytes;

                        for (UINT x = 0; x < desc.Width; ++x)
                        {
                            float r = srcRow[x * 4 + 2]; // R <- B
                            float g = srcRow[x * 4 + 1]; // G <- G
                            float b = srcRow[x * 4 + 0]; // B <- R
                            // Cabin-only colour correction: the truck's GPS
                            // material washes the picture out with ambient light.
                            // Compensate saturation and contrast here, only for
                            // frames sent to the game; the desktop RouteDeck
                            // window on the monitor stays untouched.
                            const float lum = 0.299f * r + 0.587f * g + 0.114f * b;
                            const float sat = 1.28f;
                            r = lum + (r - lum) * sat;
                            g = lum + (g - lum) * sat;
                            b = lum + (b - lum) * sat;
                            const float contrast = 1.13f, pivot = 120.0f, gain = 0.99f;
                            r = ((r - pivot) * contrast + pivot) * gain;
                            g = ((g - pivot) * contrast + pivot) * gain;
                            b = ((b - pivot) * contrast + pivot) * gain;
                            dstRow[x * 4 + 0] = static_cast<uint8_t>(r < 0 ? 0 : (r > 255 ? 255 : r));
                            dstRow[x * 4 + 1] = static_cast<uint8_t>(g < 0 ? 0 : (g > 255 ? 255 : g));
                            dstRow[x * 4 + 2] = static_cast<uint8_t>(b < 0 ? 0 : (b > 255 ? 255 : b));
                            dstRow[x * 4 + 3] = srcRow[x * 4 + 3]; // A <- A
                            if (dstRow[x * 4 + 3] >= 250) {
                                if ((int)x < minX) minX = (int)x;
                                if ((int)x > maxX) maxX = (int)x;
                                if ((int)y < minY) minY = (int)y;
                                if ((int)y > maxY) maxY = (int)y;
                            }
                        }
                    }

                    // WGC window capture may contain transparent DWM rounded
                    // corners/shadow margins around the opaque window surface.
                    // Crop to the opaque rectangle so the tablet shows the app
                    // edge to edge instead of as a framed picture. If the whole
                    // frame is opaque this is a no-op.
                    UINT outWidth = desc.Width;
                    UINT outHeight = desc.Height;
                    if (maxX >= minX && maxY >= minY &&
                        (maxX - minX + 1) < (int)desc.Width && (maxY - minY + 1) < (int)desc.Height &&
                        (maxX - minX + 1) > (int)desc.Width / 2 && (maxY - minY + 1) > (int)desc.Height / 2) {
                        const UINT cropW = (UINT)(maxX - minX + 1);
                        const UINT cropH = (UINT)(maxY - minY + 1);
                        std::vector<uint8_t> cropped((size_t)cropW * cropH * 4);
                        for (UINT y = 0; y < cropH; ++y) {
                            memcpy(cropped.data() + (size_t)y * cropW * 4,
                                   m_frameBuffer.data() + ((size_t)(minY + y) * desc.Width + minX) * 4,
                                   (size_t)cropW * 4);
                        }
                        m_frameBuffer.swap(cropped);
                        outWidth = cropW;
                        outHeight = cropH;
                    }
                    // The app window has a 54 px title bar with minimize/maximize/
                    // close. The in-cabin screen should not show desktop window
                    // chrome, so crop it here (cabin-only; the monitor window keeps it).
                    {
                        const UINT titleH = 54;
                        if (outHeight > titleH + 100 && outWidth >= 320) {
                            const size_t rb = (size_t)outWidth * 4;
                            std::vector<uint8_t> content((size_t)(outHeight - titleH) * rb);
                            memcpy(content.data(), m_frameBuffer.data() + (size_t)titleH * rb, content.size());
                            m_frameBuffer.swap(content);
                            outHeight -= titleH;
                        }
                    }
                    static std::atomic<uint32_t> geometry_logged{0};
                    if (geometry_logged.fetch_add(1) == 0) {
                        scs_log(0, "[WgcWindowSource] frame %ux%u, opaque bbox (%d,%d)-(%d,%d) -> cabin output %ux%u",
                                desc.Width, desc.Height, minX, minY, maxX, maxY, outWidth, outHeight);
                    }
                    // The truck's GPS material clamps/replicates the texture edge
                    // over the bezel area around the screen; it used to take the
                    // colour of whatever touched the frame edge (background, road
                    // line, ...). Paint a thin opaque-black border into the frames
                    // sent to the game only, so that bezel is always black.
                    {
                        const int edge = 8;
                        const UINT w = outWidth, h = outHeight;
                        auto blackPixel = [](uint8_t* p) { p[0] = 0; p[1] = 0; p[2] = 0; p[3] = 255; };
                        for (UINT y = 0; y < h; ++y) {
                            uint8_t* row = m_frameBuffer.data() + (size_t)y * w * 4;
                            if (y < (UINT)edge || y >= h - (UINT)edge) {
                                for (UINT x = 0; x < w; ++x) blackPixel(row + (size_t)x * 4);
                            } else {
                                for (int x = 0; x < edge && x < (int)w; ++x) {
                                    blackPixel(row + (size_t)x * 4);
                                    blackPixel(row + (size_t)(w - 1 - x) * 4);
                                }
                            }
                        }
                    }
                    m_width = outWidth;
                    m_height = outHeight;
                    ctx->Unmap(staging.get(), 0);
                    m_haveFrame = true;
                    static std::atomic<uint32_t> first_frame_logged{0};
                    if (first_frame_logged.fetch_add(1) == 0) {
                        scs_log(0, "[WgcWindowSource] First frame captured: %ux%u (%s)", desc.Width, desc.Height, m_apptitle ? m_apptitle : "NO_TITLE");
                    }
                }
                else {
                    static std::atomic<uint32_t> map_failure_logged{0};
                    if (map_failure_logged.fetch_add(1) == 0)
                        scs_log(2, "[WgcWindowSource] Frame Map(staging) failed for %s", m_apptitle ? m_apptitle : "NO_TITLE");
                }
            }
            catch (const winrt::hresult_error& e) {
                // Keep the log readable if a capture keeps failing: report the first few errors only.
                static std::atomic<uint32_t> failure_logged{0};
                if (failure_logged.fetch_add(1) < 3)
                    scs_log(2, "[WgcWindowSource] OnFrameArrived failed: 0x%08X", e.code().value);
            }
        }

    public:
        explicit WgcWindowSource(HWND application_hwnd, const char* application_title)
        {
            m_apphwnd = application_hwnd;

            // title is optional
            if (application_title) {
                m_apptitle = new char[strlen(application_title) + 1] {};
                strcpy(m_apptitle, application_title);
            }
        }
        ~WgcWindowSource() override
        {
            {
                std::lock_guard<std::mutex> lock(m_frameMutex);
                m_stopping = true;
            }

            // Uses post result so it blocks, we dont want to deconstruct before this is done
            WgcDispatcher::Instance().PostResult([this]() {
                m_frameArrivedRevoker.revoke();
                if (m_session) m_session.Close();
                if (m_framePool) m_framePool.Close();
                });


            scs_log(0, "[WgcWindowSource] Source for %s has stopped", m_apptitle ? m_apptitle : "NO_TITLE");
            if (m_apptitle) delete[] m_apptitle;
        }

        bool Start()
        {
            try {
                if (!IsWindow(m_apphwnd)) { scs_log(2, "[WgcWindowSource] Application %s not found at source startup", m_apptitle ? m_apptitle : "NO_TITLE"); return false; }
                scs_log(0, "[WgcWindowSource] Start %s hwnd=%p", m_apptitle ? m_apptitle : "NO_TITLE", m_apphwnd);

                m_d3dDevice = CreateWgcCaptureDevice(m_apphwnd);
                scs_log(0, "[WgcWindowSource] capture device ready");

                m_wgcDevice = CreateD3DDeviceForWgc(m_d3dDevice.get());
                scs_log(0, "[WgcWindowSource] winrt device ready");
                m_item = CreateCaptureItemForWindow(m_apphwnd);
                scs_log(0, "[WgcWindowSource] capture item created");

                m_lastSize = m_item.Size();
                scs_log(0, "[WgcWindowSource] item size %dx%d", m_lastSize.Width, m_lastSize.Height);
                if (m_lastSize.Width == 0 || m_lastSize.Height == 0) {
                    scs_log(2, "[WgcWindowSource] target window has zero size, deferring start");
                    return false;
                }

                m_framePool = Graphics::Capture::Direct3D11CaptureFramePool::CreateFreeThreaded(
                    m_wgcDevice,
                    Graphics::DirectX::DirectXPixelFormat::B8G8R8A8UIntNormalized,
                    2,
                    m_lastSize
                );
                scs_log(0, "[WgcWindowSource] frame pool created");

                m_session = m_framePool.CreateCaptureSession(m_item);
                scs_log(0, "[WgcWindowSource] session created");
                // Never draw the mouse pointer into the captured app frames:
                // it used to appear on the in-cabin tablet whenever the cursor
                // was over the RouteDeck window.
                m_session.IsCursorCaptureEnabled(false);
                scs_log(0, "[WgcWindowSource] cursor capture disabled");
                m_frameArrivedRevoker = m_framePool.FrameArrived(winrt::auto_revoke, { this, &WgcWindowSource::OnFrameArrived });

                m_lastFrameTimeMs = GetTickCount64();
                m_session.StartCapture();
                scs_log(0, "[WgcWindowSource] StartCapture returned");
                //m_session.IsBorderRequired(false); // Disable the windows orange border from capturing

                scs_log(0, "[WgcWindowSource] Source for %s has started", m_apptitle ? m_apptitle : "NO_TITLE");

                return true;
            }
            catch (const winrt::hresult_error& e)
            {
                scs_log(2, "[WgcWindowSource] Start failed: 0x%08X %ls", e.code().value, e.message().c_str());
                return false;
            }
            catch (const std::exception& e)
            {
                scs_log(2, "[WgcWindowSource] Start failed (std): %s", e.what());
                return false;
            }
            catch (...)
            {
                scs_log(2, "[WgcWindowSource] Start failed: unknown exception");
                return false;
            }
        }

        uint32_t GetWidth() const override { return m_width.load(); }
        uint32_t GetHeight() const override { return m_height.load(); }
        void SetFramerate(uint8_t framerate) override {  }
        uint64_t LastFrameTimeMs() const override { return m_lastFrameTimeMs.load(); }

        bool CopyLatestFrame(std::vector<uint8_t>& dst) override
        {
            if (!m_haveFrame.load()) return false;

            std::lock_guard<std::mutex> lock(m_bufferMutex);
            if (dst.size() != m_frameBuffer.size())
                dst.resize(m_frameBuffer.size());

            memcpy(dst.data(), m_frameBuffer.data(), m_frameBuffer.size());
            return true;
        }
    };


    std::unique_ptr<IContentSource> CreateWgcWindowSource(HWND application_hwnd, const char* application_title)
    {
        std::string apptitle = application_title ? application_title : std::string();

        return WgcDispatcher::Instance().PostResult([application_hwnd, apptitle]() -> std::unique_ptr<IContentSource> {
            auto src = std::make_unique<WgcWindowSource>(application_hwnd, apptitle.empty() ? nullptr : apptitle.c_str());
            if (!src->Start()) return nullptr;
            return src;
            });
    }
}
