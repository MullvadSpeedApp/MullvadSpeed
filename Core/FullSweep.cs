namespace MullvadSpeed.Core;

public sealed record FullSweepProgress(int Total, int Completed, int Valid, int Skipped, string Node,
    bool Running, string Leader, double BestScore, string Stage, int QuickTotal, int QuickValid, string CountryCode = "");

// Only the map and a user-confirmed country sweep share this grouping.
// Keep native relay codes on all city, selector, exit and recovery paths.
public static class CountryGroups
{
    public static string For(string code) => code is "hk" or "mo" or "tw" ? "cn" : code;
}

public sealed partial class Engine
{
    private volatile FullSweepProgress? _sweepProgress;
    private volatile string _sweepContext = "";

    // The globe omits relays without coordinates. Use the CLI list, with its existing policy filters.
    private static Relay[] SweepRelays(IReadOnlyList<Relay> relays, string countryCode) => relays
        .Where(r => countryCode == "" || CountryGroups.For(r.CountryCode) == countryCode &&
            r.Hostname.StartsWith(r.CountryCode + "-", StringComparison.Ordinal))
        .DistinctBy(r => r.Hostname, StringComparer.OrdinalIgnoreCase)
        .OrderBy(r => r.Hostname, StringComparer.OrdinalIgnoreCase).ToArray();

    public Task<(GlobalProbeRequest? Request, string Reason)> PrepareFullSweepAsync() => PrepareSweepAsync("");

    public Task<(GlobalProbeRequest? Request, string Reason)> PrepareCountrySweepAsync(string countryCode)
    {
        if (!new RelayRegion(countryCode, "").Valid || !ListedCountry(countryCode))
            return Task.FromResult<(GlobalProbeRequest?, string)>((null, "请从地球上选择有可用节点的国家或地区。"));
        return PrepareSweepAsync(countryCode);
    }

    private bool ListedCountry(string code) => _capability.Cities.Any(c => CountryGroups.For(c.CountryCode) == code && c.Count > 0);

