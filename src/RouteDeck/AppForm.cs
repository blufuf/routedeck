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
    private CabinWindow? _cabinWindow;
    private CoreWebView2Environment? _environment;
    private Label? _fallbackLabel;
    private FramePublisher? _framePublisher;
    private System.Windows.Forms.Timer? _frameTimer;
    private bool _frameCaptureBusy;
    private int _frameErrors;

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    private const int HwndBottom = 1;
    private const uint SwpNoSize = 0x0001;
    private const uint SwpNoMove = 0x0002;
    private const uint SwpNoActivate = 0x0010;
    private const int WmSysCommand = 0x0112;
    private const int ScMinimize = 0xF020;
    private const int SwShowNoActivate = 4;
    private const int SwShow = 5;
    private const int SwRestore = 9;

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out NativeRect lpRect);

    private bool _parkedBehindGame;
    private Rectangle _parkedBounds;
    private FormWindowState _parkedWindowState = FormWindowState.Normal;
    private System.Windows.Forms.Timer? _parkTimer;
    private bool _updateBusy;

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
            try { _parkTimer?.Stop(); _parkTimer?.Dispose(); } catch { /* ignore */ }
            try { _cabinWindow?.Close(); } catch { /* ignore */ }
            try { _musicWindow?.Close(); } catch { /* ignore */ }
            try { _frameTimer?.Stop(); _frameTimer?.Dispose(); } catch { /* ignore */ }
            try { _framePublisher?.Dispose(); } catch { /* ignore */ }
        };
        _host.OpenMusicPlayerRequested += OnOpenMusicPlayerRequested;
        Shown += async (_, _) =>
        {
            await Task.Delay(3500);
            await CheckForUpdatesAsync(false);
        };
        Move += (_, _) => SyncCabinWindow();
        Resize += (_, _) => SyncCabinWindow();
        VisibleChanged += (_, _) => SyncCabinWindow();
        Activated += (_, _) =>
        {
            // The user brought the parked window back (taskbar / Alt+Tab).
            if (_parkedBehindGame)
            {
                _parkedBehindGame = false;
                try { _parkTimer?.Stop(); } catch { /* ignore */ }
            }
        };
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

    private static bool FindGameWindow(out IntPtr hwnd, out Rectangle bounds)
    {
        hwnd = IntPtr.Zero;
        bounds = Rectangle.Empty;
        try
        {
            foreach (var process in Process.GetProcessesByName("eurotrucks2"))
            {
                var h = process.MainWindowHandle;
                if (h == IntPtr.Zero) continue;
                if (!GetWindowRect(h, out NativeRect r)) continue;
                var rc = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                if (rc.Width < 320 || rc.Height < 200) continue;
                hwnd = h;
                bounds = rc;
                return true;
            }
        }
        catch { /* ignore */ }
        return false;
    }

    /// <summary>
    /// While ETS 2 is running, "minimize" parks the RouteDeck window behind the
    /// game window instead of minimizing it. WGC does not capture minimized
    /// windows, but it still captures an occluded (covered) window, so frames keep
    /// flowing to the in-cabin screen while the user does not see a duplicate
    /// window on the desktop.
    /// </summary>
    private bool TryParkBehindGame()
    {
        if (!FindGameWindow(out IntPtr gameHwnd, out Rectangle gameRect))
            return false;
        try
        {
            if (!_parkedBehindGame)
            {
                _parkedWindowState = WindowState == FormWindowState.Maximized
                    ? FormWindowState.Maximized : FormWindowState.Normal;
                _parkedBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                if (_parkedBounds.Width < 300 || _parkedBounds.Height < 200)
                    _parkedBounds = new Rectangle(0, 0, 1280, 720);
            }
            if (WindowState != FormWindowState.Normal)
                WindowState = FormWindowState.Normal;
            var size = new Size(Math.Min(_parkedBounds.Width, gameRect.Width),
                                Math.Min(_parkedBounds.Height, gameRect.Height));
            int x = gameRect.Left + (gameRect.Width - size.Width) / 2;
            int y = gameRect.Top + (gameRect.Height - size.Height) / 2;
            ShowWindow(Handle, SwShowNoActivate);
            SetWindowPos(Handle, gameHwnd, x, y, size.Width, size.Height, SwpNoActivate);
            _parkedBehindGame = true;
            if (_parkTimer is null)
            {
                _parkTimer = new System.Windows.Forms.Timer { Interval = 1200 };
                _parkTimer.Tick += (_, _) => RestoreIfGameClosed();
            }
            _parkTimer.Start();
            Log.Info("Окно RouteDeck убрано за окно игры и продолжает передавать кадры в кабину.");
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось убрать окно RouteDeck за игру: " + ex.Message);
            return false;
        }
    }

    private void RestoreIfGameClosed()
    {
        if (!_parkedBehindGame)
        {
            _parkTimer?.Stop();
            return;
        }
        if (FindGameWindow(out _, out _)) return;
        _parkedBehindGame = false;
        _parkTimer?.Stop();
        try
        {
            if (_parkedWindowState == FormWindowState.Maximized)
                WindowState = FormWindowState.Maximized;
            else
            {
                WindowState = FormWindowState.Normal;
                Bounds = _parkedBounds;
            }
            ShowWindow(Handle, SwRestore);
            Log.Info("Игра закрыта — окно RouteDeck возвращено на прежнее место.");
        }
        catch { /* ignore */ }
    }

    private static bool IsInstalledLayout()
    {
        var dir = AppContext.BaseDirectory.TrimEnd('\\', '/');
        return dir.Contains("\\Programs\\RouteDeck", StringComparison.OrdinalIgnoreCase);
    }

    private async Task CheckForUpdatesAsync(bool manual)
    {
        if (_updateBusy) return;
        _updateBusy = true;
        try
        {
            var release = await UpdateService.CheckLatestAsync();
            if (release is null)
            {
                if (manual)
                {
                    using var notice = new NoticeDialog(
                        "Установлена последняя версия",
                        $"RouteDeck {UpdateService.CurrentVersionText()} — обновляться не нужно. У вас уже самая свежая версия.",
                        NoticeKind.Success);
                    notice.ShowDialog(this);
                }
                return;
            }
            if (!IsInstalledLayout())
            {
                Log.Info($"Доступно обновление RouteDeck {release.Tag}, но приложение запущено не из установленной папки — автоустановка пропущена.");
                if (manual)
                {
                    using var notice = new NoticeDialog(
                        "Доступно обновление",
                        $"RouteDeck {release.Tag} уже вышла, но приложение запущено не из установленной папки. Скачайте установщик со страницы релизов.",
                        NoticeKind.Info);
                    notice.ShowDialog(this);
                }
                return;
            }
            using var dialog = new UpdateDialog(release, UpdateService.CurrentVersionText());
            dialog.UpdateRequested += async (_, _) =>
            {
                var ct = dialog.CancellationToken;
                try
                {
                    var updatesDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RouteDeck", "updates");
                    Log.Info($"Скачивание обновления RouteDeck {release.Tag} ({release.Size} байт)…");
                    var progress = new Progress<UpdateDownloadProgress>(dialog.SetProgress);
                    var zip = await UpdateService.DownloadAsync(release, updatesDir, ct, progress);
                    ct.ThrowIfCancellationRequested();
                    dialog.SetStatus("Проверяем обновление…", true, "Сверяем SHA-256");
                    await Task.Delay(300, ct);
                    var script = UpdateService.WriteUpdaterScript(release, zip, AppContext.BaseDirectory, updatesDir);
                    dialog.SetStatus("Запускаем установку…", true, "Готовим файлы к замене");
                    await Task.Delay(350, ct);
                    UpdateService.LaunchUpdater(script);
                    Log.Info($"Обновление {release.Tag} скачано; запущен установщик, RouteDeck закрывается для замены файлов.");
                    dialog.SetCompleted();
                    await Task.Delay(850);
                    dialog.CloseFromHost();
                }
                catch (OperationCanceledException)
                {
                    Log.Info("Обновление отменено.");
                    dialog.CloseFromHost();
                }
                catch (Exception ex)
                {
                    Log.Warn("Ошибка установки обновления: " + ex.Message);
                    dialog.ShowError(ex.Message);
                }
            };
            dialog.ShowDialog(this);
            if (dialog.UpdateLaunched)
                Close();
        }
        catch (Exception ex)
        {
            Log.Warn("Ошибка проверки или установки обновления: " + ex.Message);
            if (manual)
            {
                using var notice = new NoticeDialog(
                    "Не удалось проверить обновления",
                    ex.Message,
                    NoticeKind.Error);
                notice.ShowDialog(this);
            }
        }
        finally
        {
            _updateBusy = false;
        }
    }

    private void StartCabinWindow(CoreWebView2Environment environment)
    {
        try
        {
            if (_cabinWindow is { IsDisposed: false }) return;
            _cabinWindow = new CabinWindow(_host, environment);
            _cabinWindow.FormClosed += (_, _) => _cabinWindow = null;
            SyncCabinWindow();
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось открыть окно-зеркало кабины: " + ex.Message);
        }
    }

    private void SyncCabinWindow()
    {
        if (_cabinWindow is null || _cabinWindow.IsDisposed) return;
        try
        {
            if (!IsHandleCreated || !Visible || WindowState == FormWindowState.Minimized)
            {
                if (_cabinWindow.Visible) _cabinWindow.Hide();
                return;
            }
            var bounds = Bounds;
            if (!_cabinWindow.Visible)
            {
                _cabinWindow.Bounds = bounds;
                _cabinWindow.Show();
            }
            else if (_cabinWindow.Bounds != bounds)
            {
                _cabinWindow.Bounds = bounds;
            }
            // Keep the mirror behind the main window at all times. WGC captures
            // occluded windows, so the user still sees the normal interface.
            SetWindowPos(_cabinWindow.Handle, new IntPtr(HwndBottom), 0, 0, 0, 0,
                SwpNoSize | SwpNoMove | SwpNoActivate);
        }
        catch { /* mirror is optional; never break the main window because of it */ }
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userData = Path.Combine(_host.Paths.DataDir, "WebView2");
            Directory.CreateDirectory(userData);
            // Keep the map animating while ETS 2 is in front of RouteDeck. Chromium
            // normally throttles rAF to ~1 fps for an occluded/minimized window; at
            // 80+ km/h the marker then advanced only a few times per second and looked
            // like a collapsing frame rate (especially in the in-cabin mirror).
            var browserArguments =
                "--disable-background-timer-throttling --disable-backgrounding-occluded-windows " +
                "--disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion";
            var extraArguments = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
            if (!string.IsNullOrWhiteSpace(extraArguments)) browserArguments += " " + extraArguments;
            var environmentOptions = new CoreWebView2EnvironmentOptions
            {
                AdditionalBrowserArguments = browserArguments,
            };
            var environment = await CoreWebView2Environment.CreateAsync(null, userData, environmentOptions);
            _environment = environment;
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
            // Shared memory is the reliable primary path: WGC can freeze on its
            // first frame when ETS 2 is fullscreen (or the window is covered /
            // moved to another monitor). The native bridge still keeps WGC as
            // an automatic fallback. ROUTEDECK_SHARED_FRAMES=0 is a debug escape
            // hatch to go back to WGC-only capture.
            if (Environment.GetEnvironmentVariable("ROUTEDECK_SHARED_FRAMES") == "0")
                Log.Info("Мост в кабину: shared-memory отключён переменной ROUTEDECK_SHARED_FRAMES=0; используется только WGC-захват окна.");
            else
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
            // Capture is asynchronous and guarded by _frameCaptureBusy. Keep the
            // mirror cost modest when the user is watching the window itself.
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
                if (!TryParkBehindGame())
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
            case "check-update":
                _ = CheckForUpdatesAsync(true);
                break;
            case "report-bug":
                ShowBugReport();
                break;
            case "drag":
                if (WindowState == FormWindowState.Maximized) return;
                ReleaseCapture();
                SendMessage(Handle, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
                break;
        }
    }

    private void ShowBugReport()
    {
        try
        {
            using var dialog = new BugReportDialog(_host.Paths);
            dialog.ShowDialog(this);
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось открыть окно сообщения о баге: " + ex.Message);
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmSysCommand && ((m.WParam.ToInt64() & 0xFFF0) == ScMinimize))
        {
            if (TryParkBehindGame())
            {
                m.Result = IntPtr.Zero;
                return;
            }
        }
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
