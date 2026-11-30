namespace Atlas.Api.Http;

/// <summary>
/// Database readiness with a short retry (D-10). A cold database (Supabase or Render waking up) can take longer than
/// one 3 second try for its first connection, so one slow try must not report "db_unavailable". Total wait is bounded
/// (attempts x per-try timeout + pauses), and a caller that disconnects stops it at once.
/// </summary>
public static class Readiness
{
    public static async Task<bool> ProbeWithRetryAsync(Func<CancellationToken, Task<bool>> probe, int attempts,
        TimeSpan perTry, TimeSpan pause, CancellationToken ct)
    {
        for (var i = 0; i < attempts; i++)
        {
            if (ct.IsCancellationRequested) return false;
            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(perTry);
                if (await probe(cts.Token)) return true;
            }
            catch { /* timeout or connection error: try again */ }
            if (i < attempts - 1)
            {
                try { await Task.Delay(pause, ct); } catch (OperationCanceledException) { return false; }
            }
        }
        return false;
    }
}
