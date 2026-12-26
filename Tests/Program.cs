using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using MullvadSpeed.Core;

internal static partial class Program
{
    private static readonly Relay Original = Make("xa-wst-wg-004", "A");
    private static readonly Relay RelayB = Make("ca-mtr-wg-003", "B");
    private static readonly Relay RelayC = Make("se-got-wg-001", "C");

    private static async Task Main()
    {
        Console.WriteLine("offline-only; runtime " + Environment.Version);
        SshActivityChecks.Run();
        await MeasurementChecks.RunAsync();
        CheckPlanning();
        CheckParsers();
        await CheckTransportAsync();
        await CheckCitySwitchesAsync();
        await CheckRegionSwitchesAsync();
        await CheckCityProbesAsync();
        await CheckFullSweepsAsync();
        await CheckCountrySweepsAsync();
        await CheckTransferRisksAsync();
        await CheckSessionAsync();
        await CheckPinAndPingAsync();
        await CheckParameterSavesAsync();
        await RunScenarioAsync("remember the selected mode and interval across restarts", async f =>
        {
            var options = new Preferences { Mode = RunMode.Automatic, Approval = true, IntervalHours = 1 };
            Check(f.Engine.Configure(options) == "", "simulated authorization");
            f.Restart();
            await f.Engine.RefreshAsync(allowAutomatic: false);
            Check(f.Engine.View.Settings == options, "explicit automatic selection is remembered");
            foreach (var mode in new[] { RunMode.Manual, RunMode.Monitor })
            {
                options = options with { Mode = mode, Approval = mode != RunMode.Monitor };
                Check(f.Engine.Configure(options) == "", "persist a less active mode");
                f.Restart();
                await f.Engine.RefreshAsync();
                var disk = new Store(f.Path).Read();
                Check(f.Engine.View.Settings == options && disk.Settings == options && f.Engine.View.NextRun is null,
                    "boot restores settings and no automatic schedule");
                Check(disk.Logs.Last().Kind == "设置" && disk.Logs.Last().Message.Contains(mode.DisplayName()),
                    "mode change and preference commit together");
            }
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Restores == 0, "no implicit network action");
        });
        await RunScenarioAsync("disable automatic mode before compatibility detection", async f =>
        {
            f.Arm(RunMode.Automatic);
            f.Restart();
            Check(f.Engine.Configure(f.Engine.View.Settings with { Mode = RunMode.Manual }) == "", "early manual choice");
            f.Vpn.Version = "2026.6";
            await f.Engine.RefreshAsync();
            var disk = new Store(f.Path).Read();
            Check(disk.Settings.Mode == RunMode.Manual && disk.ApprovedVersion == "2026.5" &&
                !f.Engine.View.Settings.Approval && f.Engine.View.NextRun is null, "no new version authorization");
        });
        await RunScenarioAsync("a stale passive report cannot restore automatic mode on read error", async f =>
        {
            f.Arm(RunMode.Automatic);
            using var report = new Engine(f.Vpn, f.Permit, () => throw new IOException(),
                (_, _, _, _, _) => throw new InvalidOperationException(), f.Path);
            Check(f.Engine.Configure(new Preferences()) == "", "switch to monitor");
            await report.RefreshAsync(allowAutomatic: false);
            f.Restart();
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.Settings.Mode == RunMode.Monitor && !f.Engine.View.Settings.Approval &&
                f.Engine.View.NextRun is null && f.Probes == 0, "passive diagnostics cannot overwrite the newer preference");
        });
        await RunScenarioAsync("read timeout pauses scheduling and recovers quietly with bounded retries", async f =>
        {
            f.Arm(RunMode.Automatic);
            int initial = f.Vpn.StatusReads;
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            var read = f.Engine.RefreshAsync();
            Check(f.Engine.View.State == "状态未确认" && f.Engine.View.NextRun is null &&
                f.Engine.View.Message.Contains("重试"), "unsafe stale state is hidden during retry");
            await f.Engine.RunNowAsync();
            await read;
            Check(f.Vpn.StatusReads == initial + 2 && f.Engine.View.State == "已连接" &&
                f.Engine.View.NextRun.HasValue, "one delayed retry succeeds");
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Exit(1, "RPC deadline exceeded"));
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 5 && f.Engine.View.Logs.Count(x => x.Kind == "监控") == 1 &&
                f.Engine.View.Logs.All(x => x.Kind != "异常"), "a second retry succeeds without flooding logs");
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Vpn.Verifications == 0,
                "automatic mode waits for a fresh poll before considering work");
        });
        await RunScenarioAsync("persistent status timeout logs deadline and count, then records recovery", async f =>
        {
            var initial = f.Vpn.StatusReads;
            for (int i = 0; i < 3; i++) f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            await f.Engine.RefreshAsync();
            Check(f.Vpn.StatusReads == initial + 3 && f.Engine.View.State == "状态未确认" &&
                f.Engine.View.Logs.Single().Message.Contains("7 秒") && f.Engine.View.Logs.Single().Message.Contains("3 次"),
                "retries exhausted and diagnostic persisted");
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.State == "已连接" && f.Engine.View.Logs.First().Message.Contains("已恢复"), "recovery visible");
        });
        await RunScenarioAsync("CLI exit codes are deduplicated and raw diagnostic output stays private", async f =>
        {
            const string marker = "private-error-fixture";
            var initial = f.Vpn.StatusReads;
            foreach (var error in new Exception[] { MullvadCommandException.Exit(27, "RPC " + marker),
                MullvadCommandException.Exit(27, "RPC " + marker), new IOException(marker), new JsonException(marker) })
            {
                f.Vpn.StatusFailures.Enqueue(error);
                await f.Engine.RefreshAsync();
            }
            var logs = f.Engine.View.Logs;
            Check(f.Vpn.StatusReads == initial + 4 && logs.Count == 3 &&
                logs.Last().Message.Contains("退出码 27") && logs.Last().Message.Contains("后台通信失败") &&
                logs.Any(l => l.Message.Contains("HRESULT")) && logs.First().Message.Contains("JSON") &&
                logs.All(l => !l.Message.Contains(marker)), "uncategorized output must never be logged or retried");
        });
        await RunScenarioAsync("diagnostic status failure cannot write state and shutdown cancels retry", async f =>
        {
            var initial = f.Vpn.StatusReads;
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            await f.Engine.RefreshAsync(allowAutomatic: false);
            Check(f.Vpn.StatusReads == initial + 1 && !File.Exists(Path.Combine(f.Path, "state.json")), "passive report");
            f.Vpn.StatusFailures.Enqueue(MullvadCommandException.Timeout());
            var read = f.Engine.RefreshAsync();
            f.Engine.Dispose();
            await read;
            Check(f.Vpn.StatusReads == initial + 2 && f.Engine.View.Logs.Count == 0, "no retry after shutdown");
        });
        await RunScenarioAsync("monitor stays read-only", async f =>
        {
            Check(!f.Engine.View.Settings.Approval, "default approval false");
            Check(f.Engine.View.Settings.Mode == RunMode.Monitor && f.Engine.View.NextRun is null, "monitor without schedule");
            Check(f.Engine.Configure(new() { Mode = RunMode.Automatic }) != "", "approval gate");
            _ = await f.Engine.RunNowAsync();
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Vpn.Verifications == 0, "no active commands");
        });
        await RunScenarioAsync("fast stable candidate, persistence and automatic cooldown after restart", async f =>
        {
            f.Arm();
            await f.Engine.RunNowAsync();
            Check(f.Vpn.Host == RelayB.Hostname && f.Vpn.Switches >= 2 && f.Vpn.Restores == 0, "best same-source relay was retained");
            Check(f.Engine.View.LastRun.HasValue && f.Engine.View.TotalBytes > 0 && f.Engine.View.Rankings.Count >= 2, "history and traffic");
            Check(f.Engine.View.Logs.Any(l => l.Kind == "切换"), "audit event");
            var loaded = new Store(f.Path).Read();
            Check(loaded.Recovery is null && loaded.LastSwitch.HasValue && loaded.Results.Length >= 3, "durable commit");
            var switches = f.Vpn.Switches;
            var probes = f.Probes;
            f.Arm(RunMode.Automatic);
            f.Restart();
            await f.Engine.RefreshAsync();
            Check(f.Vpn.Switches == switches && f.Probes == probes && !f.Engine.View.Busy &&
                f.Engine.View.NextRun >= loaded.LastSwitch?.AddMinutes(loaded.Settings.CooldownMinutes),
                "a successful run still delays background startup evaluation");
        });
        await RunScenarioAsync("automatic cooldown does not block a user-initiated global comparison", async f =>
        {
            var last = DateTimeOffset.Now.AddMinutes(-11);
            new Store(f.Path).Update(s => s with { LastSwitch = last });
            f.Restart();
            await f.Engine.RefreshAsync(allowAutomatic: false);
            f.Arm(RunMode.Automatic);
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.NextRun >= last.AddMinutes(f.Engine.View.Settings.CooldownMinutes) &&
                f.Trace.IsEmpty && !f.Engine.View.Busy, "recent switch blocks background work");
            f.Busy = true;
            await f.Engine.RefreshAsync();
            await f.Engine.RunNowAsync();
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0, "a requested run still respects protected activity");
            f.Busy = false;
            await f.Engine.RefreshAsync();
            Check(f.Trace.IsEmpty, "idle alone cannot override the automatic cooldown");
            await f.Engine.RunNowAsync();
            Check(f.Probes >= 3 && f.Vpn.Host == RelayB.Hostname && f.Vpn.Switches >= 2 &&
                new Store(f.Path).Read().LastSwitch > last, "manual invocation is independent of the selected automatic mode");
        });
        await RunScenarioAsync("below threshold restores", async f =>
        {
            f.CandidateRate = 109;
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1, "restore after threshold miss");
        });
        await RunScenarioAsync("failed switch rolls back", async f =>
        {
            f.Vpn.FailSwitch = true;
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1 && f.Vpn.Switches == 1 && f.Probes == 1,
                "generic partially applied switch recovers and terminates the batch");
        });
        await RunScenarioAsync("unavailable candidate rolls back before probing a different relay", async f =>
        {
            await f.PreferRelayBAsync();
            f.Vpn.UnavailableHost = RelayB.Hostname;
            f.SecondCandidateRate = 160;
            f.Arm();
            _ = await f.Engine.RunNowAsync();

            Check(f.Trace.SequenceEqual(new[]
            {
                $"probe:{Original.Hostname}:deep", $"switch:{RelayB.Hostname}", $"restore:{Original.Hostname}",
                $"restored:{Original.Hostname}", $"switch:{RelayC.Hostname}", $"probe:{RelayC.Hostname}:quick", $"probe:{RelayC.Hostname}:deep"
            }), "an unavailable relay receives no probe and verified rollback precedes the next candidate");
            DiskState state = new Store(f.Path).Read();
            CandidateChecks.CheckPersistedRetry(state, RelayB.Hostname);
            Check(f.Vpn.Host == RelayC.Hostname && state.Recovery is null && state.LastSwitch.HasValue,
                "another candidate can win the same run");
            Check(f.Engine.View.Logs.Any(entry => entry.Kind == "跳过" && entry.Message.Contains(RelayB.Hostname)),
                "skipped candidate logged by hostname");
        });
        await RunScenarioAsync("unverified recovery suspends automatic evaluations across restart", async f =>
        {
            const string safeReason = "模拟：原节点出口验证超时。";
            await f.PreferRelayBAsync();
            f.Vpn.UnavailableHost = RelayB.Hostname;
            f.Vpn.RecoveryFailure = safeReason;
            f.Arm(RunMode.Automatic);
            await f.Engine.RefreshAsync();
            for (int i = 0; i < 50 && f.Engine.View.Busy; i++) await Task.Delay(50);

            Check(f.Trace.SequenceEqual(new[]
            {
                $"probe:{Original.Hostname}:deep", $"switch:{RelayB.Hostname}", $"restore:{Original.Hostname}"
            }), "unverified recovery stops the batch before another probe or switch");
            DiskState afterFailure = new Store(f.Path).Read();
            Check(afterFailure.Recovery is not null && !afterFailure.LastSwitch.HasValue,
                "failed restore durably retains the journal, without a successful switch timestamp");
            Check(f.Engine.View.NextRun is null && f.Engine.View.RecoveryPending &&
                f.Engine.View.Logs.Any(entry => entry.Message.Contains(safeReason)), "paused schedule exposes a safe recovery diagnostic");

            f.Restart();
            await f.Engine.RefreshAsync();
            await f.Engine.RefreshAsync();
            for (int i = 0; i < 50 && f.Engine.View.Busy; i++) await Task.Delay(50);
            DiskState restarted = new Store(f.Path).Read();
            Check(f.Trace.Count == 3 && f.Engine.View.NextRun is null && f.Vpn.ReadOnlyChecks == 1 &&
                f.Engine.View.AutomationStatus.Contains("自动重试") &&
                restarted.Recovery == afterFailure.Recovery && restarted.Traffic.SequenceEqual(afterFailure.Traffic),
                "an unresolved read-only check backs off and leaves the journal and benchmark budget intact");

            f.Vpn.RecoveryFailure = null;
            _ = await f.Engine.RestorePendingAsync();
            Check(f.Vpn.Restores == 2 && f.Vpn.Switches == 1 && f.Probes == 1 && new Store(f.Path).Read().Recovery is null,
                "an explicit command can finish only the pending recovery");
        });
        await RunScenarioAsync("user cancellation during probing", async f =>
        {
            f.CancelCandidate = true;
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1 && !f.Engine.View.Busy, "cancel waits for recovery");
        });
        await RunScenarioAsync("protected activity defers", async f =>
        {
            f.Busy = true;
            await f.Engine.RefreshAsync();
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Probes == 0 && f.Vpn.Switches == 0, "busy gate");
        });
        await RunScenarioAsync("exit verification blocks all probes", async f =>
        {
            f.Vpn.ExitOk = false;
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Verifications == 1, "exit gate");
        });
        await RunScenarioAsync("external selector update blocks rollback", async f =>
        {
            f.Vpn.FailSwitch = true;
            f.Vpn.ExternalChange = true;
            f.Arm();
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Restores == 0 && new Store(f.Path).Read().Recovery is not null, "parked journal");
        });
        await RunScenarioAsync("authorized crash recovery from disk", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            f.Vpn.SetExternalHost(RelayB.Hostname);
            var disk = new Store(f.Path);
            disk.Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync();
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Restores == 0, "monitor did not resume recovery");
            f.Arm();
            _ = await f.Engine.RestorePendingAsync();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1 && new Store(f.Path).Read().Recovery is null, "read back recovered journal");
        });
        await RunScenarioAsync("monitor verifies a legacy journal only on request", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            new Store(f.Path).Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync();
            Check(f.Vpn.ReadOnlyChecks == 0 && f.Engine.View.AutomationStatus.Contains("只读核验"), "monitor remains passive");
            f.Vpn.ExitOk = false;
            await f.Engine.VerifyPendingReadOnlyAsync();
            Check(f.Engine.View.RecoveryPending && f.Engine.View.Message.Contains("出口"), "failed proof is retained and explained");
            f.Vpn.ExitOk = true;
            await f.Engine.VerifyPendingReadOnlyAsync();
            var disk = new Store(f.Path).Read();
            Check(disk.Recovery is null && !disk.LastSwitch.HasValue && !disk.Settings.Approval && disk.Traffic.Length == 0,
                "read-only verification never grants approval, records a switch or consumes the benchmark budget");
            f.Arm();
            await f.Engine.RestorePendingAsync();
            Check(f.Vpn.ReadOnlyChecks == 2 && f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Restores == 0,
                "a stale restore button cannot benchmark or switch");
        });
        await RunScenarioAsync("automatic recovery first verifies then resumes scheduled optimization", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            new Store(f.Path).Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync(false);
            f.Arm(RunMode.Automatic);
            f.Busy = true;
            await f.Engine.RefreshAsync(false);
            Check(f.Vpn.ReadOnlyChecks == 0 && f.Engine.View.RecoveryPending, "passive report cannot start an exit request");
            await f.Engine.RefreshAsync();
            Check(f.Vpn.ReadOnlyChecks == 1 && !f.Engine.View.RecoveryPending && f.Vpn.Switches == 0 &&
                f.Probes == 0 && f.Vpn.Restores == 0 && f.Engine.View.NextRun.HasValue, "one verification pass only");
            await f.Engine.RefreshAsync();
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Engine.View.AutomationStatus.Contains("受保护"), "active session allows only read-only verification");
            f.Busy = false;
            await f.Engine.RefreshAsync();
            for (int i = 0; i < 50 && f.Engine.View.Busy; i++) await Task.Delay(50);
            Check(f.Probes > 1 && f.Vpn.Host == RelayB.Hostname, "subsequent scheduled tick selects the fastest simulated candidate");
        });
        await RunScenarioAsync("read-only recovery accepts an automatic direct tunnel after a Shadowsocks baseline", async f =>
        {
            var snapshot = await f.Vpn.CaptureAsync(default);
            snapshot = snapshot with { AntiCensorshipMode = null, Original = snapshot.Original with { Obfuscated = true, ObfuscationProfile = "Shadowsocks" } };
            new Store(f.Path).Update(s => s with { Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5") });
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Vpn.ConfiguredMode = "shadowsocks";
            await f.Engine.VerifyPendingReadOnlyAsync();
            Check(f.Engine.View.RecoveryPending, "a changed explicit setting keeps the journal");
            f.Vpn.ConfiguredMode = "auto";
            await f.Engine.VerifyPendingReadOnlyAsync();
            Check(!f.Engine.View.RecoveryPending && f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Probes == 0,
                "same-policy automatic recovery is independent of the originally negotiated method");
        });
        await RunScenarioAsync("automatic startup and downgrade to monitor", async f =>
        {
            f.Arm(RunMode.Automatic);
            await f.Engine.RefreshAsync();
            for (int i = 0; i < 30 && f.Engine.View.Busy; i++) await Task.Delay(50);
            Check(f.Vpn.Host == RelayB.Hostname && f.Engine.View.NextRun.HasValue, "automatic startup flow");
            Check(f.Engine.Configure(new Preferences()) == "", "return to safe mode");
            Check(!f.Engine.View.Settings.Approval && f.Engine.View.NextRun is null, "schedule disarmed");
        });
        await RunScenarioAsync("changed Mullvad version revokes run eligibility", async f =>
        {
            f.Arm();
            f.Vpn.Version = "2026.6";
            _ = await f.Engine.RunNowAsync();
            Check(f.Vpn.Switches == 0 && f.Probes == 0, "version gate");
        });
        Console.WriteLine("All offline checks passed.");
    }

    private static async Task CheckFullSweepsAsync()
    {
        static async Task<GlobalProbeRequest> Prepare(Fixture f)
        {
            var (request, reason) = await f.Engine.PrepareFullSweepAsync();
            return request ?? throw new InvalidOperationException(reason);
        }

        await RunScenarioAsync("full sweep retains monitor, protected activity and exit gates", async f =>
        {
            Check((await f.Engine.PrepareFullSweepAsync()).Request is null, "monitor cannot authorize a full sweep");
            f.Arm();
            f.Busy = true;
            await f.Engine.RefreshAsync();
            Check((await f.Engine.PrepareFullSweepAsync()).Request is null, "non-waivable activity blocks preparation");
            f.Busy = false;
            await f.Engine.RefreshAsync();
            var request = await Prepare(f);
            f.Vpn.ExitOk = false;
            await f.Engine.RunGlobalProbeAsync(request, acceptRisk: true, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications > 0 && f.Engine.View.TotalBytes == 0 &&
                !f.Engine.View.RecoveryPending, "an unverified exit cannot spend the approved budget");
        });

        await RunScenarioAsync("full sweep needs fresh one-time approval for excess traffic", async f =>
        {
            f.Arm();
            Check(f.Engine.Configure(f.Engine.View.Settings with { BudgetMiB = 128 }) == "", "limit rolling budget");
            var request = await Prepare(f);
            Check(request.FullSweep && request.RelayCount == 3 && request.AvailableMiB == 128 && request.DeepLimit == 3 &&
                request.QuickMiBPerRelay == 8 && request.DeepMiBPerRelay == 332 && request.MaximumMiB == 3L * (8 + 332),
                "confirmation discloses both stages and the one-round excess");
            await f.Engine.RunGlobalProbeAsync(request, acceptRisk: true);
            await f.Engine.RunGlobalProbeAsync(request, acceptRisk: true, approveSweepBudget: true);
            var cancelled = await Prepare(f);
            f.Engine.CancelGlobalProbe(cancelled);
            await f.Engine.RunGlobalProbeAsync(cancelled, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Engine.View.TotalBytes == 0 && new Store(f.Path).Read().Traffic.Length == 0 &&
                !f.Permit.Allowed, "neither a missing budget approval nor a cancelled prompt can be replayed");
        });

        await RunScenarioAsync("full sweep rejects a replaced relay even when the confirmed count matches", async f =>
        {
            f.Arm();
            var request = await Prepare(f);
            f.Vpn.ListedRelays = new[] { Original, RelayB, Make("nl-ams-wg-001", "D") };
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(request.RelayCount == f.Vpn.ListedRelays.Count && f.Trace.IsEmpty && disk.Recovery is null &&
                disk.Results.Length == 0 && disk.Traffic.Length == 0 && disk.LastSwitch is null,
                "authorization binds the exact roster before spending bytes or switching");
        });

        await RunScenarioAsync("a one-relay full sweep measures the current exit without VPN writes", async f =>
        {
            f.Vpn.ListedRelays = new[] { Original };
            f.Arm();
            var request = await Prepare(f);
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(request.RelayCount == 1 && request.DeepLimit == 1 && request.MaximumMiB == 340 &&
                f.Trace.SequenceEqual(new[] { $"probe:{Original.Hostname}:quick", $"probe:{Original.Hostname}:deep" }) &&
                f.Vpn.MutationRisks.IsEmpty && f.Vpn.Verifications >= 2 && disk.LastSwitch is null && disk.Recovery is null &&
                f.Engine.View.FullSweep is { Running: false, Completed: 1, Valid: 1 } result && result.Leader == Original.Hostname,
                "only the current relay is verified, measured and retained");
        });

        await RunScenarioAsync("no eligible full sweep samples restores the verified selector without a winner", async f =>
        {
            f.Arm();
            f.InvalidateAllProbes = true;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Engine.View.FullSweep is { Running: false, QuickTotal: 3, QuickValid: 0, Total: 0, Completed: 0,
                Valid: 0, Skipped: 0, Leader: "", BestScore: 0 } &&
                f.Probes == 3 && f.Vpn.Host == Original.Hostname && f.Trace.Last() == $"restored:{Original.Hostname}" &&
                disk.Recovery is null && disk.LastSwitch.HasValue && disk.Logs.All(l => l.Kind != "切换"),
                "incomplete evidence never produces a winner or leaves the last relay selected");
        });

        await RunScenarioAsync("a failed final reconnect restores before the next full sweep winner", async f =>
        {
            f.Arm();
            f.AdjustSample = (host, sample) =>
            {
                // Put B second in the deep round and make it unreachable only after its deep evidence is in.
                if (host == RelayC.Hostname && !sample.IsDeep) return Measurement(200, false);
                if (host == RelayB.Hostname && sample.IsDeep) f.Vpn.UnavailableHost = host;
                return sample;
            };
            f.SecondCandidateRate = 130;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Probes == 6 && f.Trace.Where(t => t.EndsWith(":deep")).SequenceEqual(new[]
            {
                $"probe:{RelayC.Hostname}:deep", $"probe:{RelayB.Hostname}:deep", $"probe:{Original.Hostname}:deep"
            }) && f.Trace.TakeLast(4).SequenceEqual(new[]
            {
                $"switch:{RelayB.Hostname}", $"restore:{Original.Hostname}",
                $"restored:{Original.Hostname}", $"switch:{RelayC.Hostname}"
            }), "a failed winner is recovered and verified before the runner-up reconnects");
            Check(f.Engine.View.FullSweep is { Running: false, Completed: 3 } result && result.Leader == RelayC.Hostname &&
                f.Vpn.Host == RelayC.Hostname && disk.Recovery is null && disk.LastSwitch.HasValue &&
                disk.Logs.Count(l => l.Kind == "切换") == 1, "commit the highest available score exactly once");
        });

        await RunScenarioAsync("revoking mode approval invalidates an open full sweep confirmation", async f =>
        {
            f.Arm();
            var request = await Prepare(f);
            Check(f.Engine.Configure(new Preferences()) == "", "withdraw permission while the prompt is open");
            await f.Engine.RunGlobalProbeAsync(request, acceptRisk: true, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Engine.View.Settings.Mode == RunMode.Monitor && !f.Engine.View.Settings.Approval &&
                f.Engine.View.TotalBytes == 0 && !f.Engine.View.RecoveryPending && f.Vpn.MutationRisks.IsEmpty,
                "old consent cannot bypass a return to monitor mode");
        });

        await RunScenarioAsync("full sweep screens every unique relay, then deep-tests only the ten fastest", async f =>
        {
            var relays = new[] { Original, RelayB, RelayC }
                .Concat(Enumerable.Range(1, 12).Select(i => Make($"de-fra-wg-{i:000}", "D"))).ToArray();
            f.Vpn.ListedRelays = relays.Append(RelayB).Append(Original).ToArray();
            var old = Measurement(900, true);
            new Store(f.Path).Update(s => s with
            {
                Results = new[] { new ResultRow(RelayC, "net", old.At.Hour, old) },
                CandidateRetries = new[] { new CandidateRetry("net", RelayB.Hostname, old.At.AddHours(1)) }
            });
            f.Restart();
            await f.Engine.RefreshAsync();
            var settings = new Preferences { Mode = RunMode.Manual, Approval = true, MaxCandidates = 2, BudgetMiB = 128 };
            Check(f.Engine.Configure(settings) == "", "small cap with default 20 percent improvement threshold");
            f.CandidateRate = 109;
            var request = await Prepare(f);
            Check(request.RelayCount == relays.Length && request.DeepLimit == 10 && request.MaximumMiB == 15L * 8 + 10L * 332 &&
                request.MaximumMiB > request.AvailableMiB && f.Trace.IsEmpty,
                "preparation is passive and deduplicates the full list including the current relay");
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            var progress = f.Engine.View.FullSweep;
            Check(progress is { CountryCode: "", Stage: "done", Running: false, QuickTotal: 15, QuickValid: 15, Skipped: 0,
                Total: 10, Completed: 10, Valid: 10, BestScore: > 0 } && progress.Leader == RelayB.Hostname,
                "the whole round counts exactly once and selects by new evidence below the usual improvement threshold");
            var probes = f.Trace.Where(t => t.StartsWith("probe:")).ToArray();
            var finalists = new[] { RelayB, Original }.Concat(relays.Skip(3).Take(8));
            Check(f.Probes == 25 && probes.First() == $"probe:{Original.Hostname}:quick" &&
                relays.All(r => probes.Take(15).Contains($"probe:{r.Hostname}:quick")) &&
                probes.Skip(15).SequenceEqual(finalists.Select(r => $"probe:{r.Hostname}:deep")),
                "a complete quick round precedes every deep sample, ignoring history, retry delays and the smart cap");
            var disk = new Store(f.Path).Read();
            Check(f.Vpn.Host == RelayB.Hostname && disk.Recovery is null && disk.LastSwitch.HasValue &&
                disk.Settings == settings && disk.Traffic.Sum(t => t.Bytes) == 128L * 25 &&
                f.Engine.View.TotalBytes == 128L * 25, "commit only the winner and actual bytes, never raise future budgets");
        });

        await RunScenarioAsync("only the ten highest quick download means advance, with no protected baseline", async f =>
        {
            var extra = Enumerable.Range(1, 10).Select(i => Make($"de-fra-wg-{i:000}", "D")).ToArray();
            f.Vpn.ListedRelays = new[] { Original, RelayB }.Concat(extra).ToArray();
            f.Arm();
            // All extra relays have worse medians than the current exit. Their quick means are higher.
            var means = extra.Select((r, i) => (r.Hostname, Rate: 110d + i)).ToDictionary(x => x.Hostname, x => x.Rate);
            means[Original.Hostname] = 100;
            means[RelayB.Hostname] = 110.5;
            f.AdjustSample = (host, sample) => sample.IsDeep ? sample :
                sample with { Download = sample.Download with { MeanMbps = means[host] } };
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var finalists = extra.Skip(1).Reverse().Append(RelayB).Select(r => $"probe:{r.Hostname}:deep");
            Check(f.Probes == 22 && f.Trace.Where(t => t.EndsWith(":deep")).SequenceEqual(finalists) &&
                f.Engine.View.FullSweep is { QuickValid: 12, Total: 10, Completed: 10, Valid: 10 } result &&
                result.Leader == RelayB.Hostname && f.Vpn.Host == RelayB.Hostname,
                "the tenth qualifier wins on deep evidence even when the original and the quick leader do not");
        });

        await RunScenarioAsync("quick cutoff ties use the current exit then hostname, deep ties favor the current exit", async f =>
        {
            var tied = Enumerable.Range(1, 10).Select(i => Make($"de-fra-wg-{i:000}", "D")).ToArray();
            f.Vpn.ListedRelays = tied.Reverse().Append(Original).Append(RelayB).ToArray();
            f.Arm();
            f.CandidateRate = f.SecondCandidateRate = 100;
            f.AdjustSample = (host, sample) => !sample.IsDeep && host == RelayB.Hostname ? Measurement(230, false) : sample;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var finalists = new[] { RelayB, Original }.Concat(tied.Take(8)).Select(r => $"probe:{r.Hostname}:deep");
            Check(f.Trace.Where(t => t.EndsWith(":deep")).SequenceEqual(finalists) &&
                f.Engine.View.FullSweep is { Valid: 10 } result && result.Leader == Original.Hostname &&
                f.Vpn.Host == Original.Hostname && new Store(f.Path).Read().Logs.All(l => l.Kind != "切换"),
                "the original is preferred in a deep tie even when another relay was measured first");
        });

        await RunScenarioAsync("a failed finalist cannot promote eleventh place or win on its quick measurement", async f =>
        {
            var pool = Enumerable.Range(1, 9).Select(i => Make($"de-fra-wg-{i:000}", "D")).ToArray();
            f.Vpn.ListedRelays = new[] { Original, RelayB }.Concat(pool).ToArray();
            f.Arm();
            f.AdjustSample = (host, sample) =>
            {
                if (!sample.IsDeep && host == RelayB.Hostname) f.Vpn.UnavailableHost = host;
                return sample;
            };
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Engine.View.FullSweep is { QuickValid: 11, Total: 10, Completed: 10, Valid: 9, Skipped: 1 } result &&
                f.Probes == 20 && !f.Trace.Contains($"probe:{RelayB.Hostname}:deep") &&
                !f.Trace.Contains($"probe:{pool.Last().Hostname}:deep") && f.Vpn.Restores > 0 &&
                result.Leader == Original.Hostname && f.Vpn.Host == Original.Hostname,
                "the failed deep connection leaves a vacancy and no partial winner");
        });

        await RunScenarioAsync("valid quick results cannot replace missing deep evidence", async f =>
        {
            f.Arm();
            f.AdjustSample = (_, sample) => sample.IsDeep
                ? sample with { Sources = sample.Sources.Take(1).ToArray() } : sample;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Engine.View.FullSweep is { QuickValid: 3, Total: 3, Completed: 3, Valid: 0, Skipped: 3, Leader: "", BestScore: 0 } &&
                f.Probes == 6 && f.Vpn.Host == Original.Hostname && f.Trace.Last() == $"restored:{Original.Hostname}" &&
                disk.Recovery is null && disk.LastSwitch.HasValue && disk.Logs.All(l => l.Kind != "切换"),
                "no deep winner means a verified rollback even after all quick probes succeeded");
        });

        await RunScenarioAsync("zero upload weight omits upload in both the preview and real probe options", async f =>
        {
            var settings = new Preferences { Mode = RunMode.Manual, Approval = true, DownloadWeight = 80, UploadWeight = 0 };
            Check(f.Engine.Configure(settings) == "", "disable upload weighting");
            var request = await Prepare(f);
            var stages = new List<(bool Deep, ThroughputOptions Options)>();
            f.OnProbe = (_, deep, options) => stages.Add((deep, options));
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            Check(request.DeepLimit == 3 && request.QuickMiBPerRelay == 8 && request.DeepMiBPerRelay == 320 &&
                request.MaximumMiB == 3L * (8 + 320) && stages.Count == 6 && stages.All(p => p.Options.UploadMiB == 0) &&
                stages.Sum(p => p.Deep ? p.Options.DeepMaximumBytes : p.Options.QuickMaximumBytes) ==
                    request.MaximumMiB * ThroughputOptions.MiB && f.Engine.View.TotalBytes == 6L * 128,
                "no upload is scheduled and only actual bytes are charged");
        });

        await RunScenarioAsync("cancellation during the second deep probe cannot commit a partial leader", async f =>
        {
            f.Arm();
            int deepCount = 0;
            f.OnProbe = (_, deep, _) => { if (deep && ++deepCount == 2) f.Engine.Cancel(); };
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(deepCount == 2 && f.Probes == 5 && f.Engine.View.FullSweep is { Running: false, QuickValid: 3, Completed: 1 } &&
                !f.Engine.View.Busy && f.Trace.Last() == $"restored:{Original.Hostname}" && disk.Recovery is null &&
                disk.Logs.All(l => l.Kind != "切换") && disk.Traffic.Sum(t => t.Bytes) == 4L * 128,
                "three quick samples and one deep sample consumed bytes before cancellation");
        });

        await RunScenarioAsync("revoking approval during deep testing stops the batch and persists monitor mode", async f =>
        {
            f.Arm(RunMode.Automatic);
            string? revoked = null;
            f.OnProbe = (_, deep, _) =>
            {
                if (deep && f.Engine.View.FullSweep is { Stage: "deep", Running: true })
                    revoked = f.Engine.Configure(new Preferences());
            };
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(revoked == "" && disk.Settings.Mode == RunMode.Monitor && !disk.Settings.Approval && f.Probes == 4 &&
                f.Engine.View.NextRun is null && f.Vpn.Host == Original.Hostname && f.Vpn.Restores > 0 &&
                disk.Recovery is null && disk.Logs.All(l => l.Kind != "切换"),
                "no further finalist or winner can be selected after the user returns to monitor mode");
        });

        await RunScenarioAsync("full sweep chooses the weighted leader over peak download", async f =>
        {
            var settings = new Preferences { Mode = RunMode.Manual, Approval = true,
                DownloadWeight = 10, StabilityWeight = 0, UploadWeight = 90 };
            Check(f.Engine.Configure(settings) == "", "favor sustained upload for this fixture");
            f.CandidateUpload = 1;
            f.SecondCandidateRate = 112;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Engine.View.FullSweep is { Valid: 3, Running: false } result && result.Leader == RelayC.Hostname &&
                f.Vpn.Host == RelayC.Hostname && f.CandidateRate > f.SecondCandidateRate,
                "a faster downloader with a weak upload loses under custom weights");
        });

        await RunScenarioAsync("full sweep skips failed and incomplete measurements and keeps the original on a tie", async f =>
        {
            var tied = Make("nl-ams-wg-001", "D");
            f.Vpn.ListedRelays = new[] { Original, RelayB, RelayC, tied };
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Arm();
            f.Vpn.UnavailableHost = RelayC.Hostname;
            f.InvalidProbeHost = RelayB.Hostname;
            f.SecondCandidateRate = 100;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Engine.View.FullSweep is { Running: false, QuickTotal: 4, QuickValid: 2, Total: 2,
                Completed: 2, Valid: 2, Skipped: 0 } result && result.Leader == Original.Hostname &&
                f.Probes == 5 && f.Trace.Contains($"probe:{tied.Hostname}:deep") &&
                !f.Trace.Contains($"probe:{RelayB.Hostname}:deep") && !f.Trace.Contains($"probe:{RelayC.Hostname}:quick"),
                "a failed connection is not probed and a partial sample cannot qualify");
            var disk = new Store(f.Path).Read();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores > 0 && disk.Recovery is null && disk.LastSwitch.HasValue &&
                disk.Logs.All(l => l.Kind != "切换"), "a tie keeps the original and preserves automatic cooldown after recovery");
        });

        await RunScenarioAsync("automatic mode permits a single foreground sweep with independent transfer consent", async f =>
        {
            const TransferRisk risk = TransferRisk.Download | TransferRisk.Ssh;
            f.Busy = true;
            f.Transfers = risk;
            f.Arm(RunMode.Automatic);
            await f.Engine.RefreshAsync();
            var declined = await Prepare(f);
            Check(declined.ActivityWarning.Length != 0, "the full sweep warns about active transfers");
            await f.Engine.RunGlobalProbeAsync(declined, approveSweepBudget: true);
            await f.Engine.RunGlobalProbeAsync(declined, acceptRisk: true, approveSweepBudget: true);
            Check(f.Trace.IsEmpty, "traffic approval cannot waive SSH or download protection");
            var request = await Prepare(f);
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.RunGlobalProbeAsync(request, acceptRisk: true, approveSweepBudget: true);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                await f.Engine.RefreshAsync();
                Check(f.Engine.View.FullSweep is { Stage: "quick", Running: true, Total: 3, Completed: 1 } &&
                    (await f.Engine.PrepareFullSweepAsync()).Request is null && f.Engine.PrepareGlobalProbe(out _) is null,
                    "only the active sweep owns the connection and progress");
            }
            finally { barrier.TrySetResult(true); }
            await active;
            var count = f.Trace.Count;
            await f.Engine.RunGlobalProbeAsync(request, acceptRisk: true, approveSweepBudget: true);
            Check(f.Probes == 6 && f.Trace.Count == count && f.Vpn.Host == RelayB.Hostname &&
                f.Engine.View.Settings.Mode == RunMode.Automatic && f.Vpn.MutationRisks.All(r => r == risk) &&
                f.Permit.AcceptedRisk == TransferRisk.None, "consent applies exactly once without changing mode");
        });

        await RunScenarioAsync("cancelling a full sweep restores the selector without committing a partial winner", async f =>
        {
            f.Arm();
            f.CancelCandidate = true;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1 && f.Probes == 2 && !f.Engine.View.Busy &&
                f.Engine.View.FullSweep is { Running: false } progress && progress.Completed < progress.Total &&
                disk.Recovery is null && disk.LastSwitch.HasValue && disk.Logs.All(l => l.Kind != "切换") &&
                disk.Traffic.Sum(t => t.Bytes) == 128,
                "only the completed baseline consumed bytes before cancellation");
        });

        await RunScenarioAsync("failed full sweep rollback retains recovery and forbids further switches", async f =>
        {
            f.Arm();
            f.CancelCandidate = true;
            f.Vpn.RecoveryFailure = "模拟恢复核验失败";
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Engine.View.RecoveryPending && (await f.Engine.PrepareFullSweepAsync()).Request is null &&
                new Store(f.Path).Read().Recovery is not null && f.Vpn.Switches == 1 && f.Vpn.Restores == 1,
                "a second batch cannot overwrite an unverified recovery");
        });

        await RunScenarioAsync("a pending sweep pauses scheduling and cancellation leaves automatic selection bounded", async f =>
        {
            f.Arm(RunMode.Automatic);
            f.CandidateRate = 109;
            var request = await Prepare(f);
            await f.Engine.RefreshAsync();
            Check(!f.Engine.View.Busy && f.Trace.IsEmpty, "no scheduled work can race an open confirmation");
            f.Engine.CancelGlobalProbe(request);
            await f.Engine.RefreshAsync();
            for (int i = 0; i < 50 && f.Engine.View.Busy; i++) await Task.Delay(50);
            Check(!f.Engine.View.Busy && f.Engine.View.FullSweep is null && f.Trace.Any(t => t.EndsWith(":quick")) &&
                f.Vpn.Host == Original.Hostname && f.Vpn.Restores == 1,
                "the scheduler still uses quick screening and the configured improvement threshold");
        });
    }

    private static async Task CheckCountrySweepsAsync()
    {
        static async Task<GlobalProbeRequest> Prepare(Fixture f, string country = "ca")
        {
            var (request, reason) = await f.Engine.PrepareCountrySweepAsync(country);
            return request ?? throw new InvalidOperationException(reason);
        }

        await RunScenarioAsync("country sweeps require an authorized, available country on the globe", async f =>
        {
            Check((await f.Engine.PrepareCountrySweepAsync("ca")).Request is null, "monitor cannot authorize a country round");
            f.Arm();
            f.Vpn.MappedRelays = f.Vpn.ListedRelays;
            f.Vpn.ListedRelays = new[] { Original, RelayB, RelayC, Make("de-fra-wg-001", "D") };
            foreach (var code in new[] { "", " ", "CA", "ca ", "ca-mtr", "zz", "de" })
                Check((await f.Engine.PrepareCountrySweepAsync(code)).Request is null,
                    "reject noncanonical or unmapped countries, never silently expand to global");
            f.Engine.SetCityBrowserOpen(true);
            Check((await f.Engine.PrepareCountrySweepAsync("ca")).Request is null, "no country action inside the city browser");
            f.Engine.SetCityBrowserOpen(false);
            f.Vpn.ListedRelays = new[] { Original, RelayC };
            Check((await f.Engine.PrepareCountrySweepAsync("ca")).Request is null && f.Trace.IsEmpty &&
                f.Engine.View.TotalBytes == 0, "an empty live country cannot become a global or smart plan");
        });

        var hk = Make("hk-hkg-wg-001", "H");
        var mo = Make("mo-mfm-wg-001", "M");
        var tw = Make("tw-tpe-wg-001", "T");
        await RunScenarioAsync("China is selectable with only a Hong Kong relay and no cn selector", async f =>
        {
            f.Vpn.ListedRelays = new[] { Original, hk };
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Arm();
            var request = await Prepare(f, "cn");
            Check(request is { CountryCode: "cn", RelayCount: 1, MaximumMiB: 340, SourceInScope: false },
                "the grouped preview charges only for the actual hk relay");
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            Check(f.Vpn.Host == hk.Hostname && f.Engine.View.FullSweep is { CountryCode: "cn", Stage: "done", Valid: 1 } &&
                f.Trace.Where(t => t.StartsWith("probe:")).SequenceEqual(new[] { $"probe:{hk.Hostname}:quick", $"probe:{hk.Hostname}:deep" }),
                "both phases and the final connection use the original Hong Kong hostname");
        });

        await RunScenarioAsync("China combines cn hk mo tw without changing relay identities or widening consent", async f =>
        {
            var group = new[] { Make("cn-sha-wg-001", "S"), hk, mo, tw };
            f.Vpn.ListedRelays = group.Concat(new[] { hk, Original, RelayB }).ToArray();
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Arm();
            foreach (var code in new[] { "hk", "mo", "tw" })
                Check((await f.Engine.PrepareCountrySweepAsync(code)).Request is null,
                    "a raw subgroup cannot authorize a combined country sweep");
            var request = await Prepare(f, "cn");
            Check(request is { RelayCount: 4, DeepLimit: 4, MaximumMiB: 1360 }, "each eligible relay is budgeted once");
            f.AdjustSample = (host, sample) => Measurement(host == tw.Hostname ? 200 : 80, sample.IsDeep);
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            Check(f.Probes == 8 && group.All(r => f.Trace.Contains($"probe:{r.Hostname}:quick") &&
                f.Trace.Contains($"probe:{r.Hostname}:deep")) && f.Vpn.Host == tw.Hostname &&
                f.Engine.View.FullSweep is { CountryCode: "cn", Valid: 4 } result && result.Leader == tw.Hostname,
                "only the four distinct in-scope relays compete, using their official hostnames");
        });

        await RunScenarioAsync("a subgroup change invalidates the China plan before the first switch", async f =>
        {
            f.Vpn.ListedRelays = new[] { Original, hk, mo };
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Arm();
            var request = await Prepare(f, "cn");
            f.Vpn.ListedRelays = new[] { Original, hk, tw };
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Engine.View.TotalBytes == 0 && new Store(f.Path).Read().Recovery is null,
                "replacing mo with tw at equal count requires fresh consent");
        });

        await RunScenarioAsync("country round with only the current relay has no selector writes", async f =>
        {
            f.Arm();
            var request = await Prepare(f, Original.CountryCode);
            Check(request is { CountryCode: "xa", FullSweep: true, RelayCount: 1, DeepLimit: 1, MaximumMiB: 340 },
                "only the selected country enters the budget");
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            Check(f.Trace.SequenceEqual(new[] { $"probe:{Original.Hostname}:quick", $"probe:{Original.Hostname}:deep" }) &&
                f.Engine.View.FullSweep is { CountryCode: "xa", Stage: "done", QuickValid: 1, Valid: 1 } result &&
                result.Leader == Original.Hostname && f.Vpn.MutationRisks.IsEmpty && new Store(f.Path).Read().LastSwitch is null,
                "a matching baseline is measured exactly once per stage and retained");
        });

        await RunScenarioAsync("country ranking includes unmapped domestic relays, ignores foreign churn and deep-tests ten", async f =>
        {
            f.Vpn.MappedRelays = f.Vpn.ListedRelays;
            var domestic = Enumerable.Range(1, 11).Select(i => Make($"ca-tor-wg-{i:000}", "D")).Prepend(RelayB).ToArray();
            f.Vpn.ListedRelays = domestic.Append(RelayB).Append(Original).Append(RelayC).ToArray();
            var settings = new Preferences { Mode = RunMode.Manual, Approval = true, MaxCandidates = 2,
                DownloadWeight = 10, StabilityWeight = 0, UploadWeight = 90 };
            Check(f.Engine.Configure(settings) == "", "custom scoring and a small smart candidate cap");
            var request = await Prepare(f);
            Check(request is { CountryCode: "ca", FullSweep: true, RelayCount: 12, DeepLimit: 10 } &&
                request.MaximumMiB == 12L * 8 + 10L * 332 && request.SourceNode == Original.Hostname && f.Trace.IsEmpty,
                "the preview includes the entire deduplicated country but no foreign baseline costs");
            f.Vpn.ListedRelays = domestic.Reverse().Append(Original).Append(Make("de-fra-wg-001", "E")).ToArray();
            // The tenth quick qualifier wins on upload. The quick leader has the largest deep download.
            var rates = domestic.Select((relay, i) => (relay.Hostname, Rate: 200d - i)).ToDictionary(x => x.Hostname, x => x.Rate);
            var winner = domestic[9].Hostname;
            f.AdjustSample = (host, sample) => !sample.IsDeep ? Measurement(rates[host], false) :
                sample with { Upload = Measurement(host == winner ? 150 : 1, true).Download };
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            var probes = f.Trace.Where(t => t.StartsWith("probe:")).ToArray();
            var disk = new Store(f.Path).Read();
            Check(probes.Length == 22 && domestic.All(r => probes.Take(12).Contains($"probe:{r.Hostname}:quick")) &&
                probes.Skip(12).SequenceEqual(domestic.Take(10).Select(r => $"probe:{r.Hostname}:deep")) &&
                f.Trace.Where(t => t.StartsWith("switch:")).All(t => t.StartsWith("switch:ca-")),
                "the complete domestic quick round precedes deep probes in download order, with no foreign mutations");
            Check(f.Engine.View.FullSweep is { CountryCode: "ca", Stage: "done", QuickTotal: 12, QuickValid: 12,
                Total: 10, Completed: 10, Valid: 10 } progress && progress.Leader == winner && f.Vpn.Host == winner &&
                disk.Results.Length == 22 && disk.Results.All(r => r.Relay.CountryCode == "ca") && disk.Recovery is null &&
                disk.Settings == settings && disk.Traffic.Sum(t => t.Bytes) == 22L * 128,
                "the local weighted winner and only actual in-country traffic are committed");
        });

        await RunScenarioAsync("a foreign baseline is verified but never measured or compared with the domestic winner", async f =>
        {
            f.Arm();
            f.CandidateRate = 45;
            f.Vpn.UnverifiedExitHost = Original.Hostname;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Vpn.Verifications > 0 && f.Trace.IsEmpty && f.Engine.View.TotalBytes == 0,
                "even a foreign exit must be verified before the first switch");
            f.Vpn.UnverifiedExitHost = null;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Probes == 2 && f.Trace.First() == $"switch:{RelayB.Hostname}" &&
                f.Trace.Contains($"probe:{RelayB.Hostname}:quick") && f.Trace.Contains($"probe:{RelayB.Hostname}:deep") &&
                f.Vpn.Host == RelayB.Hostname && f.Engine.View.FullSweep?.Leader == RelayB.Hostname,
                "a slower valid domestic winner beats an out-of-scope source without a threshold test");
        });

        await RunScenarioAsync("same-size replacement inside the selected country invalidates the exact plan", async f =>
        {
            f.Arm();
            var request = await Prepare(f);
            f.Vpn.ListedRelays = new[] { Original, Make("ca-mtr-wg-009", "B"), RelayC };
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            f.Vpn.ListedRelays = new[] { Original, RelayB, RelayC };
            await f.Engine.RunGlobalProbeAsync(request, approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Trace.IsEmpty && disk.Traffic.Length == 0 && disk.Results.Length == 0 && disk.Recovery is null,
                "changed coverage consumes confirmation before any probe and cannot be replayed");
        });

        await RunScenarioAsync("country, globe and direct region confirmations cannot authorize each other", async f =>
        {
            f.Arm();
            var world = (await f.Engine.PrepareFullSweepAsync()).Request ?? throw new InvalidOperationException("global plan");
            Check(world.CountryCode == "", "a global plan is explicitly distinct from a country plan");
            var canada = await Prepare(f);
            await f.Engine.RunGlobalProbeAsync(world, approveSweepBudget: true);
            var sweden = await Prepare(f, "se");
            await f.Engine.RunGlobalProbeAsync(canada, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Engine.PrepareRegionSwitch("ca", "", out _) is null,
                "only the latest scoped approval can run and it excludes a direct selector");
            f.Engine.CancelGlobalProbe(sweden);
            await f.Engine.RunGlobalProbeAsync(sweden, approveSweepBudget: true);
            var direct = f.Engine.PrepareRegionSwitch("ca", "", out var reason) ?? throw new InvalidOperationException(reason);
            Check((await f.Engine.PrepareCountrySweepAsync("ca")).Request is null && f.Trace.IsEmpty,
                "an open selector cannot be upgraded to a measurement plan");
            f.Engine.CancelManualSwitch(direct);
            var fresh = await Prepare(f, "se");
            await f.Engine.RunGlobalProbeAsync(fresh, approveSweepBudget: true);
            Check(f.Engine.View.FullSweep is { CountryCode: "se", Total: 1 } && f.Vpn.Host == RelayC.Hostname &&
                f.Probes == 2 && f.Trace.All(t => !t.Contains(RelayB.Hostname)), "only the freshly approved country ran");
        });

        await RunScenarioAsync("automatic mode country sweep requires independent one-shot budget and transfer consent", async f =>
        {
            f.Arm(RunMode.Automatic);
            var pending = await Prepare(f);
            await f.Engine.RefreshAsync();
            Check(!f.Engine.View.Busy && f.Trace.IsEmpty, "the scheduler cannot overtake the foreground country decision");
            await f.Engine.RunGlobalProbeAsync(pending, acceptRisk: true);
            await f.Engine.RunGlobalProbeAsync(pending, acceptRisk: true, approveSweepBudget: true);
            f.Busy = true;
            f.Transfers = TransferRisk.Ssh;
            await f.Engine.RefreshAsync();
            var warned = await Prepare(f);
            Check(warned.ActivityWarning.Contains("SSH"), "country selection retains the transfer warning");
            await f.Engine.RunGlobalProbeAsync(warned, approveSweepBudget: true);
            Check(f.Trace.IsEmpty && f.Engine.View.TotalBytes == 0, "neither approval alone can start the country round");
            var accepted = await Prepare(f);
            await f.Engine.RunGlobalProbeAsync(accepted, acceptRisk: true, approveSweepBudget: true);
            var count = f.Trace.Count;
            await f.Engine.RunGlobalProbeAsync(accepted, acceptRisk: true, approveSweepBudget: true);
            Check(f.Trace.Count == count && f.Probes == 2 && f.Vpn.Host == RelayB.Hostname &&
                f.Vpn.MutationRisks.All(r => r == TransferRisk.Ssh) && f.Permit.AcceptedRisk == TransferRisk.None &&
                f.Engine.View.Settings.Mode == RunMode.Automatic, "one accepted domestic round leaves automatic mode intact");
        });

        await RunScenarioAsync("cancelling the first domestic probe restores the foreign selector with zero bytes", async f =>
        {
            f.Arm();
            f.CancelCandidate = true;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Engine.View.FullSweep is { CountryCode: "ca", Running: false, Completed: 0 } &&
                f.Probes == 1 && f.Vpn.Restores == 1 && f.Trace.Last() == $"restored:{Original.Hostname}" &&
                disk.Recovery is null && disk.Traffic.Sum(t => t.Bytes) == 0 && disk.Logs.All(l => l.Kind != "切换"),
                "cancellation restores instead of committing an unmeasured exit");
        });

        await RunScenarioAsync("a country with only incomplete deep samples restores the verified foreign selector", async f =>
        {
            f.Arm();
            f.AdjustSample = (_, sample) => sample.IsDeep ? sample with { Sources = sample.Sources.Take(1).ToArray() } : sample;
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            var disk = new Store(f.Path).Read();
            Check(f.Engine.View.FullSweep is { CountryCode: "ca", QuickValid: 1, Completed: 1, Valid: 0, Leader: "" } &&
                f.Probes == 2 && f.Vpn.Host == Original.Hostname && f.Trace.Last() == $"restored:{Original.Hostname}" &&
                disk.Recovery is null && disk.Logs.All(l => l.Kind != "切换"), "no foreign winner or quick-only fallback");
        });

        await RunScenarioAsync("unverified recovery on a failed domestic connection blocks the next candidate", async f =>
        {
            f.Arm();
            f.Vpn.ListedRelays = new[] { Original, RelayB, Make("ca-tor-wg-001", "D"), RelayC };
            f.Vpn.UnavailableHost = RelayB.Hostname;
            f.Vpn.RecoveryFailure = "模拟跨地区恢复核验失败";
            await f.Engine.RunGlobalProbeAsync(await Prepare(f), approveSweepBudget: true);
            Check(f.Vpn.Switches == 1 && f.Vpn.Restores == 1 && f.Probes == 0 && f.Engine.View.RecoveryPending &&
                new Store(f.Path).Read().Recovery is not null && (await f.Engine.PrepareCountrySweepAsync("ca")).Request is null,
                "an unresolved original selector blocks remaining domestic probes and new plans");
        });
    }

    private static async Task CheckTransferRisksAsync()
    {
        await RunScenarioAsync("final activity gate preserves other protections alongside SSH and downloads", async f =>
        {
            var both = TransferRisk.Download | TransferRisk.Ssh;
            var idle = LocalNetwork.ClassifyActivity(true, false, new[] { -1 }, null);
            Check(idle.Transfers == TransferRisk.Ssh && idle.Reason == null && idle.BlockReason(TransferRisk.None) == null,
                "manual warning on an idle SSH connection must not pause the automatic scheduler");
            var current = LocalNetwork.ClassifyActivity(true, false, new[] { 2, -1 }, "SSH active");
            Check(current.Transfers == both && current.BlockReason(TransferRisk.None) != null &&
                current.BlockReason(TransferRisk.Ssh) != null && current.BlockReason(TransferRisk.Download) != null &&
                current.BlockReason(both) == null, "the final check requires all current transfer types");
            foreach (var group in new[] { 0, 1, 3 })
            {
                var hard = LocalNetwork.ClassifyActivity(true, false, new[] { 2, -1, group }, "SSH active");
                Check(hard.Transfers == TransferRisk.None && hard.BlockReason(both) != null,
                    "concurrent remote desktop, remote control or meeting remains protected");
            }
            Check(LocalNetwork.ClassifyActivity(false, false, new[] { 2 }, "SSH").BlockReason(both) != null &&
                LocalNetwork.ClassifyActivity(true, true, new[] { 2 }, "SSH").BlockReason(both) != null,
                "missing TCP table or remote session cannot be waived");
            await f.Permit.ExecuteAsync(async () =>
            {
                await Task.Yield();
                Check(current.BlockReason(f.Permit.AcceptedRisk) == null, "transfer consent survives asynchronous CLI checks");
                await f.Permit.ExecuteAsync(() =>
                {
                    Check(current.BlockReason(f.Permit.AcceptedRisk) != null, "an unrelated operation cannot inherit consent");
                    return Task.CompletedTask;
                });
            }, both);
            Check(!f.Permit.Allowed && f.Permit.AcceptedRisk == TransferRisk.None, "risk is scoped to one mutation");
        });

        static ManualSwitchRequest Prepare(Fixture f, Relay target) =>
            f.Engine.PrepareManualSwitch(target, out var reason) ?? throw new InvalidOperationException(reason);

        static async Task Observe(Fixture f, TransferRisk transfers, double mbps = 0)
        {
            f.Busy = transfers != TransferRisk.None;
            f.Transfers = transfers;
            f.AnyMbps = mbps;
            await f.Engine.RefreshAsync();
        }

        await RunScenarioAsync("manual SSH and download warnings need explicit one-time approval", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            foreach (var risk in new[] { TransferRisk.Ssh, TransferRisk.Download, TransferRisk.Ssh | TransferRisk.Download })
            {
                await Observe(f, risk);
                var request = Prepare(f, RelayB);
                Check(!string.IsNullOrWhiteSpace(request.ActivityWarning) &&
                    (!risk.HasFlag(TransferRisk.Ssh) || request.ActivityWarning.Contains("SSH")) &&
                    (!risk.HasFlag(TransferRisk.Download) || request.ActivityWarning.Contains("下载")),
                    "explain the detected transfer types before asking for consent");
                await f.Engine.SwitchConfirmedAsync(request);
                var cancelled = Prepare(f, RelayB);
                f.Engine.CancelManualSwitch(cancelled);
                await f.Engine.SwitchConfirmedAsync(cancelled, acceptRisk: true);
            }
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0 && f.Vpn.Host == Original.Hostname &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None,
                "ordinary confirmation and cancellation cannot bypass a warning");
        });

        await RunScenarioAsync("new transfer types invalidate the pending manual approval", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            var quiet = Prepare(f, RelayB);
            Check(quiet.ActivityWarning == "", "no extra warning when idle");
            await Observe(f, TransferRisk.Ssh);
            await f.Engine.SwitchConfirmedAsync(quiet, acceptRisk: true);
            var ssh = Prepare(f, RelayB);
            await Observe(f, TransferRisk.Ssh | TransferRisk.Download);
            await f.Engine.SwitchConfirmedAsync(ssh, acceptRisk: true);
            var both = Prepare(f, RelayB);
            f.Transfers = TransferRisk.None;
            f.AnyMbps = 4;
            await f.Engine.RefreshAsync();
            await f.Engine.SwitchConfirmedAsync(both, acceptRisk: true);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0 && !f.Engine.View.RecoveryPending &&
                f.Engine.PrepareManualSwitch(RelayB, out _) is null,
                "a new transfer or unrelated protected activity cannot inherit consent, even at high throughput");
        });

        await RunScenarioAsync("accepted SSH activity survives a polling cycle during the manual switch", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            await Observe(f, TransferRisk.Ssh);
            var request = Prepare(f, RelayB);
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.SwitchConfirmedAsync(request, acceptRisk: true);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                await f.Engine.RefreshAsync();
                Check(f.Engine.View.Busy && !active.IsCompleted && f.Vpn.SwitchRisk == TransferRisk.Ssh &&
                    f.Permit.AcceptedRisk == TransferRisk.None, "observer keeps running without inheriting the setter permit");
            }
            finally { barrier.TrySetResult(true); }
            await active;
            await f.Engine.SwitchConfirmedAsync(request, acceptRisk: true);
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayC));
            Check(f.Vpn.Switches == 1 && f.Vpn.Host == RelayB.Hostname && f.Vpn.Restores == 0 &&
                !f.Engine.View.RecoveryPending && f.Probes == 0 && f.Permit.AcceptedRisk == TransferRisk.None,
                "one successful target only, no replay or implicit consent for a different exit");
        });

        await RunScenarioAsync("the two Mbps threshold needs download consent even without a known transfer process", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            await Observe(f, TransferRisk.None, 2);
            var request = Prepare(f, RelayB);
            Check(request.ActivityWarning.Length != 0, "threshold warns before switching");
            await f.Engine.SwitchConfirmedAsync(request);
            Check(f.Trace.IsEmpty, "ordinary confirmation is insufficient at the threshold");
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayB), acceptRisk: true);
            Check(f.Vpn.Host == RelayB.Hostname && f.Vpn.Switches == 1 && f.Vpn.SwitchRisk == TransferRisk.Download &&
                f.Permit.AcceptedRisk == TransferRisk.None, "threshold permits only the confirmed download risk");
        });

        await RunScenarioAsync("the accepted transfer applies to the failed attempt and necessary rollback only", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            await Observe(f, TransferRisk.Download);
            f.Vpn.UnavailableHost = RelayB.Hostname;
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayB), acceptRisk: true);
            Check(f.Vpn.Switches == 1 && f.Vpn.Restores == 1 && f.Vpn.Host == Original.Hostname &&
                f.Vpn.SwitchRisk == TransferRisk.Download && f.Vpn.RestoreRisk == TransferRisk.Download &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None && f.Probes == 0,
                "failure restores the original exit under the same scoped consent");
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayC));
            Check(f.Vpn.Switches == 1, "rollback must not grant the next switch permission");
        });

        await RunScenarioAsync("automatic and unconfirmed requests cannot use a manual transfer override", async f =>
        {
            f.Arm(RunMode.Automatic);
            await Observe(f, TransferRisk.Ssh);
            await Observe(f, TransferRisk.Download);
            await Observe(f, TransferRisk.None, 2);
            await f.Engine.RunNowAsync();
            f.Arm();
            await Observe(f, TransferRisk.Ssh);
            await f.Engine.RunNowAsync();
            f.Engine.SetCityBrowserOpen(true);
            var city = f.Engine.View.Cities.Single(c => c.Relays.Contains(RelayB));
            var request = f.Engine.PrepareCityProbe(city, out var reason) ?? throw new InvalidOperationException(reason);
            Check(request.ActivityWarning.Contains("SSH"), "the city test prompts before starting");
            await f.Engine.RunCityProbeAsync(request);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0 && f.Permit.AcceptedRisk == TransferRisk.None,
                "automatic, legacy and unconfirmed city runs cannot override active transfers");
            f.Arm(RunMode.Automatic);
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayB), acceptRisk: true);
            Check(f.Engine.View.Settings.Mode == RunMode.Automatic && f.Vpn.Host == RelayB.Hostname &&
                f.Vpn.SwitchRisk == TransferRisk.Ssh && f.Vpn.Switches == 1 && f.Probes == 0,
                "an explicit single-node decision remains available in automatic mode");
        });

        static GlobalProbeRequest Global(Fixture f) =>
            f.Engine.PrepareGlobalProbe(out var reason) ?? throw new InvalidOperationException(reason);

        static CityProbeRequest City(Fixture f) =>
            f.Engine.PrepareCityProbe(f.Engine.View.Cities.Single(c => c.Relays.Contains(RelayB)), out var reason)
                ?? throw new InvalidOperationException(reason);

        static void Expire(object request) => request.GetType().GetProperty("Created",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
            .SetValue(request, Environment.TickCount64 - 91000);

        const TransferRisk bothRisks = TransferRisk.Ssh | TransferRisk.Download;
        await RunScenarioAsync("global and city batch confirmation is explicit, cancellable and time limited", async f =>
        {
            await Observe(f, bothRisks, 5);
            Check(f.Engine.PrepareGlobalProbe(out _) is null, "monitor cannot arm a batch");
            f.Arm();
            var global = Global(f);
            Check(global.ActivityWarning.Contains("SSH") && global.ActivityWarning.Contains("下载"), "global risk warning");
            await f.Engine.RunGlobalProbeAsync(global);
            global = Global(f);
            f.Engine.CancelGlobalProbe(global);
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            global = Global(f);
            Expire(global);
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            f.Engine.SetCityBrowserOpen(true);
            var city = City(f);
            Check(city.ActivityWarning.Contains("SSH") && city.ActivityWarning.Contains("下载"), "city risk warning");
            await f.Engine.RunCityProbeAsync(city);
            city = City(f);
            f.Engine.CancelCityProbe(city);
            await f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            city = City(f);
            Expire(city);
            await f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0 && f.Engine.View.TotalBytes == 0 &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None,
                "missing risk approval, cancellation and expiry are passive in both flows");
        });

        await RunScenarioAsync("batch requests reject changed risk, network, authorization and hard protection", async f =>
        {
            f.Arm();
            var global = Global(f);
            Check(global.ActivityWarning == "", "idle confirmation needs no transfer exception");
            await Observe(f, TransferRisk.Ssh);
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            global = Global(f);
            await Observe(f, bothRisks);
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            global = Global(f);
            f.Network = "new";
            await f.Engine.RefreshAsync();
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            global = Global(f);
            Check(f.Engine.Configure(new Preferences()) == "", "revoke global authorization");
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            await Observe(f, TransferRisk.Ssh);
            var city = City(f);
            await Observe(f, bothRisks);
            await f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            city = City(f);
            f.Transfers = TransferRisk.None; // Busy without a known transfer remains a hard block.
            await f.Engine.RefreshAsync();
            await f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            f.Engine.SetCityBrowserOpen(false);
            Check(f.Engine.PrepareGlobalProbe(out _) is null && f.Trace.IsEmpty && f.Vpn.Verifications == 0 &&
                !f.Engine.View.RecoveryPending, "a confirmation cannot authorize a different risk or environment");
        });

        await RunScenarioAsync("explicit global run in automatic mode covers all candidates but no later run", async f =>
        {
            f.Arm(RunMode.Automatic);
            await Observe(f, bothRisks, 5);
            Check(f.Trace.IsEmpty && !f.Engine.View.Busy, "automatic trigger obeys transfer protection");
            var global = Global(f);
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                await f.Engine.RefreshAsync();
                Check(f.Engine.View.Busy && !active.IsCompleted && f.Permit.AcceptedRisk == TransferRisk.None,
                    "the same ongoing transfers do not cancel the run or leak consent into the observer");
            }
            finally { barrier.TrySetResult(true); }
            await active;
            Check(f.Engine.View.Settings.Mode == RunMode.Automatic && f.Vpn.Host == RelayB.Hostname &&
                f.Vpn.Switches >= 2 && f.Probes >= 4 && f.Vpn.MutationRisks.All(r => r == bothRisks) &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None,
                "baseline, candidates and winner are scoped to the one approved global run");
            int count = f.Trace.Count;
            await f.Engine.RunGlobalProbeAsync(global, acceptRisk: true);
            await f.Engine.RunGlobalProbeAsync(Global(f));
            await f.Engine.RunNowAsync();
            Check(f.Trace.Count == count, "a completed global approval cannot be reused or inherited");
        });

        await RunScenarioAsync("download approval follows a failed candidate, rollback and the rest of one global round", async f =>
        {
            await f.PreferRelayBAsync();
            f.Arm();
            f.Vpn.UnavailableHost = RelayB.Hostname;
            f.SecondCandidateRate = 160;
            await Observe(f, TransferRisk.Download);
            await f.Engine.RunGlobalProbeAsync(Global(f), acceptRisk: true);
            Check(f.Vpn.Restores == 1 && f.Vpn.Switches >= 2 && f.Vpn.Host == RelayC.Hostname &&
                f.Vpn.RestoreRisk == TransferRisk.Download && f.Vpn.MutationRisks.All(r => r == TransferRisk.Download) &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None,
                "the skipped relay is restored safely before another candidate wins");
        });

        await RunScenarioAsync("confirmed city activity survives observation through every candidate and return", async f =>
        {
            f.Vpn.ListedRelays = new[] { Original, RelayB, Make("ca-mtr-wg-002", "D"), RelayC };
            f.Restart();
            f.Transfers = TransferRisk.Ssh;
            f.Busy = true;
            f.AnyMbps = 2;
            await f.Engine.RefreshAsync();
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            var city = City(f);
            Check(city.ActivityWarning.Contains("SSH") && city.ActivityWarning.Contains("下载"),
                "the two Mbps boundary adds download risk");
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                await f.Engine.RefreshAsync();
                Check(f.Engine.View.Busy && !active.IsCompleted, "unchanged confirmed activity is allowed during a city run");
            }
            finally { barrier.TrySetResult(true); }
            await active;
            await f.Engine.RunCityProbeAsync(city, acceptRisk: true);
            await f.Engine.RunCityProbeAsync(City(f));
            await f.Engine.SwitchConfirmedAsync(Prepare(f, RelayB));
            Check(f.Vpn.Switches == 2 && f.Probes == 2 && f.Vpn.Restores == 1 && f.Vpn.Host == Original.Hostname &&
                f.Vpn.MutationRisks.SequenceEqual(new[] { bothRisks, bothRisks, bothRisks }) &&
                !f.Engine.View.RecoveryPending && f.Permit.AcceptedRisk == TransferRisk.None,
                "all temporary changes and the return share one consent, never a repeat or final choice");
        });

        await RunScenarioAsync("a manual batch cannot cancel itself on sampled test traffic", async f =>
        {
            f.Arm();
            var request = Global(f);
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.RunGlobalProbeAsync(request);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                f.AnyMbps = 35;
                await f.Engine.RefreshAsync();
                Check(f.Probes == 1 && f.Engine.View.Busy, "a sample containing the baseline is not external traffic");
            }
            finally { barrier.TrySetResult(true); }
            await active;
            Check(f.Vpn.Host == RelayB.Hostname && f.Probes >= 4 && !f.Engine.View.RecoveryPending &&
                f.Vpn.MutationRisks.All(r => r == TransferRisk.None),
                "own traffic must not create transfer consent");
            var next = Global(f);
            Check(next.ActivityWarning.Contains("下载"), "a fresh request must check traffic independently");
            f.Engine.CancelGlobalProbe(next);
        });

        await RunScenarioAsync("a pending manual prompt holds off an automatic startup trigger", async f =>
        {
            f.Arm(RunMode.Automatic);
            var prompt = Global(f);
            await f.Engine.RefreshAsync();
            Check(!f.Engine.View.Busy && f.Trace.IsEmpty && f.Probes == 0, "no automatic race with a visible prompt");
            f.Engine.CancelGlobalProbe(prompt);
            await f.Engine.RunGlobalProbeAsync(prompt, acceptRisk: true);
            Check(f.Trace.IsEmpty && f.Probes == 0, "dismissing the prompt cannot start a manual task");
        });

        await RunScenarioAsync("unrelated protection arising mid-batch stops all further changes", async f =>
        {
            f.Arm();
            await Observe(f, TransferRisk.Download);
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.RunGlobalProbeAsync(Global(f), acceptRisk: true);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                f.Transfers = TransferRisk.None;
                await f.Engine.RefreshAsync();
            }
            finally { barrier.TrySetResult(true); }
            await active;
            Check(f.Probes == 1 && f.Vpn.Switches == 1 && f.Vpn.Restores == 0 &&
                f.Engine.View.RecoveryPending && new Store(f.Path).Read().Recovery != null &&
                f.Permit.AcceptedRisk == TransferRisk.None, "preserve the journal when protected activity prevents rollback");
        });
    }

    private static async Task CheckRegionSwitchesAsync()
    {
        static ManualSwitchRequest Prepare(Fixture f, string city = "") =>
            f.Engine.PrepareRegionSwitch("ca", city, out var reason) ?? throw new InvalidOperationException(reason);

        await RunScenarioAsync("region requests require authorization, exact listed codes and the globe", async f =>
        {
            Check(f.Engine.PrepareRegionSwitch("ca", "", out _) is null, "monitor cannot arm a region switch");
            f.Arm();
            foreach (var (country, city) in new[] { ("", ""), ("CA", ""), ("zz", ""), ("ca ", ""), ("ca", "MTR"),
                ("ca", "mtr "), ("ca", "got"), ("ca", "ca-mtr-wg-003"), ("ca", "mtr, ca") })
                Check(f.Engine.PrepareRegionSwitch(country, city, out _) is null, "reject unknown or noncanonical region");
            var cancelled = Prepare(f);
            f.Engine.CancelManualSwitch(cancelled);
            await f.Engine.SwitchConfirmedAsync(cancelled);
            var stale = Prepare(f, "mtr");
            f.Engine.SetCityBrowserOpen(true);
            Check(f.Engine.PrepareRegionSwitch("ca", "mtr", out _) is null, "the city browser only targets individual nodes");
            await f.Engine.SwitchConfirmedAsync(stale);
            var cityNode = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            f.Engine.SetCityBrowserOpen(false);
            await f.Engine.SwitchConfirmedAsync(cityNode);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications == 0 && !f.Engine.View.RecoveryPending,
                "cancelled and cross-view confirmations never mutate or start a probe");
        });

        await RunScenarioAsync("country selection holds off scheduling and commits exactly once without a benchmark", async f =>
        {
            f.Arm(RunMode.Automatic);
            var request = Prepare(f);
            await f.Engine.RefreshAsync();
            Check(f.Trace.IsEmpty && !f.Engine.View.Busy, "automatic selection must wait for the pending country choice");
            await f.Engine.SwitchConfirmedAsync(request);
            await f.Engine.SwitchConfirmedAsync(request);
            var disk = new Store(f.Path).Read();
            Check(f.Trace.SequenceEqual(new[] { "region:country ca" }) && f.Vpn.Host == RelayB.Hostname &&
                f.Vpn.Switches == 1 && f.Vpn.Verifications >= 2 && f.Vpn.Restores == 0 && f.Probes == 0 && disk.Recovery is null &&
                disk.LastSwitch.HasValue && disk.Settings.Mode == RunMode.Automatic && disk.Results.Length == 0 &&
                disk.Traffic.Length == 0, "country selection leaves the exact relay to the VPN and never replays");
        });

        await RunScenarioAsync("region city choice honors the exact city and independent transfer approval", async f =>
        {
            f.Vpn.ListedRelays = new[] { Original, Make("ca-tor-wg-001", "D"), RelayB, RelayC };
            f.Restart();
            f.Busy = true;
            f.Transfers = TransferRisk.Ssh;
            await f.Engine.RefreshAsync();
            f.Arm();
            var refused = Prepare(f, "mtr");
            Check(refused.ActivityWarning.Contains("SSH"), "region prompt explains the active transfer");
            await f.Engine.SwitchConfirmedAsync(refused);
            await f.Engine.SwitchConfirmedAsync(refused, acceptRisk: true);
            var stale = Prepare(f, "mtr");
            f.Transfers |= TransferRisk.Download;
            await f.Engine.RefreshAsync();
            await f.Engine.SwitchConfirmedAsync(stale, acceptRisk: true);
            Check(f.Trace.IsEmpty, "missing approval or a new transfer invalidates the old decision");
            await f.Engine.SwitchConfirmedAsync(Prepare(f, "mtr"), acceptRisk: true);
            Check(f.Trace.SequenceEqual(new[] { "region:city mtr, ca" }) && f.Vpn.Host == RelayB.Hostname &&
                f.Vpn.SwitchRisk == f.Transfers && !f.Permit.Allowed && f.Permit.AcceptedRisk == TransferRisk.None,
                "the exact city selector and both risk types apply only to this operation");
        });

        await RunScenarioAsync("region confirmation rechecks the catalogue, current exit and mode before writing", async f =>
        {
            f.Arm();
            var request = Prepare(f, "mtr");
            f.Vpn.ListedRelays = new[] { Original, Make("ca-tor-wg-001", "D"), RelayC };
            await f.Engine.SwitchConfirmedAsync(request);
            f.Vpn.ListedRelays = new[] { Original, RelayB, RelayC };
            f.Vpn.ExitOk = false;
            await f.Engine.SwitchConfirmedAsync(Prepare(f));
            f.Vpn.ExitOk = true;
            var revoked = Prepare(f);
            Check(f.Engine.Configure(new Preferences()) == "", "revoke region permission before accepting");
            await f.Engine.SwitchConfirmedAsync(revoked);
            Check(f.Trace.IsEmpty && f.Vpn.Verifications > 0 && f.Vpn.MutationRisks.IsEmpty &&
                new Store(f.Path).Read().Recovery is null, "no write is possible with a stale city, exit or approval");
        });

        await RunScenarioAsync("region rollback covers wrong cities, unverified target exits and lost explicit obfuscation", async f =>
        {
            var other = Make("ca-tor-wg-001", "D");
            f.Vpn.ListedRelays = new[] { Original, RelayB, other, RelayC };
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Arm();
            f.Vpn.WrongRegionHost = other.Hostname;
            await f.Engine.SwitchConfirmedAsync(Prepare(f, "mtr"));
            Check(f.Vpn.Restores == 1 && f.Vpn.Host == Original.Hostname && !f.Engine.View.RecoveryPending,
                "a country match is insufficient when the city is wrong");
            f.Vpn.WrongRegionHost = null;
            f.Vpn.UnverifiedExitHost = RelayB.Hostname;
            await f.Engine.SwitchConfirmedAsync(Prepare(f, "mtr"));
            Check(f.Vpn.Restores == 2 && f.Vpn.Host == Original.Hostname && !f.Engine.View.RecoveryPending,
                "the target must pass an independent exit check even when the city matches");
            f.Vpn.UnverifiedExitHost = null;
            f.Vpn.ConfiguredMode = "shadowsocks";
            f.Vpn.DropRegionObfuscation = true;
            await f.Engine.RefreshAsync();
            await f.Engine.SwitchConfirmedAsync(Prepare(f));
            var disk = new Store(f.Path).Read();
            Check(f.Vpn.Switches == 3 && f.Vpn.Restores == 3 && f.Vpn.Host == Original.Hostname &&
                disk.Recovery is null && disk.Logs.All(l => l.Kind != "切换") && f.Probes == 0,
                "an unprotected target is rejected and the explicit original policy is restored and verified");
        });

        await RunScenarioAsync("unverified region rollback locks both the globe and the city browser", async f =>
        {
            f.Arm();
            f.Vpn.WrongRegionHost = RelayC.Hostname;
            f.Vpn.RecoveryFailure = "模拟恢复出口未确认";
            await f.Engine.SwitchConfirmedAsync(Prepare(f));
            f.Restart();
            await f.Engine.RefreshAsync();
            Check(f.Engine.View.RecoveryPending && f.Engine.PrepareRegionSwitch("ca", "", out _) is null &&
                (await f.Engine.PrepareFullSweepAsync()).Request is null, "recovery takes precedence over every globe action");
            f.Engine.SetCityBrowserOpen(true);
            Check(f.Engine.PrepareManualSwitch(RelayB, out _) is null && f.Vpn.Switches == 1 && f.Vpn.Restores == 1 &&
                f.Probes == 0 && new Store(f.Path).Read().Recovery is not null, "region recovery survives restart and blocks node overrides");
        });
    }

    private static async Task CheckCitySwitchesAsync()
    {
        await RunScenarioAsync("city history is local, scoped to the relay and distinguishes networks", async f =>
        {
            var now = DateTimeOffset.Now;
            var rows = new[]
            {
                new ResultRow(RelayB, "net", now.Hour, Measurement(135, true) with { At = now }),
                new ResultRow(RelayC, "net", now.Hour, Measurement(250, true)),
                new ResultRow(RelayB, "other", now.Hour, Measurement(35, false) with { At = now.AddHours(-1), Upload = null }),
                new ResultRow(RelayB, "net", now.Hour, Measurement(5, false) with { At = now.AddHours(-2), Sources = Array.Empty<SourceMeasurement>() })
            };
            new Store(f.Path).Update(state => state with { Results = rows });
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Engine.SetCityBrowserOpen(true);
            var history = f.Engine.GetRelayHistory(RelayB.Hostname);
            Check(history.Count == 3 && history.Any(h => h.Deep && h.Valid && h.SameNetwork && h.MeanMbps == 135 &&
                h.P10Mbps == 121.5 && h.UploadMbps == 135), "only selected relay data and real metrics");
            Check(history.Any(h => !h.Deep && h.Valid && !h.SameNetwork && h.MeanMbps == 35 && h.UploadMbps is null)
                && history.Any(h => !h.Valid) && f.Engine.GetRelayHistory(Original.Hostname).Count == 0,
                "quick, other network, invalid and absent results remain distinguishable");
            Check(f.Engine.PrepareManualSwitch(RelayB, out _) is null && f.Probes == 0 && f.Vpn.Switches == 0 &&
                f.Vpn.Verifications == 0 && f.Vpn.Restores == 0, "monitor only browses");
        });
        await RunScenarioAsync("browsing suppresses automatic runs and cancellation invalidates the confirmation", async f =>
        {
            f.Arm(RunMode.Automatic);
            Check(f.Engine.PrepareManualSwitch(RelayB, out _) is null, "hidden browser cannot create a request");
            f.Engine.SetCityBrowserOpen(true);
            await f.Engine.RefreshAsync();
            var cancelled = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            f.Engine.CancelManualSwitch(cancelled);
            await f.Engine.SwitchConfirmedAsync(cancelled);
            var stale = f.Engine.PrepareManualSwitch(RelayB, out reason) ?? throw new InvalidOperationException(reason);
            f.Engine.SetCityBrowserOpen(false);
            f.Engine.SetCityBrowserOpen(true);
            await f.Engine.SwitchConfirmedAsync(stale);
            Check(f.Probes == 0 && f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Vpn.Verifications == 0 &&
                new Store(f.Path).Read().Recovery is null, "no network action or journal until a valid confirmation");
        });
        await RunScenarioAsync("confirmed city choice switches exactly once, with no benchmark or automatic fallback", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            Check(f.Engine.PrepareManualSwitch(Original, out _) is null &&
                f.Engine.PrepareManualSwitch(Make("ca-mtr-wg-999", "B"), out _) is null, "reject current and unlisted nodes");
            var request = f.Engine.PrepareManualSwitch(RelayC, out var reason) ?? throw new InvalidOperationException(reason);
            Check(f.Vpn.Switches == 0 && f.Probes == 0, "preparation is passive");
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var first = f.Engine.SwitchConfirmedAsync(request);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                Check(f.Engine.PrepareManualSwitch(RelayB, out _) is null, "cannot prepare a second switch while busy");
            }
            finally { barrier.TrySetResult(true); }
            await first;
            await f.Engine.SwitchConfirmedAsync(request);
            var disk = new Store(f.Path).Read();
            Check(f.Trace.SequenceEqual(new[] { $"switch:{RelayC.Hostname}" }) && f.Vpn.Host == RelayC.Hostname &&
                f.Vpn.Switches == 1 && f.Vpn.Restores == 0 && f.Probes == 0, "one-shot request targets only the chosen relay");
            Check(disk.LastSwitch.HasValue && disk.Recovery is null && disk.Traffic.Length == 0 &&
                disk.Results.Length == 0 && disk.Settings.Mode == RunMode.Manual, "manual switch leaves benchmark data and settings intact");
        });
        await RunScenarioAsync("city switch rejects a changed original tunnel or a new protected activity", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            var request = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            f.Busy = true;
            await f.Engine.RefreshAsync();
            await f.Engine.SwitchConfirmedAsync(request);
            Check(f.Engine.PrepareManualSwitch(RelayB, out _) is null, "protected activity blocks preparation");
            f.Busy = false;
            await f.Engine.RefreshAsync();
            request = f.Engine.PrepareManualSwitch(RelayB, out reason) ?? throw new InvalidOperationException(reason);
            f.Vpn.SetExternalHost(RelayC.Hostname);
            await f.Engine.SwitchConfirmedAsync(request);
            Check(f.Vpn.Host == RelayC.Hostname && f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Probes == 0 &&
                new Store(f.Path).Read().Recovery is null, "external source change is preserved");
        });
        await RunScenarioAsync("city choice rechecks the live catalogue and authorization at confirmation", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            var request = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            f.Vpn.ListedRelays = new[] { Original, RelayC };
            await f.Engine.SwitchConfirmedAsync(request);
            request = f.Engine.PrepareManualSwitch(RelayC, out reason) ?? throw new InvalidOperationException(reason);
            Check(f.Engine.Configure(new Preferences()) == "", "withdraw switch authorization");
            await f.Engine.SwitchConfirmedAsync(request);
            Check(f.Vpn.Switches == 0 && f.Vpn.Restores == 0 && f.Probes == 0 && f.Vpn.Host == Original.Hostname &&
                new Store(f.Path).Read().Recovery is null, "an offline target or withdrawn consent invalidates confirmation");
        });
        await RunScenarioAsync("failed city switch rolls back instead of trying a different candidate", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            f.Vpn.UnavailableHost = RelayB.Hostname;
            var request = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            await f.Engine.SwitchConfirmedAsync(request);
            Check(f.Vpn.Switches == 1 && f.Vpn.Restores == 1 && f.Probes == 0 && f.Vpn.Host == Original.Hostname &&
                new Store(f.Path).Read().Recovery is null, "the original selector was restored and verified");
        });
        await RunScenarioAsync("unverified rollback keeps the city picker locked across restart", async f =>
        {
            f.Arm();
            f.Engine.SetCityBrowserOpen(true);
            f.Vpn.FailSwitch = true;
            f.Vpn.RecoveryFailure = "模拟：恢复核验失败。";
            var request = f.Engine.PrepareManualSwitch(RelayB, out var reason) ?? throw new InvalidOperationException(reason);
            await f.Engine.SwitchConfirmedAsync(request);
            f.Restart();
            await f.Engine.RefreshAsync();
            f.Engine.SetCityBrowserOpen(true);
            Check(f.Engine.View.RecoveryPending && f.Engine.PrepareManualSwitch(RelayC, out _) is null &&
                f.Vpn.Switches == 1 && f.Vpn.Restores == 1 && f.Probes == 0, "unverified rollback blocks another manual switch");
        });
    }

    private static void CheckPlanning()
    {
        const int mib = 1024 * 1024;
        for (int cap = 128; cap <= 8192; cap += 101)
        foreach (var speed in new[] { 0d, 400, 950 })
        {
            var plan = Engine.Plan(cap * (long)mib, 10, speed);
            plan.Options.Validate();
            Check((plan.DeepFinalists + 1) * plan.Options.DeepMaximumBytes + plan.Candidates * plan.Options.QuickMaximumBytes <= cap * (long)mib, "whole-round byte budget");
        }
        var now = DateTimeOffset.Now;
        var result = Measurement(200, true);
        var history = new[] { new ResultRow(RelayB, "net", now.Hour, result) };
        var selection = Engine.Select(new[] { Original, RelayB, RelayC }, history, "net", Original.Hostname, 2, now, new());
        Check(selection[0] == RelayB && selection[1] == RelayC, "history and exploration");
        CandidateChecks.CheckSelection(result, now);
        Console.WriteLine("PASS batch planning, diversity and exploration");
    }

    private static void CheckParsers()
    {
        RelayCityChecks.Run();
        const string status = "{\"state\":\"connected\",\"details\":{\"endpoint\":{\"tunnel_interface\":\"Mullvad\",\"quantum_resistant\":true,\"obfuscation\":{}},\"location\":{\"hostname\":\"xa-wst-wg-004\",\"mullvad_exit_ip\":true,\"ipv4\":\"203.0.113.1\"}}}";
        var parsed = MullvadCli.ParseStatus(status);
        Check(parsed.Connected && parsed.QuantumResistant && parsed.Obfuscated && parsed.TunnelInterface == "Mullvad", "status schema");
        Check(MullvadCli.LocationArguments("city wst, xa").SequenceEqual(new[] { "xa", "wst" }), "original location restore arguments");
        const string relays = "Example (xa)\r\n\tTest West (wst) @ 12.0, 10.0\r\n\t\txa-wst-wg-004 (192.0.2.2) - hosted by Example (rented)";
        Check(MullvadCli.ParseRelays(relays).Single().Hostname == parsed.Hostname, "relay parser");
        using var yes = JsonDocument.Parse("{\"mullvad_exit_ip\":true,\"ip\":\"203.0.113.1\"}");
        using var no = JsonDocument.Parse("{\"mullvad_exit_ip\":false,\"ip\":\"203.0.113.1\"}");
        Check(MullvadCli.VerifyExitDocument(yes.RootElement, Original.Hostname, IPAddress.Parse("203.0.113.1")) &&
            !MullvadCli.VerifyExitDocument(no.RootElement, Original.Hostname, IPAddress.Parse("203.0.113.1")), "fail-closed exit parser");
        Console.WriteLine("PASS CLI and exit fixtures");
        var obfuscated = MullvadCli.ParseStatus(status.Replace("\"obfuscation\":{}",
            "\"obfuscation\":{\"Single\":{\"endpoint\":{\"address\":\"203.0.113.1:443\",\"protocol\":\"tcp\"},\"obfuscation_type\":\"Shadowsocks\"}}"));
        var restored = obfuscated with { Hostname = "xa-wst-wg-005" };
        var snapshot = new SwitchSnapshot(obfuscated, "city wst, xa", "policy", false);
        Check(obfuscated.ObfuscationProfile == "Shadowsocks" &&
            JsonSerializer.Deserialize<VpnStatus>(JsonSerializer.Serialize(obfuscated))?.ObfuscationProfile == "Shadowsocks", "exact obfuscation is saved");
        CheckObfuscationPolicy(obfuscated, restored);
        Check(!MullvadCli.CanStartFromOriginal(snapshot, restored, null) &&
            MullvadCli.CanStartFromOriginal(snapshot, restored, (snapshot, restored)) &&
            !MullvadCli.CanStartFromOriginal(snapshot, restored with { ObfuscationProfile = "Lwo" }, (snapshot, restored)),
            "only the verified same-city restoration lets subsequent candidates continue");
        Console.WriteLine("PASS exact persisted obfuscation and verified same-city recovery fixtures");
    }

    private static void CheckObfuscationPolicy(VpnStatus baseline, VpnStatus restored)
    {
        static void Reject(Action action, string message)
        {
            try { action(); }
            catch (InvalidOperationException) { return; }
            throw new InvalidOperationException(message);
        }

        var direct = restored with { Obfuscated = false, ObfuscationProfile = null };
        var other = restored with { ObfuscationProfile = "Lwo" };
        Check(MullvadCli.ProtectionProblem(baseline, direct, "auto") is null &&
            MullvadCli.ProtectionProblem(baseline, other, "auto") is null &&
            MullvadCli.ProtectionProblem(direct, restored, "auto") is null,
            "automatic policy accepts both direct and recognized obfuscated tunnels");
        foreach (var (mode, profile) in new[] { ("shadowsocks", "Shadowsocks"), ("quic", "Quic"), ("lwo", "Lwo"), ("udp2tcp", "udp2tcp") })
        {
            Check(MullvadCli.ProtectionProblem(baseline, restored with { ObfuscationProfile = profile }, mode) is null &&
                MullvadCli.ProtectionProblem(baseline, direct, mode) is not null &&
                MullvadCli.ProtectionProblem(baseline, restored with { ObfuscationProfile = null }, mode) is not null &&
                MullvadCli.ProtectionProblem(baseline, profile == "Lwo" ? restored : other, mode) is not null,
                "forced " + mode + " requires its exact active profile");
        }
        Check(MullvadCli.ProtectionProblem(baseline, direct, "off") is null &&
            MullvadCli.ProtectionProblem(baseline, restored, "off") is not null &&
            MullvadCli.ProtectionProblem(baseline, direct with { QuantumResistant = false }, "auto") is not null &&
            MullvadCli.ProtectionProblem(baseline with { Daita = true }, direct, "auto") is not null,
            "disabled obfuscation, quantum resistance and DAITA remain independently verified");
        Console.WriteLine("PASS automatic versus forced obfuscation, quantum resistance and DAITA");

        var fingerprint = new string('A', 64);
        var legacyJson = JsonSerializer.Serialize(new { Original = baseline, Location = "city wst, xa", PolicyFingerprint = fingerprint, LockdownEnabled = false });
        var legacy = JsonSerializer.Deserialize<SwitchSnapshot>(legacyJson)!;
        Check(legacy.AntiCensorshipMode is null && MullvadCli.ResolveAntiCensorshipMode(legacy, fingerprint, "auto") == "auto",
            "matching complete policy fingerprint proves the mode of an old journal");
        var saved = legacy with { AntiCensorshipMode = "shadowsocks" };
        Check(JsonSerializer.Deserialize<SwitchSnapshot>(JsonSerializer.Serialize(saved))?.AntiCensorshipMode == "shadowsocks", "new journal saves the configured mode");
        Reject(() => MullvadCli.ResolveAntiCensorshipMode(legacy, new string('B', 64), "auto"), "a changed fingerprint cannot infer the original mode");
        Reject(() => MullvadCli.ResolveAntiCensorshipMode(saved, fingerprint, "auto"), "conflicting saved mode must stop recovery");
        Reject(() => MullvadCli.ResolveAntiCensorshipMode(legacy, fingerprint, "future-mode"), "unrecognized original mode must stop recovery");
        Check(MullvadCli.ParseAntiCensorshipMode("mode: auto\nshadowsocks port: any") == "auto" &&
            MullvadCli.ParseAntiCensorshipMode("mode: shadowsocks") == "shadowsocks" &&
            MullvadCli.ParseAntiCensorshipMode("mode: wireguard port") == "wireguard-port", "CLI mode names");
        Reject(() => MullvadCli.ParseAntiCensorshipMode("shadowsocks port: any"), "missing mode");
        Reject(() => MullvadCli.ParseAntiCensorshipMode("mode: auto\nmode: off"), "ambiguous mode");
        Reject(() => MullvadCli.ParseAntiCensorshipMode("mode: experimental"), "unknown mode");
        Console.WriteLine("PASS saved and legacy policy evidence, CLI mode parsing and unknown settings");

        VpnStatus ParseEndpoint(string endpoint)
        {
            var json = "{\"state\":\"connected\",\"details\":{\"location\":{\"hostname\":\"xa-wst-wg-005\"},\"endpoint\":" + endpoint + "}}";
            return MullvadCli.ParseStatus(json);
        }
        const string endpoint = "{\"address\":\"203.0.113.1:53\",\"protocol\":\"udp\",\"quantum_resistant\":true,\"obfuscation\":null}";
        var directUdp = ParseEndpoint(endpoint);
        var multiHop = ParseEndpoint(endpoint.Replace("\"obfuscation\":", "\"entry_endpoint\":{\"address\":\"[2001:db8::1]:443\",\"protocol\":\"udp\"},\"obfuscation\":"));
        Check(MullvadCli.ParseWireguardPort("wireguard-port settings: any port") is null &&
            MullvadCli.ParseWireguardPort("wireguard-port settings: port 443") == 443, "WireGuard port selection");
        Reject(() => MullvadCli.ParseWireguardPort("wireguard-port settings: port 99999"), "invalid WireGuard port");
        Check(directUdp.WireguardUdpPort == 53 && multiHop.WireguardUdpPort == 443 &&
            MullvadCli.ProtectionProblem(baseline, directUdp, "wireguard-port") is null &&
            MullvadCli.ProtectionProblem(baseline, multiHop, "wireguard-port", 443) is null &&
            MullvadCli.ProtectionProblem(baseline, directUdp, "wireguard-port", 443) is not null &&
            MullvadCli.ProtectionProblem(baseline, ParseEndpoint(endpoint.Replace("\"udp\"", "\"tcp\"")), "wireguard-port") is not null,
            "direct UDP and multihop verify the configured outer WireGuard port");
        const string mux = "{\"Multiplexer\":{\"direct\":null,\"obfuscators\":[{\"endpoint\":{\"address\":\"203.0.113.2:443\",\"protocol\":\"tcp\"},\"obfuscation_type\":\"Shadowsocks\"}]}}";
        var multiplexed = ParseEndpoint(endpoint.Replace("null", mux));
        Check(MullvadCli.ProtectionProblem(baseline, multiplexed, "auto") is null &&
            MullvadCli.ProtectionProblem(baseline, multiplexed, "shadowsocks") is not null &&
            MullvadCli.ProtectionProblem(baseline, ParseEndpoint(endpoint.Replace(",\"obfuscation\":null", "")), "auto") is not null &&
            MullvadCli.ProtectionProblem(baseline, ParseEndpoint(endpoint.Replace("null", "{\"UnknownMethod\":{}}")), "auto") is not null,
            "recognized multiplexing is an automatic option; missing and unknown telemetry are inconclusive");
        Console.WriteLine("PASS explicit WireGuard port selection, multiplexing and unknown status");
    }

    private static async Task CheckTransportAsync()
    {
        var called = false;
        var transport = new BoundTransport(_ =>
        {
            called = true;
            return Task.FromResult(new VpnStatus("disconnected", null, null, null, null));
        });
        using var client = new HttpClient(transport.Create(Original.Hostname));
        try
        {
            using var reply = await client.GetAsync("https://offline-fixture.invalid/");
            throw new InvalidOperationException("disconnected test unexpectedly proceeded");
        }
        catch (HttpRequestException) when (called) { }
        Console.WriteLine("PASS tunnel transport fails before socket creation without connected VPN");
    }

    private static async Task CheckParameterSavesAsync()
    {
        await RunScenarioAsync("invalid or unchanged parameters never write state or arm scheduling", f =>
        {
            var original = f.Engine.View.Settings;
            var invalid = new Preferences[]
            {
                null!, original with { IntervalHours = 0 }, original with { ImprovementPercent = 201 },
                original with { CooldownMinutes = 14 }, original with { BudgetMiB = 8193 },
                original with { MaxCandidates = 11 }, original with { DownloadWeight = 0, StabilityWeight = 95 },
                original with { DownloadWeight = double.NaN }, original with { UploadWeight = double.PositiveInfinity },
                original with { StabilityWeight = 20.5, UploadWeight = 4.5 }, original with { UploadWeight = 6 }
            };
            foreach (var values in invalid)
                Check(f.Engine.SaveParameters(values, out var wait) != "" && !wait, "invalid numbers are not queued");
            var stale = original with { Mode = RunMode.Automatic, Approval = true };
            Check(f.Engine.SaveParameters(stale, out var deferred) == "" && !deferred &&
                !File.Exists(Path.Combine(f.Path, "state.json")) && f.Engine.View.Settings == original &&
                f.Engine.View.NextRun is null && f.Trace.IsEmpty, "no write or stale authorization");
            return Task.CompletedTask;
        });
        await RunScenarioAsync("eight numeric edits persist quietly and failed writes keep the previous values", async f =>
        {
            var edit = new Preferences
            {
                Mode = RunMode.Automatic, Approval = true, IntervalHours = 3, ImprovementPercent = 25,
                CooldownMinutes = 45, BudgetMiB = 512, MaxCandidates = 4,
                DownloadWeight = 80, StabilityWeight = 18, UploadWeight = 2
            };
            var expected = edit with { Mode = RunMode.Monitor, Approval = false };
            var message = f.Engine.View.Message;
            Check(f.Engine.SaveParameters(edit, out var wait) == "" && !wait &&
                f.Engine.View.Settings == expected && f.Engine.View.Message == message &&
                f.Engine.View.Logs.Count == 0, "quiet commit of numbers only");
            var file = Path.Combine(f.Path, "state.json");
            var before = File.ReadAllBytes(file);
            using (File.Open(file + ".new", FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                Check(f.Engine.SaveParameters(edit, out wait) == "" && !wait, "identical values skip a locked write");
                Check(f.Engine.SaveParameters(edit with { IntervalHours = 2 }, out wait) != "" && !wait &&
                    f.Engine.View.Settings == expected && File.ReadAllBytes(file).SequenceEqual(before), "failed write stays atomic");
            }
            f.Restart();
            await f.Engine.RefreshAsync(false);
            Check(f.Engine.View.Settings == expected && f.Engine.View.NextRun == null && f.Trace.IsEmpty &&
                new Store(f.Path).Read().ApprovedVersion == "", "restart cannot resurrect automatic mode");
        });
        await RunScenarioAsync("parameter edits preserve authorization and update only the automatic schedule", async f =>
        {
            f.Arm(RunMode.Automatic);
            var switched = DateTimeOffset.Now;
            new Store(f.Path).Update(s => s with { LastSwitch = switched });
            f.Restart();
            await f.Engine.RefreshAsync(false);
            int reads = f.Vpn.StatusReads, detections = f.Vpn.Detections;
            var previous = f.Engine.View;
            var edit = new Preferences { CooldownMinutes = 45 };
            Check(f.Engine.SaveParameters(edit, out var wait) == "" && !wait, "automatic parameter edit");
            var disk = new Store(f.Path).Read();
            Check(disk.Settings == (previous.Settings with { CooldownMinutes = 45 }) && disk.ApprovedVersion == "2026.5" &&
                f.Engine.View.NextRun == switched.AddMinutes(45) && f.Engine.View.Logs.SequenceEqual(previous.Logs) &&
                f.Vpn.StatusReads == reads && f.Vpn.Detections == detections && f.Trace.IsEmpty && f.Probes == 0,
                "recompute cooldown without polling, scheduling work or rewriting consent");
        });
        await RunScenarioAsync("parameter edits cannot renew an expired CLI approval or erase recovery", async f =>
        {
            f.Arm(RunMode.Automatic);
            var snapshot = await f.Vpn.CaptureAsync(default);
            new Store(f.Path).Update(s => s with
            {
                Recovery = new(snapshot, snapshot.Location, RelayB.Hostname, "2026.5"), PriorBytes = 1234
            });
            f.Restart();
            f.Vpn.Version = "2026.6";
            await f.Engine.RefreshAsync(false);
            var before = new Store(f.Path).Read();
            Check(f.Engine.SaveParameters(f.Engine.View.Settings with { MaxCandidates = 7 }, out var wait) == "" &&
                !wait, "editing numbers does not require granting permission");
            var after = new Store(f.Path).Read();
            Check(after.Settings == (before.Settings with { MaxCandidates = 7 }) && after.Settings.Approval &&
                after.ApprovedVersion == "2026.5" && !f.Engine.View.Settings.Approval && f.Engine.View.NextRun == null &&
                after.Recovery == before.Recovery && after.PriorBytes == 1234 && after.Logs.SequenceEqual(before.Logs) &&
                f.Vpn.ReadOnlyChecks == 0 && f.Trace.IsEmpty, "preserve stored consent without authorizing the new CLI");
        });
        await RunScenarioAsync("parameter saves defer during confirmations and work without canceling either", async f =>
        {
            f.Arm();
            var edit = new Preferences { IntervalHours = 2 };
            void CheckDeferred()
            {
                var file = Path.Combine(f.Path, "state.json");
                var before = File.ReadAllBytes(file);
                Check(f.Engine.SaveParameters(edit, out var wait) == "" && wait &&
                    File.ReadAllBytes(file).SequenceEqual(before), "deferred edit does not touch disk");
            }
            var global = f.Engine.PrepareGlobalProbe(out var reason) ?? throw new InvalidOperationException(reason);
            CheckDeferred();
            f.Engine.CancelGlobalProbe(global);
            f.Engine.SetCityBrowserOpen(true);
            var city = f.Engine.View.Cities.Single(c => c.Relays.Contains(RelayB));
            var probe = f.Engine.PrepareCityProbe(city, out reason) ?? throw new InvalidOperationException(reason);
            CheckDeferred();
            f.Engine.CancelCityProbe(probe);
            var request = f.Engine.PrepareManualSwitch(RelayB, out reason) ?? throw new InvalidOperationException(reason);
            CheckDeferred();
            var barrier = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Vpn.SwitchBarrier = barrier;
            var active = f.Engine.SwitchConfirmedAsync(request);
            try
            {
                await f.Vpn.EnteredSwitch.Task.WaitAsync(TimeSpan.FromSeconds(3));
                CheckDeferred();
            }
            finally { barrier.TrySetResult(true); }
            await active;
            Check(f.Vpn.Host == RelayB.Hostname && f.Vpn.Switches == 1 && f.Vpn.Restores == 0 &&
                f.Engine.SaveParameters(edit, out var deferred) == "" && !deferred &&
                f.Engine.View.Settings is { Mode: RunMode.Manual, Approval: true, IntervalHours: 2 },
                "only the explicitly confirmed action runs and the host can retry once idle");
        });
    }

    private static async Task RunScenarioAsync(string name, Func<Fixture, Task> run)
    {
        using var fixture = new Fixture();
        await fixture.Engine.RefreshAsync();
        await run(fixture);
        Console.WriteLine("PASS " + name);
    }

    private static Relay Make(string name, string provider) =>
        new(name, name[..2], name.Substring(3, 3), provider, true) { CountryCode = name[..2], CityCode = name.Substring(3, 3) };

    private static MeasurementResult Measurement(double rate, bool deep)
    {
        var stats = new SpeedStats(rate, rate, rate * .9, rate * 1.15, .06, 20, 10);
        return new(DateTimeOffset.Now, stats, stats, stats, stats, 0, 2, 128, Array.Empty<string>(),
            new[] { new SourceMeasurement("A", stats, stats, 0, 1, true, deep, 64),
                new SourceMeasurement("B", stats, stats, 0, 1, true, deep, 64) }, deep);
    }

    private static void Check(bool condition, string context) { if (!condition) throw new InvalidOperationException(context); }

    private sealed class Fixture : IDisposable
    {
        public string Path { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "MullvadSpeed-test-" + Guid.NewGuid().ToString("N"));
        public MutationPermit Permit { get; } = new();
        public ConcurrentQueue<string> Trace { get; } = new();
        public FakeVpn Vpn { get; }
        public Engine Engine { get; private set; }
        public double CandidateRate = 160;
        public double? CandidateUpload;
        public double SecondCandidateRate = 87;
        public bool Busy, CancelCandidate;
        public TransferRisk Transfers;
        public double AnyMbps;
        public string Network = "net";
        public string? InvalidProbeHost;
        public Action<string, bool, ThroughputOptions>? OnProbe;
        public Func<string, MeasurementResult, MeasurementResult>? AdjustSample;
        public bool InvalidateAllProbes;
        public int Probes;
        public ConcurrentQueue<string> PingHosts { get; } = new();
        public Func<string, PingSample> PingFor = _ => new PingSample(null, 3, 0);
        public bool PingTunnelMismatch;

        public Fixture() { Vpn = new(Permit, Trace); Engine = Create(); }
        private Engine Create() => new(Vpn, Permit, () => new(Network, true, 0, 0, AnyMbps, Busy, 0)
            { Transfers = this.Transfers }, async (host, deep, budget, options, ct) =>
        {
            Probes++;
            Trace.Enqueue($"probe:{host}:{(deep ? "deep" : "quick")}");
            OnProbe?.Invoke(host, deep, options);
            if (CancelCandidate && host != Original.Hostname) Engine.Cancel();
            await Task.Delay(10, ct);
            var reservation = budget.Reserve(128);
            budget.Return(reservation, reservation);
            double rate = host == Original.Hostname ? 100 : host == RelayB.Hostname ? CandidateRate : SecondCandidateRate;
            var result = Measurement(rate, deep);
            if (host == RelayB.Hostname && CandidateUpload is double upload)
                result = result with { Upload = Measurement(upload, deep).Download };
            if (AdjustSample != null) result = AdjustSample(host, result);
            return InvalidateAllProbes || host == InvalidProbeHost ? result with { Sources = result.Sources.Take(1).ToArray() } : result;
        }, Path, TimeSpan.Zero, TimeSpan.Zero, ping: (host, ct) =>
        {
            ct.ThrowIfCancellationRequested();
            PingHosts.Enqueue(host);
            if (host != Vpn.Host || !Vpn.ExitOk) PingTunnelMismatch = true;
            return Task.FromResult(PingFor(host));
        });

        public async Task PreferRelayBAsync()
        {
            var result = Measurement(200, true);
            new Store(Path).Update(s => s with { Results = new[] { new ResultRow(RelayB, "net", result.At.Hour, result) } });
            Restart();
            await Engine.RefreshAsync();
        }

        public void Arm(RunMode mode = RunMode.Manual) => Check(Engine.Configure(new Preferences { Mode = mode, Approval = true }) == "", "simulated explicit approval");
        public void Restart() { Engine.Dispose(); Engine = Create(); }
        public void Dispose() { Engine.Dispose(); Directory.Delete(Path, true); }
    }

    private sealed class FakeVpn : IMullvad
    {
        private readonly MutationPermit _permit;
        private readonly ConcurrentQueue<string> _trace;
        private const string Selector = "city wst, xa";
        private string _choice = Selector;
        public string Host = Original.Hostname;
        public string Version = "2026.5";
        public string ConfiguredMode = "auto";
        private string PolicyFingerprint => new string(ConfiguredMode == "auto" ? 'A' : 'B', 64);
        public int Switches, Restores, Verifications, ReadOnlyChecks;
        public TransferRisk SwitchRisk, RestoreRisk;
        public ConcurrentQueue<TransferRisk> MutationRisks { get; } = new();
        public bool FailSwitch, ExternalChange;
        public bool ExitOk = true;
        public string? UnavailableHost, RecoveryFailure;
        public string? WrongRegionHost, UnverifiedExitHost;
        public bool DropRegionObfuscation;

        public FakeVpn(MutationPermit permit, ConcurrentQueue<string> trace) { _permit = permit; _trace = trace; }
        public TaskCompletionSource<bool>? SwitchBarrier;
        public IReadOnlyList<Relay> ListedRelays = new[] { Original, RelayB, RelayC };
        public IReadOnlyList<Relay>? MappedRelays;
        public TaskCompletionSource<bool> EnteredSwitch { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Detections;
        public Action? OnReadOnlyCheck;
        public Task<Compatibility> DetectAsync(CancellationToken ct)
        {
            Detections++;
            return DetectFixture();
        }
        private Task<Compatibility> DetectFixture() => Task.FromResult(new Compatibility(Version, "fixture", Version == "2026.5", "fixture")
        {
            Cities = (MappedRelays ?? ListedRelays).GroupBy(r => (r.CountryCode, r.CityCode)).Select(g =>
                new RelayCity(g.Key.CountryCode, g.Key.CityCode, g.First().Country, g.First().City, 0, 0, g.Count())
                { Relays = g.OrderBy(r => r.Hostname).ToArray() }).ToArray()
        });
        public int StatusReads;
        public Task<VpnStatus>? DelayedStatus;
        public Queue<Exception> StatusFailures { get; } = new();
        public Task<VpnStatus> StatusAsync(CancellationToken ct)
        {
            StatusReads++;
            if (DelayedStatus is { } pending) return pending;
            if (StatusFailures.TryDequeue(out var failure)) return Task.FromException<VpnStatus>(failure);
            var protectedOriginal = DropRegionObfuscation && Host == Original.Hostname;
            return Task.FromResult(new VpnStatus("connected", Host, "", "", "WireGuard", "Mullvad")
            {
                ObfuscationStatusKnown = true, Obfuscated = protectedOriginal,
                ObfuscationProfile = protectedOriginal ? "Shadowsocks" : null
            });
        }
        public Task<IReadOnlyList<Relay>> RelaysAsync(CancellationToken ct) => Task.FromResult(ListedRelays);
        public async Task<SwitchSnapshot> CaptureAsync(CancellationToken ct) =>
            new(await StatusAsync(ct), Selector, PolicyFingerprint, false) { AntiCensorshipMode = ConfiguredMode };
        public Task<bool> OwnsSelectorAsync(SwitchSnapshot snap, string choice, CancellationToken ct) => Task.FromResult(_choice == choice);
        public void SetExternalHost(string host) => Host = _choice = host;

        public Task SwitchRegionAsync(string countryCode, string cityCode, SwitchSnapshot snapshot, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            Check(_permit.Allowed, "region switch requires its own mutation permit");
            var selected = ListedRelays.First(r => r.CountryCode == countryCode &&
                (cityCode.Length == 0 || r.CityCode == cityCode));
            SwitchRisk = _permit.AcceptedRisk;
            MutationRisks.Enqueue(SwitchRisk);
            Switches++;
            _choice = cityCode.Length == 0 ? $"country {countryCode}" : $"city {cityCode}, {countryCode}";
            Host = WrongRegionHost ?? selected.Hostname;
            _trace.Enqueue($"region:{_choice}");
            EnteredSwitch.TrySetResult(true);
            return SwitchBarrier?.Task.WaitAsync(ct) ?? Task.CompletedTask;
        }

        public Task SwitchAsync(Relay relay, SwitchSnapshot snapshot, CancellationToken ct)
        {
            Check(_permit.Allowed, "switch requires scoped authorization");
            SwitchRisk = _permit.AcceptedRisk;
            MutationRisks.Enqueue(SwitchRisk);
            if (_choice == relay.Hostname && Host == relay.Hostname)
            {
                Verifications++;
                return Task.CompletedTask;
            }
            Switches++;
            SetExternalHost(relay.Hostname);
            _trace.Enqueue($"switch:{relay.Hostname}");
            if (ExternalChange) SetExternalHost("manual-switch");
            if (FailSwitch) throw new IOException("simulated RPC failure after commit");
            if (relay.Hostname == UnavailableHost) throw new CandidateConnectionException("模拟：候选节点连接超时。");
            EnteredSwitch.TrySetResult(true);
            return SwitchBarrier?.Task.WaitAsync(ct) ?? Task.CompletedTask;
        }

        public Task<VpnStatus> RestoreAsync(SwitchSnapshot snapshot, CancellationToken ct)
        {
            Check(_permit.Allowed, "restore requires scoped authorization");
            RestoreRisk = _permit.AcceptedRisk;
            MutationRisks.Enqueue(RestoreRisk);
            Restores++;
            _trace.Enqueue($"restore:{snapshot.Original.Hostname}");
            _choice = snapshot.Location;
            Host = snapshot.Original.Hostname!;
            if (RecoveryFailure is not null) throw new RecoveryVerificationException(RecoveryFailure);
            _trace.Enqueue($"restored:{Host}");
            return VerifiedStatusAsync(snapshot, ct);
        }

        public Task<bool> VerifyExitAsync(string hostname, CancellationToken ct)
        { Verifications++; return Task.FromResult(ExitOk && Host == hostname && hostname != UnverifiedExitHost); }
        public Task<VpnStatus> VerifyRestoredReadOnlyAsync(SwitchSnapshot snapshot, CancellationToken ct)
        {
            Check(!_permit.Allowed, "read-only verification has no permission to mutate");
            ReadOnlyChecks++;
            OnReadOnlyCheck?.Invoke();
            if (_choice != snapshot.Location || RecoveryFailure != null || !ExitOk)
                throw new RecoveryVerificationException(RecoveryFailure ?? "模拟出口核验失败。");
            return VerifiedStatusAsync(snapshot, ct);
        }
        private async Task<VpnStatus> VerifiedStatusAsync(SwitchSnapshot snapshot, CancellationToken ct)
        {
            var mode = MullvadCli.ResolveAntiCensorshipMode(snapshot, PolicyFingerprint, ConfiguredMode);
            var status = await StatusAsync(ct);
            if (MullvadCli.ProtectionProblem(snapshot.Original, status, mode) is { } reason)
                throw new RecoveryVerificationException(reason);
            return status;
        }
    }
}
