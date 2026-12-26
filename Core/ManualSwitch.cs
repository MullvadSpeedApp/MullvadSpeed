namespace MullvadSpeed.Core;

// An in-memory request belongs to one visible city or region selection and can be used once.
public sealed class ManualSwitchRequest
{
    internal ManualSwitchRequest(Relay? target, VpnStatus source, NetworkSample sample, string version, RunMode mode,
        RelayRegion? region = null)
    {
        if ((target == null) == (region == null)) throw new ArgumentException("请选择一个节点或一个地区。");
        ExactRelay = target;
        Region = region;
        Source = source;
        Network = sample.Context;
        Risk = sample.CurrentRisk;
        Version = version;
        Mode = mode;
    }
    public Relay Target => ExactRelay ?? throw new InvalidOperationException("已选择地区，具体节点由 Mullvad 分配。");
    internal Relay? ExactRelay { get; }
    internal RelayRegion? Region { get; }
    internal string Selector => Region?.Selector ?? Target.Hostname;
    public string SourceNode => Source.Hostname!;
    internal TransferRisk Risk { get; }
    public string ActivityWarning => Risk switch
    {
        TransferRisk.None => "",
        TransferRisk.Ssh => "检测到 SSH 会话，切换可能导致会话断开。",
        TransferRisk.Download => "检测到下载工具或较大流量，切换可能中断传输。",
        _ => "检测到 SSH 和下载或其他传输活动，切换可能同时中断这些连接。"
    };
    internal VpnStatus Source { get; }
    internal string Network { get; }
    internal string Version { get; }
    internal RunMode Mode { get; }
    internal long Created { get; } = Environment.TickCount64;
}

public sealed partial class Engine
{
    private volatile bool _cityBrowserOpen;
    private volatile ManualSwitchRequest? _pendingSwitch;

    public IReadOnlyList<RelayHistory> GetRelayHistory(string hostname)
    {
        var context = _net.Context;
        return _store.Read().Results.Where(r => r.Relay.Hostname == hostname)
            .OrderByDescending(r => r.Result.At)
            .Select(r => new RelayHistory(r.Result.At, r.Result.IsDeep, r.Result.MinimalSucceeded,
                r.Context == context, r.Result.Download.MeanMbps, r.Result.Download.P10Mbps,
                r.Result.Upload?.MeanMbps, r.Result.Ping)).ToArray();
    }

    public void SetCityBrowserOpen(bool open)
    {
        lock (_gate)
        {
            if (!open) { _pendingSwitch = null; _pendingProbe = null; }
            if (open)
            {
                _pendingGlobal = null;
                if (_pendingSwitch?.Region != null) _pendingSwitch = null;
            }
            if (_cityBrowserOpen == open) return;
            _cityBrowserOpen = open;
            PublishLocked();
        }
    }

    public void CancelManualSwitch(ManualSwitchRequest request)
    {
        lock (_gate)
        {
            if (ReferenceEquals(request, _pendingSwitch)) _pendingSwitch = null;
        }
    }

    // This is a local policy, never a request to change the official selector.
    public string SetPinnedRelay(Relay? relay)
    {
        lock (_gate)
        {
            var disk = _store.Read();
            if (_run != null || disk.Recovery != null || _stop.IsCancellationRequested)
                return "请先完成当前任务并核验恢复记录。";
            if (relay != null && !_capability.Cities.Any(c => c.Relays.Contains(relay)))
                return "节点不在当前清单内。";
            var host = relay?.Hostname ?? "";
            if (disk.Settings.PinnedHostname == host) return "";
            var settings = disk.Settings with { PinnedHostname = host };
            if (!ValidPreferences(settings)) return "节点名称无效。";
            var note = host.Length == 0 ? "已解除固定，恢复原优选策略。" :
                $"已固定 {host}。没有更改连接，切换时仍需确认。";
            try
            {
                _store.Update(s => s with { Settings = settings,
                    Logs = s.Logs.Append(new LogEntry(DateTimeOffset.Now, "固定", note)).TakeLast(300).ToArray() });
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return "无法保存固定节点。"; }
            _pendingSwitch = null;
            _pendingProbe = null;
            _pendingGlobal = null;
            _message = note;
            PublishLocked();
            return "";
        }
    }

    public string ManualSwitchBlock(Relay relay)
    {
        lock (_gate) return CheckSwitch(relay);
    }

