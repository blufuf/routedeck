using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace RouteDeck.Core;

/// <summary>
/// Listens for local telemetry from the RouteDeck ETS2 bridge (UDP 48156) and, when free,
/// from the TruckOS-compatible Prism plugin (UDP 48152). All parsing is defensive: a broken
/// packet must never interrupt the UDP loop or the UI.
/// </summary>
public sealed class TelemetryService : IAsyncDisposable
{
    public const int PrimaryPort = 48156;
    public const int CompatibilityPort = 48152;
    private static readonly TimeSpan StaleAfter = TimeSpan.FromSeconds(3.5);

    private readonly object _gate = new();
    private readonly TelemetryState _state = new();
    private readonly List<UdpClient> _listeners = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly List<Task> _loops = new();
    private bool _started;

    public event Action? Changed;

    public bool IsDemo { get; }
    /// <summary>UDP port this instance listens on for RouteDeckBridge packets (default 48156).</summary>
    public int TelemetryPort { get; }

    public TelemetryService(bool demo, int telemetryPort = PrimaryPort)
    {
        IsDemo = demo;
        TelemetryPort = telemetryPort is > 0 and < 65536 ? telemetryPort : PrimaryPort;
        if (demo)
        {
            _state.Source = "demo";
            _state.Connected = true;
            _state.Live = true;
            _state.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
    }

    public void Start()
    {
        if (_started || IsDemo) return;
        _started = true;

        Bind(TelemetryPort, "RouteDeckBridge");
        // Compatibility is best-effort: another ETS 2 companion app may already own this port.
        Bind(CompatibilityPort, "PrismTruckOS");
    }

    private void Bind(int port, string source)
    {
        try
        {
            var client = new UdpClient(AddressFamily.InterNetwork);
            client.Client.Bind(new IPEndPoint(IPAddress.Loopback, port));
            _listeners.Add(client);
            _loops.Add(Task.Run(() => ReceiveLoopAsync(client, source, _cts.Token)));
            Log.Info($"Телеметрия: слушаю UDP 127.0.0.1:{port} ({source}).");
        }
        catch (SocketException ex)
        {
            Log.Warn($"UDP-порт {port} недоступен ({ex.SocketErrorCode}); источник {source} отключён.");
        }
        catch (Exception ex)
        {
            Log.Warn($"Не удалось открыть UDP {port}: {ex.Message}");
        }
    }

    private async Task ReceiveLoopAsync(UdpClient client, string source, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var result = await client.ReceiveAsync(ct).ConfigureAwait(false);
                if (result.Buffer.Length == 0) continue;
                var text = Encoding.UTF8.GetString(result.Buffer);
                ApplyPacket(text, source);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch (Exception ex)
            {
                Log.Warn($"Ошибка приёма телеметрии ({source}): {ex.Message}");
                try { await Task.Delay(250, ct).ConfigureAwait(false); } catch { break; }
            }
        }
    }

