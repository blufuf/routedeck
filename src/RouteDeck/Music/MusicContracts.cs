using System.Text.Json.Serialization;

namespace RoadDeck.Music;

/// <summary>
/// String values used by <see cref="MusicSnapshot.Status"/>. The DTO deliberately
/// exposes plain strings, so the HTTP/UI layer does not need a Windows SDK reference.
/// </summary>
public static class MusicStatuses
{
    public const string Unavailable = "unavailable";
    public const string Playing = "playing";
    public const string Paused = "paused";
    public const string Stopped = "stopped";
    public const string Opened = "opened";
    public const string Changing = "changing";
    public const string Closed = "closed";
    public const string Error = "error";
}

/// <summary>
/// Immutable snapshot of the Yandex Music session as exposed by Windows SMTC.
/// The instance is safe to hand to other threads. Events are raised on a
/// background thread; WinForms callers must marshal them to the UI thread.
/// </summary>
public sealed record MusicSnapshot
{
    /// <summary>True when a Yandex Music SMTC session was found and its state was read.</summary>
    public bool Available { get; init; }

    public bool IsPlaying { get; init; }

    /// <summary>One of the values in <see cref="MusicStatuses"/>, lower-case.</summary>
    public string Status { get; init; } = MusicStatuses.Unavailable;

    public string Title { get; init; } = "";
    public string Artist { get; init; } = "";
    public string Album { get; init; } = "";

    /// <summary>Track length in milliseconds, or 0 when SMTC did not provide a timeline.</summary>
    public long DurationMs { get; init; }

    /// <summary>
    /// Playback position in milliseconds, extrapolated to <see cref="PositionUpdatedAt"/>
    /// while playing. The browser can keep it moving locally using that timestamp.
    /// </summary>
    public long PositionMs { get; init; }

    /// <summary>Unix time in milliseconds at which <see cref="PositionMs"/> was computed.</summary>
    public long PositionUpdatedAt { get; init; }

    /// <summary>Stable identifier of our provider, currently always "yandex-music".</summary>
    public string Source { get; init; } = "yandex-music";

    /// <summary>The raw SMTC SourceAppUserModelId (diagnostics and session matching).</summary>
    public string SourceApp { get; init; } = "";

    /// <summary>Human-readable provider name for the UI.</summary>
    public string SourceLabel { get; init; } = "Яндекс Музыка";

    public bool IsYandex { get; init; } = true;

    /// <summary>True when the SMTC session says the given transport command is available.</summary>
    public bool CanPlayPause { get; init; }
    public bool CanNext { get; init; }
    public bool CanPrevious { get; init; }

    /// <summary>Stable hash (SHA-256, lower-case hex) of <see cref="ArtworkBytes"/>.</summary>
    public string ArtworkVersion { get; init; } = "";

    /// <summary>MIME type of <see cref="ArtworkBytes"/>, e.g. "image/jpeg".</summary>
    public string ArtworkMime { get; init; } = "";

    /// <summary>
    /// Raw artwork. It is excluded from direct System.Text.Json serialization of
    /// this object because a client should fetch it once from /api/music/artwork.
    /// </summary>
    [JsonIgnore]
    public byte[]? ArtworkBytes { get; init; }

    /// <summary>
    /// Convenience data URL for consumers that cannot host an artwork endpoint.
    /// Do not put this megabyte-sized string into every SSE state frame.
    /// </summary>
    public string ArtworkDataUrl =>
        ArtworkBytes is { Length: > 0 } bytes && ArtworkMime.Length > 0
            ? $"data:{ArtworkMime};base64,{Convert.ToBase64String(bytes)}"
            : "";

    /// <summary>Non-null only when reading the session failed or Windows refused access.</summary>
    public string? Error { get; init; }

    public DateTimeOffset CapturedAt { get; init; }

    public static MusicSnapshot Unavailable(string? error = null) => new()
    {
        CapturedAt = DateTimeOffset.UtcNow,
        Available = false,
        Status = error is null ? MusicStatuses.Unavailable : MusicStatuses.Error,
        Error = error,
    };
}

/// <summary>Optional tuning for <see cref="YandexMusicService"/>.</summary>
public sealed class YandexMusicOptions
{
    /// <summary>
    /// Candidate session predicates. The installed Yandex Music 5.x app reports
    /// the Cyrillic executable name "Яндекс Музыка.exe" as SourceAppUserModelId,
    /// so both "yandex" and "Яндекс Музыка" are accepted (case-insensitive).
    /// The WebView2 host can add its own AUMID here if it is confirmed to
    /// register an SMTC session (see REPORT.md).
    /// </summary>
    public IReadOnlyList<string> AppIdContains { get; init; } = new[] { "yandex", "Яндекс Музыка" };

    /// <summary>Custom matcher. When set, it wins over <see cref="AppIdContains"/>.</summary>
    public Func<string, bool>? SessionMatcher { get; init; }

    /// <summary>How often the service polls SMTC in addition to session events.</summary>
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromMilliseconds(750);

    /// <summary>Artwork larger than this is skipped (default 4 MiB).</summary>
    public int MaxArtworkBytes { get; init; } = 4 * 1024 * 1024;
}