    private string CheckSwitch(Relay? target, RelayRegion? region = null)
    {
        var disk = _store.Read();
        if (_stop.IsCancellationRequested || !Session.CanPoll(_observedRevision)) return "请等待 Windows 会话稳定。";
        if (region == null && !_cityBrowserOpen) return "请从城市列表重新选择节点。";
        if (region != null && (_cityBrowserOpen || _pendingGlobal != null || _pendingProbe != null))
            return "请返回概览并完成其他操作后再选择地区。";
        if (_run is not null) return "请等待当前任务完成。";
        if (disk.Recovery is not null) return "请先在全球概览核验上次恢复记录。";
        if (_monitorNotice is not null || !_status.Connected || string.IsNullOrEmpty(_status.Hostname)) return "等待 Mullvad 连接稳定。";
        if (_status.Hostname == target?.Hostname) return "已连接到此节点。";
        if (disk.Settings.PinnedHostname.Length != 0 && disk.Settings.PinnedHostname != target?.Hostname)
            return $"已固定 {disk.Settings.PinnedHostname}，请先解除固定。";
        if (!Approved(disk)) return "请先启用手动优选并确认授权。";
        if (region != null && (!region.Valid || !_capability.Cities.Any(c => c.CountryCode == region.CountryCode &&
            (region.CityCode == "" || c.CityCode == region.CityCode) && c.Relays.Any(region.Includes))))
            return "目标国家或地区已不可用。";
        if (region == null && (target == null || !_capability.Cities.Any(c => c.CountryCode == target.CountryCode &&
            c.CityCode == target.CityCode && c.Relays.Contains(target))))
            return "节点列表已更新，请重新选择。";
        if (!_net.CanConfirm) return _net.ActivityReason ?? "网络不可用或存在无法确认的受保护活动。";
        return "";
    }

    public ManualSwitchRequest? PrepareManualSwitch(Relay target, out string reason)
    {
        lock (_gate)
        {
            _pendingSwitch = null;
            _pendingProbe = null;
            reason = CheckSwitch(target);
            if (reason.Length > 0) return null;
            return _pendingSwitch = new(target, _status, _net, _capability.Version, _store.Read().Settings.Mode);
        }
    }

    public ManualSwitchRequest? PrepareRegionSwitch(string countryCode, string cityCode, out string reason)
    {
        lock (_gate)
        {
            var region = new RelayRegion(countryCode, cityCode);
            reason = CheckSwitch(null, region);
            if (reason.Length != 0) return null;
            return _pendingSwitch = new(null, _status, _net, _capability.Version, _store.Read().Settings.Mode, region);
        }
    }

    private bool MatchesRequest(ManualSwitchRequest request, DiskState disk) =>
        (disk.Settings.PinnedHostname.Length == 0 || disk.Settings.PinnedHostname == request.ExactRelay?.Hostname) &&
        request.Mode == disk.Settings.Mode && Approved(disk) &&
        request.Version == _capability.Version && request.Network == _net.Context &&
        _status.Connected && MullvadCli.SameTunnel(request.Source, _status) &&
        _monitorNotice is null && _net.CoveredBy(request.Risk);

    public async Task<string> SwitchConfirmedAsync(ManualSwitchRequest request, bool acceptRisk = false)
    {
        CancellationTokenSource run;
        lock (_gate)
        {
            if (request is null || !ReferenceEquals(request, _pendingSwitch)) return "确认已失效，请重新选择节点。";
            _pendingSwitch = null;
            if (request.Risk != TransferRisk.None && !acceptRisk)
                return "请先确认本次切换的传输中断风险。";
            var blocked = CheckSwitch(request.ExactRelay, request.Region);
            if (blocked.Length > 0) return blocked;
            if (!_net.CoveredBy(request.Risk)) return "检测到新的传输活动，请重新确认切换风险。";
            if (Environment.TickCount64 - request.Created > 90000 || !MatchesRequest(request, _store.Read()))
                return "确认已过期或当前连接已变化，请重新确认。";
            _run = run = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token);
            _sweepProgress = null;
            _manualRisk = request.Risk;
            run.CancelAfter(TimeSpan.FromSeconds(100));
            _message = $"正在核验当前出口和目标 {request.Selector}…";
            PublishLocked();
        }

