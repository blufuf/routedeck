using System.Text.Encodings.Web;
using System.Text.Json;
using RouteDeck.Core;

// "Pause" on a paused Yandex Music session is a safe no-op command that still
// exercises IMusicService.ExecuteAsync end-to-end. To avoid interrupting a user
// who starts listening while this test runs, the command is skipped when the
// session is already playing. The test never logs in anywhere.
var service = new SmtcMusicService();
try
{
    await Task.Delay(1200);
    var before = service.Snapshot();
    Print("before", before);

    if (!before.IsPlaying)
    {
        var after = await service.ExecuteAsync("pause");
        Print("after-pause-noop", after);
    }
    else
    {
        Console.WriteLine("executeAsync pause skipped: the session is currently playing.");
    }

    var artwork = await service.GetArtworkAsync();
    Console.WriteLine("artwork=" + (artwork is null
        ? "none"
        : artwork.Value.Data.Length + " bytes, " + artwork.Value.ContentType));
    Console.WriteLine("artworkPath=" + (before.ArtworkUrl.Length > 0 ? before.ArtworkUrl : "<none>") +
                      " artworkVersion=" + (before.ArtworkVersion.Length > 0 ? before.ArtworkVersion[..16] : "<none>"));
}
finally
{
    await service.DisposeAsync();
}

static void Print(string label, MusicState state)
{
    var json = JsonSerializer.Serialize(state, new JsonSerializerOptions
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    });
    Console.WriteLine("== " + label + " ==");
    Console.WriteLine(json);
}
