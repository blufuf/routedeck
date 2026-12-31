using System.Diagnostics;
using RouteDeck.Core;
using RouteDeck.Web;

namespace RouteDeck;

/// <summary>Composition root shared by the desktop window and the local web server.</summary>
public sealed class AppHost : IAsyncDisposable
{
    public LaunchOptions Options { get; }
    public AppPaths Paths { get; }
    public AppConfig Config { get; private set; }
    public TelemetryService Telemetry { get; }
    public IRouter Router { get; private set; }
    public NavigationService Navigation { get; private set; }
    public IMusicService Music { get; private set; }
    public WebServer Server { get; private set; }
    public UrlInfo Urls { get; private set; }
    public string Version => UpdateService.CurrentVersionText();
    public string InstanceId { get; } = Guid.NewGuid().ToString("N");
    public int ActualPort { get; private set; }
    public bool HasDesktopForm { get; set; }

    public event Action? OpenMusicPlayerRequested;
    public event Action? StateChanged;

    private DemoSimulator? _demo;
    private CancellationTokenSource? _serverCts;
    private CancellationTokenSource? _navCts;
    private Task? _navMonitor;
    private readonly object _bearingGate = new();
    private bool _hasLastPosition;
    private double _lastLng, _lastLat, _lastBearing;

    private const int NavigationMonitorIntervalMs = 500;

    public AppHost(LaunchOptions options)
    {
        Options = options;
        Paths = AppPaths.Create(options);
        Log.Init(Paths.LogDir);
        Config = AppConfig.Load(Paths.ConfigFile, options);
        if (!string.IsNullOrWhiteSpace(Config.Ets2Path) && Directory.Exists(Path.Combine(Config.Ets2Path!, "bin", "win_x64")))
            Paths.GameDir = Config.Ets2Path!;
        else
        {
            Config.Ets2Path = Paths.GameDir;
            Config.Save(Paths.ConfigFile);
        }

        Telemetry = new TelemetryService(options.Demo, options.TelemetryPort ?? TelemetryService.PrimaryPort);
        Router = new UnavailableRouter();
        Navigation = new NavigationService(Telemetry, Router, Config.FollowVehicle);
        Music = new NullMusicService();
        Server = new WebServer(this);
        Urls = new UrlInfo();
        Telemetry.Changed += () => StateChanged?.Invoke();
    }

    public async Task StartAsync(CancellationToken ct = default)
    {
        Log.Info($"RouteDeck {Version} запускается. Папка данных: {Paths.DataDir}; карты: {Paths.MapsDir}; игра: {Paths.GameDir}; демо: {Options.Demo}.");
        SyncBundledPlugin();

        Router = RouterFactory.Create(Paths, Options);
        if (Router is NodeMapClient nodeRouter)
        {
            var ok = await nodeRouter.StartAsync(ct).ConfigureAwait(false);
            Log.Info(ok ? "Локальный граф маршрутов подключён." : "Локальный граф маршрутов не запустился — поиск и маршруты будут недоступны.");
        }
        Navigation = new NavigationService(Telemetry, Router, Config.FollowVehicle);
        Music = MusicFactory.Create(Paths, Config);
        Telemetry.Start();

        _serverCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        ActualPort = await Server.StartAsync(_serverCts.Token).ConfigureAwait(false);
        Config.Port = ActualPort;
        Config.Save(Paths.ConfigFile);
        Urls = NetworkInfo.GetUrls(ActualPort, Config.Token);
        Log.Info($"Телефонный адрес: {Urls.PrimaryLanUrl ?? "(локальная сеть не найдена)"}");

        if (Options.Demo)
        {
            _demo = new DemoSimulator(this);
            _demo.Start();
        }

        // Automatic routing: a new active job is routed once by its key; an active route is
        // rebuilt after a teleport. The monitor only reads telemetry snapshots, so it works
        // while the game is paused and never blocks the HTTP/WebSocket threads.
        _navCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        _navMonitor = Task.Run(() => NavigationMonitorAsync(_navCts.Token));

        try
        {
            var info = new
            {
                port = ActualPort,
                token = Config.Token,
                localUrl = Urls.LocalUrl,
                lanUrls = Urls.LanUrls,
                pid = Environment.ProcessId,
                startedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            };
            File.WriteAllText(Path.Combine(Paths.DataDir, "server.port"),
                System.Text.Json.JsonSerializer.Serialize(info));
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось записать server.port: " + ex.Message);
        }
    }

    /// <summary>
    /// The release archive contains native/RouteDeckBridge.dll. Copy it into the
    /// game's plugins folder when it is missing or differs from the installed one,
    /// so an app update also updates the bridge in the game. If ETS 2 is running
    /// the DLL is locked; the copy is skipped and retried on the next start.
    /// </summary>
    private void SyncBundledPlugin()
    {
        if (!Config.AutoInstallPlugin) return;
        try
        {
            var source = Path.Combine(Paths.AppRoot, "native", "RouteDeckBridge.dll");
            if (!File.Exists(source)) return;
            var pluginsDir = Paths.GamePluginsDir;
            if (!Directory.Exists(pluginsDir)) return;
            var destination = Path.Combine(pluginsDir, "RouteDeckBridge.dll");
            var sourceBytes = File.ReadAllBytes(source);
            var currentBytes = File.Exists(destination) ? File.ReadAllBytes(destination) : Array.Empty<byte>();
            var changed = false;
            if (!currentBytes.AsSpan().SequenceEqual(sourceBytes))
            {
                File.Copy(source, destination, true);
                changed = true;
            }
            // The bridge ships a default .ini (WGC frame source, 30 fps, telemetry).
            // Only create it when missing so a user's custom settings survive updates.
            var iniSource = Path.Combine(Paths.AppRoot, "native", "RouteDeckBridge.ini");
            var iniDestination = Path.Combine(pluginsDir, "RouteDeckBridge.ini");
            if (File.Exists(iniSource) && !File.Exists(iniDestination))
            {
                File.Copy(iniSource, iniDestination, true);
                changed = true;
            }
            if (changed)
                Log.Info("Плагин RouteDeckBridge.dll установлен или обновлён в папке игры.");
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось обновить RouteDeckBridge.dll в папке игры (возможно, игра запущена): " + ex.Message);
        }
    }

