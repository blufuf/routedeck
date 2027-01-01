using System.Diagnostics;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace RouteDeck.Core;

public sealed record UpdateRelease(string Version, string Tag, string ZipUrl, string? Sha256Url, string Notes, long Size);
public sealed record UpdateDownloadProgress(long ReceivedBytes, long TotalBytes);

/// <summary>
/// Self-update from public GitHub Releases. The app checks the latest release,
/// downloads RouteDeck-win-x64.zip, verifies its SHA-256 when a .sha256 asset is
/// present, and hands over to a tiny PowerShell updater that waits for this
/// process to exit, unpacks the archive over the install directory and starts
/// RouteDeck again.
/// </summary>
public static class UpdateService
{
    public const string GitHubOwner = "blufuf";
    public const string GitHubRepo = "routedeck";
    public const string UpdateZipName = "RouteDeck-win-x64.zip";
    public const string DevReleaseTag = "dev";
    public const string DevZipName = "RouteDeck-Dev-win-x64.zip";
    public const string DevManifestName = "dev.json";

    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("RouteDeck-Updater/1.0");
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        return client;
    }

    public static Version CurrentVersion => typeof(UpdateService).Assembly.GetName().Version ?? new Version(0, 0);

    public static string CurrentVersionText(int parts = 3)
    {
        if (BuildInfo.IsDev) return BuildInfo.DevVersion;
        var v = CurrentVersion;
        return parts switch
        {
            2 => $"{v.Major}.{v.Minor}",
            3 => $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}",
            _ => v.ToString(),
        };
    }

    private static Version Normalize(Version v) => new(v.Major, v.Minor, Math.Max(0, v.Build), Math.Max(0, v.Revision));

    public static async Task<UpdateRelease?> CheckLatestAsync(CancellationToken ct = default)
    {
        if (BuildInfo.IsDev)
            return await CheckDevLatestAsync(ct).ConfigureAwait(false);

        var url = $"https://api.github.com/repos/{GitHubOwner}/{GitHubRepo}/releases/latest";
        using var response = await Http.GetAsync(url, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            Log.Warn($"Проверка обновлений: GitHub ответил {(int)response.StatusCode} {response.ReasonPhrase}");
            return null;
        }
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var tag = root.TryGetProperty("tag_name", out var tagEl) ? tagEl.GetString() ?? "" : "";
        var versionText = tag.TrimStart('v', 'V');
        if (!Version.TryParse(versionText, out var version))
        {
            Log.Warn($"Проверка обновлений: не удалось разобрать версию релиза '{tag}'");
            return null;
        }
        if (Normalize(version) <= Normalize(CurrentVersion))
            return null;

        string? zipUrl = null, shaUrl = null;
        long zipSize = 0;
        if (root.TryGetProperty("assets", out var assets))
        {
            foreach (var asset in assets.EnumerateArray())
            {
                var name = asset.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "";
                var dl = asset.TryGetProperty("browser_download_url", out var u) ? u.GetString() : null;
                if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(dl)) continue;
                // Checksum must belong to the exact stable asset the updater
                // downloads. Other Release archives may carry their own .sha256.
                if (name.Equals(UpdateZipName + ".sha256", StringComparison.OrdinalIgnoreCase))
                {
                    shaUrl ??= dl;
                }
                else if (name.EndsWith("win-x64.zip", StringComparison.OrdinalIgnoreCase))
                {
                    // Prefer the stable, version-less asset name used by the updater.
                    if (zipUrl is null || name.Equals(UpdateZipName, StringComparison.OrdinalIgnoreCase))
                    {
                        zipUrl = dl;
                        zipSize = asset.TryGetProperty("size", out var sz) && sz.TryGetInt64(out var s) ? s : 0;
                    }
                }
            }
        }
        if (zipUrl is null)
        {
            Log.Warn($"Релиз {tag} не содержит {UpdateZipName}; обновление пропущено");
            return null;
        }
        var notes = root.TryGetProperty("body", out var body) ? body.GetString() ?? "" : "";
        return new UpdateRelease(versionText, tag, zipUrl, shaUrl, notes, zipSize);
    }

    /// <summary>
    /// DEV builds follow the single rolling "dev" prerelease. Stable users keep
    /// using /releases/latest, which ignores prereleases, so the two channels
    /// never see each other's builds.
    /// </summary>
    private static async Task<UpdateRelease?> CheckDevLatestAsync(CancellationToken ct)
    {
        var url = $"https://api.github.com/repos/{GitHubOwner}/{GitHubRepo}/releases/tags/{DevReleaseTag}";
        using var response = await Http.GetAsync(url, ct).ConfigureAwait(false);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            return null;
        if (!response.IsSuccessStatusCode)
        {
            Log.Warn($"Проверка DEV-обновлений: GitHub ответил {(int)response.StatusCode} {response.ReasonPhrase}");
            return null;
        }
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        string? manifestUrl = null, zipUrl = null, shaUrl = null;
        long zipSize = 0;
        if (root.TryGetProperty("assets", out var assets))
        {
            foreach (var asset in assets.EnumerateArray())
            {
                var name = asset.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "";
                var dl = asset.TryGetProperty("browser_download_url", out var u) ? u.GetString() : null;
                if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(dl)) continue;
                if (name.Equals(DevManifestName, StringComparison.OrdinalIgnoreCase))
                    manifestUrl ??= dl;
                else if (name.Equals(DevZipName + ".sha256", StringComparison.OrdinalIgnoreCase))
                    shaUrl ??= dl;
                else if (name.Equals(DevZipName, StringComparison.OrdinalIgnoreCase))
                {
                    zipUrl = dl;
                    zipSize = asset.TryGetProperty("size", out var sz) && sz.TryGetInt64(out var s) ? s : 0;
                }
            }
        }
        if (manifestUrl is null || zipUrl is null)
        {
            Log.Warn($"DEV-канал {DevReleaseTag} не содержит {DevManifestName}/{DevZipName}; обновление пропущено");
            return null;
        }
        var manifestText = await Http.GetStringAsync(manifestUrl, ct).ConfigureAwait(false);
        using var manifest = JsonDocument.Parse(manifestText);
        var mr = manifest.RootElement;
        var build = mr.TryGetProperty("build", out var b) && b.TryGetInt32(out var bi) ? bi : 0;
        var version = mr.TryGetProperty("version", out var v) ? v.GetString() ?? BuildInfo.DevVersion : BuildInfo.DevVersion;
        var notes = mr.TryGetProperty("notes", out var nt) ? nt.GetString() ?? "" : "";
        if (build <= BuildInfo.DevBuild)
            return null;
        return new UpdateRelease(version, DevReleaseTag, zipUrl, shaUrl, notes, zipSize);
    }

    public static async Task<string> DownloadAsync(UpdateRelease release, string updatesDir, CancellationToken ct = default,
        IProgress<UpdateDownloadProgress>? progress = null)
    {
        Directory.CreateDirectory(updatesDir);
        var zipPath = Path.Combine(updatesDir, UpdateZipName);
        var partPath = zipPath + ".part";
        if (File.Exists(partPath)) File.Delete(partPath);
        try
        {
            using (var response = await Http.GetAsync(release.ZipUrl, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                var total = response.Content.Headers.ContentLength ?? release.Size;
                await using var output = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20, useAsync: true);
                await using var input = await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
                var buffer = new byte[1 << 20];
                long received = 0;
                int read;
                while ((read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length), ct).ConfigureAwait(false)) > 0)
                {
                    await output.WriteAsync(buffer.AsMemory(0, read), ct).ConfigureAwait(false);
                    received += read;
                    progress?.Report(new UpdateDownloadProgress(received, total > 0 ? total : release.Size));
                }
            }

            if (!string.IsNullOrEmpty(release.Sha256Url))
            {
                try
                {
                    var text = await Http.GetStringAsync(release.Sha256Url, ct).ConfigureAwait(false);
                    var expected = text.Trim().Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
                    if (expected is not { Length: 64 })
                        throw new InvalidDataException("Файл контрольной суммы обновления повреждён");
                    if (expected is { Length: 64 })
                    {
                        await using var input = File.OpenRead(partPath);
                        var actual = Convert.ToHexString(await SHA256.HashDataAsync(input, ct).ConfigureAwait(false));
                        if (!actual.Equals(expected, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("Контрольная сумма скачанного обновления не совпадает");
                        Log.Info($"Обновление {release.Tag}: SHA-256 подтверждён");
                    }
                }
                catch (Exception ex) when (ex is not InvalidDataException)
                {
                    Log.Warn("Не удалось проверить SHA-256 обновления: " + ex.Message);
                }
            }

            File.Move(partPath, zipPath, true);
            return zipPath;
        }
        catch
        {
            try { if (File.Exists(partPath)) File.Delete(partPath); }
            catch { /* best effort cleanup */ }
            throw;
        }
    }

    private static string PsQuote(string value) => "'" + value.Replace("'", "''") + "'";

    public static string WriteUpdaterScript(UpdateRelease release, string zipPath, string installDir, string updatesDir)
    {
        Directory.CreateDirectory(updatesDir);
        var scriptPath = Path.Combine(updatesDir, $"apply-update-{release.Tag}.ps1");
        var logPath = Path.Combine(updatesDir, "apply-update.log");
        var pid = Environment.ProcessId;
        var safeDir = installDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var sb = new StringBuilder();
        sb.AppendLine("$ErrorActionPreference = 'Stop'");
        sb.AppendLine($"$log = {PsQuote(logPath)}");
        sb.AppendLine("function Write-Log([string]$m) { Add-Content -LiteralPath $log -Value ((Get-Date -Format 's') + ' ' + $m) -Encoding UTF8 }");
        sb.AppendLine($"Write-Log 'update {release.Tag}: waiting for RouteDeck PID {pid}'");
        sb.AppendLine($"$pidToWait = {pid}");
        sb.AppendLine("$deadline = (Get-Date).AddSeconds(60)");
        sb.AppendLine("while ((Get-Process -Id $pidToWait -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }");
        sb.AppendLine("Start-Sleep -Milliseconds 800");
        sb.AppendLine($"$zip = {PsQuote(zipPath)}");
        sb.AppendLine($"$dir = {PsQuote(safeDir)}");
        sb.AppendLine("Write-Log \"extracting $zip to $dir\"");
        sb.AppendLine("$tar = Join-Path $env:SystemRoot 'System32\\tar.exe'");
        sb.AppendLine("if (Test-Path -LiteralPath $tar) {");
        sb.AppendLine("    & $tar -xf $zip -C $dir");
        sb.AppendLine("    if ($LASTEXITCODE -ne 0) { throw \"tar failed with exit code $LASTEXITCODE\" }");
        sb.AppendLine("} else {");
        sb.AppendLine("    Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force");
        sb.AppendLine("}");
        sb.AppendLine("Write-Log 'files extracted, starting RouteDeck'");
        sb.AppendLine("Start-Process -FilePath (Join-Path $dir 'RouteDeck.exe') -WorkingDirectory $dir");
        sb.AppendLine("Write-Log 'done'");
        sb.AppendLine("Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue");
        // UTF-8 with BOM so Windows PowerShell 5.1 reads it correctly.
        File.WriteAllText(scriptPath, sb.ToString(), new UTF8Encoding(true));
        return scriptPath;
    }

    public static void LaunchUpdater(string scriptPath)
    {
        var psi = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = $"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{scriptPath}\"",
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(scriptPath) ?? Path.GetTempPath(),
        };
        Process.Start(psi);
    }
}
