using RoadDeck.Music;

namespace RouteDeck.Core;

/// <summary>
/// Drop-in implementation of RouteDeck.Core.IMusicService backed by the
/// YandexMusicService from research/music/RoadDeck.Music.
///
/// Integration steps (see REPORT.md):
///   1. Copy YandexMusicService.cs and MusicContracts.cs from RoadDeck.Music into
///      the main project (or keep the ProjectReference to RoadDeck.Music).
///   2. Copy this file into src/RouteDeck/Core/.
///   3. In MusicFactory.Create return new SmtcMusicService().
///
/// It exposes only SMTC - no Yandex tokens/APIs, no audio download, no DRM changes.
/// The artwork bytes stay in memory and are served by the existing /api/artwork
/// endpoint; /api/media and the AppState.music DTO keep their current shapes.
/// </summary>
public sealed class SmtcMusicService : IMusicService
{
    private const string ArtworkPath = "/api/artwork";
    private const string CommandRejected =
        "Не удалось выполнить команду: сессия Яндекс Музыки не найдена или плеер её отклонил.";

    private readonly YandexMusicService _inner;
    private readonly Task _startup;
    private string? _startupError;

    public SmtcMusicService(YandexMusicOptions? options = null)
    {
        _inner = new YandexMusicService(options);
        // AppHost starts IMusicService synchronously from MusicFactory.Create, so
        // kick off the first SMTC read here. Snapshot() is cheap and lock-free.
        _startup = Task.Run(async () =>
        {
            try
            {
                await _inner.StartAsync().ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _startupError = "Не удалось запустить SMTC-сервис: " + ex.Message;
            }
        });
    }

    public MusicState Snapshot()
    {
        var state = Map(_inner.Current);
        if (!state.Available && string.IsNullOrEmpty(state.Error) && _startupError is not null)
            state.Error = _startupError;
        return state;
    }

    public async Task<MusicState> ExecuteAsync(string action, long? positionMs = null, CancellationToken ct = default)
    {
        await _startup.WaitAsync(ct).ConfigureAwait(false);
        if (_startupError is not null)
        {
            var failed = Snapshot();
            failed.Error = _startupError;
            return failed;
        }

        var normalized = (action ?? "").Trim().ToLowerInvariant();
        var before = _inner.Current;
        bool ok;
        switch (normalized)
        {
            case "toggle":
            case "playpause":
                ok = await _inner.PlayPauseAsync(ct).ConfigureAwait(false);
                break;
            case "play":
                ok = await _inner.PlayAsync(ct).ConfigureAwait(false);
                break;
            case "pause":
                ok = await _inner.PauseAsync(ct).ConfigureAwait(false);
                break;
            case "next":
                ok = await _inner.NextAsync(ct).ConfigureAwait(false);
                break;
            case "previous":
            case "prev":
                ok = await _inner.PreviousAsync(ct).ConfigureAwait(false);
                break;
            case "seek":
                if (positionMs is null)
                {
                    var missing = Map(_inner.Current);
                    missing.Error = "Не указана позиция перемотки (positionMs).";
                    return missing;
                }
                ok = await _inner.SeekAsync(TimeSpan.FromMilliseconds(Math.Max(0, positionMs.Value)), ct)
                    .ConfigureAwait(false);
                break;
            default:
                var unknown = Map(_inner.Current);
                unknown.Error = "Неизвестное действие плеера.";
                return unknown;
        }

        if (!ok)
        {
            var rejected = Map(_inner.Current);
            rejected.Error = CommandRejected;
            return rejected;
        }

        // The official app applies the command asynchronously. Give it a short
        // bounded window so the HTTP response already carries the new state.
        var after = await WaitForVisibleChangeAsync(before, normalized == "seek", ct).ConfigureAwait(false);
        return Map(after);
    }

    public Task<(byte[] Data, string ContentType)?> GetArtworkAsync(CancellationToken ct = default)
    {
        var current = _inner.Current;
        if (current.ArtworkBytes is not { Length: > 0 } bytes)
            return Task.FromResult<(byte[] Data, string ContentType)?>(null);

        string mime = string.IsNullOrWhiteSpace(current.ArtworkMime) ? "image/jpeg" : current.ArtworkMime;
        return Task.FromResult<(byte[] Data, string ContentType)?>((bytes, mime));
    }

    public async ValueTask DisposeAsync()
    {
        try { await _startup.ConfigureAwait(false); } catch { /* already reported through _startupError */ }
        await _inner.DisposeAsync().ConfigureAwait(false);
    }

    private async Task<MusicSnapshot> WaitForVisibleChangeAsync(
        MusicSnapshot before, bool seek, CancellationToken ct)
    {
        var deadline = DateTimeOffset.UtcNow.AddMilliseconds(700);
        var current = before;
        while (DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(100, ct).ConfigureAwait(false);
            try
            {
                current = await _inner.RefreshAsync(ct).ConfigureAwait(false);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                break; // keep the last snapshot; the background loop will retry
            }

            bool visibleChange =
                current.Available != before.Available ||
                current.IsPlaying != before.IsPlaying ||
                !string.Equals(current.Status, before.Status, StringComparison.Ordinal) ||
                !string.Equals(current.Title, before.Title, StringComparison.Ordinal) ||
                !string.Equals(current.Artist, before.Artist, StringComparison.Ordinal) ||
                (seek && Math.Abs(current.PositionMs - before.PositionMs) >= 250);
            if (visibleChange) break;
        }
        return current;
    }

    private static MusicState Map(MusicSnapshot s) => new()
    {
        Available = s.Available,
        IsPlaying = s.IsPlaying,
        Title = s.Title,
        Artist = s.Artist,
        Album = s.Album,
        DurationMs = s.DurationMs,
        PositionMs = s.PositionMs,
        PositionUpdatedAt = s.PositionUpdatedAt,
        SourceApp = s.SourceApp,
        SourceLabel = string.IsNullOrWhiteSpace(s.SourceLabel) ? "Яндекс Музыка" : s.SourceLabel,
        IsYandex = s.IsYandex,
        ArtworkVersion = s.ArtworkVersion,
        ArtworkUrl = s.ArtworkBytes is { Length: > 0 } ? ArtworkPath : "",
        CanNext = s.CanNext,
        CanPrevious = s.CanPrevious,
        CanPlayPause = s.CanPlayPause,
        Error = s.Error,
    };
}
