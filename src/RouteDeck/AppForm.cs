using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using RouteDeck.Core;

namespace RouteDeck;

public sealed class AppForm : Form
{
    private const int WmNcHitTest = 0x0084;
    private const int WmNcLButtonDown = 0x00A1;
    private const int HtCaption = 0x0002;
    private const int HtLeft = 10, HtRight = 11, HtTop = 12, HtTopLeft = 13, HtTopRight = 14;
    private const int HtBottom = 15, HtBottomLeft = 16, HtBottomRight = 17;
    private const int ResizeBorder = 7;

    private readonly AppHost _host;
    private readonly WebView2 _webView;
    private MusicWindow? _musicWindow;
    private Label? _fallbackLabel;
    private FramePublisher? _framePublisher;
    private System.Windows.Forms.Timer? _frameTimer;
    private bool _frameCaptureBusy;
    private int _frameErrors;

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    public AppForm(AppHost host)
    {
        _host = host;
        Text = "RouteDeck";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1366, 728);
        var width = Math.Min(1280, Math.Max(900, area.Width - 80));
        var height = Math.Min(720, Math.Max(600, area.Height - 80));
        ClientSize = new Size(width, height);
        Location = new Point(
            area.X + Math.Max(0, (area.Width - width) / 2),
            area.Y + Math.Max(0, (area.Height - height) / 2));
        MinimumSize = new Size(900, 600);
        BackColor = Color.FromArgb(11, 13, 18);
        AutoScaleMode = AutoScaleMode.Dpi;
        KeyPreview = true;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(11, 13, 18),
        };
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeWebViewAsync();
        FormClosing += (_, _) =>
        {
            _host.OpenMusicPlayerRequested -= OnOpenMusicPlayerRequested;
            try { _musicWindow?.Close(); } catch { /* ignore */ }
            try { _frameTimer?.Stop(); _frameTimer?.Dispose(); } catch { /* ignore */ }
            try { _framePublisher?.Dispose(); } catch { /* ignore */ }
        };
        _host.OpenMusicPlayerRequested += OnOpenMusicPlayerRequested;
    }

    private void OnOpenMusicPlayerRequested()
    {
        try
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                if (IsHandleCreated) BeginInvoke(new Action(OpenMusicWindow));
                return;
            }
            OpenMusicWindow();
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось открыть окно Яндекс Музыки: " + ex.Message);
        }
    }

    private void OpenMusicWindow()
    {
        if (_musicWindow is { IsDisposed: false })
        {
            if (_musicWindow.WindowState == FormWindowState.Minimized) _musicWindow.WindowState = FormWindowState.Normal;
            _musicWindow.Activate();
            _musicWindow.BringToFront();
            return;
        }
        _musicWindow = new MusicWindow(_host);
        _musicWindow.FormClosed += (_, _) => _musicWindow = null;
        _musicWindow.Show(this);
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userData = Path.Combine(_host.Paths.DataDir, "WebView2");
            Directory.CreateDirectory(userData);
            var environment = await CoreWebView2Environment.CreateAsync(null, userData);
            await _webView.EnsureCoreWebView2Async(environment);
            var core = _webView.CoreWebView2;
            var settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("ROUTEDECK_DEVTOOLS") == "1";
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsNonClientRegionSupportEnabled = true;
            settings.IsSwipeNavigationEnabled = false;

            core.WebMessageReceived += OnWebMessageReceived;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.ContainsFullScreenElementChanged += (_, _) =>
            {
                if (core.ContainsFullScreenElement && WindowState != FormWindowState.Maximized)
                    WindowState = FormWindowState.Maximized;
            };
            core.ProcessFailed += (_, e) =>
            {
                Log.Warn("WebView2 ProcessFailed: " + e.ProcessFailedKind);
            };
            core.Navigate(_host.Urls.LocalUrl + "&desktop=1");
            StartFramePublisher(core);
        }
        catch (Exception ex)
        {
            Log.Error("WebView2 недоступен, открываю интерфейс в системном браузере", ex);
            try
            {
                Process.Start(new ProcessStartInfo(_host.Urls.LocalUrl + "&desktop=1") { UseShellExecute = true });
            }
            catch { /* the server is still available for a phone */ }
            // Keep this process (and therefore the local server and phone mode) alive even if the
            // WebView2 runtime is missing or broken. The user gets a readable fallback in-window.
            try
            {
                _webView.Visible = false;
                _fallbackLabel = new Label
                {
                    Dock = DockStyle.Fill,
                    BackColor = Color.FromArgb(11, 14, 20),
                    ForeColor = Color.FromArgb(235, 240, 248),
                    Font = new Font("Segoe UI", 12f),
                    TextAlign = ContentAlignment.MiddleCenter,
                    Padding = new Padding(48),
                    Text = "Не удалось встроить WebView2.\r\n\r\n" +
                           "Интерфейс открыт в системном браузере, а локальный сервер и телефонный режим продолжают работать.\r\n\r\n" +
                           _host.Urls.LocalUrl + "\r\n\r\n" +
                           "Телефон: " + (_host.Urls.PrimaryLanUrl ?? _host.Urls.LocalUrl),
                };
                Controls.Add(_fallbackLabel);
                _fallbackLabel.BringToFront();
            }
            catch { /* the external browser and phone mode still work */ }
        }
    }

    private void StartFramePublisher(CoreWebView2 core)
    {
        try
        {
            _framePublisher = new FramePublisher();
            _frameTimer = new System.Windows.Forms.Timer { Interval = 80 };
            _frameTimer.Tick += async (_, _) => await PublishFrameAsync(core);
            _frameTimer.Start();
            Log.Info("Shared-memory публикация кадров запущена (Local\\RouteDeckFrames, 1280x720 BGRA8).");
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось запустить shared-memory публикацию кадров: " + ex.Message);
            try { _framePublisher?.Dispose(); } catch { /* ignore */ }
            _framePublisher = null;
        }
    }

    private async Task PublishFrameAsync(CoreWebView2 core)
    {
        if (_framePublisher is null || _frameCaptureBusy || IsDisposed) return;
        _frameCaptureBusy = true;
        try
        {
            var inactive = WindowState == FormWindowState.Minimized || !Visible;
            var ok = await _framePublisher.CaptureAsync(core, inactive);
            if (ok)
            {
                if (_frameErrors > 0) Log.Info("Shared-memory кадры восстановлены после ошибки.");
                _frameErrors = 0;
            }
        }
        catch (Exception ex)
        {
            _framePublisher.MarkInactive();
            if (_frameErrors++ < 2) Log.Warn("Shared-memory CapturePreview: " + ex.Message);
        }
        finally
        {
            _frameCaptureBusy = false;
        }
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var type) || type.GetString() != "window") return;
            if (!root.TryGetProperty("action", out var actionEl)) return;
            var action = actionEl.GetString();
            if (InvokeRequired)
            {
                BeginInvoke(new Action(() => HandleWindowAction(action)));
                return;
            }
            HandleWindowAction(action);
        }
        catch (Exception ex)
        {
            Log.Warn("Некорректное сообщение из интерфейса: " + ex.Message);
        }
    }

    private void HandleWindowAction(string? action)
    {
        switch (action)
        {
            case "minimize":
                WindowState = FormWindowState.Minimized;
                break;
            case "maximize":
                WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                break;
            case "restore":
                WindowState = FormWindowState.Normal;
                break;
            case "close":
                Close();
                break;
            case "drag":
                if (WindowState == FormWindowState.Maximized) return;
                ReleaseCapture();
                SendMessage(Handle, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
                break;
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmNcHitTest && WindowState == FormWindowState.Normal)
        {
            base.WndProc(ref m);
            if ((int)m.Result != 1) return;

            var raw = unchecked((long)m.LParam);
            var screenPoint = new Point(unchecked((short)(raw & 0xffff)), unchecked((short)((raw >> 16) & 0xffff)));
            var p = PointToClient(screenPoint);
            var border = (int)Math.Round(ResizeBorder * DeviceDpi / 96.0);
            var left = p.X <= border;
            var right = p.X >= ClientSize.Width - border;
            var top = p.Y <= border;
            var bottom = p.Y >= ClientSize.Height - border;
            var hit = 0;
            if (top && left) hit = HtTopLeft;
            else if (top && right) hit = HtTopRight;
            else if (bottom && left) hit = HtBottomLeft;
            else if (bottom && right) hit = HtBottomRight;
            else if (left) hit = HtLeft;
            else if (right) hit = HtRight;
            else if (top) hit = HtTop;
            else if (bottom) hit = HtBottom;
            if (hit != 0) m.Result = (IntPtr)hit;
            return;
        }
        base.WndProc(ref m);
    }
}
