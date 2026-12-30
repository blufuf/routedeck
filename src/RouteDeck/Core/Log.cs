using System.Text;

namespace RouteDeck.Core;

/// <summary>Small dependency-free file logger. Never throws into game-facing code paths.</summary>
public static class Log
{
    private static readonly object Gate = new();
    private static string? _file;

    public static void Init(string directory)
    {
        try
        {
            Directory.CreateDirectory(directory);
            _file = Path.Combine(directory, "route-deck.log");
            var info = new FileInfo(_file);
            if (info.Exists && info.Length > 2_000_000)
            {
                var old = Path.Combine(directory, "route-deck.previous.log");
                File.Delete(old);
                File.Move(_file, old);
            }
        }
        catch
        {
            _file = null;
        }
    }

    public static void Info(string message) => Write("INF", message, null);
    public static void Warn(string message) => Write("WRN", message, null);

    public static void Error(string message, Exception? ex = null) => Write("ERR", message, ex);

    private static void Write(string level, string message, Exception? ex)
    {
        var line = $"{DateTimeOffset.Now:yyyy-MM-dd HH:mm:ss.fff} [{level}] {message}";
        if (ex is not null) line += Environment.NewLine + ex;
        System.Diagnostics.Debug.WriteLine(line);
        lock (Gate)
        {
            if (_file is null) return;
            try
            {
                File.AppendAllText(_file, line + Environment.NewLine, Encoding.UTF8);
            }
            catch
            {
                // Logging must never take the app down.
            }
        }
    }
}
