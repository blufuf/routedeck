using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace RouteDeck.Core;

public sealed class BugReportMailSettings
{
    public string Host { get; set; } = "smtp.yandex.ru";
    public int Port { get; set; } = 465;
    public bool UseSsl { get; set; } = true;
    public string User { get; set; } = "";
    public string Password { get; set; } = "";
    public string From { get; set; } = "";
    public string To { get; set; } = "";

    /// <summary>
    /// The SMTP account is deliberately kept out of the public source tree.
    /// Release builds put bugreport.json next to RouteDeck.exe.
    /// </summary>
    public static BugReportMailSettings? Load()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "bugreport.json");
        if (!File.Exists(path)) return null;
        try
        {
            var settings = JsonSerializer.Deserialize<BugReportMailSettings>(
                File.ReadAllText(path, Encoding.UTF8),
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (settings is null || string.IsNullOrWhiteSpace(settings.Host) ||
                string.IsNullOrWhiteSpace(settings.User) || string.IsNullOrWhiteSpace(settings.Password) ||
                string.IsNullOrWhiteSpace(settings.From) || string.IsNullOrWhiteSpace(settings.To))
                return null;
            if (settings.Port is < 1 or > 65535) settings.Port = 465;
            return settings;
        }
        catch
        {
            return null;
        }
    }
}

/// <summary>
/// Minimal SMTP-over-SSL sender for Yandex Mail: EHLO, AUTH LOGIN, MAIL FROM,
/// RCPT TO, DATA and QUIT. The report ZIP is attached as base64 MIME. Keeping
/// this small lets the public source build without extra mail packages and
/// keeps the support mailbox credentials in the local release configuration.
/// </summary>
public static class BugReportMailer
{
    public static async Task SendAsync(BugReportMailSettings settings, string zipPath, string subject, string body,
        CancellationToken ct = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(75));
        var token = timeout.Token;

        // Yandex SMTP is reachable over IPv4 here. The default dual-mode
        // TcpClient opens an IPv6 socket first, which fails on this network
        // (WSAEADDRNOTAVAIL / connection timeout) even though the IPv4 TCP
        // connection succeeds instantly.
        using var tcp = new TcpClient(AddressFamily.InterNetwork);
        await tcp.ConnectAsync(settings.Host, settings.Port, token).ConfigureAwait(false);
        Stream stream = tcp.GetStream();
        SslStream? ssl = null;
        if (settings.UseSsl)
        {
            ssl = new SslStream(stream, false);
            await ssl.AuthenticateAsClientAsync(new SslClientAuthenticationOptions { TargetHost = settings.Host }, token)
                .ConfigureAwait(false);
            stream = ssl;
        }

        try
        {
            using var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, leaveOpen: true);
            using var writer = new StreamWriter(stream, Encoding.ASCII, 1024, leaveOpen: true)
            {
                NewLine = "\r\n",
                AutoFlush = true,
            };

            await ExpectAsync(reader, new[] { 220 }, token, "приветствие сервера").ConfigureAwait(false);
            await CommandAsync(writer, reader, "EHLO route.deck", new[] { 250 }, token, "EHLO").ConfigureAwait(false);
            await CommandAsync(writer, reader, "AUTH LOGIN", new[] { 334 }, token, "AUTH LOGIN").ConfigureAwait(false);
            await CommandAsync(writer, reader, Convert.ToBase64String(Encoding.UTF8.GetBytes(settings.User)),
                new[] { 334 }, token, "имя пользователя SMTP").ConfigureAwait(false);
            await CommandAsync(writer, reader, Convert.ToBase64String(Encoding.UTF8.GetBytes(settings.Password)),
                new[] { 235 }, token, "пароль SMTP").ConfigureAwait(false);
            await CommandAsync(writer, reader, $"MAIL FROM:<{settings.From}>", new[] { 250 }, token, "MAIL FROM").ConfigureAwait(false);
            await CommandAsync(writer, reader, $"RCPT TO:<{settings.To}>", new[] { 250, 251 }, token, "RCPT TO").ConfigureAwait(false);
            await CommandAsync(writer, reader, "DATA", new[] { 354 }, token, "DATA").ConfigureAwait(false);

