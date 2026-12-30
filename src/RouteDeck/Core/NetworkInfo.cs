using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace RouteDeck.Core;

public static class NetworkInfo
{
    private static readonly string[] VirtualMarkers =
    {
        "vethernet", "hyper-v", "wsl", "docker", "vmware", "virtualbox", "vbox",
        "tap-", "tun", "vpn", "wireguard", "tailscale", "zerotier", "amnezia",
        "radmin", "hamachi", "loopback", "bluetooth", "teredo", "isatap",
    };

    public sealed record LanAddress(string Address, string Interface, int Score);

    public static UrlInfo GetUrls(int port, string token)
    {
        var local = $"http://127.0.0.1:{port}/?k={token}";
        var lan = GetLanAddresses()
            .Select(a => $"http://{a.Address}:{port}/?k={token}")
            .Distinct()
            .ToList();
        return new UrlInfo
        {
            LocalUrl = local,
            LanUrls = lan,
            PrimaryLanUrl = lan.FirstOrDefault(),
        };
    }

    public static IReadOnlyList<LanAddress> GetLanAddresses()
    {
        var found = new List<LanAddress>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                var haystack = $"{nic.Name} {nic.Description}".ToLowerInvariant();
                if (VirtualMarkers.Any(haystack.Contains)) continue;

                var props = nic.GetIPProperties();
                var hasGateway = props.GatewayAddresses.Any(g =>
                    g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any));
                foreach (var ua in props.UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var bytes = ua.Address.GetAddressBytes();
                    if (bytes[0] == 127 || (bytes[0] == 169 && bytes[1] == 254)) continue;

                    var score = 0;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Ethernet) score += 30;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Wireless80211) score += 35;
                    if (hasGateway) score += 40;
                    if (bytes[0] == 192 && bytes[1] == 168) score += 25;
                    else if (bytes[0] == 10) score += 15;
                    else if (bytes[0] == 172 && bytes[1] is >= 16 and <= 31) score += 15;
                    else if (bytes[0] == 100 && bytes[1] is >= 64 and <= 127) score -= 40;
                    if (nic.Description.ToLowerInvariant().Contains("wi-fi") ||
                        nic.Description.ToLowerInvariant().Contains("wireless")) score += 8;
                    found.Add(new LanAddress(ua.Address.ToString(), nic.Name, score));
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn($"Не удалось получить список сетевых адресов: {ex.Message}");
        }
        return found.OrderByDescending(a => a.Score).ThenBy(a => a.Address).ToList();
    }

    public static int FindFreePort(int preferred, int attempts = 8)
    {
        for (var i = 0; i < attempts; i++)
        {
            var port = preferred + i;
            try
            {
                using var probe = new TcpListener(IPAddress.Any, port);
                probe.Start();
                probe.Stop();
                return port;
            }
            catch (SocketException)
            {
                // Try the next one.
            }
        }
        throw new InvalidOperationException("Нет свободного TCP-порта для веб-сервера.");
    }
}
