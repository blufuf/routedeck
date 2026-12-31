using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using RouteDeck.Core;

namespace RouteDeck;

/// <summary>
/// Off-screen mirror window used only as the source for the in-cabin display.
/// It renders the same web app with &amp;cabin=1, which applies the enlarged-HUD
/// layout. It sits directly behind the main RouteDeck window (same bounds), so
/// the user sees the normal interface on the desktop while WGC captures this
/// window for the ETS 2 GPS texture.
/// </summary>
public sealed class CabinWindow : Form
{
    private readonly AppHost _host;
    private readonly CoreWebView2Environment _environment;
    private readonly WebView2 _webView;
    private bool _navigationLogged;

    public CabinWindow(AppHost host, CoreWebView2Environment environment)
    {
        _host = host;
        _environment = environment;
        Text = "RouteDeck Cabin";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        MinimizeBox = false;
        MaximizeBox = false;
        ControlBox = false;
        BackColor = Color.FromArgb(11, 13, 18);
        AutoScaleMode = AutoScaleMode.None;
        Size = new Size(1280, 720);
        KeyPreview = false;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(11, 13, 18),
        };
        Controls.Add(_webView);
        Load += async (_, _) => await InitializeAsync();
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW: no taskbar / alt-tab entry
            return cp;
        }
    }

    private async Task InitializeAsync()
    {
        try
        {
            await _webView.EnsureCoreWebView2Async(_environment);
            var core = _webView.CoreWebView2;
            var settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.NavigationCompleted += (_, e) =>
            {
                if (!_navigationLogged)
                {
                    _navigationLogged = true;
                    if (e.IsSuccess) Log.Info("Экран кабины: окно зеркала готово.");
                    else Log.Warn("Экран кабины: ошибка загрузки зеркала " + e.WebErrorStatus);
                }
            };
            core.Navigate(_host.Urls.LocalUrl + "&desktop=1&cabin=1");
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось инициализировать окно-зеркало кабины: " + ex.Message);
        }
    }
}