    public void SaveConfig() => Config.Save(Paths.ConfigFile);

    public AppState BuildState()
    {
        var telemetry = Telemetry.Snapshot();
        if (telemetry.HasPosition && Router.TryGameToLngLat(telemetry.X, telemetry.Z, out var lng, out var lat))
        {
            telemetry.Lng = lng;
            telemetry.Lat = lat;
            telemetry.HasMapPosition = true;
            lock (_bearingGate)
            {
                if (!_hasLastPosition)
                {
                    // SCS heading is 0..360° clockwise-from-north stored counter-clockwise:
                    // map bearing (clockwise from north) = 360 - headingDeg.
                    _lastBearing = ((360.0 - telemetry.Heading) % 360.0 + 360.0) % 360.0;
                }
                if (_hasLastPosition)
                {
                    var meters = DemoSimulator.Haversine(new[] { _lastLng, _lastLat }, new[] { lng, lat });
                    if (meters > 0.25) _lastBearing = Ets2Projection.BearingBetween(_lastLng, _lastLat, lng, lat);
                }
                _lastLng = lng;
                _lastLat = lat;
                _hasLastPosition = true;
                telemetry.Bearing = _lastBearing;
                telemetry.HasBearing = _hasLastPosition;
            }
        }
        return new AppState
        {
            Type = "state",
            ServerTime = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Telemetry = telemetry,
            Navigation = Navigation.Snapshot(),
            Music = Music.Snapshot(),
            Server = BuildServerInfo(),
        };
    }

    private ServerInfo BuildServerInfo()
    {
        var pluginPath = Path.Combine(Paths.GamePluginsDir, "RouteDeckBridge.dll");
        return new ServerInfo
        {
            Version = Version,
            Demo = Options.Demo,
            Desktop = HasDesktopForm,
            GameDir = Paths.GameDir,
            PluginInstalled = File.Exists(pluginPath),
            TelemetryPort = Telemetry.TelemetryPort,
            MapsDir = Paths.MapsDir,
            MapsAvailable = Router.IsAvailable,
            InstanceId = InstanceId,
        };
    }

    public BootstrapResponse BuildBootstrap()
    {
        return new BootstrapResponse
        {
            State = BuildState(),
            Urls = Urls,
            Theme = Config.Theme,
            Token = Config.Token,
            InstanceId = InstanceId,
        };
    }

    public void RequestOpenMusicPlayer()
    {
        if (OpenMusicPlayerRequested is not null)
        {
            OpenMusicPlayerRequested.Invoke();
            return;
        }
        try
        {
            Process.Start(new ProcessStartInfo("https://music.yandex.ru/") { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось открыть веб-плеер Яндекс Музыки: " + ex.Message);
        }
    }

    public void RefreshUrls()
    {
        Urls = NetworkInfo.GetUrls(ActualPort, Config.Token);
    }

    /// <summary>Used by --server-only diagnostics so LAN URLs remain visible in the log.</summary>
    public void LogUrls()
    {
        Log.Info("LOCAL_URL " + Urls.LocalUrl);
        foreach (var url in Urls.LanUrls) Log.Info("LAN_URL " + url);
    }

    private async Task NavigationMonitorAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Navigation.MonitorTickAsync(ct).ConfigureAwait(false);
                await Task.Delay(NavigationMonitorIntervalMs, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                Log.Warn("Монитор авто-маршрутизации: " + ex.Message);
                try { await Task.Delay(NavigationMonitorIntervalMs, ct).ConfigureAwait(false); } catch { break; }
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        _serverCts?.Cancel();
        _demo?.Dispose();
        _navCts?.Cancel();
        if (_navMonitor is not null)
        {
            try { await _navMonitor.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false); } catch { /* ignore */ }
        }
        Navigation.Dispose();
        try { await Server.DisposeAsync().ConfigureAwait(false); } catch { /* ignore */ }
        try { await Music.DisposeAsync().ConfigureAwait(false); } catch { /* ignore */ }
        try { await Telemetry.DisposeAsync().ConfigureAwait(false); } catch { /* ignore */ }
        if (Router is IAsyncDisposable rd) { try { await rd.DisposeAsync().ConfigureAwait(false); } catch { /* ignore */ } }
        try { File.Delete(Path.Combine(Paths.DataDir, "server.port")); } catch { /* ignore */ }
        _serverCts?.Dispose();
        _navCts?.Dispose();
        Log.Info("RouteDeck остановлен.");
    }
}

public static class RouterFactory
{
    public static IRouter Create(AppPaths paths, LaunchOptions options)
    {
        return NodeMapClient.TryCreate(paths) ?? (IRouter)new UnavailableRouter();
    }
}

public static class MusicFactory
{
    public static IMusicService Create(AppPaths paths, AppConfig config)
    {
        try
        {
            return new SmtcMusicService();
        }
        catch (Exception ex)
        {
            Log.Warn("Системный медиацентр недоступен: " + ex.Message);
            return new NullMusicService("Системный медиацентр Windows недоступен: " + ex.Message);
        }
    }
}
