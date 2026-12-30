namespace RouteDeck.Core;

public interface IMusicService : IAsyncDisposable
{
    MusicState Snapshot();
    Task<MusicState> ExecuteAsync(string action, long? positionMs = null, CancellationToken ct = default);
    Task<(byte[] Data, string ContentType)?> GetArtworkAsync(CancellationToken ct = default);
}

/// <summary>Neutral implementation used when no media session is available.</summary>
public sealed class NullMusicService : IMusicService
{
    private readonly MusicState _state;

    public NullMusicService(string? error = null)
    {
        _state = new MusicState
        {
            Available = false,
            Error = error,
            SourceLabel = "Яндекс Музыка",
            IsYandex = true,
        };
    }

    public MusicState Snapshot() => new()
    {
        Available = _state.Available,
        IsPlaying = _state.IsPlaying,
        Title = _state.Title,
        Artist = _state.Artist,
        Album = _state.Album,
        DurationMs = _state.DurationMs,
        PositionMs = _state.PositionMs,
        PositionUpdatedAt = _state.PositionUpdatedAt,
        SourceApp = _state.SourceApp,
        SourceLabel = _state.SourceLabel,
        IsYandex = _state.IsYandex,
        ArtworkVersion = _state.ArtworkVersion,
        ArtworkUrl = _state.ArtworkUrl,
        CanNext = _state.CanNext,
        CanPrevious = _state.CanPrevious,
        CanPlayPause = _state.CanPlayPause,
        Error = _state.Error,
    };

    public Task<MusicState> ExecuteAsync(string action, long? positionMs = null, CancellationToken ct = default) =>
        Task.FromResult(Snapshot());

    public Task<(byte[] Data, string ContentType)?> GetArtworkAsync(CancellationToken ct = default) =>
        Task.FromResult<(byte[] Data, string ContentType)?>(null);

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}
