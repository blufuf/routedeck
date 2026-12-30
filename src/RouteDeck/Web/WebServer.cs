using System.Collections.Concurrent;
using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging;
using RouteDeck.Core;

namespace RouteDeck.Web;

public sealed class WebServer : IAsyncDisposable
{
    private readonly AppHost _host;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private WebApplication? _app;
    private CancellationTokenSource? _cts;
    private Task? _broadcastTask;
    private readonly ConcurrentDictionary<Guid, WebSocket> _sockets = new();
    private int _actualPort;

    public WebServer(AppHost host) => _host = host;
    public int ActualPort => _actualPort;

    public async Task<int> StartAsync(CancellationToken ct = default)
    {
        var preferred = _host.Config.Port;
        Exception? last = null;
        for (var attempt = 0; attempt < 6; attempt++)
        {
            var port = attempt == 0 ? NetworkInfo.FindFreePort(preferred) : preferred + attempt;
            try
            {
                var builder = WebApplication.CreateSlimBuilder();
                builder.Logging.ClearProviders();
                builder.WebHost.ConfigureKestrel(o =>
                {
                    // Explicit IPv4 wildcard: the phone UI always connects over IPv4 on a LAN.
                    o.Listen(IPAddress.Any, port);
                    o.Limits.MaxRequestBodySize = 256 * 1024;
                    o.AddServerHeader = false;
                });

                var app = builder.Build();
                Configure(app);
                await app.StartAsync(ct).ConfigureAwait(false);
                _app = app;
                _actualPort = port;
                _cts = new CancellationTokenSource();
                _broadcastTask = Task.Run(() => BroadcastLoopAsync(_cts.Token));
                Log.Info($"Веб-сервер RouteDeck запущен: http://0.0.0.0:{port}/");
                return port;
            }
            catch (Exception ex)
            {
                last = ex;
                Log.Warn($"Не удалось запустить сервер на порту {port}: {ex.Message}");
                await Task.Delay(150, ct).ConfigureAwait(false);
            }
        }
        throw new InvalidOperationException("Не удалось запустить локальный веб-сервер.", last);
    }

