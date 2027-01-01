namespace RouteDeck.Core;

/// <summary>
/// Build-channel marker. The development branch keeps IsDev=true and updates
/// DevBuild/DevVersion for every published dev build. A stable release flips
/// IsDev to false and uses the numeric assembly version instead.
/// </summary>
public static class BuildInfo
{
    public const bool IsDev = true;
    public const int DevBuild = 1;
    public const string DevVersion = "0.4.11-dev.1";
}
