namespace RouteDeck.Core;

/// <summary>
/// Local route-graph adapter. The implementation is supplied by the map pipeline; when the
/// map data is missing this returns null and the UI clearly reports that routing is unavailable.
/// </summary>
public sealed class LocalRouter : IRouter
{
    private readonly IRouter _inner;
    public LocalRouter(IRouter inner) => _inner = inner;
    public string Name => _inner.Name;
    public bool IsAvailable => _inner.IsAvailable;

    public static LocalRouter? TryCreate(AppPaths paths)
    {
        // Hook point: LocalRouter.CreateCore(paths) returns a concrete graph-backed router.
        return null;
    }

    public Task<IReadOnlyList<Place>> SearchAsync(string query, int limit, CancellationToken ct) =>
        _inner.SearchAsync(query, limit, ct);

    public Task<RouteResult?> RouteAsync(double fromX, double fromZ, double toX, double toZ, CancellationToken ct) =>
        _inner.RouteAsync(fromX, fromZ, toX, toZ, ct);

    public Task<Place?> FindPlaceAsync(string id, CancellationToken ct) => _inner.FindPlaceAsync(id, ct);

    public Task<Place?> ResolveJobDestinationAsync(JobState job, CancellationToken ct) =>
        _inner.ResolveJobDestinationAsync(job, ct);

    public bool TryGameToLngLat(double x, double z, out double lng, out double lat) =>
        _inner.TryGameToLngLat(x, z, out lng, out lat);

    public bool TryLngLatToGame(double lng, double lat, out double x, out double z) =>
        _inner.TryLngLatToGame(lng, lat, out x, out z);

    public bool TryHeadingToBearing(double x, double z, double heading, out double bearing) =>
        _inner.TryHeadingToBearing(x, z, heading, out bearing);

    /// <summary>Projection hook filled in with the map calibration. False means "keep game coords".</summary>
    public static bool TryMapLngLatToGame(double[] lngLat, out double x, out double z)
    {
        x = 0;
        z = 0;
        return false;
    }
}
