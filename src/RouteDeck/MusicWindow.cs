using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using RouteDeck.Core;

namespace RouteDeck;

/// <summary>
/// A dedicated WebView2 window for the official Yandex Music web player. Credentials and
/// subscription state stay inside the user's own WebView2 profile; RouteDeck never sees them.
/// </summary>
public sealed class MusicWindow : Form
{
    private readonly AppHost _host;
    private readonly WebView2 _webView;
    private const string MusicUrl = "https://music.yandex.ru/";

    public MusicWindow(AppHost host)
    {
        _host = host;
        Text = "Яндекс Музыка — RouteDeck";
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1180, 800);
        MinimumSize = new Size(820, 560);
        BackColor = Color.FromArgb(12, 12, 16);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(12, 12, 16),
        };
        Controls.Add(_webView);
        Load += async (_, _) => await InitializeAsync();
        FormClosed += (_, _) =>
        {
            try { _webView.Dispose(); } catch { /* ignore */ }
        };
    }

    private async Task InitializeAsync()
    {
        try
        {
            Directory.CreateDirectory(_host.Paths.MusicProfileDir);
            var env = await CoreWebView2Environment.CreateAsync(null, _host.Paths.MusicProfileDir);
            await _webView.EnsureCoreWebView2Async(env);
            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = true;
            core.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("ROUTEDECK_DEVTOOLS") == "1";
            core.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) &&
                    (uri.Host.EndsWith("yandex.ru", StringComparison.OrdinalIgnoreCase) ||
                     uri.Host.EndsWith("yandex.com", StringComparison.OrdinalIgnoreCase) ||
                     uri.Host.EndsWith("yandex.net", StringComparison.OrdinalIgnoreCase) ||
                     uri.Host.EndsWith("yastatic.net", StringComparison.OrdinalIgnoreCase)))
                {
                    core.Navigate(e.Uri);
                }
                else
                {
                    try { Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); } catch { /* ignore */ }
                }
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (!e.IsSuccess)
                    Log.Warn($"Веб-плеер Яндекс Музыки: навигация завершилась с ошибкой {e.WebErrorStatus}");
            };
            core.Navigate(MusicUrl);
        }
        catch (Exception ex)
        {
            Log.Error("Не удалось открыть встроенный веб-плеер Яндекс Музыки", ex);
            MessageBox.Show("Не удалось открыть встроенный веб-плеер:\n" + ex.Message +
                            "\n\nУстановленное приложение Яндекс Музыки при этом продолжит управляться из RouteDeck.",
                "RouteDeck", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
