using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using RoadDeck.Music;
using Windows.Media.Control;

namespace SmtcProbe;

internal static class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static StreamWriter? _log;

    [STAThread]
    private static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            return await RunAsync(args).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            WriteLine("FATAL " + ex.GetType().Name + ": " + ex.Message);
            WriteLine(ex.ToString());
            return 1;
        }
        finally
        {
            _log?.Dispose();
        }
    }

    private static async Task<int> RunAsync(string[] args)
    {
        string? outFile = null;
        string? artworkDir = null;
        string? command = null;
        string? match = null;
        string? commandMatch = null;
        double watchSeconds = 0;
        double waitAfterCommandMs = 1500;
        double pollMs = 750;
        long positionMs = 0;
        bool list = false;
        bool json = false;

        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--list": list = true; break;
                case "--json": json = true; break;
                case "--watch": watchSeconds = double.Parse(RequireValue(args, ref i), CultureInfo.InvariantCulture); break;
                case "--out": outFile = RequireValue(args, ref i); break;
                case "--artwork-dir": artworkDir = RequireValue(args, ref i); break;
                case "--command": command = RequireValue(args, ref i).ToLowerInvariant(); break;
                case "--match": match = RequireValue(args, ref i); break;
                case "--command-match": commandMatch = RequireValue(args, ref i); break;
                case "--position-ms": positionMs = long.Parse(RequireValue(args, ref i), CultureInfo.InvariantCulture); break;
                case "--wait-ms": waitAfterCommandMs = double.Parse(RequireValue(args, ref i), CultureInfo.InvariantCulture); break;
                case "--poll-ms": pollMs = double.Parse(RequireValue(args, ref i), CultureInfo.InvariantCulture); break;
                case "--help":
                case "-h":
                    PrintHelp();
                    return 0;
                default:
                    Console.Error.WriteLine("Unknown argument: " + args[i]);
                    PrintHelp();
                    return 64;
            }
        }

        if (!string.IsNullOrWhiteSpace(outFile))
        {
            var full = Path.GetFullPath(outFile);
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            _log = new StreamWriter(new FileStream(full, FileMode.Create, FileAccess.Write, FileShare.Read), new UTF8Encoding(false))
            {
                AutoFlush = true,
            };
        }

        if (list)
        {
            await ListAllSessionsAsync().ConfigureAwait(false);
            return 0;
        }

        var defaults = new YandexMusicOptions();
        var options = new YandexMusicOptions
        {
            AppIdContains = match is null ? defaults.AppIdContains : new[] { match },
            PollInterval = TimeSpan.FromMilliseconds(Math.Max(50, pollMs)),
        };
        await using var service = new YandexMusicService(options);

        if (!string.IsNullOrWhiteSpace(commandMatch))
        {
            // A separate instance is unnecessary: commands must use the same
            // session that is shown. Kept as a CLI convenience only.
            WriteLine("NOTE --command-match is reserved for future use; use --match to target another AUMID substring.");
        }

        if (!string.IsNullOrWhiteSpace(command))
        {
            WriteLine("== before ==");
            await service.StartAsync().ConfigureAwait(false);
            PrintSnapshot("before", service.Current, json, artworkDir);
            bool ok = await ExecuteCommandAsync(service, command, positionMs).ConfigureAwait(false);
            WriteLine("command=" + command + " result=" + ok);
            await Task.Delay((int)Math.Max(0, waitAfterCommandMs)).ConfigureAwait(false);
            var after = await service.RefreshAsync().ConfigureAwait(false);
            PrintSnapshot("after", after, json, artworkDir);
            var final = await service.GetSnapshotAsync().ConfigureAwait(false);
            WriteLine("final_status=" + final.Status + " title=\"" + final.Title + "\" isPlaying=" + final.IsPlaying);
            return ok ? 0 : 2;
        }

        if (watchSeconds > 0)
        {
            service.NowPlayingChanged += (_, snapshot) =>
                WriteLine("EVENT nowPlayingChanged: " + Compact(snapshot));
            service.StateChanged += (_, snapshot) =>
                WriteLine("EVENT stateChanged: " + Compact(snapshot));
            service.SnapshotChanged += (_, snapshot) =>
                WriteLine("EVENT snapshotChanged: " + Compact(snapshot));
            await service.StartAsync().ConfigureAwait(false);
            WriteLine("== initial ==");
            PrintSnapshot("initial", service.Current, json, artworkDir);
            WriteLine("watching for " + watchSeconds.ToString("0.###", CultureInfo.InvariantCulture) + " s ...");
            await Task.Delay(TimeSpan.FromSeconds(watchSeconds)).ConfigureAwait(false);
            WriteLine("== final ==");
            PrintSnapshot("final", await service.RefreshAsync().ConfigureAwait(false), json, artworkDir);
            return 0;
        }

        var snapshot = await service.GetSnapshotAsync().ConfigureAwait(false);
        PrintSnapshot("snapshot", snapshot, json, artworkDir);
        return snapshot.Available ? 0 : 2;
    }

    private static async Task<bool> ExecuteCommandAsync(YandexMusicService service, string command, long positionMs)
    {
        return command switch
        {
            "playpause" or "toggle" => await service.PlayPauseAsync().ConfigureAwait(false),
            "play" => await service.PlayAsync().ConfigureAwait(false),
            "pause" => await service.PauseAsync().ConfigureAwait(false),
            "next" => await service.NextAsync().ConfigureAwait(false),
            "prev" or "previous" => await service.PreviousAsync().ConfigureAwait(false),
            "seek" => await service.SeekAsync(TimeSpan.FromMilliseconds(Math.Max(0, positionMs))).ConfigureAwait(false),
            _ => throw new ArgumentException("Unknown command: " + command + " (expected playpause|play|pause|next|prev|seek)"),
        };
    }

    private static string RequireValue(string[] args, ref int index)
    {
        if (index + 1 >= args.Length) throw new ArgumentException("Missing value after " + args[index]);
        return args[++index];
    }

    private static void PrintHelp()
    {
        Console.WriteLine("SmtcProbe — read/control the Yandex Music SMTC session (official Windows API).");
        Console.WriteLine("  --list                 list every SMTC session on this PC");
        Console.WriteLine("  --json                 pretty-print the snapshot as JSON");
        Console.WriteLine("  --watch <sec>          start the service, log events for N seconds");
        Console.WriteLine("  --command <name>       playpause|play|pause|next|prev|seek (with --position-ms)");
        Console.WriteLine("  --match <substring>    SourceAppUserModelId filter (default: yandex)");
        Console.WriteLine("  --out <file>           also write the same log as UTF-8");
        Console.WriteLine("  --artwork-dir <dir>    save the current cover without logging its bytes");
        Console.WriteLine("  --poll-ms <ms>         polling interval, default 750");
        Console.WriteLine("  --wait-ms <ms>         wait before reading state after a command, default 1500");
    }

    private static async Task ListAllSessionsAsync()
    {
        try
        {
            var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            var sessions = manager.GetSessions();
            WriteLine("SMTC sessions: " + sessions.Count);
            int index = 0;
            foreach (var session in sessions)
            {
                index++;
                WriteLine("--- session " + index + " ---");
                WriteLine("sourceApp=" + session.SourceAppUserModelId);
                try
                {
                    var info = session.GetPlaybackInfo();
                    var controls = info.Controls;
                    WriteLine("status=" + info.PlaybackStatus + " type=" + info.PlaybackType);
                    WriteLine("controls: play=" + controls?.IsPlayEnabled + " pause=" + controls?.IsPauseEnabled +
                              " toggle=" + controls?.IsPlayPauseToggleEnabled + " next=" + controls?.IsNextEnabled +
                              " prev=" + controls?.IsPreviousEnabled + " seek=" + controls?.IsPlaybackPositionEnabled);
                }
                catch (Exception ex)
                {
                    WriteLine("playbackInfo error: " + ex.Message);
                }
                try
                {
                    var props = await session.TryGetMediaPropertiesAsync();
                    WriteLine("title=\"" + props.Title + "\" artist=\"" + props.Artist + "\" album=\"" + props.AlbumTitle +
                              "\" thumbnail=" + (props.Thumbnail is null ? "none" : "present") + " playbackType=" + props.PlaybackType);
                }
                catch (Exception ex)
                {
                    WriteLine("mediaProperties error: " + ex.Message);
                }
                try
                {
                    var t = session.GetTimelineProperties();
                    WriteLine("timeline: start=" + t.StartTime + " end=" + t.EndTime + " position=" + t.Position +
                              " minSeek=" + t.MinSeekTime + " maxSeek=" + t.MaxSeekTime + " lastUpdatedUtc=" + t.LastUpdatedTime.ToString("O"));
                }
                catch (Exception ex)
                {
                    WriteLine("timeline error: " + ex.Message);
                }
            }
        }
        catch (Exception ex)
        {
            WriteLine("SMTC error: " + ex.GetType().Name + ": " + ex.Message);
        }
    }

    private static void PrintSnapshot(string label, MusicSnapshot s, bool json, string? artworkDir)
    {
        if (json)
        {
            WriteLine(label + "_json=" + JsonSerializer.Serialize(ToLogObject(s), JsonOptions));
        }
        else
        {
            WriteLine("== " + label + " ==");
            WriteLine("available=" + s.Available + " isPlaying=" + s.IsPlaying + " status=" + s.Status);
            WriteLine("title=\"" + s.Title + "\" artist=\"" + s.Artist + "\" album=\"" + s.Album + "\"");
            WriteLine("durationMs=" + s.DurationMs + " positionMs=" + s.PositionMs + " positionUpdatedAt=" + s.PositionUpdatedAt +
                      " canPlayPause=" + s.CanPlayPause + " canNext=" + s.CanNext + " canPrevious=" + s.CanPrevious);
            WriteLine("sourceApp=\"" + s.SourceApp + "\" source=" + s.Source + " artwork=" + (s.ArtworkBytes?.Length ?? 0) +
                      " bytes mime=" + (s.ArtworkMime ?? "") + " version=" + First(s.ArtworkVersion, 16) +
                      " error=" + (s.Error ?? "<none>"));
        }

        if (artworkDir is not null && s.ArtworkBytes is { Length: > 0 })
        {
            Directory.CreateDirectory(artworkDir);
            string ext = s.ArtworkMime switch
            {
                "image/png" => ".png",
                "image/webp" => ".webp",
                "image/gif" => ".gif",
                _ => ".jpg",
            };
            string file = Path.Combine(artworkDir, "cover-" + s.ArtworkVersion[..Math.Min(16, s.ArtworkVersion.Length)] + ext);
            File.WriteAllBytes(file, s.ArtworkBytes);
            WriteLine("artwork_saved=" + file);
        }
    }

    private static object ToLogObject(MusicSnapshot s) => new
    {
        available = s.Available,
        isPlaying = s.IsPlaying,
        status = s.Status,
        title = s.Title,
        artist = s.Artist,
        album = s.Album,
        durationMs = s.DurationMs,
        positionMs = s.PositionMs,
        positionUpdatedAt = s.PositionUpdatedAt,
        source = s.Source,
        sourceApp = s.SourceApp,
        sourceLabel = s.SourceLabel,
        isYandex = s.IsYandex,
        canPlayPause = s.CanPlayPause,
        canNext = s.CanNext,
        canPrevious = s.CanPrevious,
        artworkVersion = s.ArtworkVersion,
        artworkMime = s.ArtworkMime,
        artworkBytes = s.ArtworkBytes?.Length ?? 0,
        artworkDataUrlLength = s.ArtworkDataUrl.Length,
        error = s.Error,
        capturedAt = s.CapturedAt,
    };

    private static string Compact(MusicSnapshot s) =>
        DateTime.Now.ToString("HH:mm:ss.fff") + " " + s.Status + " | \"" + s.Title + "\" — \"" + s.Artist +
        "\" | " + s.PositionMs + "/" + s.DurationMs + " ms | available=" + s.Available +
        " | art=" + (s.ArtworkBytes?.Length ?? 0) + "B";

    private static string First(string value, int max) => value.Length <= max ? value : value[..max];

    private static void WriteLine(string line)
    {
        Console.WriteLine(line);
        _log?.WriteLine(line);
    }
}
