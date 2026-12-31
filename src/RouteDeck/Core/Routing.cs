namespace RouteDeck.Core;

public interface IRouter
{
    string Name { get; }
    bool IsAvailable { get; }
    Task<IReadOnlyList<Place>> SearchAsync(string query, int limit, CancellationToken ct);
    Task<RouteResult?> RouteAsync(double fromX, double fromZ, double toX, double toZ, CancellationToken ct);
    Task<Place?> FindPlaceAsync(string id, CancellationToken ct);
    /// <summary>
    /// Resolves the destination of an active ETS2 job (destination company in the destination
    /// city, otherwise the destination city itself). Returns null when nothing matches the map.
    /// </summary>
    Task<Place?> ResolveJobDestinationAsync(JobState job, CancellationToken ct);
    bool TryGameToLngLat(double x, double z, out double lng, out double lat);
    bool TryLngLatToGame(double lng, double lat, out double x, out double z);
    bool TryHeadingToBearing(double x, double z, double heading, out double bearing);
}

/// <summary>Used until a compatible generated map and route graph are available.</summary>
public sealed class UnavailableRouter : IRouter
{
    public string Name => "unavailable";
    public bool IsAvailable => false;

    public Task<IReadOnlyList<Place>> SearchAsync(string query, int limit, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<Place>>(Array.Empty<Place>());

    public Task<RouteResult?> RouteAsync(double fromX, double fromZ, double toX, double toZ, CancellationToken ct) =>
        Task.FromResult<RouteResult?>(null);

    public Task<Place?> FindPlaceAsync(string id, CancellationToken ct) => Task.FromResult<Place?>(null);

    public Task<Place?> ResolveJobDestinationAsync(JobState job, CancellationToken ct) => Task.FromResult<Place?>(null);

    public bool TryGameToLngLat(double x, double z, out double lng, out double lat)
    {
        lng = 0;
        lat = 0;
        return false;
    }

    public bool TryLngLatToGame(double lng, double lat, out double x, out double z)
    {
        x = 0;
        z = 0;
        return false;
    }

    public bool TryHeadingToBearing(double x, double z, double heading, out double bearing)
    {
        bearing = 0;
        return false;
    }
}

/// <summary>
/// Owns the navigation state and all route builds (manual, automatic job route, teleport
/// reroute). Every build cancels the previous one and carries a sequence number, so a stale
/// result can never overwrite a newer manual/cancelled state. Route building is async and
/// never runs under the lock; AppHost.MonitorTickAsync is called from a single background loop.
/// </summary>
public sealed class NavigationService : IDisposable
{
    /// <summary>World-metre jump between two monitor ticks that is treated as a teleport.</summary>
    public const double TeleportThresholdMeters = 500;

    /// <summary>How long the new position is allowed to settle before the route is rebuilt.</summary>
    private static readonly TimeSpan TeleportDebounce = TimeSpan.FromSeconds(1.5);

    /// <summary>Retry delay after a transient local map-service failure.</summary>
    private const long AutoRouteRetryDelayMs = 3000;

    /// <summary>Off-route detection: rebuild once when the truck is far from the line, but do not
    /// loop forever if the router keeps snapping the start to the same distant graph road.</summary>
    private const double OffRouteThresholdMeters = 100;
    private const double OffRouteRetryMoveMeters = 40;
    private const long OffRouteDebounceMs = 2500;
    private const long OffRouteCooldownMs = 8000;


    private readonly object _gate = new();
    private readonly TelemetryService _telemetry;
    private readonly IRouter _router;
    private NavigationState _state;
    private CancellationTokenSource? _routeCts;
    private int _seq; // increments on every route request/cancel; completions with an older seq are ignored
    private string? _jobKey; // last active job key the automatic router has handled
    private long _autoRouteRetryAtMs;
    private string? _suppressedJobKey; // job key cancelled by the user: no auto route until the key changes
    private bool _positionKnown;
    private double _lastX, _lastZ;
    private bool _teleportPending;
    private long _teleportDueAtMs;
    private long _offRouteSinceMs;
    private long _lastOffRouteBuildMs;
    private bool _offRouteAttemptKnown;
    private double _lastOffRouteX, _lastOffRouteZ;
    // Map-metre offset between the requested origin and the route's snapped first point:
    // the off-route tolerance must be wider than this, otherwise a freshly built route that
    // starts at the nearest graph node would immediately look "left".
    private double _routeStartOffsetMeters;
    private bool _disposed;

