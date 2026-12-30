using RouteDeck.Core;

namespace RouteDeck;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        var options = LaunchOptions.Parse(args);
        var host = new AppHost(options);
        try
        {
            // Keep the process on the original STA thread. Awaiting in an async Main would resume on
            // a thread-pool (MTA) thread and WebView2 would reject the apartment with RPC_E_CHANGED_MODE.
            host.StartAsync().GetAwaiter().GetResult();
            host.LogUrls();
        }
        catch (Exception ex)
        {
            Log.Error("Не удалось запустить RouteDeck", ex);
            try { host.DisposeAsync().AsTask().GetAwaiter().GetResult(); } catch { /* ignore */ }
            if (!options.ServerOnly)
                MessageBox.Show("RouteDeck не смог запуститься:\n\n" + ex.Message,
                    "RouteDeck", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        if (options.ServerOnly)
        {
            try { Task.Delay(Timeout.Infinite).GetAwaiter().GetResult(); }
            catch (OperationCanceledException) { /* expected */ }
            host.DisposeAsync().AsTask().GetAwaiter().GetResult();
            return;
        }

        ApplicationConfiguration.Initialize();
        host.HasDesktopForm = true;
        try
        {
            using var form = new AppForm(host);
            Application.Run(form);
        }
        finally
        {
            try { host.DisposeAsync().AsTask().GetAwaiter().GetResult(); } catch { /* ignore */ }
        }
    }
}
