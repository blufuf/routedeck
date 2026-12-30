using System.Security.Cryptography;
using System.Threading.Channels;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace RoadDeck.Music;

/// <summary>
/// Legitimate Yandex Music integration over Windows System Media Transport
/// Controls (SMTC). It never talks to Yandex APIs, never reads tokens and never
/// touches audio streams: all playback and authentication stay in the official
/// Yandex Music app (or an official web player). SMTC only mirrors metadata and
/// forwards transport requests that the player itself has exposed.
///
/// API shape:
///   await service.StartAsync();
///   service.NowPlayingChanged += ...; service.StateChanged += ...;
///   MusicSnapshot s = await service.GetSnapshotAsync();
///   bool ok = await service.PlayPauseAsync();
///
/// Volume is intentionally absent: SMTC has no per-session volume API.
/// </summary>
public sealed class YandexMusicService : IAsyncDisposable, IDisposable
{
    private readonly YandexMusicOptions _options;
    private readonly Channel<bool> _refreshSignal;
    private readonly SemaphoreSlim _lifecycleGate = new(1, 1);
    private readonly SemaphoreSlim _refreshGate = new(1, 1);
    private readonly object _artworkLock = new();

    private MusicSnapshot _current = MusicSnapshot.Unavailable();
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _session;
    private CancellationTokenSource? _cts;
    private Task? _workerTask;
    private Task? _pumpTask;
    private volatile bool _running;
    private bool _disposed;
    private DateTimeOffset _nextManagerAttemptUtc;
    private string? _managerError;

    private string? _artworkTrackKey;
    private byte[]? _artworkBytes;
    private string _artworkMime = "";
    private string _artworkVersion = "";

    public YandexMusicService(YandexMusicOptions? options = null)
    {
        _options = options ?? new YandexMusicOptions();
        if (_options.PollInterval < TimeSpan.FromMilliseconds(50))
            throw new ArgumentOutOfRangeException(nameof(options), "PollInterval must be at least 50 ms.");
        if (_options.MaxArtworkBytes <= 0)
            throw new ArgumentOutOfRangeException(nameof(options), "MaxArtworkBytes must be positive.");

        _refreshSignal = Channel.CreateBounded<bool>(new BoundedChannelOptions(1)
        {
            SingleReader = true,
            SingleWriter = false,
            FullMode = BoundedChannelFullMode.DropWrite,
        });
    }

    /// <summary>Raised when the playing item, playback status or availability changes.</summary>
    public event EventHandler<MusicSnapshot>? NowPlayingChanged;

    /// <summary>Raised when anything except the ticking position changed.</summary>
    public event EventHandler<MusicSnapshot>? StateChanged;

    /// <summary>
    /// Raised after every refresh (about 1.3 times per second), including position
    /// updates. Useful for SSE/WebSocket broadcast loops.
    /// </summary>
    public event EventHandler<MusicSnapshot>? SnapshotChanged;

    public MusicSnapshot Current => Volatile.Read(ref _current);

    public bool IsRunning => _running;