    public NavigationService(TelemetryService telemetry, IRouter router, bool follow)
    {
        _telemetry = telemetry;
        _router = router;
        _state = new NavigationState { Follow = follow };
    }

    public string RouterName => _router.Name;
    public bool RouterAvailable => _router.IsAvailable;

    public Task<IReadOnlyList<Place>> SearchAsync(string query, int limit, CancellationToken ct) =>
        _router.SearchAsync(query, limit, ct);

    /// <summary>
    /// Stable identity of an active job: a new job (other cities, company or cargo) yields a
    /// different key, the same job keeps its key across telemetry ticks. Null when inactive.
    /// </summary>
    public static string? JobKeyOf(JobState? job)
    {
        if (job is null || !job.Active) return null;
        static string N(string? s) => (s ?? "").Trim();
        return string.Join("|",
            N(job.SourceCityId).ToLowerInvariant(),
            N(job.DestCityId).ToLowerInvariant(),
            N(job.Cargo),
            N(job.DestCompanyId).ToLowerInvariant(),
            N(job.DestCompany),
            N(job.SourceCity),
            N(job.DestCity));
    }

    /// <summary>Manual destination choice (POST /api/route). It wins over the automatic job route.</summary>
    public Task<NavigationState> SetDestinationAsync(Place destination, CancellationToken ct = default)
    {
        lock (_gate)
        {
            // A manual choice wins over the automatic job route, including
            // while a transient auto-route retry is waiting for the map service.
            _autoRouteRetryAtMs = 0;
            var jobKey = JobKeyOf(_telemetry.Snapshot().Job);
            if (jobKey is not null) _jobKey = jobKey;
        }
        return BuildRouteAsync(destination, "manual", "manual", null, ct);
    }

    /// <summary>
    /// One monitor tick (called ~every 500 ms): starts an automatic route for a new active job
    /// and rebuilds the active route after a teleport. Returns true when a build was started.
    /// </summary>
    public async Task<bool> MonitorTickAsync(CancellationToken ct = default)
    {
        var changed = await TryAutoRouteForJobAsync(ct).ConfigureAwait(false);
        var telemetry = _telemetry.Snapshot();
        changed |= await CheckTeleportAsync(telemetry, ct).ConfigureAwait(false);
        changed |= await CheckOffRouteAsync(telemetry, ct).ConfigureAwait(false);
        return changed;
    }

