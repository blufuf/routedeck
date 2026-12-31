namespace RouteDeck.Core;

/// <summary>
/// Deterministic demo feed for UI tests and screenshots. It never runs unless --demo is passed.
/// The vehicle follows the active RouteDeck route when one exists, otherwise it idles at a
/// plausible starting point until the map layer supplies demo coordinates.
/// </summary>
public sealed class DemoSimulator : IDisposable
{
    private readonly AppHost _host;
    private readonly CancellationTokenSource _cts = new();
    private Task? _loop;
    private long _lastTick = Environment.TickCount64;
    private double _simTime;
    private double _progress;
    private double _routeLengthMeters;
    private double _remainingDisplayMeters;
    private string _routeKey = "";

    public DemoSimulator(AppHost host) => _host = host;

    public void Start()
    {
        _host.Telemetry.Update(s =>
        {
            s.Connected = true;
            s.Live = true;
            s.Source = "demo";
            s.X = 27642.97;
            s.Y = 0;
            s.Z = -21539.66;
            s.Heading = 322; // SCS convention: counter-clockwise from north
            s.HasPosition = true;
            s.SpeedKph = 82;
            s.LimitKph = 90;
            s.CruiseKph = 82;
            s.RouteDistanceKm = 186.4;
            s.RouteTimeMin = 168;
            s.FuelLiters = 412;
            s.FuelCapacityLiters = 580;
            s.Truck = "Volvo FH6 Aero";
            s.TruckMake = "Volvo";
            s.TruckModel = "FH6 Aero";
            s.Job.Active = true;
            s.Job.Cargo = "Электрооборудование";
            s.Job.SourceCity = "Гданьск";
            s.Job.SourceCompany = "Polaris Lines";
            s.Job.DestCity = "Берлин";
            s.Job.DestCompany = "Tradeaux";
            s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            s.Paused = false;
        });
        _loop = Task.Run(() => LoopAsync(_cts.Token));
    }

    private async Task LoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(100, ct).ConfigureAwait(false);
                Tick();
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { Log.Warn("Демо-симулятор: " + ex.Message); }
        }
    }

    private void Tick()
    {
        var now = Environment.TickCount64;
        var dt = Math.Clamp((now - _lastTick) / 1000.0, 0, 0.5);
        _lastTick = now;
        _simTime += dt;

        var nav = _host.Navigation.Snapshot();
        if (nav.Active && nav.Route is { Geometry.Count: > 1 } route)
        {
            var key = nav.Destination?.Id + ":" + route.DistanceMeters;
            if (key != _routeKey)
            {
                _routeKey = key;
                _progress = 0;
                _routeLengthMeters = 0;
                for (var i = 1; i < route.Geometry.Count; i++)
                    _routeLengthMeters += Haversine(route.Geometry[i - 1], route.Geometry[i]);
                _routeLengthMeters = Math.Max(1, _routeLengthMeters);
                _remainingDisplayMeters = route.DistanceMeters > 0 ? route.DistanceMeters : _routeLengthMeters;
            }

            var speed = _progress >= 1 ? 0 : 82 + 4 * Math.Sin(_simTime / 2.7);
            // ETS2 compresses the map ~19x relative to truck metres: at 80 km/h
            // the map marker moves ~420 map-metres per second, while the displayed
            // route distance decreases at 80 km/h. The old 28 map-m/s made the
            // demo look ~15x slower than the real game.
            var realMps = speed / 3.6;
            const double gameMapScale = 19.0;
            _progress = Math.Min(1, _progress + dt * realMps * gameMapScale / _routeLengthMeters);
            _remainingDisplayMeters = Math.Max(0, _remainingDisplayMeters - realMps * dt);
            if (_progress >= 1) _remainingDisplayMeters = 0;
            var target = PointAlong(route.Geometry, _routeLengthMeters * _progress);
            var next = PointAlong(route.Geometry, Math.Min(_routeLengthMeters, _routeLengthMeters * _progress + 25));
            var heading = BearingDeg(target, next);
            var remaining = _remainingDisplayMeters;
            _host.Telemetry.Update(s =>
            {
                // Keep the last game coordinates in sync with the displayed route by asking the
                // route adapter for the game-space point. When unavailable, leave X/Z as-is.
                var (gx, gz) = Ets2Projection.FromLngLat(target[0], target[1]);
                s.X = gx;
                s.Z = gz;
                s.HasPosition = true;
                s.Heading = (360 - heading) % 360;
                s.SpeedKph = speed;
                s.LimitKph = speed > 0 ? 90 : 50;
                s.RouteDistanceKm = remaining / 1000.0;
                s.RouteTimeMin = remaining / 22.0 / 60.0;
                s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            });
            return;
        }

        // No route: drive a tiny smooth loop around the initial point.
        _host.Telemetry.Update(s =>
        {
            s.X = 27642.97 + 22 * Math.Sin(_simTime / 5);
            s.Z = -21539.66 + 36 * Math.Cos(_simTime / 6);
            s.Heading = (360 - (180 + 60 * Math.Sin(_simTime / 5))) % 360;
            s.SpeedKph = 78 + 3 * Math.Sin(_simTime / 2.3);
            s.LimitKph = 90;
            if (!s.Job.Active)
            {
                s.RouteDistanceKm = 0;
                s.RouteTimeMin = 0;
            }
            s.HasPosition = true;
            s.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        });
    }

    private static double[] PointAlong(List<double[]> geometry, double distance)
    {
        if (geometry.Count == 0) return new[] { 0.0, 0.0 };
        var remaining = distance;
        for (var i = 1; i < geometry.Count; i++)
        {
            var seg = Haversine(geometry[i - 1], geometry[i]);
            if (remaining <= seg && seg > 0)
            {
                var t = remaining / seg;
                return new[]
                {
                    geometry[i - 1][0] + (geometry[i][0] - geometry[i - 1][0]) * t,
                    geometry[i - 1][1] + (geometry[i][1] - geometry[i - 1][1]) * t,
                };
            }
            remaining -= seg;
        }
        return geometry[^1];
    }

    private static double BearingDeg(double[] a, double[] b)
    {
        // Geometry is [lng, lat]; MapLibre bearing is degrees clockwise from north.
        var lat1 = a[1] * Math.PI / 180;
        var lat2 = b[1] * Math.PI / 180;
        var dLon = (b[0] - a[0]) * Math.PI / 180;
        var y = Math.Sin(dLon) * Math.Cos(lat2);
        var x = Math.Cos(lat1) * Math.Sin(lat2) - Math.Sin(lat1) * Math.Cos(lat2) * Math.Cos(dLon);
        return (Math.Atan2(y, x) * 180 / Math.PI + 360) % 360;
    }

    public static double Haversine(double[] a, double[] b)
    {
        const double radius = 6_371_000;
        var lat1 = a[1] * Math.PI / 180;
        var lat2 = b[1] * Math.PI / 180;
        var dLat = lat2 - lat1;
        var dLon = (b[0] - a[0]) * Math.PI / 180;
        var h = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                Math.Cos(lat1) * Math.Cos(lat2) * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return 2 * radius * Math.Asin(Math.Min(1, Math.Sqrt(h)));
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _loop?.Wait(300); } catch { /* ignore */ }
        _cts.Dispose();
    }
}
