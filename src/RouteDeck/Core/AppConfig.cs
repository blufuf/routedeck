using System.Security.Cryptography;
using System.Text.Json;

namespace RouteDeck.Core;

public sealed class AppConfig
{
    public int Port { get; set; } = 17321;
    public string Token { get; set; } = "";
    public bool FollowVehicle { get; set; } = true;
    public string Theme { get; set; } = "dark";
    public string? Ets2Path { get; set; }
    public string? LastDestinationId { get; set; }
    public bool AutoInstallPlugin { get; set; } = true;

    public static AppConfig Load(string path, LaunchOptions options)
    {
        AppConfig? config = null;
        if (!options.ResetConfig && File.Exists(path))
        {
            try
            {
                config = JsonSerializer.Deserialize<AppConfig>(File.ReadAllText(path),
                    new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            }
            catch (Exception ex)
            {
                Log.Warn($"config.json повреждён, создаю новый: {ex.Message}");
            }
        }

        config ??= new AppConfig();
        if (string.IsNullOrWhiteSpace(config.Token) || config.Token.Length < 8)
            config.Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
        if (config.Port is < 1024 or > 65535) config.Port = 17321;
        if (options.Port is { } port) config.Port = port;
        if (options.DataDir is null && !string.IsNullOrWhiteSpace(config.Ets2Path) &&
            Directory.Exists(Path.Combine(config.Ets2Path!, "bin", "win_x64")))
        {
            // Keep user-selected game directory.
        }
        else if (!string.IsNullOrWhiteSpace(options.GameDir))
        {
            config.Ets2Path = options.GameDir;
        }

        config.Save(path);
        return config;
    }

    public void Save(string path)
    {
        try
        {
            var dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
            File.Move(tmp, path, overwrite: true);
        }
        catch (Exception ex)
        {
            Log.Warn($"Не удалось сохранить config.json: {ex.Message}");
        }
    }
}
