using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebView2Probe;

internal sealed class ProbeOptions
{
    public string Url { get; private set; } = "https://music.yandex.ru/";
    public string OutFile { get; private set; } = Path.Combine("logs", "webview2", "music-yandex-ru.json");
    public string ScreenshotFile { get; private set; } = Path.Combine("logs", "webview2", "music-yandex-ru.png");
    public string ProfileDir { get; private set; } = Path.Combine(".local", "webview2-profile");
    public int WaitSeconds { get; private set; } = 10;
    public int NavigationTimeoutSeconds { get; private set; } = 40;
    public int HardTimeoutSeconds { get; private set; } = 120;

    public static ProbeOptions Parse(string[] args)
    {
        var o = new ProbeOptions();
        for (int i = 0; i < args.Length; i++)
        {
            string Next() => i + 1 < args.Length ? args[++i] : throw new ArgumentException("Missing value after " + args[i - 1]);
            switch (args[i])
            {
                case "--url": o.Url = Next(); break;
                case "--out": o.OutFile = Next(); break;
                case "--screenshot": o.ScreenshotFile = Next(); break;
                case "--profile": o.ProfileDir = Next(); break;
                case "--wait": o.WaitSeconds = int.Parse(Next()); break;
                case "--nav-timeout": o.NavigationTimeoutSeconds = int.Parse(Next()); break;
                case "--hard-timeout": o.HardTimeoutSeconds = int.Parse(Next()); break;
                default: throw new ArgumentException("Unknown argument: " + args[i]);
            }
        }
        return o;
    }
}

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        ProbeOptions options;
        try
        {
            options = ProbeOptions.Parse(args);
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "WebView2Probe arguments", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 64;
        }

        using var form = new ProbeForm(options);
        Application.Run(form);
        return form.ExitCode;
    }
}