    /// <summary>
    /// Starts the background refresh loop. Idempotent; safe to call from the
    /// HTTP server at startup. A missing Windows session is not an exception:
    /// Current simply becomes unavailable and is refreshed again on later ticks.
    /// </summary>
    public async Task StartAsync(CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        await _lifecycleGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            ThrowIfDisposed();
            if (_running) return;

            while (_refreshSignal.Reader.TryRead(out _)) { }
            _cts = new CancellationTokenSource();
            _running = true;
            var token = _cts.Token;
            _workerTask = Task.Run(() => WorkerLoopAsync(token), CancellationToken.None);
            _pumpTask = Task.Run(() => PumpLoopAsync(token), CancellationToken.None);

            // The initial read is awaited so callers can serve a meaningful state
            // immediately. RefreshOnceAsync handles all SMTC failures internally.
            await RefreshOnceAsync(CancellationToken.None).ConfigureAwait(false);
        }
        finally
        {
            _lifecycleGate.Release();
        }
    }

    /// <summary>
    /// Returns the latest snapshot. If the service has not been started, this
    /// method starts it (and therefore also begins background polling).
    /// </summary>
    public async Task<MusicSnapshot> GetSnapshotAsync(CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        if (!_running) await StartAsync(cancellationToken).ConfigureAwait(false);
        return Current;
    }

    /// <summary>Forces an immediate SMTC read instead of waiting for the next tick.</summary>
    public async Task<MusicSnapshot> RefreshAsync(CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        if (!_running) return await GetSnapshotAsync(cancellationToken).ConfigureAwait(false);
        await RefreshOnceAsync(cancellationToken).ConfigureAwait(false);
        return Current;
    }

    public async Task<bool> PlayPauseAsync(CancellationToken cancellationToken = default)
        => await TrySendAsync(session => session.TryTogglePlayPauseAsync(), cancellationToken).ConfigureAwait(false);

    public async Task<bool> PlayAsync(CancellationToken cancellationToken = default)
        => await TrySendAsync(session => session.TryPlayAsync(), cancellationToken).ConfigureAwait(false);

    public async Task<bool> PauseAsync(CancellationToken cancellationToken = default)
        => await TrySendAsync(session => session.TryPauseAsync(), cancellationToken).ConfigureAwait(false);

    public async Task<bool> NextAsync(CancellationToken cancellationToken = default)
        => await TrySendAsync(session => session.TrySkipNextAsync(), cancellationToken).ConfigureAwait(false);

    public async Task<bool> PreviousAsync(CancellationToken cancellationToken = default)
        => await TrySendAsync(session => session.TrySkipPreviousAsync(), cancellationToken).ConfigureAwait(false);

    /// <summary>
    /// Requests a seek. <paramref name="position"/> is relative to the start of
    /// the current track (clamped to the SMTC seek range). Tick precision is
    /// required by SMTC, so sub-millisecond rounding is irrelevant here.
    /// </summary>
    public async Task<bool> SeekAsync(TimeSpan position, CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        if (position < TimeSpan.Zero) position = TimeSpan.Zero;
        var session = await GetActiveSessionAsync(cancellationToken).ConfigureAwait(false);
        if (session is null) return false;

        try
        {
            var timeline = session.GetTimelineProperties();
            long startTicks = timeline.StartTime.Ticks;
            long endTicks = timeline.EndTime.Ticks;
            long lower = Math.Max(startTicks, timeline.MinSeekTime.Ticks);
            long upper = endTicks > startTicks ? endTicks : long.MaxValue;
            if (timeline.MaxSeekTime.Ticks > startTicks)
                upper = Math.Min(upper, timeline.MaxSeekTime.Ticks);
            // Avoid overflow if a caller passes a huge TimeSpan.
            long offsetTicks = Math.Min(position.Ticks, long.MaxValue - startTicks);
            long targetTicks = startTicks + offsetTicks;
            if (targetTicks < lower) targetTicks = lower;
            if (targetTicks > upper) targetTicks = upper;
            var ok = await session.TryChangePlaybackPositionAsync(targetTicks);
            if (ok) QueueRefresh();
            return ok;
        }
        catch (Exception)
        {
            return false;
        }
    }

    public async Task StopAsync()
    {
        await _lifecycleGate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (!_running && _workerTask is null) return;
            _running = false;
            _cts?.Cancel();
            var tasks = new[] { _workerTask, _pumpTask }.Where(t => t is not null).Cast<Task>().ToArray();
            if (tasks.Length > 0)
            {
                try { await Task.WhenAll(tasks).ConfigureAwait(false); }
                catch (OperationCanceledException) { }
            }
            _workerTask = null;
            _pumpTask = null;

            await _refreshGate.WaitAsync().ConfigureAwait(false);
            try
            {
                DetachSession();
                if (_manager is not null) DetachManagerEvents(_manager);
                _manager = null;
                _managerError = null;
                _nextManagerAttemptUtc = default;
                ApplySnapshot(MusicSnapshot.Unavailable());
            }
            finally
            {
                _refreshGate.Release();
            }

            _cts?.Dispose();
            _cts = null;
        }
        finally
        {
            _lifecycleGate.Release();
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        StopAsync().GetAwaiter().GetResult();
        _disposed = true;
        _lifecycleGate.Dispose();
        _refreshGate.Dispose();
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        await StopAsync().ConfigureAwait(false);
        _disposed = true;
        _lifecycleGate.Dispose();
        _refreshGate.Dispose();
    }

    private void ThrowIfDisposed()
    {
        if (_disposed) throw new ObjectDisposedException(nameof(YandexMusicService));
    }

    private async Task<bool> TrySendAsync(
        Func<GlobalSystemMediaTransportControlsSession, Windows.Foundation.IAsyncOperation<bool>> command,
        CancellationToken cancellationToken)
    {
        ThrowIfDisposed();
        var session = await GetActiveSessionAsync(cancellationToken).ConfigureAwait(false);
        if (session is null) return false;
        try
        {
            bool ok = await command(session);
            if (ok) QueueRefresh();
            return ok;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private async Task<GlobalSystemMediaTransportControlsSession?> GetActiveSessionAsync(CancellationToken cancellationToken)
    {
        if (!_running) await StartAsync(cancellationToken).ConfigureAwait(false);
        return Volatile.Read(ref _session);
    }

    private void QueueRefresh()
    {
        if (!_running) return;
        _refreshSignal.Writer.TryWrite(true);
    }

    private async Task PumpLoopAsync(CancellationToken token)
    {
        try
        {
            using var timer = new PeriodicTimer(_options.PollInterval);
            while (await timer.WaitForNextTickAsync(token).ConfigureAwait(false))
                QueueRefresh();
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
        }
    }

    private async Task WorkerLoopAsync(CancellationToken token)
    {
        try
        {
            while (true)
            {
                await _refreshSignal.Reader.ReadAsync(token).ConfigureAwait(false);
                // Coalesce bursts such as a track change (media + timeline events).
                await Task.Delay(30, token).ConfigureAwait(false);
                while (_refreshSignal.Reader.TryRead(out _)) { }
                await RefreshOnceAsync(token).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
        }
    }

    private async Task RefreshOnceAsync(CancellationToken cancellationToken)
    {
        await _refreshGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!await EnsureManagerAsync().ConfigureAwait(false))
            {
                ApplySnapshot(MusicSnapshot.Unavailable(_managerError ?? "SMTC недоступен."));
                return;
            }

            GlobalSystemMediaTransportControlsSession? session;
            try
            {
                session = SelectYandexSession(_manager!);
            }
            catch (Exception ex)
            {
                ApplySnapshot(MusicSnapshot.Unavailable("Не удалось перечислить медиасессии: " + ex.Message));
                return;
            }

            AttachSession(session);
            if (session is null)
            {
                ApplySnapshot(MusicSnapshot.Unavailable());
                return;
            }

            try
            {
                ApplySnapshot(await ReadSessionAsync(session).ConfigureAwait(false));
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                // Keep the session attached: the next tick will retry. Do not
                // keep showing the old track as if it were still current.
                ApplySnapshot(MusicSnapshot.Unavailable("Не удалось прочитать состояние плеера: " + ex.Message)
                    with { Available = true });
            }
        }
        finally
        {
            _refreshGate.Release();
        }
    }

    private async Task<bool> EnsureManagerAsync()
    {
        if (_manager is not null) return true;
        if (DateTimeOffset.UtcNow < _nextManagerAttemptUtc) return false;

        try
        {
            var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            _manager = manager;
            _managerError = null;
            if (_running) AttachManagerEvents(manager);
            return true;
        }
        catch (Exception ex)
        {
            _managerError = "Windows SMTC недоступен: " + ex.Message;
            _nextManagerAttemptUtc = DateTimeOffset.UtcNow.AddSeconds(5);
            return false;
        }
    }

    private bool IsYandexSession(string appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return false;
        if (_options.SessionMatcher is not null) return _options.SessionMatcher(appId);
        foreach (var part in _options.AppIdContains)
        {
            if (!string.IsNullOrWhiteSpace(part) && appId.Contains(part, StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
    }

    private GlobalSystemMediaTransportControlsSession? SelectYandexSession(
        GlobalSystemMediaTransportControlsSessionManager manager)
    {
        var candidates = new List<GlobalSystemMediaTransportControlsSession>();
        foreach (var candidate in manager.GetSessions())
        {
            string appId;
            try { appId = candidate.SourceAppUserModelId; }
            catch (Exception) { continue; }
            if (IsYandexSession(appId)) candidates.Add(candidate);
        }

        if (candidates.Count == 0) return null;
        if (candidates.Count == 1) return candidates[0];

        // Prefer the session that is actually playing; when both the desktop
        // app and an embedded web player are paused, prefer Windows' "current".
        foreach (var candidate in candidates)
        {
            try
            {
                if (candidate.GetPlaybackInfo().PlaybackStatus ==
                    GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                    return candidate;
            }
            catch (Exception) { }
        }

        try
        {
            var current = manager.GetCurrentSession();
            if (current is not null)
            {
                var currentId = current.SourceAppUserModelId;
                foreach (var candidate in candidates)
                {
                    try
                    {
                        if (string.Equals(candidate.SourceAppUserModelId, currentId, StringComparison.Ordinal))
                            return candidate;
                    }
                    catch (Exception) { }
                }
            }
        }
        catch (Exception) { }

        return candidates[0];
    }

    private void AttachManagerEvents(GlobalSystemMediaTransportControlsSessionManager manager)
    {
        manager.SessionsChanged += OnSessionsChanged;
        manager.CurrentSessionChanged += OnCurrentSessionChanged;
    }

    private void DetachManagerEvents(GlobalSystemMediaTransportControlsSessionManager manager)
    {
        manager.SessionsChanged -= OnSessionsChanged;
        manager.CurrentSessionChanged -= OnCurrentSessionChanged;
    }

    private void OnSessionsChanged(
        GlobalSystemMediaTransportControlsSessionManager sender, SessionsChangedEventArgs args) => QueueRefresh();

    private void OnCurrentSessionChanged(
        GlobalSystemMediaTransportControlsSessionManager sender, CurrentSessionChangedEventArgs args) => QueueRefresh();

    private void AttachSession(GlobalSystemMediaTransportControlsSession? session)
    {
        if (ReferenceEquals(_session, session)) return;
        DetachSession();
        Volatile.Write(ref _session, session);
        if (session is not null && _running)
        {
            try
            {
                session.MediaPropertiesChanged += OnSessionPropertiesChanged;
                session.PlaybackInfoChanged += OnSessionPlaybackInfoChanged;
                session.TimelinePropertiesChanged += OnSessionTimelineChanged;
            }
            catch (Exception)
            {
                // The session may have closed between GetSessions() and the
                // subscription. The next manager event/tick will re-select it.
            }
        }
    }

    private void DetachSession()
    {
        var session = Volatile.Read(ref _session);
        if (session is null) return;
        try
        {
            session.MediaPropertiesChanged -= OnSessionPropertiesChanged;
            session.PlaybackInfoChanged -= OnSessionPlaybackInfoChanged;
            session.TimelinePropertiesChanged -= OnSessionTimelineChanged;
        }
        catch (Exception) { }
        Volatile.Write(ref _session, null);
    }

    private void OnSessionPropertiesChanged(
        GlobalSystemMediaTransportControlsSession sender, MediaPropertiesChangedEventArgs args) => QueueRefresh();

    private void OnSessionPlaybackInfoChanged(
        GlobalSystemMediaTransportControlsSession sender, PlaybackInfoChangedEventArgs args) => QueueRefresh();

    private void OnSessionTimelineChanged(
        GlobalSystemMediaTransportControlsSession sender, TimelinePropertiesChangedEventArgs args) => QueueRefresh();

    private async Task<MusicSnapshot> ReadSessionAsync(GlobalSystemMediaTransportControlsSession session)
    {
        var now = DateTimeOffset.UtcNow;
        var info = session.GetPlaybackInfo();
        var timeline = session.GetTimelineProperties();
        var props = await session.TryGetMediaPropertiesAsync();

        long startTicks = timeline.StartTime.Ticks;
        long endTicks = timeline.EndTime.Ticks;
        long positionTicks = timeline.Position.Ticks;

        if (info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
        {
            var lastUpdated = timeline.LastUpdatedTime;
            if (lastUpdated != default)
            {
                var elapsed = now - lastUpdated;
                if (elapsed > TimeSpan.Zero) positionTicks += elapsed.Ticks;
            }
        }

        if (positionTicks < startTicks) positionTicks = startTicks;
        if (endTicks > startTicks && positionTicks > endTicks) positionTicks = endTicks;
        long durationMs = endTicks > startTicks ? (endTicks - startTicks) / TimeSpan.TicksPerMillisecond : 0;
        long positionMs = Math.Max(0, positionTicks - startTicks) / TimeSpan.TicksPerMillisecond;

        var status = info.PlaybackStatus switch
        {
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => MusicStatuses.Playing,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => MusicStatuses.Paused,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped => MusicStatuses.Stopped,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Opened => MusicStatuses.Opened,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing => MusicStatuses.Changing,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed => MusicStatuses.Closed,
            _ => info.PlaybackStatus.ToString().ToLowerInvariant(),
        };

        string title = props.Title ?? "";
        string artist = props.Artist ?? "";
        string album = props.AlbumTitle ?? "";
        string trackKey = title + "\u001f" + artist + "\u001f" + album;
        await EnsureArtworkAsync(props, trackKey).ConfigureAwait(false);

        byte[]? artwork;
        string artworkMime, artworkVersion;
        lock (_artworkLock)
        {
            bool sameTrack = string.Equals(_artworkTrackKey, trackKey, StringComparison.Ordinal);
            artwork = sameTrack ? _artworkBytes : null;
            artworkMime = sameTrack ? _artworkMime : "";
            artworkVersion = sameTrack ? _artworkVersion : "";
        }

        var controls = info.Controls;
        return new MusicSnapshot
        {
            Available = true,
            IsPlaying = info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing,
            Status = status,
            Title = title,
            Artist = artist,
            Album = album,
            DurationMs = durationMs,
            PositionMs = positionMs,
            PositionUpdatedAt = now.ToUnixTimeMilliseconds(),
            Source = "yandex-music",
            SourceApp = session.SourceAppUserModelId ?? "",
            SourceLabel = "Яндекс Музыка",
            IsYandex = true,
            CanPlayPause = controls is not null &&
                           (controls.IsPlayPauseToggleEnabled || controls.IsPlayEnabled || controls.IsPauseEnabled),
            CanNext = controls?.IsNextEnabled ?? false,
            CanPrevious = controls?.IsPreviousEnabled ?? false,
            ArtworkBytes = artwork,
            ArtworkMime = artworkMime,
            ArtworkVersion = artworkVersion,
            CapturedAt = now,
            Error = null,
        };
    }

    private async Task EnsureArtworkAsync(
        GlobalSystemMediaTransportControlsSessionMediaProperties props, string trackKey)
    {
        var thumbnail = props.Thumbnail;
        if (thumbnail is null)
        {
            // Some players briefly omit Thumbnail while PlaybackInfo changes.
            // Drop the cache only when the track itself changed; for the same
            // track keep the last cover instead of making the UI flicker.
            lock (_artworkLock) DropArtworkIfDifferentTrackLocked(trackKey);
            return;
        }

        lock (_artworkLock)
        {
            if (string.Equals(_artworkTrackKey, trackKey, StringComparison.Ordinal) && _artworkBytes is { Length: > 0 })
                return;
        }

        IRandomAccessStreamWithContentType? stream = null;
        try
        {
            stream = await thumbnail.OpenReadAsync();
            ulong size = stream.Size;
            if (size == 0 || size > (ulong)_options.MaxArtworkBytes)
            {
                lock (_artworkLock) DropArtworkIfDifferentTrackLocked(trackKey);
                return;
            }

            var bytes = new byte[(int)size];
            int offset = 0;
            using (var reader = new DataReader(stream.GetInputStreamAt(0)))
            {
                ulong remaining = size;
                while (remaining > 0)
                {
                    uint loaded = await reader.LoadAsync((uint)Math.Min(remaining, 64 * 1024UL));
                    if (loaded == 0) break;
                    var chunk = new byte[(int)loaded];
                    reader.ReadBytes(chunk);
                    System.Buffer.BlockCopy(chunk, 0, bytes, offset, (int)loaded);
                    offset += (int)loaded;
                    remaining -= loaded;
                }
            }

            if (offset == 0)
            {
                lock (_artworkLock) DropArtworkIfDifferentTrackLocked(trackKey);
                return;
            }
            if (offset != bytes.Length) Array.Resize(ref bytes, offset);

            string mime = DetectImageMime(bytes, stream.ContentType);
            string version = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            lock (_artworkLock)
            {
                _artworkTrackKey = trackKey;
                _artworkBytes = bytes;
                _artworkMime = mime;
                _artworkVersion = version;
            }
        }
        catch (Exception)
        {
            // A missing thumbnail must never hide the track itself. Retry on the
            // next tick; an existing cache for the same track is kept.
            lock (_artworkLock) DropArtworkIfDifferentTrackLocked(trackKey);
        }
        finally
        {
            stream?.Dispose();
        }
    }

    private void ClearArtworkLocked()
    {
        _artworkTrackKey = null;
        _artworkBytes = null;
        _artworkMime = "";
        _artworkVersion = "";
    }

    private void DropArtworkIfDifferentTrackLocked(string trackKey)
    {
        if (!string.Equals(_artworkTrackKey, trackKey, StringComparison.Ordinal))
            ClearArtworkLocked();
    }

    private static string DetectImageMime(byte[] bytes, string? contentType)
    {
        if (bytes.Length >= 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47)
            return "image/png";
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
            return "image/jpeg";
        if (bytes.Length >= 6 && bytes[0] == (byte)'G' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F')
            return "image/gif";
        if (bytes.Length >= 12 && bytes[0] == (byte)'R' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F' &&
            bytes[3] == (byte)'F' && bytes[8] == (byte)'W' && bytes[9] == (byte)'E' && bytes[10] == (byte)'B' &&
            bytes[11] == (byte)'P')
            return "image/webp";

        if (!string.IsNullOrWhiteSpace(contentType))
        {
            var normalized = contentType.Split(';')[0].Trim().ToLowerInvariant();
            if (normalized.StartsWith("image/", StringComparison.Ordinal)) return normalized;
        }
        return "image/jpeg";
    }

    private void ApplySnapshot(MusicSnapshot snapshot)
    {
        var previous = Interlocked.Exchange(ref _current, snapshot);

        bool nowPlaying = previous.Available != snapshot.Available ||
                          previous.IsPlaying != snapshot.IsPlaying ||
                          !string.Equals(previous.Status, snapshot.Status, StringComparison.Ordinal) ||
                          !string.Equals(previous.Title, snapshot.Title, StringComparison.Ordinal) ||
                          !string.Equals(previous.Artist, snapshot.Artist, StringComparison.Ordinal) ||
                          !string.Equals(previous.Album, snapshot.Album, StringComparison.Ordinal) ||
                          !string.Equals(previous.SourceApp, snapshot.SourceApp, StringComparison.Ordinal);

        bool state = nowPlaying ||
                     !string.Equals(previous.ArtworkVersion, snapshot.ArtworkVersion, StringComparison.Ordinal) ||
                     !string.Equals(previous.SourceLabel, snapshot.SourceLabel, StringComparison.Ordinal) ||
                     !string.Equals(previous.Error, snapshot.Error, StringComparison.Ordinal) ||
                     previous.CanPlayPause != snapshot.CanPlayPause ||
                     previous.CanNext != snapshot.CanNext ||
                     previous.CanPrevious != snapshot.CanPrevious;

        if (nowPlaying) Raise(NowPlayingChanged, snapshot);
        if (state) Raise(StateChanged, snapshot);
        Raise(SnapshotChanged, snapshot);
    }

    private void Raise(EventHandler<MusicSnapshot>? handler, MusicSnapshot snapshot)
    {
        if (handler is null) return;
        foreach (Delegate subscriber in handler.GetInvocationList())
        {
            try
            {
                ((EventHandler<MusicSnapshot>)subscriber)(this, snapshot);
            }
            catch (Exception)
            {
                // Never let a UI/SSE subscriber kill the polling loop.
            }
        }
    }
}