        var ct = run.Token;
        var region = request.Region;
        var selector = request.Selector;
        Recovery? journal = null;
        string Finish(string message) => _message = message;
        try
        {
            var capability = await _vpn.DetectAsync(ct).ConfigureAwait(false);
            if (!capability.CanSwitch || capability.Version != request.Version)
                return Finish("Mullvad 版本或保护配置发生变化，请重新检查。");
            var original = await _vpn.CaptureAsync(ct).ConfigureAwait(false);
            if (!original.Original.Connected || !MullvadCli.SameTunnel(request.Source, original.Original))
                return Finish("当前连接已变化，请重新确认节点。");
            var live = await _vpn.RelaysAsync(ct).ConfigureAwait(false);
            if (region != null ? !live.Any(region.Includes) : !live.Contains(request.Target))
                return Finish("所选节点已下线或不再符合当前设置。");
            if (!await _vpn.VerifyExitAsync(request.SourceNode, ct).ConfigureAwait(false))
                return Finish("当前出口未通过核验，已停止切换。");

            // Journal the exact target before the only candidate mutation. The adapter
            // rechecks signature, selector, policy, relay and activity at the setter.
            lock (_gate)
            {
                ct.ThrowIfCancellationRequested();
                var disk = _store.Read();
                if (disk.Recovery is not null || !MatchesRequest(request, disk))
                    return Finish("网络活动、授权或连接已变化，请重新确认。");
                var entry = new Recovery(original, original.Location, selector, request.Version);
                _store.Update(s => s with { Recovery = entry });
                journal = entry;
                _message = $"正在切换并核验 {selector}…";
                PublishLocked();
            }
            await _permit.ExecuteAsync(() => region == null
                ? _vpn.SwitchAsync(request.Target, original, ct)
                : _vpn.SwitchRegionAsync(region.CountryCode, region.CityCode, original, ct), request.Risk).ConfigureAwait(false);
            var status = await _vpn.StatusAsync(ct).ConfigureAwait(false);
            ct.ThrowIfCancellationRequested();
            if (!status.Connected || string.IsNullOrEmpty(status.Hostname) ||
                (region == null ? status.Hostname != selector : !live.Any(r => r.Hostname == status.Hostname && region.Includes(r))) ||
                MullvadCli.ProtectionProblem(original.Original, status, original.AntiCensorshipMode, original.WireguardPort) != null)
                throw new CandidateConnectionException("实际出口或隧道保护与确认目标不一致。");
            if (region != null)
            {
                if (!await _vpn.VerifyExitAsync(status.Hostname, ct).ConfigureAwait(false) ||
                    !await _vpn.OwnsSelectorAsync(original, selector, ct).ConfigureAwait(false))
                    throw new CandidateConnectionException("无法确认所选地区或实际出口。");
                await ConfirmCurrentTunnelAsync(status, ct).ConfigureAwait(false);
            }
            lock (_gate)
            {
                ct.ThrowIfCancellationRequested();
                if (region != null && (!Approved(_store.Read()) || !Session.CanPoll(_observedRevision) ||
                    _capability.Version != request.Version || request.Network != _net.Context || !_net.CoveredBy(request.Risk)))
                    throw new OperationCanceledException();
                string result = $"手动切换 {request.SourceNode} → {status.Hostname}，已核验出口和隧道保护。";
                var now = DateTimeOffset.Now;
                _store.Update(s => s.Recovery != journal ? throw new InvalidOperationException() : s with
                {
                    Recovery = null, LastSwitch = now,
                    Logs = s.Logs.Append(new LogEntry(now, "切换", result)).TakeLast(300).ToArray()
                });
                _status = status;
                _bootEvaluationPending = false;
                return Finish(result);
            }
        }
        catch (Exception ex)
        {
            var reason = ex switch
            {
                OperationCanceledException => "手动切换已取消或超时",
                ActivityDeferredException or CandidateConnectionException or MullvadCommandException => ex.Message.TrimEnd('。'),
                _ => "手动切换失败（" + ex.GetType().Name + "）"
            };
            Log("异常", $"{selector} · {reason}。");
            if (journal is null) return Finish(reason + "。");
            if (ex is ActivityDeferredException)
            {
                // The final activity guard rejected the command before the CLI setter ran.
                _store.Update(s => s.Recovery == journal ? s with { Recovery = null } : s);
                return Finish("新增网络活动，尚未切换。请重新确认。");
            }
            return Finish((await RecoverAsync(reason).ConfigureAwait(false)).Message);
        }
        finally
        {
            lock (_gate)
            {
                _run = null;
                _manualRisk = null;
                run.Dispose();
                PublishLocked();
            }
        }
    }
}
