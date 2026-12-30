namespace RouteDeck.Core;

/// <summary>
/// ETS 2 game coordinates (x east, z south, metres) to WGS84, spherical Lambert Conformal Conic.
/// Port of the projection used by TruckSim Maps / TruckDash (GPL-3.0-or-later); validated there
/// against proj4 on 20,000 points.
/// </summary>
public static class Ets2Projection
{
    private const double EarthRadius = 6_370_997;
    private const double DegreeLength = EarthRadius * Math.PI / 180;
    private const double Rad = Math.PI / 180;
    private const double Lat1 = 37 * Rad, Lat2 = 65 * Rad, Lat0 = 50 * Rad, Lon0 = 15 * Rad;
    private const double OffsetX = 16660, OffsetZ = 4150;
    private const double FactorZ = -0.000171570875, FactorX = 0.0001729241463;
    private const double CalaisX = -31100, CalaisZ = -5500, UkScale = 0.75;

    private static readonly double N = Math.Log(Math.Cos(Lat1) / Math.Cos(Lat2)) /
        Math.Log(Math.Tan(Math.PI / 4 + Lat2 / 2) / Math.Tan(Math.PI / 4 + Lat1 / 2));

    private static readonly double F = Math.Cos(Lat1) * Math.Pow(Math.Tan(Math.PI / 4 + Lat1 / 2), N) / N;
    private static readonly double Rho0 = EarthRadius * F / Math.Pow(Math.Tan(Math.PI / 4 + Lat0 / 2), N);

    public static bool InGreatBritain(double x, double z)
    {
        var sx = (int)Math.Floor(x / 4000);
        var sz = (int)Math.Floor(z / 4000);
        return sx <= -8 && sz <= -2 && !(sx == -8 && sz == -2);
    }

    public static (double Lng, double Lat) ToLngLat(double x, double z)
    {
        var uk = InGreatBritain(x, z);
        x -= OffsetX;
        z -= OffsetZ;
        if (uk)
        {
            x = (x + CalaisX / 2) * UkScale;
            z = (z + CalaisZ / 2) * UkScale;
        }
        var easting = x * FactorX * DegreeLength;
        var northing = z * FactorZ * DegreeLength;
        var rho = Math.Sqrt(easting * easting + Math.Pow(Rho0 - northing, 2));
        var theta = Math.Atan2(easting, Rho0 - northing);
        var lng = (Lon0 + theta / N) / Rad;
        var lat = (2 * Math.Atan(Math.Pow(EarthRadius * F / rho, 1 / N)) - Math.PI / 2) / Rad;
        return (lng, lat);
    }

    public static (double X, double Z) FromLngLat(double lng, double lat)
    {
        var lam = lng * Rad;
        var phi = lat * Rad;
        var rho = EarthRadius * F / Math.Pow(Math.Tan(Math.PI / 4 + phi / 2), N);
        var theta = N * (lam - Lon0);
        var easting = rho * Math.Sin(theta);
        var northing = Rho0 - rho * Math.Cos(theta);

        (double X, double Z) Try(bool assumeUk)
        {
            var x = easting / (FactorX * DegreeLength);
            var z = northing / (FactorZ * DegreeLength);
            if (assumeUk)
            {
                x = x / UkScale - CalaisX / 2;
                z = z / UkScale - CalaisZ / 2;
            }
            return (x + OffsetX, z + OffsetZ);
        }

        var continental = Try(false);
        var britain = Try(true);
        if (InGreatBritain(continental.X, continental.Z)) return britain;
        if (!InGreatBritain(britain.X, britain.Z)) return continental;
        return continental.Z > -6100 && continental.Z < -4900 ? continental : britain;
    }

    /// <summary>Compass bearing of a movement vector expressed in map [lng, lat].</summary>
    public static double BearingBetween(double lng1, double lat1, double lng2, double lat2)
    {
        var phi1 = lat1 * Rad;
        var phi2 = lat2 * Rad;
        var dLon = (lng2 - lng1) * Rad;
        var y = Math.Sin(dLon) * Math.Cos(phi2);
        var x = Math.Cos(phi1) * Math.Sin(phi2) - Math.Sin(phi1) * Math.Cos(phi2) * Math.Cos(dLon);
        return (Math.Atan2(y, x) / Rad + 360) % 360;
    }
}