    /// <summary>
    /// Starts an automatic route when the active job's key differs from the last handled one.
    /// Runs at most once per job key: a manual route or a cancel is not overridden for the same
    /// job, while a new/changed job key is routed again. Safe to call on every telemetry tick.
    /// </summary>
    public async Task<bool> TryAutoRouteForJobAsync(CancellationToken ct = default)
    {
        var telemetry = _telemetry.Snapshot();
        var job = telemetry.Job;
        var key = JobKeyOf(job);
        int seq;
        lock (_gate)
        {
            if (_disposed) return false;
            if (key is null)
            {
                // The job ended: forget the processed and the suppressed key so the next job
                // (even an identical one) is routed again.
                _jobKey = null;
                _suppressedJobKey = null;
                _autoRouteRetryAtMs = 0;
                return false;
            }
            if (_suppressedJobKey is not null && _suppressedJobKey != key) _suppressedJobKey = null;
            if (key == _jobKey) return false;
            if (_suppressedJobKey == key)
            {
                _jobKey = key;
                return false;
            }
            if (!telemetry.HasPosition) return false; // retry as soon as the game reports a position
            if (!_router.IsAvailable)
            {
                _autoRouteRetryAtMs = Environment.TickCount64 + AutoRouteRetryDelayMs;
                Log.Warn("Авто-маршрут по заказу: локальная карта маршрутов недоступна.");
                return false;
            }
            if (Environment.TickCount64 < _autoRouteRetryAtMs) return false;
            _jobKey = key;
            _autoRouteRetryAtMs = 0;
            seq = _seq;
        }

        Place? destination;
        try
        {
            destination = await _router.ResolveJobDestinationAsync(job, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (Exception ex)
        {
            lock (_gate)
            {
                // Retry a transient map-service failure on a later monitor tick,
                // but only if a manual route/cancel did not happen meanwhile.
                if (_jobKey == key && _seq == seq)
                    _jobKey = null;
                _autoRouteRetryAtMs = Environment.TickCount64 + AutoRouteRetryDelayMs;
            }
            Log.Warn($"Не удалось определить пункт назначения заказа («{job.DestCity}» / «{job.DestCompany}»): {ex.Message}");
            return false;
        }

        if (destination is null)
        {
            Log.Warn($"Пункт назначения заказа не найден на карте: город «{job.DestCity}» (id «{job.DestCityId}»), " +
                     $"компания «{job.DestCompany}» (id «{job.DestCompanyId}»). Авто-маршрут не построен.");
            return false;
        }

        lock (_gate)
        {
            // Manual choice or cancel arrived while the destination was being resolved.
            if (_seq != seq) return false;
            if (_suppressedJobKey == key) return false;
        }

        await BuildRouteAsync(destination, "job", "job", key, ct, expectedSeq: seq).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// Detects a position jump (> TeleportThresholdMeters) while a route is active, waits for the
    /// debounce window (the game may still be loading, possibly paused) and then rebuilds the
    /// route to the same destination from the latest position. The new position is remembered
    /// immediately, so one jump causes at most one rebuild.
    /// </summary>
    private async Task<bool> CheckTeleportAsync(TelemetryState telemetry, CancellationToken ct)
    {
        if (!telemetry.HasPosition) return false;
        var x = telemetry.X;
        var z = telemetry.Z;
        Place? destination;
        string source, jobKey;
        int seq;
        lock (_gate)
        {
            if (_disposed) return false;
            if (!_positionKnown)
            {
                _positionKnown = true;
                _lastX = x;
                _lastZ = z;
                _teleportPending = false;
                return false;
            }
            var dx = x - _lastX;
            var dz = z - _lastZ;
            var jump = Math.Sqrt(dx * dx + dz * dz);
            // Always remember the newest position; a jump can therefore trigger only once.
            _lastX = x;
            _lastZ = z;

            var hasDestination = _state.Destination is not null && (_state.Active || _state.Status == "routing");
            if (jump > TeleportThresholdMeters)
            {
                if (hasDestination)
                {
                    _teleportPending = true;
                    _teleportDueAtMs = Environment.TickCount64 + (long)TeleportDebounce.TotalMilliseconds;
                    Log.Info($"Телепорт: позиция изменилась на {jump:F0} м; перестроение маршрута через {TeleportDebounce.TotalSeconds:F1} с.");
                }
                else
                {
                    _teleportPending = false;
                }
                return false;
            }

            if (!_teleportPending) return false;
            if (!_state.Active || _state.Destination is null)
            {
                // The route was cancelled/failed during the debounce window.
                _teleportPending = false;
                return false;
            }
            if (Environment.TickCount64 < _teleportDueAtMs) return false;

            _teleportPending = false;
            destination = _state.Destination;
            source = _state.Source ?? "manual";
            jobKey = source == "job" ? (_state.JobKey ?? "") : "";
            seq = _seq;
            Log.Info($"Телепорт: перестраиваю маршрут из [{x:F1}, {z:F1}] к «{destination.Name}».");
        }

        await BuildRouteAsync(destination, source, "reroute", jobKey.Length == 0 ? null : jobKey, ct,
            expectedSeq: seq, origin: new[] { x, z }).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// Rebuild the route when the truck has left its line. The attempt position is remembered so a
    /// router that has to snap to a road far from the truck cannot cause an endless reroute loop;
    /// a new attempt is made only after the truck has actually moved away.
    /// </summary>
    private async Task<bool> CheckOffRouteAsync(TelemetryState telemetry, CancellationToken ct)
    {
        if (!telemetry.HasPosition || !telemetry.Connected)
        {
            _offRouteSinceMs = 0;
            return false;
        }
        if (!_router.TryGameToLngLat(telemetry.X, telemetry.Z, out var lng, out var lat))
        {
            _offRouteSinceMs = 0;
            return false;
        }
        Place? destination;
        string source, jobKey;
        int seq;
        long now = Environment.TickCount64;
        lock (_gate)
        {
            if (_disposed || _teleportPending) return false;
            if (!_state.Active || _state.Destination is null || _state.Route?.Geometry is not { Count: > 1 } geometry)
            {
                _offRouteSinceMs = 0;
                return false;
            }
            var distance = DistanceMetersToRoute(lng, lat, geometry);
            var tolerance = Math.Max(OffRouteThresholdMeters, _routeStartOffsetMeters * 1.5 + 25);
            if (distance <= tolerance)
            {
                _offRouteSinceMs = 0;
                _offRouteAttemptKnown = false;
                return false;
            }
            if (_offRouteAttemptKnown
                && Math.Sqrt((telemetry.X - _lastOffRouteX) * (telemetry.X - _lastOffRouteX)
                    + (telemetry.Z - _lastOffRouteZ) * (telemetry.Z - _lastOffRouteZ)) < OffRouteRetryMoveMeters)
                return false;
            if (_offRouteSinceMs == 0)
            {
                _offRouteSinceMs = now;
                return false;
            }
            if (now - _offRouteSinceMs < OffRouteDebounceMs) return false;
            if (_lastOffRouteBuildMs != 0 && now - _lastOffRouteBuildMs < OffRouteCooldownMs) return false;
            _offRouteSinceMs = 0;
            _lastOffRouteBuildMs = now;
            _offRouteAttemptKnown = true;
            _lastOffRouteX = telemetry.X;
            _lastOffRouteZ = telemetry.Z;
            destination = _state.Destination;
            source = _state.Source ?? "manual";
            jobKey = source == "job" ? (_state.JobKey ?? "") : "";
            seq = _seq;
            Log.Info($"Уход с маршрута: текущая точка в {distance:F0} м от линии; перестраиваю маршрут к «{destination.Name}».");
        }
        await BuildRouteAsync(destination, source, "reroute", jobKey.Length == 0 ? null : jobKey, ct,
            expectedSeq: seq, origin: new[] { telemetry.X, telemetry.Z }).ConfigureAwait(false);
        return true;
    }

    /// <summary>Approximate distance in metres from a lng/lat point to a route polyline.</summary>
    private static double DistanceMetersToRoute(double lng, double lat, IReadOnlyList<double[]> geometry)
    {
        const double metersPerDegree = 111320.0;
        double cos = Math.Cos(lat * Math.PI / 180.0);
        double px = lng * cos * metersPerDegree, py = lat * metersPerDegree;
        double best = double.PositiveInfinity;
        for (int i = 1; i < geometry.Count; i++)
        {
            var a = geometry[i - 1];
            var b = geometry[i];
            if (a.Length < 2 || b.Length < 2) continue;
            double ax = a[0] * cos * metersPerDegree, ay = a[1] * metersPerDegree;
            double bx = b[0] * cos * metersPerDegree, by = b[1] * metersPerDegree;
            double dx = bx - ax, dy = by - ay;
            double len2 = dx * dx + dy * dy;
            double t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
            t = Math.Max(0, Math.Min(1, t));
            double qx = ax + dx * t, qy = ay + dy * t;
            double d = Math.Sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
            if (d < best) best = d;
        }
        return best;
    }

    /// <summary>
    /// Cancels the current route. If a job is active, its key is suppressed: the automatic
    /// router will not rebuild a route for that same job; a new/changed job key clears that.
    /// </summary>
    public NavigationState Cancel()
    {
        var jobKey = JobKeyOf(_telemetry.Snapshot().Job);
        lock (_gate)
        {
            _seq++;
            CancelRouteLocked();
            _teleportPending = false;
            _offRouteSinceMs = 0;
            _offRouteAttemptKnown = false;
            _routeStartOffsetMeters = 0;
            if (jobKey is not null) _suppressedJobKey = jobKey;
            _state = new NavigationState { Follow = _state.Follow };
            return Clone(_state);
        }
    }

    /// <summary>Builds (or fails to build) the route from `start` to `destination`.</summary>
    private async Task<NavigationState> BuildRouteAsync(Place destination, string source, string trigger, string? jobKey,
        CancellationToken ct, int? expectedSeq = null, double[]? origin = null)
    {
        var telemetry = _telemetry.Snapshot();
        var start = origin ?? new[] { telemetry.X, telemetry.Z };
        var hasPosition = origin is not null || telemetry.HasPosition;
        CancellationTokenSource cts;
        int seq;
        string? failure = null;
        lock (_gate)
        {
            if (expectedSeq.HasValue && _seq != expectedSeq.Value) return Clone(_state);
            if (_disposed) return Clone(_state);
            _teleportPending = false;
            if (hasPosition)
            {
                // The new route starts from this position: remember it as the last one so the
                // teleport detector does not fire again for a jump that this build already covers
                // (e.g. a teleport and a job change arriving in the same monitor tick).
                _positionKnown = true;
                _lastX = start[0];
                _lastZ = start[1];
            }
            if (!hasPosition)
                failure = "Нет координат от игры. Запустите ETS 2 и убедитесь, что плагин RouteDeckBridge установлен.";
            else if (!_router.IsAvailable)
                failure = "Локальная карта маршрутов ещё не подключена.";

            // Any new request (manual, job, reroute, or a failure) cancels the previous build.
            CancelRouteLocked();
            _seq++;
            seq = _seq;

            if (failure is not null)
            {
                _state = new NavigationState
                {
                    Follow = _state.Follow,
                    Destination = destination,
                    Active = false,
                    Status = "error",
                    Error = failure,
                    Source = source,
                    Trigger = trigger,
                    JobKey = jobKey,
                    Origin = start,
                };
                return Clone(_state);
            }

            _routeCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts = _routeCts;
            _state = new NavigationState
            {
                Follow = _state.Follow,
                Destination = destination,
                Active = false,
                Status = "routing",
                Source = source,
                Trigger = trigger,
                JobKey = jobKey,
                Origin = start,
            };
        }

        try
        {
            var route = await _router.RouteAsync(start[0], start[1], destination.X, destination.Z, cts.Token)
                .ConfigureAwait(false);
            lock (_gate)
            {
                if (seq != _seq) return Clone(_state);
                if (route is null || route.Geometry.Count < 2)
                {
                    _routeStartOffsetMeters = 0;
                    _state = new NavigationState
                    {
                        Follow = _state.Follow,
                        Destination = destination,
                        Active = false,
                        Status = "error",
                        Error = "Маршрут не найден. Попробуйте выбрать другой населённый пункт или объект рядом с дорогой.",
                        Source = source,
                        Trigger = trigger,
                        JobKey = jobKey,
                        Origin = start,
                    };
                    Log.Warn($"Маршрут не найден ({source}/{trigger}): «{destination.Name}» из [{start[0]:F1}, {start[1]:F1}].");
                }
                else
                {
                    var startOffset = 0.0;
                    if (_router.TryGameToLngLat(start[0], start[1], out var startLng, out var startLat))
                        startOffset = DistanceMetersToRoute(startLng, startLat, route.Geometry);
                    _routeStartOffsetMeters = startOffset;
                    _state = new NavigationState
                    {
                        Follow = _state.Follow,
                        Destination = destination,
                        Active = true,
                        Status = "ready",
                        Route = route,
                        Source = source,
                        Trigger = trigger,
                        JobKey = jobKey,
                        Origin = start,
                    };
                    Log.Info($"Маршрут построен ({source}/{trigger}): «{destination.Name}»" +
                             $"{(!string.IsNullOrEmpty(destination.City) ? " · " + destination.City : "")}, " +
                             $"{route.DistanceMeters / 1000.0:F1} км, из [{start[0]:F1}, {start[1]:F1}].");
                }
                return Clone(_state);
            }
        }
        catch (OperationCanceledException)
        {
            lock (_gate) return Clone(_state);
        }
        catch (Exception ex)
        {
            Log.Error("Ошибка построения маршрута", ex);
            lock (_gate)
            {
                if (seq != _seq) return Clone(_state);
                _state = new NavigationState
                {
                    Follow = _state.Follow,
                    Destination = destination,
                    Active = false,
                    Status = "error",
                    Error = "Не удалось построить маршрут: " + ex.Message,
                    Source = source,
                    Trigger = trigger,
                    JobKey = jobKey,
                    Origin = start,
                };
                return Clone(_state);
            }
        }
    }

    private void CancelRouteLocked()
    {
        _routeCts?.Cancel();
        _routeCts?.Dispose();
        _routeCts = null;
    }

    public void SetFollow(bool follow)
    {
        lock (_gate) _state.Follow = follow;
    }

    public NavigationState Snapshot()
    {
        lock (_gate) return Clone(_state);
    }

    /// <summary>Cancels an in-flight route build (called on shutdown after the monitor stopped).</summary>
    public void Dispose()
    {
        lock (_gate)
        {
            _disposed = true;
            _seq++;
            CancelRouteLocked();
            _teleportPending = false;
        }
    }

    public static NavigationState Clone(NavigationState s) => new()
    {
        Active = s.Active,
        Follow = s.Follow,
        Destination = s.Destination,
        Route = s.Route,
        Error = s.Error,
        Status = s.Status,
        Source = s.Source,
        Trigger = s.Trigger,
        JobKey = s.JobKey,
        Origin = s.Origin is null ? null : (double[])s.Origin.Clone(),
    };
}
