using System.Diagnostics;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace RouteDeck.Core;

/// <summary>
/// Launches the bundled local Node.js map sidecar (loopback only) and exposes its search and
/// route graph through IRouter. If Node or the graph files are missing, TryCreate returns null and
/// the app keeps the no-routing fallback instead of failing to start.
/// </summary>
public sealed class NodeMapClient : IRouter, IAsyncDisposable
{
    private readonly AppPaths _paths;
    private readonly string _nodeExe;
    private readonly string _script;
    private readonly SemaphoreSlim _startGate = new(1, 1);
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive = true };
    private readonly StringBuilder _stderrTail = new();
    private readonly object _tailGate = new();

    private Process? _process;
    private HttpClient? _http;
    private int _port;
    private bool _disposed;
    private string? _lastStartError;

    public string Name => "ets2-local-graph";
    public bool IsAvailable => !_disposed && _process is { HasExited: false } && _port > 0 && _http is not null &&
                               File.Exists(Path.Combine(_paths.MapsDir, "local_ets2", "route-graph-local_ets2-v3.bin"));

    private NodeMapClient(AppPaths paths, string nodeExe, string script)
    {
        _paths = paths;
        _nodeExe = nodeExe;
        _script = script;
    }

    public static NodeMapClient? TryCreate(AppPaths paths)
    {
        try
        {
            var graph = Path.Combine(paths.MapsDir, "local_ets2", "route-graph-local_ets2-v3.bin");
            if (!File.Exists(graph)) return null;
            var node = FindUp(paths.AppRoot, Path.Combine("runtime", "node", "node.exe")) ??
                       FindUp(paths.AppRoot, Path.Combine("vendor", "node", "node.exe"));
            if (node is null) return null;
            var script = FindUp(paths.AppRoot, Path.Combine("runtime", "map-service", "roaddeck-map-service.mjs"));
            if (script is null) return null;
            return new NodeMapClient(paths, node, script);
        }
        catch (Exception ex)
        {
            Log.Warn("Не удалось подготовить локальный сервис маршрутов: " + ex.Message);
            return null;
        }
    }

    private static string? FindUp(string start, string relative)
    {
        var dir = new DirectoryInfo(start);
        for (var i = 0; i < 7 && dir is not null; i++, dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, relative);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    public async Task<bool> StartAsync(CancellationToken ct = default)
    {
        return await EnsureStartedAsync(ct).ConfigureAwait(false);
    }

    private async Task<bool> EnsureStartedAsync(CancellationToken ct)
    {
        if (IsAvailable) return true;
        if (_disposed) return false;
        await _startGate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (IsAvailable) return true;
            StopProcess();
            lock (_tailGate) { _stderrTail.Clear(); }
            _lastStartError = null;

            var psi = new ProcessStartInfo
            {
                FileName = _nodeExe,
                WorkingDirectory = Path.GetDirectoryName(_script)!,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            psi.ArgumentList.Add(_script);
            psi.ArgumentList.Add("--port");
            psi.ArgumentList.Add("0");
            psi.ArgumentList.Add("--data");
            psi.ArgumentList.Add(_paths.MapsDir);
            psi.ArgumentList.Add("--parent-pid");
            psi.ArgumentList.Add(Environment.ProcessId.ToString());
            psi.Environment["ROADDECK_MAP_DATA"] = _paths.MapsDir;

            var process = new Process { StartInfo = psi, EnableRaisingEvents = true };
            if (!process.Start()) throw new InvalidOperationException("Node.js не запустился");
            _process = process;
            _ = Task.Run(() => DrainStderrAsync(process));

            string? firstLine;
            try
            {
                firstLine = await process.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(15), ct)
                    .ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                firstLine = null;
                _lastStartError = "сервис карты не ответил за 15 секунд";
            }
            if (string.IsNullOrWhiteSpace(firstLine))
            {
                _lastStartError ??= "сервис карты завершился при запуске";
                string tail;
                lock (_tailGate) tail = _stderrTail.ToString();
                Log.Warn($"Сервис карты не запустился: {_lastStartError}. {tail}");
                StopProcess();
                return false;
            }
            _ = Task.Run(() => DrainStdoutAsync(process));

            using var doc = JsonDocument.Parse(firstLine);
            if (!doc.RootElement.TryGetProperty("port", out var portEl) || !portEl.TryGetInt32(out var port) || port <= 0)
                throw new InvalidOperationException("Сервис карты не сообщил порт.");
            _port = port;
            _http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}/"), Timeout = TimeSpan.FromSeconds(35) };
            Log.Info($"Сервис карты запущен: 127.0.0.1:{port} (node {process.Id}), данные {_paths.MapsDir}.");
            return true;
        }
        catch (Exception ex)
        {
            _lastStartError = ex.Message;
            Log.Warn("Ошибка запуска локального сервиса карты: " + ex.Message);
            StopProcess();
            return false;
        }
        finally
        {
            _startGate.Release();
        }
    }

    private async Task DrainStdoutAsync(Process process)
    {
        try
        {
            while (await process.StandardOutput.ReadLineAsync().ConfigureAwait(false) is { } line)
                Log.Info("[map] " + line);
        }
        catch { /* process ended */ }
    }

    private async Task DrainStderrAsync(Process process)
    {
        try
        {
            while (await process.StandardError.ReadLineAsync().ConfigureAwait(false) is { } line)
            {
                lock (_tailGate)
                {
                    _stderrTail.AppendLine(line);
                    if (_stderrTail.Length > 8000) _stderrTail.Remove(0, _stderrTail.Length - 6000);
                }
                Log.Warn("[map] " + line);
            }
        }
        catch { /* process ended */ }
    }

    private void StopProcess()
    {
        try { _http?.Dispose(); } catch { /* ignore */ }
        _http = null;
        _port = 0;
        try
        {
            if (_process is { HasExited: false })
            {
                _process.Kill(entireProcessTree: true);
                _process.WaitForExit(1500);
            }
        }
        catch { /* ignore */ }
        try { _process?.Dispose(); } catch { /* ignore */ }
        _process = null;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (!await EnsureStartedAsync(ct).ConfigureAwait(false) || _http is null)
            throw new InvalidOperationException("Локальный сервис карты недоступен: " + (_lastStartError ?? "не удалось запустить Node.js."));
        try
        {
            return await _http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex)
        {
            throw new InvalidOperationException("Сервис карты не отвечает: " + ex.Message, ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException("Сервис карты не ответил вовремя.", ex);
        }
    }

    public async Task<IReadOnlyList<Place>> SearchAsync(string query, int limit, CancellationToken ct)
    {
        var url = $"/search?q={Uri.EscapeDataString(query ?? "")}&limit={Math.Clamp(limit, 1, 40)}";
        using var response = await SendAsync(new HttpRequestMessage(HttpMethod.Get, url), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(await ReadErrorAsync(response, ct).ConfigureAwait(false));
        var places = await response.Content.ReadFromJsonAsync<List<Place>>(_json, ct).ConfigureAwait(false);
        return places ?? new List<Place>();
    }

    public async Task<RouteResult?> RouteAsync(double fromX, double fromZ, double toX, double toZ, CancellationToken ct)
    {
        var payload = new { fromX, fromZ, toX, toZ, profile = "fastest" };
        using var request = new HttpRequestMessage(HttpMethod.Post, "/route")
        {
            Content = JsonContent.Create(payload, options: _json),
        };
        using var response = await SendAsync(request, ct).ConfigureAwait(false);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(await ReadErrorAsync(response, ct).ConfigureAwait(false));
        return await response.Content.ReadFromJsonAsync<RouteResult>(_json, ct).ConfigureAwait(false);
    }

    public async Task<Place?> FindPlaceAsync(string id, CancellationToken ct)
    {
        var url = $"/place?id={Uri.EscapeDataString(id ?? "")}";
        using var response = await SendAsync(new HttpRequestMessage(HttpMethod.Get, url), ct).ConfigureAwait(false);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(await ReadErrorAsync(response, ct).ConfigureAwait(false));
        return await response.Content.ReadFromJsonAsync<Place>(_json, ct).ConfigureAwait(false);
    }

    /// <summary>
    /// Asks the map sidecar which place the active job is heading to: the destination company in
    /// the destination city, or the city itself when that company is not on the map. A 404/400
    /// means "not resolvable" and yields null so the caller just skips the automatic route.
    /// </summary>
    public async Task<Place?> ResolveJobDestinationAsync(JobState job, CancellationToken ct)
    {
        if (job is null) return null;
        var cityId = (job.DestCityId ?? "").Trim();
        var company = (job.DestCompany ?? "").Trim();
        var cityName = (job.DestCity ?? "").Trim();
        var companyId = (job.DestCompanyId ?? "").Trim();
        if (cityId.Length == 0 && company.Length == 0 && cityName.Length == 0 && companyId.Length == 0) return null;

        var url = "/job-destination" +
                  $"?cityId={Uri.EscapeDataString(cityId)}" +
                  $"&company={Uri.EscapeDataString(company)}" +
                  $"&cityName={Uri.EscapeDataString(cityName)}" +
                  $"&companyId={Uri.EscapeDataString(companyId)}";
        using var response = await SendAsync(new HttpRequestMessage(HttpMethod.Get, url), ct).ConfigureAwait(false);
        if (response.StatusCode is System.Net.HttpStatusCode.NotFound or System.Net.HttpStatusCode.BadRequest)
        {
            Log.Warn("Пункт назначения заказа не разрешён на карте: " + await ReadErrorAsync(response, ct).ConfigureAwait(false));
            return null;
        }
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(await ReadErrorAsync(response, ct).ConfigureAwait(false));
        return await response.Content.ReadFromJsonAsync<Place>(_json, ct).ConfigureAwait(false);
    }

    private static async Task<string> ReadErrorAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        try
        {
            using var doc = JsonDocument.Parse(text);
            if (doc.RootElement.TryGetProperty("error", out var error)) return error.GetString() ?? text;
        }
        catch { /* not JSON */ }
        return string.IsNullOrWhiteSpace(text) ? $"Ошибка сервиса карты ({response.StatusCode})" : text;
    }

    public bool TryGameToLngLat(double x, double z, out double lng, out double lat)
    {
        try
        {
            var p = Ets2Projection.ToLngLat(x, z);
            lng = p.Lng;
            lat = p.Lat;
            return double.IsFinite(lng) && double.IsFinite(lat);
        }
        catch
        {
            lng = 0;
            lat = 0;
            return false;
        }
    }

    public bool TryLngLatToGame(double lng, double lat, out double x, out double z)
    {
        try
        {
            var p = Ets2Projection.FromLngLat(lng, lat);
            x = p.X;
            z = p.Z;
            return double.IsFinite(x) && double.IsFinite(z);
        }
        catch
        {
            x = 0;
            z = 0;
            return false;
        }
    }

    public bool TryHeadingToBearing(double x, double z, double heading, out double bearing)
    {
        bearing = 0;
        return false;
    }

    public async ValueTask DisposeAsync()
    {
        _disposed = true;
        await _startGate.WaitAsync().ConfigureAwait(false);
        try { StopProcess(); }
        finally
        {
            _startGate.Release();
            _startGate.Dispose();
        }
    }
}
