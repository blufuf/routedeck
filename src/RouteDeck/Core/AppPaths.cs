namespace RouteDeck.Core;

public sealed class LaunchOptions
{
    public bool Demo { get; init; }
    public bool ServerOnly { get; init; }
    public bool NoBrowser { get; init; }
    public int? Port { get; init; }
    public string? DataDir { get; init; }
    public string? MapsDir { get; init; }
    public string? GameDir { get; init; }
    public bool ResetConfig { get; init; }
    /// <summary>Optional override of the telemetry UDP port (default 48156). Lets a dev instance
    /// listen next to an already running installed RouteDeck, which owns 48156.</summary>
    public int? TelemetryPort { get; init; }

    public static LaunchOptions Parse(string[] args)
    {
        var demo = args.Any(a => a.Equals("--demo", StringComparison.OrdinalIgnoreCase));
        var serverOnly = args.Any(a => a.Equals("--server-only", StringComparison.OrdinalIgnoreCase));
        var noBrowser = args.Any(a => a.Equals("--no-browser", StringComparison.OrdinalIgnoreCase));
        var reset = args.Any(a => a.Equals("--reset-config", StringComparison.OrdinalIgnoreCase));
        int? port = null, telemetryPort = null;
        string? dataDir = null, mapsDir = null, gameDir = null;

        for (var i = 0; i < args.Length - 1; i++)
        {
            switch (args[i].ToLowerInvariant())
            {
                case "--port":
                    if (int.TryParse(args[i + 1], out var p) && p is > 0 and < 65536) port = p;
                    break;
                case "--data-dir":
                    dataDir = Path.GetFullPath(args[i + 1]);
                    break;
                case "--maps-dir":
                    mapsDir = Path.GetFullPath(args[i + 1]);
                    break;
                case "--game-dir":
                    gameDir = Path.GetFullPath(args[i + 1]);
                    break;
                case "--telemetry-port":
                    if (int.TryParse(args[i + 1], out var tp) && tp is > 0 and < 65536) telemetryPort = tp;
                    break;
            }
        }

        return new LaunchOptions
        {
            Demo = demo,
            ServerOnly = serverOnly,
            NoBrowser = noBrowser,
            Port = port,
            DataDir = dataDir,
            MapsDir = mapsDir,
            GameDir = gameDir,
            ResetConfig = reset,
            TelemetryPort = telemetryPort,
        };
    }
}

public sealed class AppPaths
{
    public string AppRoot { get; }
    public string WebRoot { get; }
    public string DataDir { get; }
    public string ConfigFile { get; }
    public string MapsDir { get; set; }
    public string CacheDir { get; }
    public string LogDir { get; }
    public string MusicProfileDir { get; }
    public string GameDir { get; set; }
    public string GamePluginsDir => Path.Combine(GameDir, "bin", "win_x64", "plugins");

    private AppPaths(string appRoot, string dataDir, string mapsDir, string gameDir)
    {
        AppRoot = appRoot;
        WebRoot = Path.Combine(appRoot, "web");
        DataDir = dataDir;
        ConfigFile = Path.Combine(dataDir, "config.json");
        CacheDir = Path.Combine(dataDir, "cache");
        LogDir = Path.Combine(dataDir, "logs");
        MusicProfileDir = Path.Combine(dataDir, "WebView2Music");
        GameDir = gameDir;

        // Maps can be supplied explicitly, live in %LOCALAPPDATA%\RouteDeck\maps, or ship beside the exe.
        var candidates = new List<string> { mapsDir };
        if (Environment.GetEnvironmentVariable("ROUTEDECK_MAPS_DIR") is { Length: > 0 } envMaps)
            candidates.Add(envMaps);
        candidates.Add(Path.Combine(dataDir, "maps"));
        candidates.Add(Path.Combine(appRoot, "data", "maps"));
        candidates.Add(Path.Combine(appRoot, "..", "..", "..", "..", "..", "data", "maps"));
        MapsDir = candidates
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Select(Path.GetFullPath)
            .FirstOrDefault(c => File.Exists(Path.Combine(c, "manifest.json")) || Directory.Exists(Path.Combine(c, "vector")))
            ?? Path.GetFullPath(mapsDir ?? Path.Combine(dataDir, "maps"));
    }

    public static AppPaths Create(LaunchOptions options)
    {
        var appRoot = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var dataDir = options.DataDir ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RouteDeck");
        Directory.CreateDirectory(dataDir);
        var gameDir = options.GameDir ?? DetectGameDir() ?? @"C:\Games\Euro Truck Simulator 2";
        var mapsDir = options.MapsDir ?? string.Empty;
        return new AppPaths(appRoot, dataDir, mapsDir, gameDir);
    }

    public static string? DetectGameDir()
    {
        var candidates = new List<string>();
        foreach (var drive in DriveInfo.GetDrives().Where(d => d.IsReady && d.DriveType == DriveType.Fixed))
        {
            try
            {
                candidates.Add(Path.Combine(drive.RootDirectory.FullName, "Games", "Euro Truck Simulator 2"));
                candidates.Add(Path.Combine(drive.RootDirectory.FullName, "Euro Truck Simulator 2"));
                candidates.Add(Path.Combine(drive.RootDirectory.FullName, "Program Files (x86)", "Steam", "steamapps", "common", "Euro Truck Simulator 2"));
                candidates.Add(Path.Combine(drive.RootDirectory.FullName, "SteamLibrary", "steamapps", "common", "Euro Truck Simulator 2"));
            }
            catch
            {
                // Ignore unreadable drives.
            }
        }

        // Steam library folders (custom locations).
        foreach (var steam in new[]
                 {
                     @"C:\Program Files (x86)\Steam\steamapps\libraryfolders.vdf",
                     @"C:\Program Files\Steam\steamapps\libraryfolders.vdf",
                 })
        {
            try
            {
                if (!File.Exists(steam)) continue;
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(
                             File.ReadAllText(steam), "\"path\"\\s+\"([^\"]+)\""))
                {
                    var path = m.Groups[1].Value.Replace(@"\\", @"\");
                    candidates.Add(Path.Combine(path, "steamapps", "common", "Euro Truck Simulator 2"));
                }
            }
            catch
            {
                // Ignore malformed Steam files.
            }
        }

        return candidates.FirstOrDefault(c => File.Exists(Path.Combine(c, "bin", "win_x64", "eurotrucks2.exe"))
                                              || Directory.Exists(Path.Combine(c, "bin", "win_x64", "plugins")));
    }
}
