using MullvadSpeed.Core;

internal static partial class Program
{
    private static async Task CheckSessionAsync()
    {
        const int dllInitFailed = unchecked((int)0xC0000142);
        Check(!MullvadCommandException.Exit(dllInitFailed, "timed out").TimedOut, "DLL failure is never retried");
        await RunScenarioAsync("DLL initialization failure during normal use remains actionable", async f =>
        {
            int initial = f.Vpn.StatusReads;
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Exit(dllInitFailed, ""));
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 1 && f.Engine.View.State == "状态未确认" &&
                f.Engine.View.Logs.Single(x => x.Kind == "异常").Message.Contains(dllInitFailed.ToString()),
                "an exit code alone does not identify shutdown");
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.State == "已连接" && f.Engine.View.Logs.First().Message.Contains("已恢复"),
                "a genuine monitor failure still has a recovery notification");
        });
        await RunScenarioAsync("shutdown notice arriving just after DLL failure suppresses the false alarm", async f =>
        {
            int initial = f.Vpn.StatusReads;
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Exit(dllInitFailed, ""));
            var read = f.Engine.RefreshAsync();
            f.Engine.Session.NotifyEnding(true);
            await read;
            Check(f.Vpn.StatusReads == initial + 1 && f.Engine.View.Logs.Count == 0, "no retry or warning");
        });
        await RunScenarioAsync("Windows shutdown flag alone pauses polling and guards nested CLI reads", async f =>
        {
            int initial = f.Vpn.StatusReads;
            var session = f.Engine.Session;
            bool exiting = true;
            session.SystemEnding = () => exiting;
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial, "system flag precedes the tray message");
            exiting = false;
            var revision = session.Revision;
            bool stopped = false;
            try
            {
                await session.ReadAsync(revision, async token =>
                {
                    await Task.Yield();
                    exiting = true;
                    MonitorSession.CheckBeforeLaunch();
                    return true;
                }, default);
            }
            catch (OperationCanceledException) { stopped = true; }
            MonitorSession.CheckBeforeLaunch(); // No ambient guard on non-monitor commands.
            exiting = false;
            Check(stopped && !session.CanPoll(revision), "the interrupted poll cannot resume");
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 1 && f.Engine.View.Logs.Count == 0, "fresh poll on cancellation");
        });
        await RunScenarioAsync("session ending suppresses interrupted CLI reads and pauses polling", async f =>
        {
            var pending = new TaskCompletionSource<VpnStatus>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.DelayedStatus = pending.Task;
            int initial = f.Vpn.StatusReads;
            var read = f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 1, "status request started before shutdown");
            f.Engine.Session.NotifyEnding(true);
            pending.SetException(MullvadCommandException.Exit(dllInitFailed, ""));
            await read;
            f.Vpn.DelayedStatus = null;
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 1 && f.Engine.View.Logs.Count == 0,
                "no retry or spurious error during shutdown");
            f.Engine.Session.NotifyEnding(false);
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 2 && f.Engine.View.State == "已连接" &&
                f.Engine.View.Logs.All(x => x.Kind != "异常" && !x.Message.Contains("已恢复")),
                "canceled shutdown resumes observation without a fictitious failure or recovery");
        });
        await RunScenarioAsync("shutdown followed by immediate cancellation invalidates pending retries", async f =>
        {
            int initial = f.Vpn.StatusReads;
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            var read = f.Engine.RefreshAsync();
            Check(f.Engine.View.Message.Contains("重试"), "retry was scheduled before session ending");
            f.Engine.Session.NotifyEnding(true);
            f.Engine.Session.NotifyEnding(false);
            await read;
            Check(f.Vpn.StatusReads == initial + 1 && f.Engine.View.Logs.Count == 0,
                "a pending retry cannot survive a shutdown boundary");
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 2 && f.Engine.View.State == "已连接", "fresh poll succeeds");
        });
        await RunScenarioAsync("pre-shutdown success cannot start automatic work after cancellation", async f =>
        {
            f.Arm(RunMode.Automatic);
            var pending = new TaskCompletionSource<VpnStatus>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.DelayedStatus = pending.Task;
            var read = f.Engine.RefreshAsync();
            f.Engine.Session.NotifyEnding(true);
            f.Engine.Session.NotifyEnding(false);
            pending.SetResult(new VpnStatus("connected", RelayB.Hostname, "", "", "WireGuard", "Mullvad"));
            await read;
            f.Vpn.DelayedStatus = null;
            Check(f.Engine.View.Node != RelayB.Hostname && !f.Engine.View.Busy && f.Trace.IsEmpty &&
                f.Vpn.Verifications == 0 && f.Probes == 0, "discard stale success and avoid scheduling");
            f.Busy = true;
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.Node == f.Vpn.Host && !f.Engine.View.Busy, "fresh status replaces stale selection");
        });
        await RunScenarioAsync("real failures after cancellation still alert without repeating compatibility checks", async f =>
        {
            int detections = f.Vpn.Detections;
            f.Arm(RunMode.Automatic);
            f.Engine.Session.NotifyEnding(true);
            f.Engine.Session.NotifyEnding(false);
            for (int i = 0; i < 2; i++)
            {
                f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Exit(1, "RPC"));
                await f.Engine.RefreshAsync();
            }
            Check(f.Vpn.Detections == detections + 1 && f.Engine.View.Logs.Count(x => x.Kind == "异常") == 1 &&
                f.Engine.View.State == "状态未确认", "retain genuine alert without excessive CLI reads");
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.State == "已连接" && !f.Engine.View.Busy && f.Probes == 0 && f.Vpn.Switches == 0 &&
                f.Engine.View.Logs.First().Message.Contains("已恢复"), "first successful poll only confirms status");
        });
        await RunScenarioAsync("session change during automatic verification leaves the recovery journal intact", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            new Store(f.Path).Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync(false);
            f.Arm(RunMode.Automatic);
            var original = new Store(f.Path).Read();
            f.Vpn.OnReadOnlyCheck = () =>
            {
                f.Engine.Session.NotifyEnding(true);
                f.Engine.Session.NotifyEnding(false);
            };
            await f.Engine.RefreshAsync();
            var after = new Store(f.Path).Read();
            Check(f.Vpn.ReadOnlyChecks == 1 && after.Recovery == original.Recovery && f.Engine.View.RecoveryPending &&
                after.Logs.SequenceEqual(original.Logs) && f.Probes == 0 && f.Vpn.Restores == 0, "discard interrupted verification");
        });
        await RunScenarioAsync("shutdown preserves pending recovery and never starts read-only verification", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            new Store(f.Path).Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync(false);
            f.Arm(RunMode.Automatic);
            var original = new Store(f.Path).Read();
            int initial = f.Vpn.StatusReads;
            f.Engine.Session.NotifyEnding(true);
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial && f.Vpn.ReadOnlyChecks == 0 && f.Probes == 0 &&
                f.Vpn.Switches == 0 && f.Vpn.Restores == 0, "no action while Windows is exiting");
            f.Engine.Session.NotifyEnding(false);
            await f.Engine.RefreshAsync(false);
            var after = new Store(f.Path).Read();
            Check(original.Recovery is not null && after.Recovery == original.Recovery &&
                after.Settings == original.Settings && f.Engine.View.RecoveryPending && f.Vpn.ReadOnlyChecks == 0,
                "passive resumption cannot clear or rewrite the journal");
        });
    }
}