    private void Configure(WebApplication app)
    {
        app.Use(async (ctx, next) =>
        {
            ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
            ctx.Response.Headers["Referrer-Policy"] = "no-referrer";
            ctx.Response.Headers["X-Frame-Options"] = "SAMEORIGIN";
            await next().ConfigureAwait(false);
        });

        app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(15) });

        var webProvider = new PhysicalFileProvider(_host.Paths.WebRoot);
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = webProvider });
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = webProvider,
            ServeUnknownFileTypes = true,
            OnPrepareResponse = ctx =>
            {
                var path = ctx.Context.Request.Path.Value ?? "";
                if (path.EndsWith(".html", StringComparison.OrdinalIgnoreCase) || path == "/")
                    ctx.Context.Response.Headers.CacheControl = "no-store";
                else
                    ctx.Context.Response.Headers.CacheControl = "public, max-age=300";
            },
        });

        if (Directory.Exists(_host.Paths.MapsDir))
        {
            app.UseStaticFiles(new StaticFileOptions
            {
                RequestPath = "/maps",
                FileProvider = new PhysicalFileProvider(_host.Paths.MapsDir),
                ServeUnknownFileTypes = true,
                OnPrepareResponse = ctx =>
                {
                    ctx.Context.Response.Headers.CacheControl = "public, max-age=3600";
                },
            });
        }

        app.MapGet("/api/health", () => Results.Json(new
        {
            ok = true,
            app = "RouteDeck",
            version = _host.Version,
            demo = _host.Options.Demo,
            time = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
        }));

        app.MapGet("/api/bootstrap", (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            return Results.Json(new BootstrapResponse
            {
                State = _host.BuildState(),
                Urls = _host.Urls,
                Theme = _host.Config.Theme,
                Token = _host.Config.Token,
                InstanceId = _host.InstanceId,
            }, _json);
        });

        app.MapGet("/api/state", (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            return Results.Json(_host.BuildState(), _json);
        });

        app.MapGet("/api/search", async (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            var query = (ctx.Request.Query["q"].ToString() ?? "").Trim();
            if (query.Length < 2) return Results.Json(new { results = Array.Empty<Place>() }, _json);
            var limit = int.TryParse(ctx.Request.Query["limit"], out var l) ? Math.Clamp(l, 1, 40) : 12;
            var results = await _host.Navigation.SearchAsync(query, limit, ctx.RequestAborted).ConfigureAwait(false);
            return Results.Json(new { results }, _json);
        });

        app.MapPost("/api/route", async (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            RouteRequest? request;
            try
            {
                request = await JsonSerializer.DeserializeAsync<RouteRequest>(ctx.Request.Body, _json, ctx.RequestAborted)
                    .ConfigureAwait(false);
            }
            catch
            {
                return Results.BadRequest(new { ok = false, error = "Некорректный запрос." });
            }

            if (request?.Destination is null || string.IsNullOrWhiteSpace(request.Destination.Name))
                return Results.BadRequest(new { ok = false, error = "Не выбрано место назначения." });

            var destination = request.Destination;
            if (string.IsNullOrWhiteSpace(destination.Id))
                destination.Id = $"custom:{destination.X:F1}:{destination.Z:F1}";
            var nav = await _host.Navigation.SetDestinationAsync(destination, ctx.RequestAborted).ConfigureAwait(false);
            return Results.Json(new { ok = nav.Status != "error", navigation = nav, state = _host.BuildState() }, _json);
        });

        app.MapPost("/api/route/cancel", (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            _host.Navigation.Cancel();
            return Results.Json(new { ok = true, state = _host.BuildState() }, _json);
        });

        app.MapPost("/api/nav/follow", async (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            var request = await JsonSerializer.DeserializeAsync<FollowRequest>(ctx.Request.Body, _json, ctx.RequestAborted)
                .ConfigureAwait(false);
            if (request is not null)
            {
                _host.Navigation.SetFollow(request.Follow);
                _host.Config.FollowVehicle = request.Follow;
                _host.SaveConfig();
            }
            return Results.Json(new { ok = true, state = _host.BuildState() }, _json);
        });

        app.MapPost("/api/media", async (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            MediaRequest? request;
            try
            {
                request = await JsonSerializer.DeserializeAsync<MediaRequest>(ctx.Request.Body, _json, ctx.RequestAborted)
                    .ConfigureAwait(false);
            }
            catch
            {
                return Results.BadRequest(new { ok = false, error = "Некорректный запрос." });
            }
            var action = (request?.Action ?? "").Trim().ToLowerInvariant();
            if (action is not ("toggle" or "play" or "pause" or "next" or "previous" or "seek"))
                return Results.BadRequest(new { ok = false, error = "Неизвестное действие." });
            var music = await _host.Music.ExecuteAsync(action, request?.PositionMs, ctx.RequestAborted).ConfigureAwait(false);
            return Results.Json(new { ok = string.IsNullOrEmpty(music.Error), music }, _json);
        });

        app.MapPost("/api/player/open", (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            _host.RequestOpenMusicPlayer();
            return Results.Json(new { ok = true });
        });

        app.MapPost("/api/network/refresh", (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            _host.RefreshUrls();
            return Results.Json(new { ok = true, urls = _host.Urls }, _json);
        });

        app.MapGet("/api/artwork", async (HttpContext ctx) =>
        {
            if (!Authorized(ctx)) return Unauthorized();
            var art = await _host.Music.GetArtworkAsync(ctx.RequestAborted).ConfigureAwait(false);
            if (art is null) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "private, max-age=600";
            return Results.File(art.Value.Data, art.Value.ContentType);
        });

        app.Map("/ws", async ctx =>
        {
            if (!ctx.WebSockets.IsWebSocketRequest || !Authorized(ctx))
            {
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }
            using var socket = await ctx.WebSockets.AcceptWebSocketAsync().ConfigureAwait(false);
            var id = Guid.NewGuid();
            try
            {
                var hello = Envelope(_host.BuildState());
                await socket.SendAsync(hello, WebSocketMessageType.Text, true, ctx.RequestAborted).ConfigureAwait(false);
                _sockets[id] = socket;
                var buffer = new byte[256];
                while (socket.State == WebSocketState.Open && !ctx.RequestAborted.IsCancellationRequested)
                {
                    var result = await socket.ReceiveAsync(buffer, ctx.RequestAborted).ConfigureAwait(false);
                    if (result.MessageType == WebSocketMessageType.Close) break;
                }
            }
            catch (OperationCanceledException) { /* client went away */ }
            catch (WebSocketException) { /* client went away */ }
            finally
            {
                _sockets.TryRemove(id, out _);
                try
                {
                    if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                        await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None)
                            .ConfigureAwait(false);
                }
                catch { /* ignore */ }
            }
        });
    }

    private bool Authorized(HttpContext ctx)
    {
        var supplied = ctx.Request.Query["k"].ToString();
        if (string.IsNullOrEmpty(supplied))
            supplied = ctx.Request.Headers["X-RouteDeck-Key"].ToString();
        if (string.IsNullOrEmpty(supplied))
        {
            var auth = ctx.Request.Headers.Authorization.ToString();
            if (auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) supplied = auth[7..];
        }
        if (string.IsNullOrEmpty(supplied)) return false;
        var expected = _host.Config.Token;
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(supplied), Encoding.UTF8.GetBytes(expected));
    }

    private static IResult Unauthorized() => Results.Json(new { ok = false, error = "Требуется ключ доступа." }, statusCode: 401);

    private byte[] Envelope(AppState state)
    {
        return JsonSerializer.SerializeToUtf8Bytes(new StateEnvelope { Type = "state", Data = state }, _json);
    }

    private async Task BroadcastLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(200, ct).ConfigureAwait(false);
                if (_sockets.IsEmpty) continue;
                var bytes = Envelope(_host.BuildState());
                foreach (var pair in _sockets.ToArray())
                {
                    var socket = pair.Value;
                    if (socket.State != WebSocketState.Open)
                    {
                        _sockets.TryRemove(pair.Key, out _);
                        continue;
                    }
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    timeout.CancelAfter(TimeSpan.FromSeconds(2));
                    try
                    {
                        await socket.SendAsync(bytes, WebSocketMessageType.Text, true, timeout.Token).ConfigureAwait(false);
                    }
                    catch
                    {
                        _sockets.TryRemove(pair.Key, out _);
                        try { socket.Abort(); } catch { /* ignore */ }
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                Log.Warn($"Ошибка WebSocket-рассылки: {ex.Message}");
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        _cts?.Cancel();
        foreach (var socket in _sockets.Values)
        {
            try { socket.Abort(); } catch { /* ignore */ }
        }
        _sockets.Clear();
        if (_broadcastTask is not null)
        {
            try { await _broadcastTask.WaitAsync(TimeSpan.FromSeconds(1)).ConfigureAwait(false); } catch { /* ignore */ }
        }
        if (_app is not null)
        {
            try
            {
                using var stopCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                await _app.StopAsync(stopCts.Token).ConfigureAwait(false);
            }
            catch { /* ignore */ }
            try { await _app.DisposeAsync().ConfigureAwait(false); } catch { /* ignore */ }
        }
        _cts?.Dispose();
    }

    private sealed class StateEnvelope
    {
        public string Type { get; set; } = "state";
        public AppState Data { get; set; } = new();
    }

    private sealed class RouteRequest
    {
        public Place? Destination { get; set; }
    }

    private sealed class FollowRequest
    {
        public bool Follow { get; set; }
    }

    private sealed class MediaRequest
    {
        public string? Action { get; set; }
        public long? PositionMs { get; set; }
    }

}