            var message = await BuildMessageAsync(settings, zipPath, subject, body, token).ConfigureAwait(false);
            foreach (var line in message.Split("\r\n"))
                await WriteLineAsync(writer, line.StartsWith('.') ? "." + line : line, token).ConfigureAwait(false);
            await WriteLineAsync(writer, ".", token).ConfigureAwait(false);
            await ExpectAsync(reader, new[] { 250 }, token, "приём письма").ConfigureAwait(false);
            try
            {
                await WriteLineAsync(writer, "QUIT", token).ConfigureAwait(false);
            }
            catch
            {
                // The message was already accepted; a failed QUIT is harmless.
            }
        }
        finally
        {
            ssl?.Dispose();
        }
    }

    private static async Task<string> BuildMessageAsync(BugReportMailSettings settings, string zipPath,
        string subject, string body, CancellationToken ct)
    {
        var zipBytes = await File.ReadAllBytesAsync(zipPath, ct).ConfigureAwait(false);
        var zipName = Path.GetFileName(zipPath);
        var boundary = "=_RouteDeck_" + Guid.NewGuid().ToString("N");
        var subjectEncoded = "=?UTF-8?B?" + Convert.ToBase64String(Encoding.UTF8.GetBytes(SanitizeHeader(subject))) + "?=";
        var bodyEncoded = Base64Lines(Encoding.UTF8.GetBytes(body));
        var zipEncoded = Base64Lines(zipBytes);
        var sb = new StringBuilder();
        sb.Append("From: RouteDeck <").Append(settings.From).Append(">\r\n");
        sb.Append("To: <").Append(settings.To).Append(">\r\n");
        sb.Append("Subject: ").Append(subjectEncoded).Append("\r\n");
        sb.Append("Date: ").Append(DateTimeOffset.Now.ToString("R")).Append("\r\n");
        sb.Append("Message-ID: <").Append(Guid.NewGuid().ToString("N")).Append("@routedeck.local>\r\n");
        sb.Append("MIME-Version: 1.0\r\n");
        sb.Append("X-Mailer: RouteDeck ").Append(UpdateService.CurrentVersionText()).Append("\r\n");
        sb.Append("Content-Type: multipart/mixed; boundary=\"").Append(boundary).Append("\"\r\n");
        sb.Append("\r\n");
        sb.Append("This is a multi-part message in MIME format.\r\n");
        sb.Append("--").Append(boundary).Append("\r\n");
        sb.Append("Content-Type: text/plain; charset=utf-8\r\n");
        sb.Append("Content-Transfer-Encoding: base64\r\n\r\n");
        sb.Append(bodyEncoded).Append("\r\n");
        sb.Append("--").Append(boundary).Append("\r\n");
        sb.Append("Content-Type: application/zip; name=\"").Append(zipName).Append("\"\r\n");
        sb.Append("Content-Disposition: attachment; filename=\"").Append(zipName).Append("\"\r\n");
        sb.Append("Content-Transfer-Encoding: base64\r\n\r\n");
        sb.Append(zipEncoded).Append("\r\n");
        sb.Append("--").Append(boundary).Append("--\r\n");
        return sb.ToString();
    }

    private static string Base64Lines(byte[] data)
    {
        var s = Convert.ToBase64String(data);
        var sb = new StringBuilder(s.Length + (s.Length / 76 + 1) * 2);
        for (var i = 0; i < s.Length; i += 76)
        {
            sb.Append(s, i, Math.Min(76, s.Length - i));
            sb.Append("\r\n");
        }
        return sb.ToString();
    }

    private static string SanitizeHeader(string text) =>
        text.Replace("\r", " ").Replace("\n", " ").Trim();

    private static async Task CommandAsync(StreamWriter writer, StreamReader reader, string command,
        int[] accepted, CancellationToken ct, string step)
    {
        await WriteLineAsync(writer, command, ct).ConfigureAwait(false);
        await ExpectAsync(reader, accepted, ct, step).ConfigureAwait(false);
    }

    private static async Task WriteLineAsync(StreamWriter writer, string line, CancellationToken ct)
    {
        await writer.WriteAsync((line + "\r\n").AsMemory(), ct).ConfigureAwait(false);
    }

    private static async Task ExpectAsync(StreamReader reader, int[] accepted, CancellationToken ct, string step)
    {
        var response = await ReadResponseAsync(reader, ct).ConfigureAwait(false);
        var code = response.Length >= 3 && int.TryParse(response[..3], out var parsed) ? parsed : 0;
        if (!accepted.Contains(code))
            throw new InvalidOperationException($"SMTP ({step}): {response.Trim()}");
    }

    private static async Task<string> ReadResponseAsync(StreamReader reader, CancellationToken ct)
    {
        var sb = new StringBuilder();
        while (true)
        {
            var line = await reader.ReadLineAsync(ct).ConfigureAwait(false)
                ?? throw new IOException("SMTP-сервер закрыл соединение");
            sb.Append(line).Append("\r\n");
            if (line.Length < 4 || line[3] == ' ') break;
        }
        return sb.ToString();
    }
}