    public void ApplyPacket(string text, string source = "manual")
    {
        try
        {
            if (text.StartsWith("ROUTEDECK_TELEMETRY", StringComparison.OrdinalIgnoreCase))
            {
                var brace = text.IndexOf('{');
                if (brace < 0) return;
                using var doc = JsonDocument.Parse(text[brace..]);
                if (doc.RootElement.ValueKind != JsonValueKind.Object) return;
                Update(s =>
                {
                    ApplyJson(s, doc.RootElement);
                    s.Source = source;
                    s.Connected = true;
                    s.Live = !s.Paused;
                    s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    s.LastPacketTick = Environment.TickCount64;
                });
            }
            else if (text.StartsWith("TRUCKOS_TELEMETRY", StringComparison.OrdinalIgnoreCase))
            {
                ApplyTruckOs(text, source);
            }
            else if (text.TrimStart().StartsWith('{'))
            {
                // Plain JSON is accepted for diagnostics and tests.
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.ValueKind != JsonValueKind.Object) return;
                Update(s =>
                {
                    ApplyJson(s, doc.RootElement);
                    s.Source = source;
                    s.Connected = true;
                    s.Live = !s.Paused;
                    s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    s.LastPacketTick = Environment.TickCount64;
                });
            }
        }
        catch (Exception ex)
        {
            Log.Warn($"Отброшен некорректный пакет телеметрии ({source}): {ex.Message}");
        }
    }

    private void ApplyTruckOs(string text, string source)
    {
        var v = text.Split(',');
        if (v.Length < 7) return;
        if (!TryNumber(v[1], out var x) || !TryNumber(v[2], out var y) || !TryNumber(v[3], out var z) ||
            !TryNumber(v[4], out var heading) || !TryNumber(v[5], out var speed) || !TryNumber(v[6], out var limit))
            return;

        Update(s =>
        {
            s.X = x;
            s.Y = y;
            s.Z = z;
            s.Heading = heading;
            s.SpeedKph = Math.Max(0, speed);
            s.LimitKph = Math.Max(0, limit);
            s.HasPosition = true;
            if (v.Length >= 9)
            {
                if (TryNumber(v[7], out var distance) && distance >= 0 && distance < 100_000) s.RouteDistanceKm = distance;
                if (TryNumber(v[8], out var time) && time >= 0 && time < 1_000_000) s.RouteTimeMin = time;
            }
            if (v.Length >= 20)
            {
                if (double.TryParse(v[19], NumberStyles.Float, CultureInfo.InvariantCulture, out var scale) && scale > 0 && scale < 1000)
                    s.LocalScale = scale;
                s.Job.Active = v[10] == "1";
                if (s.Job.Active)
                {
                    s.Job.SourceCityId = DecodeB64(v[11]);
                    s.Job.SourceCity = DecodeB64(v[12]);
                    s.Job.SourceCompany = DecodeB64(v[14]);
                    s.Job.DestCityId = DecodeB64(v[15]);
                    s.Job.DestCity = DecodeB64(v[16]);
                    s.Job.DestCompany = DecodeB64(v[18]);
                }
            }
            s.Source = source;
            s.Connected = true;
            s.Live = true;
            s.Paused = false;
            s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            s.LastPacketTick = Environment.TickCount64;
        });
    }

    private static void ApplyJson(TelemetryState s, JsonElement root)
    {
        var map = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
        foreach (var p in root.EnumerateObject()) map[p.Name] = p.Value;

        double D(params string[] keys)
        {
            foreach (var key in keys)
            {
                if (!map.TryGetValue(key, out var el)) continue;
                if (el.ValueKind == JsonValueKind.Number && el.TryGetDouble(out var d)) return d;
                if (el.ValueKind == JsonValueKind.String && TryNumber(el.GetString(), out d)) return d;
            }
            return double.NaN;
        }

        bool Has(params string[] keys) => keys.Any(map.ContainsKey);
        string S(params string[] keys)
        {
            foreach (var key in keys)
            {
                if (!map.TryGetValue(key, out var el)) continue;
                if (el.ValueKind == JsonValueKind.String) return el.GetString() ?? "";
                if (el.ValueKind == JsonValueKind.Number) return el.ToString();
            }
            return "";
        }
        bool B(bool fallback, params string[] keys)
        {
            foreach (var key in keys)
            {
                if (!map.TryGetValue(key, out var el)) continue;
                if (el.ValueKind is JsonValueKind.True or JsonValueKind.False) return el.GetBoolean();
                if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var i)) return i != 0;
            }
            return fallback;
        }

        if (Has("x")) s.X = D("x");
        if (Has("y")) s.Y = D("y");
        if (Has("z")) s.Z = D("z");
        if (Has("headingDeg", "heading", "headingDegrees")) s.Heading = D("headingDeg", "heading", "headingDegrees");
        if (Has("speedKph", "speed", "speedKmh")) s.SpeedKph = Math.Max(0, D("speedKph", "speed", "speedKmh"));
        if (Has("limitKph", "speedLimitKph", "speedLimit", "limit", "speedLimitKmh")) s.LimitKph = Math.Max(0, D("limitKph", "speedLimitKph", "speedLimit", "limit", "speedLimitKmh"));
        if (Has("cruiseKph", "cruiseControlKph", "cruiseSpeedKph")) s.CruiseKph = Math.Max(0, D("cruiseKph", "cruiseControlKph", "cruiseSpeedKph"));
        if (Has("routeDistanceKm", "routeDistance", "navigationDistanceKm")) s.RouteDistanceKm = Math.Max(0, D("routeDistanceKm", "routeDistance", "navigationDistanceKm"));
        if (Has("routeTimeMin", "routeTimeMinutes", "routeTime")) s.RouteTimeMin = Math.Max(0, D("routeTimeMin", "routeTimeMinutes", "routeTime"));
        if (Has("fuelLiters", "fuel")) s.FuelLiters = Math.Max(0, D("fuelLiters", "fuel"));
        if (Has("fuelCapacityLiters", "fuelCapacity")) s.FuelCapacityLiters = Math.Max(0, D("fuelCapacityLiters", "fuelCapacity"));
        if (Has("adBlueLiters")) s.AdBlueLiters = Math.Max(0, D("adBlueLiters"));
        if (Has("localScale")) { var sc = D("localScale"); if (double.IsFinite(sc) && sc > 0 && sc < 1000) s.LocalScale = sc; }
        if (Has("paused")) s.Paused = B(false, "paused");
        if (Has("odometerKm")) s.OdometerKm = Math.Max(0, D("odometerKm"));
        if (Has("gameTimeMinutes")) s.GameTimeMinutes = D("gameTimeMinutes");
        if (Has("truckName", "truck")) s.Truck = S("truckName", "truck");
        if (Has("truckMake", "truckMaker", "make")) s.TruckMake = S("truckMake", "truckMaker", "make");
        if (Has("truckModel", "model")) s.TruckModel = S("truckModel", "model");
        if (Has("gameTimeMinutes", "game_time")) s.GameTimeMinutes = D("gameTimeMinutes");

        if (Has("x", "z", "posX", "positionX"))
        {
            s.X = D("x", "posX", "positionX");
            s.Z = D("z", "posZ", "positionZ");
            s.HasPosition = true;
        }

        if (Has("jobActive", "job", "onJob"))
        {
            var wasActive = s.Job.Active;
            var active = B(false, "jobActive", "job", "onJob");
            if (!active) s.Job = new JobState();
            else if (!wasActive) s.Job = new JobState { Active = true };
            s.Job.Active = active;
        }
        if (Has("cargo", "cargoName")) s.Job.Cargo = S("cargo", "cargoName");
        if (Has("sourceCity")) s.Job.SourceCity = S("sourceCity");
        if (Has("sourceCityId")) s.Job.SourceCityId = S("sourceCityId");
        if (Has("sourceCompany")) s.Job.SourceCompany = S("sourceCompany");
        if (Has("destCity", "destinationCity")) s.Job.DestCity = S("destCity", "destinationCity");
        if (Has("destCityId", "destinationCityId")) s.Job.DestCityId = S("destCityId", "destinationCityId");
        if (Has("destCompany", "destinationCompany")) s.Job.DestCompany = S("destCompany", "destinationCompany");
        if (Has("destCompanyId", "destinationCompanyId")) s.Job.DestCompanyId = S("destCompanyId", "destinationCompanyId");
        if (Has("income", "jobIncome")) s.Job.Income = (long)D("income", "jobIncome");
    }

    private static string DecodeB64(string value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        try
        {
            var normalized = value.Replace('-', '+').Replace('_', '/');
            normalized = normalized.PadRight(normalized.Length + (4 - normalized.Length % 4) % 4, '=');
            return Encoding.UTF8.GetString(Convert.FromBase64String(normalized));
        }
        catch
        {
            return "";
        }
    }

    private static bool TryNumber(string? text, out double value) =>
        double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value);

    public void Update(Action<TelemetryState> mutate)
    {
        lock (_gate)
        {
            mutate(_state);
        }
        Changed?.Invoke();
    }

    public TelemetryState Snapshot()
    {
        TelemetryState copy;
        lock (_gate)
        {
            copy = _state.Clone();
            var tick = copy.LastPacketTick;
            var ageMs = tick == 0 ? double.MaxValue : Environment.TickCount64 - tick;
            if (!IsDemo && ageMs > StaleAfter.TotalMilliseconds)
            {
                copy.Connected = false;
                copy.Live = false;
            }
            copy.LastPacketTick = 0;
        }
        return copy;
    }

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        foreach (var listener in _listeners)
        {
            try { listener.Dispose(); } catch { /* ignore */ }
        }
        try { await Task.WhenAll(_loops).WaitAsync(TimeSpan.FromSeconds(1)).ConfigureAwait(false); }
        catch { /* shutdown best effort */ }
        _cts.Dispose();
    }
}
