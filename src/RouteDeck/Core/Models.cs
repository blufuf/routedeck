using System.Text.Json.Serialization;

namespace RouteDeck.Core;

public sealed class JobState
{
    public bool Active { get; set; }
    public string Cargo { get; set; } = "";
    public string SourceCity { get; set; } = "";
    public string SourceCityId { get; set; } = "";
    public string SourceCompany { get; set; } = "";
    public string DestCity { get; set; } = "";
    public string DestCityId { get; set; } = "";
    public string DestCompany { get; set; } = "";
    /// <summary>SCS destination_company_id (map company code, e.g. "itcc"); may be empty.</summary>
    public string DestCompanyId { get; set; } = "";
    public long Income { get; set; }
}

public sealed class TelemetryState
{
    public bool Connected { get; set; }
    public bool Live { get; set; }
    public bool Paused { get; set; }
    public string Source { get; set; } = "none";
    public long UpdatedAt { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double Heading { get; set; }
    public double SpeedKph { get; set; }
    public double LimitKph { get; set; }
    public double CruiseKph { get; set; }
    public double RouteDistanceKm { get; set; }
    public double RouteTimeMin { get; set; }
    public double FuelLiters { get; set; }
    public double FuelCapacityLiters { get; set; }
    public double AdBlueLiters { get; set; }
    public string Truck { get; set; } = "";
    public string TruckMake { get; set; } = "";
    public string TruckModel { get; set; } = "";
    public double LocalScale { get; set; } = 19;
    public double GameTimeMinutes { get; set; }
    public double OdometerKm { get; set; }
    public JobState Job { get; set; } = new();
    public bool HasPosition { get; set; }
    /// <summary>Vehicle position converted to map [lng, lat] by the active router.</summary>
    public bool HasMapPosition { get; set; }
    public double Lng { get; set; }
    public double Lat { get; set; }
    public bool HasBearing { get; set; }
    /// <summary>Compass bearing for the map in degrees clockwise from north.</summary>
    public double Bearing { get; set; }

    [JsonIgnore] public long LastPacketTick { get; set; }

    public TelemetryState Clone()
    {
        var copy = (TelemetryState)MemberwiseClone();
        copy.Job = new JobState
        {
            Active = Job.Active,
            Cargo = Job.Cargo,
            SourceCity = Job.SourceCity,
            SourceCityId = Job.SourceCityId,
            SourceCompany = Job.SourceCompany,
            DestCity = Job.DestCity,
            DestCityId = Job.DestCityId,
            DestCompany = Job.DestCompany,
            DestCompanyId = Job.DestCompanyId,
            Income = Job.Income,
        };
        return copy;
    }
}

public sealed class Place
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string City { get; set; } = "";
    public string Kind { get; set; } = "city";
    public string Subtitle { get; set; } = "";
    public double X { get; set; }
    public double Z { get; set; }
    public double Lng { get; set; }
    public double Lat { get; set; }
    public string Icon { get; set; } = "";
    public string? Company { get; set; }
    public string? Country { get; set; }
    public string? Category { get; set; }
    /// <summary>Optional: map company code (e.g. "itcc") when the place is a company.</summary>
    public string? Code { get; set; }
    /// <summary>Optional: city token (e.g. "duisburg") the place belongs to.</summary>
    public string? CityToken { get; set; }
    /// <summary>Optional: how a job destination was resolved — "company" or "city".</summary>
    public string? ResolvedBy { get; set; }
}

public sealed class RouteStep
{
    public string Instruction { get; set; } = "";
    public string Maneuver { get; set; } = "straight";
    /// <summary>Index of the maneuver point in RouteResult.Geometry.</summary>
    public int Index { get; set; }
    public double DistanceMeters { get; set; }
    public double? RoadNumber { get; set; }
    public int? ExitNumber { get; set; }
    public double[] At { get; set; } = Array.Empty<double>();
}

public sealed class RouteResult
{
    /// <summary>Polyline vertices in [longitude, latitude] (WGS84 / tile CRS).</summary>
    public List<double[]> Geometry { get; set; } = new();

    public double DistanceMeters { get; set; }
    public double DurationSeconds { get; set; }
    /// <summary>[[minLng, minLat], [maxLng, maxLat]].</summary>
    public List<double[]> Bounds { get; set; } = new();
    public List<RouteStep> Steps { get; set; } = new();
    public string? RoadSummary { get; set; }
    public string Profile { get; set; } = "truck";
}

public sealed class NavigationState
{
    public bool Active { get; set; }
    public bool Follow { get; set; } = true;
    public Place? Destination { get; set; }
    public RouteResult? Route { get; set; }
    public string? Error { get; set; }
    public string Status { get; set; } = "idle";
    /// <summary>Optional: how the destination was chosen — "manual" or "job". Null while idle.</summary>
    public string? Source { get; set; }
    /// <summary>Optional: what initiated the current route build — "manual", "job" or "reroute" (after a teleport).</summary>
    public string? Trigger { get; set; }
    /// <summary>Optional: job key the automatic route was built for (job-sourced routes only).</summary>
    public string? JobKey { get; set; }
    /// <summary>Optional: game-space [x, z] the current route was computed from.</summary>
    public double[]? Origin { get; set; }
}

public sealed class MusicState
{
    public bool Available { get; set; }
    public bool IsPlaying { get; set; }
    public string Title { get; set; } = "";
    public string Artist { get; set; } = "";
    public string Album { get; set; } = "";
    public long DurationMs { get; set; }
    public long PositionMs { get; set; }
    public long PositionUpdatedAt { get; set; }
    public string SourceApp { get; set; } = "";
    public string SourceLabel { get; set; } = "";
    public bool IsYandex { get; set; }
    public string ArtworkVersion { get; set; } = "";
    public string ArtworkUrl { get; set; } = "";
    public bool CanNext { get; set; }
    public bool CanPrevious { get; set; }
    public bool CanPlayPause { get; set; }
    public string? Error { get; set; }
}

public sealed class ServerInfo
{
    public string Version { get; set; } = "0.4.11-dev.1";
    public bool Demo { get; set; }
    public bool Desktop { get; set; }
    public string? GameDir { get; set; }
    public bool PluginInstalled { get; set; }
    public int TelemetryPort { get; set; } = 48156;
    public string MapsDir { get; set; } = "";
    public bool MapsAvailable { get; set; }
    public string InstanceId { get; set; } = "";
}

public sealed class UrlInfo
{
    public string LocalUrl { get; set; } = "";
    public List<string> LanUrls { get; set; } = new();
    public string? PrimaryLanUrl { get; set; }
}

public sealed class AppState
{
    public string Type { get; set; } = "state";
    public long ServerTime { get; set; }
    public TelemetryState Telemetry { get; set; } = new();
    public NavigationState Navigation { get; set; } = new();
    public MusicState Music { get; set; } = new();
    public ServerInfo Server { get; set; } = new();
}

public sealed class BootstrapResponse
{
    public AppState State { get; set; } = new();
    public UrlInfo Urls { get; set; } = new();
    public string Theme { get; set; } = "dark";
    public string Token { get; set; } = "";
    public string? InstanceId { get; set; }
}