    private async Task<(GlobalProbeRequest? Request, string Reason)> PrepareSweepAsync(string countryCode)
    {
        // Hold the foreground slot during the read so the scheduler cannot start a competing round.
        if (!Session.CanPoll(_observedRevision))
            return (null, "正在等待 Windows 会话和隧道状态确认。");
        var draft = BeginGlobalProbe(true, out var reason);
        if (draft is null) return (null, reason);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));
            var relays = await _vpn.RelaysAsync(timeout.Token).ConfigureAwait(false);
            var roster = SweepRelays(relays, countryCode).Select(r => r.Hostname).ToArray();
            if (roster.Length == 0) return (null, "所选范围已没有符合条件的节点。");
            if (!relays.Any(r => r.Hostname == draft.SourceNode))
                return (null, "当前节点不在可核验的官方清单中，请稍后重试。");
            lock (_gate)
            {
                var disk = _store.Read();
                if ((countryCode.Length != 0 && !ListedCountry(countryCode)) ||
                    !ReferenceEquals(_pendingGlobal, draft) || _run != null || _cityBrowserOpen ||
                    timeout.IsCancellationRequested || !Session.CanPoll(_observedRevision) ||
                    disk.Recovery != null || !Approved(disk) || disk.Settings != draft.Settings ||
                    _capability.Version != draft.Version || _net.Context != draft.Network || !_net.CanConfirm ||
                    _monitorNotice != null || !_status.Connected || !MullvadCli.SameTunnel(draft.Source, _status))
                    return (null, "连接、授权或网络状态已变化，请重新确认全量测速。");
                var available = disk.Settings.BudgetMiB * MiB - WindowBytes(disk, DateTimeOffset.Now);
                _pendingGlobal = new(_status, _net, draft.Version, draft.Settings, available, roster, countryCode);
                return (_pendingGlobal, "");
            }
        }
        catch (OperationCanceledException) { return (null, "读取节点清单超时或已取消。"); }
        catch (Exception ex) { return (null, $"读取节点清单失败（{ex.GetType().Name}）。"); }
        finally { CancelGlobalProbe(draft); }
    }

    private async Task<string> MeasureFullSweepAsync(GlobalProbeRequest request, SwitchSnapshot original,
        Relay[] roster, TrafficBudget budget, CancellationToken ct)
    {
        var weights = Weights(request.Settings);
        var current = request.SourceNode;
        var scope = request.CountryCode switch { "" => "全球", "cn" => "中国", var code => code.ToUpperInvariant() + " 地区" };
        var context = request.Network;
        var quick = new List<(Relay Relay, double Mbps)>();
        var stage = "quick";
        var total = roster.Length;
        var ranked = new List<(Relay Relay, double Score)>();
        var completed = 0;
        _sweepContext = context;

        void RequireConsent()
        {
            ct.ThrowIfCancellationRequested();
            var disk = _store.Read();
            if (!Session.CanPoll(_observedRevision) || _net.Context != context || !ActivityAllowed(_net) ||
                _monitorNotice != null || !Approved(disk) || disk.Settings != request.Settings ||
                _capability.Version != request.Version) throw new OperationCanceledException();
        }

        void Progress(string node)
        {
            var leader = ranked.FirstOrDefault();
            var valid = stage == "quick" ? quick.Count : ranked.Count;
            _sweepProgress = new(total, completed, valid, completed - valid, node, true,
                leader.Relay?.Hostname ?? "", leader.Score, stage, roster.Length, quick.Count, request.CountryCode);
            Publish();
        }

        async Task<string?> MeasureStageAsync(IEnumerable<Relay> targets, bool deep)
        {
            foreach (var relay in targets)
            {
                RequireConsent();
                Progress(relay.Hostname);
                // Only the first connected baseline can skip selection. In phase two the
                // original relay is just another finalist and may no longer be connected.
                if (relay.Hostname != current || _store.Read().Recovery != null)
                {
                    if (_store.Read().Recovery is null)
                        _store.Update(s => s with { Recovery = new(original, original.Location, original.Location, request.Version) });
                    var attempt = await TryCandidateAsync(relay, context, ct).ConfigureAwait(false);
                    if (!attempt.Connected)
                    {
                        completed++;
                        Progress("");
                        if (attempt.Stop != null) return attempt.Stop;
                        continue;
                    }
                }
                RequireConsent();
                var sample = await PerformAsync(relay, deep, budget, request.Options, context, ct).ConfigureAwait(false);
                RequireConsent();
                if (!deep)
                {
                    var rate = sample.Download.MeanMbps;
                    if (sample.MinimalSucceeded && double.IsFinite(rate) && rate > 0)
                        quick.Add((relay, rate));
                    else Log("跳过", relay.Hostname + " 的双源快测数据不足，未入围。");
                }
                else
                {
                    var score = sample.SuitableForSwitch ? MeasurementScoring.Score(sample, weights) : 0;
                    if (double.IsFinite(score) && score > 0)
                    {
                        var index = ranked.FindIndex(item => item.Score < score ||
                            (item.Score == score && relay.Hostname == current));
                        ranked.Insert(index < 0 ? ranked.Count : index, (relay, score));
                    }
                    else Log("跳过", relay.Hostname + " 的本轮持续测速证据不足，不参与优选。");
                }
                completed++;
                Progress("");
            }
            return null;
        }

        Log("测速", $"全量测速，{scope}快测 {roster.Length} 个节点，最多深测 {request.DeepLimit} 个，本轮上限 {request.MaximumMiB} MiB。");
        var stopped = await MeasureStageAsync(roster.OrderByDescending(r => r.Hostname == current), false).ConfigureAwait(false);
        if (stopped != null) return stopped;
        RequireConsent();
        var finalists = quick.OrderByDescending(q => q.Mbps).ThenByDescending(q => q.Relay.Hostname == current)
            .ThenBy(q => q.Relay.Hostname, StringComparer.Ordinal).Take(request.DeepLimit).Select(q => q.Relay).ToArray();
        stage = "deep";
        completed = 0;
        total = finalists.Length;
        _message = $"{scope}快测 {quick.Count}/{roster.Length} 个有效，入围深测 {total} 个。";
        Log("测速", _message);
        Progress("");
        stopped = await MeasureStageAsync(finalists, true).ConfigureAwait(false);
        if (stopped != null) return stopped;
        RequireConsent();
        stage = "verify";
        // Consider only this round. A missing final connection must not leave us on the last sample.
        while (ranked.Count > 0)
        {
            RequireConsent();
            var (winner, score) = ranked[0];
            var target = winner.Hostname;
            _message = "正在核验本轮最佳节点 " + target;
            Progress(target);
            if (target == current && _store.Read().Recovery != null)
            {
                // A city/country selector may restore a different server. Verify the exact winner below.
                var recovery = await RecoverAsync("原节点综合得分最高", continueRound: true).ConfigureAwait(false);
                if (!recovery.Verified) return recovery.Message;
                RequireConsent();
            }
            var keep = target == current && (_store.Read().Recovery is null || _status.Hostname == current);
            if (!keep)
            {
                var attempt = await TryCandidateAsync(winner, context, ct).ConfigureAwait(false);
                if (attempt.Stop != null) return attempt.Stop;
                if (!attempt.Connected)
                {
                    ranked.RemoveAt(0);
                    Progress("");
                    continue;
                }
            }

            var verified = await _vpn.StatusAsync(ct).ConfigureAwait(false);
            if (!verified.Connected || verified.Hostname != target ||
                MullvadCli.ProtectionProblem(original.Original, verified, original.AntiCensorshipMode, original.WireguardPort) != null ||
                !await _vpn.VerifyExitAsync(target, ct).ConfigureAwait(false) ||
                !await _vpn.OwnsSelectorAsync(original, keep ? original.Location : target, ct).ConfigureAwait(false))
                return (await RecoverAsync("最终节点或出口未通过核验").ConfigureAwait(false)).Message;
            await ConfirmCurrentTunnelAsync(verified, ct).ConfigureAwait(false);
            lock (_gate)
            {
                RequireConsent();
                _status = verified;
                _store.Update(s => s with { Recovery = null, LastSwitch = keep ? s.LastSwitch : DateTimeOffset.Now });
            }
            if (!keep) Log("切换", $"{current} → {target}，{scope}测速综合得分 {score:F2}。");
            stage = "done";
            Progress("");
            return $"{scope}测速结束，快测 {quick.Count}/{roster.Length}、深测 {ranked.Count}/{total} 个有效。已核验最佳节点 {target}，综合得分 {score:F2}。";
        }
        var reason = total == 0 ? $"{scope}快测未获得有效结果，未进入深测" : "全量测速未获得可用且通过核验的深测结果";
        var restored = await RecoverAsync(reason).ConfigureAwait(false);
        if (restored.Verified && !ct.IsCancellationRequested) stage = "done";
        Progress("");
        return restored.Message;
    }
}