internal sealed class ProbeForm : Form
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly ProbeOptions _options;
    private readonly WebView2 _webView;
    private readonly List<string> _events = new();
    private readonly List<string> _documentResponses = new();
    private readonly TaskCompletionSource<bool> _navigationDone = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly System.Windows.Forms.Timer _hardTimer;
    private readonly DateTime _startedAt = DateTimeOffset.Now.UtcDateTime;
    private string? _lastNavigationSuccess;
    private bool _finished;
    private bool _reportWritten;

    public int ExitCode { get; private set; } = 1;

    public ProbeForm(ProbeOptions options)
    {
        _options = options;
        Text = "RoadDeck — WebView2 probe (закроется автоматически)";
        Width = 1280;
        Height = 860;
        StartPosition = FormStartPosition.CenterScreen;
        ShowInTaskbar = true;
        BackColor = Color.FromArgb(20, 20, 24);

        _webView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 20, 24) };
        Controls.Add(_webView);

        _hardTimer = new System.Windows.Forms.Timer { Interval = Math.Max(5, options.HardTimeoutSeconds) * 1000 };
        _hardTimer.Tick += (_, _) =>
        {
            _hardTimer.Stop();
            AddEvent("hard-timeout: closing the probe window");
            Finish(4, "hard timeout");
        };

        Shown += async (_, _) => await RunProbeAsync();
        FormClosing += (_, _) => _hardTimer.Stop();
    }

    private void AddEvent(string text)
    {
        _events.Add(DateTime.Now.ToString("HH:mm:ss.fff") + " " + text);
    }

    private async Task RunProbeAsync()
    {
        _hardTimer.Start();
        try
        {
            var profile = Path.GetFullPath(_options.ProfileDir);
            var outFile = Path.GetFullPath(_options.OutFile);
            var screenshotFile = Path.GetFullPath(_options.ScreenshotFile);
            Directory.CreateDirectory(profile);
            Directory.CreateDirectory(Path.GetDirectoryName(outFile)!);
            Directory.CreateDirectory(Path.GetDirectoryName(screenshotFile)!);

            AddEvent("profile=" + profile);
            AddEvent("requestedUrl=" + _options.Url);
            var environment = await CoreWebView2Environment.CreateAsync(null, profile, new CoreWebView2EnvironmentOptions());
            AddEvent("environment created; browser=" + environment.BrowserVersionString);
            await _webView.EnsureCoreWebView2Async(environment);
            var core = _webView.CoreWebView2;

            core.SourceChanged += (_, _) => AddEvent("sourceChanged host=" + HostOf(core.Source));
            core.NavigationStarting += (_, e) => AddEvent("navigationStarting " + SafeUrlForLog(e.Uri));
            core.NavigationCompleted += (_, e) =>
            {
                AddEvent("navigationCompleted success=" + e.IsSuccess + " error=" + e.WebErrorStatus + " host=" + HostOf(core.Source));
                _lastNavigationSuccess = e.IsSuccess.ToString();
                _navigationDone.TrySetResult(e.IsSuccess);
            };
            core.WebResourceResponseReceived += (_, e) =>
            {
                try
                {
                    var uri = e.Request.Uri;
                    if (Uri.TryCreate(uri, UriKind.Absolute, out var u) &&
                        (u.Host.Equals("music.yandex.ru", StringComparison.OrdinalIgnoreCase) ||
                         u.Host.Equals("music.yandex.com", StringComparison.OrdinalIgnoreCase)) &&
                        (u.AbsolutePath == "/" || u.AbsolutePath.Length == 0))
                    {
                        string line = "document " + u.GetLeftPart(UriPartial.Authority) + "/ -> HTTP " + e.Response.StatusCode;
                        lock (_documentResponses)
                        {
                            if (!_documentResponses.Contains(line)) _documentResponses.Add(line);
                        }
                        AddEvent(line);
                    }
                }
                catch (Exception ex)
                {
                    AddEvent("resource-inspector error " + ex.GetType().Name);
                }
            };
            core.ProcessFailed += (_, e) => AddEvent("processFailed kind=" + e.ProcessFailedKind);

            core.Navigate(_options.Url);
            var completed = await Task.WhenAny(_navigationDone.Task, Task.Delay(TimeSpan.FromSeconds(_options.NavigationTimeoutSeconds)));
            if (completed != _navigationDone.Task)
            {
                Finish(3, "navigation timed out");
                return;
            }

            bool navOk = await _navigationDone.Task;
            if (!navOk)
            {
                Finish(2, "navigation failed: " + _lastNavigationSuccess);
                return;
            }

            AddEvent("post-load wait " + _options.WaitSeconds + " s");
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(0, _options.WaitSeconds)));

            // Start the non-blocking EME probe first, then collect everything
            // after a short pause. No login, cookies, localStorage or request
            // headers are read or logged.
            var started = await core.ExecuteScriptAsync(BasicProbeScript);
            if (!string.Equals(started, "\"started\"", StringComparison.Ordinal))
                AddEvent("basic-probe unexpected start result length=" + (started?.Length ?? 0));
            await Task.Delay(1200);

            string collectedRaw = await core.ExecuteScriptAsync(CollectProbeScript);
            string? collected = JsonSerializer.Deserialize<string>(collectedRaw);
            JsonElement? page = null;
            if (!string.IsNullOrWhiteSpace(collected))
            {
                using var doc = JsonDocument.Parse(collected);
                page = doc.RootElement.Clone();
            }

            string finalSource = core.Source;
            string finalTitle = core.DocumentTitle;
            AddEvent("finalSourceHost=" + HostOf(finalSource));

            bool screenshotOk = false;
            try
            {
                await using var fs = new FileStream(screenshotFile, FileMode.Create, FileAccess.Write, FileShare.Read);
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                screenshotOk = true;
                AddEvent("screenshot saved (" + new FileInfo(screenshotFile).Length + " bytes)");
            }
            catch (Exception ex)
            {
                AddEvent("screenshot failed: " + ex.GetType().Name + ": " + ex.Message);
            }

            bool loginPrompt = false;
            if (page is { } p && p.TryGetProperty("basic", out var basic) &&
                basic.ValueKind == JsonValueKind.Object &&
                basic.TryGetProperty("loginPromptCount", out var loginCount) &&
                loginCount.ValueKind == JsonValueKind.Number)
            {
                loginPrompt = loginCount.GetInt32() > 0;
            }

            var report = new
            {
                ok = true,
                error = (string?)null,
                url = _options.Url,
                finalSourceHost = HostOf(finalSource),
                finalSourcePath = PathOf(finalSource),
                documentTitle = finalTitle,
                startedAtUtc = _startedAt,
                finishedAtUtc = DateTime.UtcNow,
                sdk = "Microsoft.Web.WebView2 1.0.4078.44",
                browserVersion = environment.BrowserVersionString,
                userDataFolder = profile,
                loginPromptDetected = loginPrompt,
                profilesNote = "Fresh dedicated WebView2 profile under research/music/.local; not shared with Edge or Yandex Music.",
                navigationSucceeded = true,
                documentResponses = _documentResponses,
                page,
                screenshot = new { path = screenshotFile, captured = screenshotOk },
                events = _events,
            };
            File.WriteAllText(outFile, JsonSerializer.Serialize(report, JsonOptions));
            _reportWritten = true;
            AddEvent("report written: " + outFile);
            ExitCode = 0;
            Finish(0, null);
        }
        catch (Exception ex)
        {
            AddEvent("exception " + ex.GetType().FullName + ": " + ex.Message);
            Finish(1, ex.GetType().Name + ": " + ex.Message);
        }
    }

    private void Finish(int exitCode, string? error)
    {
        if (_finished) return;
        _finished = true;
        ExitCode = exitCode;

        try
        {
            var outFile = Path.GetFullPath(_options.OutFile);
            if (!_reportWritten && Directory.Exists(Path.GetDirectoryName(outFile)))
            {
                var report = new
                {
                    ok = exitCode == 0,
                    error,
                    url = _options.Url,
                    finishedAtUtc = DateTime.UtcNow,
                    sdk = "Microsoft.Web.WebView2 1.0.4078.44",
                    loginPromptDetected = (bool?)null,
                    profilesNote = "Fresh dedicated WebView2 profile under research/music/.local; not shared with Edge or Yandex Music.",
                    events = _events,
                };
                File.WriteAllText(outFile, JsonSerializer.Serialize(report, JsonOptions));
            }
        }
        catch
        {
            // Best-effort failure log. Never throw while closing the form.
        }

        _hardTimer.Stop();
        BeginInvoke(new Action(Close));
    }

    private static string HostOf(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.Host : "";

    private static string PathOf(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.AbsolutePath : "";

    // Never log query strings or fragments: they may contain tracking or auth data.
    private static string SafeUrlForLog(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.GetLeftPart(UriPartial.Authority) + u.AbsolutePath : "(unparseable)";

    private const string BasicProbeScript = """
        (() => {
          const v = document.createElement('video');
          const a = document.createElement('audio');
          const text = (document.body && document.body.innerText) || '';
          const normalize = t => (t || '').trim().toLowerCase().replace(/\s+/g, ' ');
          const labels = Array.from(document.querySelectorAll('button, a, [role="button"]'))
            .map(el => (el.innerText || el.getAttribute('aria-label') || '').trim())
            .filter(t => t && t.length < 80);
          const loginRe = /^(войти|log in|sign in)/i;
          const loginLabels = [...new Set(labels.filter(t => loginRe.test(normalize(t))))].slice(0, 6);
          const signupLabels = [...new Set(labels.filter(t => /регистрац|sign up/i.test(normalize(t))))].slice(0, 6);
          const loginTextMatches = text.match(/(войти|log in|sign in)/ig) || [];
          const signupTextMatches = text.match(/(регистрац|sign up)/ig) || [];
          let metadata = null;
          try {
            if (navigator.mediaSession && navigator.mediaSession.metadata) {
              metadata = { title: navigator.mediaSession.metadata.title, artist: navigator.mediaSession.metadata.artist };
            }
          } catch (e) { metadata = 'error'; }
          const hasMse = typeof MediaSource !== 'undefined';
          window.__rdProbeBasic = {
            hrefHost: location.host,
            hrefPath: location.pathname,
            title: document.title,
            readyState: document.readyState,
            lang: document.documentElement.lang,
            userAgent: navigator.userAgent,
            language: navigator.language,
            online: navigator.onLine,
            visibility: document.visibilityState,
            isSecureContext: window.isSecureContext,
            hasMediaSession: 'mediaSession' in navigator,
            hasMediaSource: hasMse,
            bodyTextLength: text.length,
            audioElementCount: document.querySelectorAll('audio').length,
            videoElementCount: document.querySelectorAll('video').length,
            buttonLinkCount: labels.length,
            loginPromptCount: loginTextMatches.length,
            signupTextMatches: signupTextMatches.length,
            loginLabels: loginLabels,
            signupLabels: signupLabels,
            mediaSessionMetadata: metadata,
            codecs: {
              mp3: a.canPlayType('audio/mpeg'),
              aac: a.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
              opusWebm: a.canPlayType('audio/webm; codecs="opus"'),
              oggVorbis: a.canPlayType('audio/ogg; codecs="vorbis"'),
              hls: a.canPlayType('application/vnd.apple.mpegurl'),
              mp4Video: v.canPlayType('video/mp4; codecs="avc1.42E01E"'),
              mseAac: hasMse && MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'),
              mseMp3: hasMse && MediaSource.isTypeSupported('audio/mpeg'),
            },
          };
          window.__rdProbeEme = null;
          if (typeof navigator.requestMediaKeySystemAccess === 'function') {
            (async () => {
              const configs = [{
                initDataTypes: ['cenc'],
                audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"', robustness: 'SW_SECURE_CRYPTO' }],
              }];
              const result = {};
              for (const pair of [['widevine', 'com.widevine.alpha'], ['playready', 'com.microsoft.playready'], ['clearkey', 'org.w3.clearkey']]) {
                try {
                  await navigator.requestMediaKeySystemAccess(pair[1], configs);
                  result[pair[0]] = 'available';
                } catch (e) {
                  result[pair[0]] = 'unavailable:' + ((e && e.name) || 'Error');
                }
              }
              window.__rdProbeEme = result;
            })();
          }
          return 'started';
        })()
        """;

    private const string CollectProbeScript = """
        (() => JSON.stringify({ basic: window.__rdProbeBasic || null, eme: window.__rdProbeEme }))()
        """;
}
