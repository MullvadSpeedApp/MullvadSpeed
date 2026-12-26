using System.Runtime.InteropServices;

namespace MullvadSpeed.Core;

// Windows can cancel shutdown while an earlier status request is still in flight.
// Odd revisions mean "ending"; a cancellation advances to a new even revision.
public sealed class MonitorSession
{
    private int _revision;
    internal int Revision => Volatile.Read(ref _revision);

    public void NotifyEnding(bool ending)
    {
        int before;
        do
        {
            before = Revision;
            if (((before & 1) != 0) == ending) return;
        }
        while (Interlocked.CompareExchange(ref _revision, unchecked(before + 1), before) != before);
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);
    private const int SM_SHUTTINGDOWN = 0x2000;
    internal Func<bool> SystemEnding { get; set; } =
        () => OperatingSystem.IsWindows() && GetSystemMetrics(SM_SHUTTINGDOWN) != 0;

    internal bool CanPoll(int revision)
    {
        if ((revision & 1) != 0 || Revision != revision) return false;
        if (!SystemEnding()) return Revision == revision;
        // The system flag can precede the window notification. Invalidate this
        // poll even if the flag clears before the caller catches an exception.
        Interlocked.CompareExchange(ref _revision, unchecked(revision + 2), revision);
        return false;
    }

    internal Func<int, CancellationToken, Task> GraceDelay { get; set; } = Task.Delay;

    // Windows may stop initializing new processes several seconds before the
    // tray receives WM_QUERYENDSESSION. Sample the flag as well as the revision
    // so even a canceled shutdown can invalidate this particular observation.
    internal async Task<bool> StillActiveAfterGraceAsync(int revision, CancellationToken stop)
    {
        const int graceMs = 8000, stepMs = 250;
        try
        {
            for (int elapsed = 0; elapsed < graceMs; elapsed += stepMs)
            {
                if (stop.IsCancellationRequested || !CanPoll(revision)) return false;
                await GraceDelay(stepMs, stop).ConfigureAwait(false);
            }
            return !stop.IsCancellationRequested && CanPoll(revision);
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { return false; }
    }

    // DetectAsync may start several CLI processes. Scope the launch guard to the
    // observer's async flow, leaving explicit operations and rollback untouched.
    private static readonly AsyncLocal<Func<bool>?> PollAllowed = new();

    internal async Task<T> ReadAsync<T>(int revision, Func<CancellationToken, Task<T>> read, CancellationToken token)
    {
        var previous = PollAllowed.Value;
        PollAllowed.Value = () => CanPoll(revision);
        try
        {
            CheckBeforeLaunch();
            return await read(token).ConfigureAwait(false);
        }
        finally { PollAllowed.Value = previous; }
    }

    internal static void CheckBeforeLaunch()
    {
        if (PollAllowed.Value?.Invoke() == false)
            throw new OperationCanceledException("Windows 正在结束会话，暂停监控。");
    }
}
