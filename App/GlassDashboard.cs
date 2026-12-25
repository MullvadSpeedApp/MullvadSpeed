using System.Drawing;
using System.Text.Json;
using System.Windows.Forms;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

public sealed partial class TrayApp
{
    private static readonly JsonSerializerOptions WebJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private readonly Control _native;
    private OfflineSurface? _web;
    private string? _webCity;
    private bool _webReady, _webUnavailable, _webCommand;
    private long _webDeadline;

    // The form owns the physical window. WebView2 already maps CSS pixels to
    // the monitor DPI, so don't apply another zoom factor to the document.
    private void FitWindow(bool initial)
    {
        if (closing || !window.TopLevel || window.IsDisposed) return;
        var area = Screen.FromControl(window).WorkingArea;
        int Scale(int n) => (int)Math.Round(n * window.DeviceDpi / 96d);
        window.MinimumSize = new Size(Math.Min(area.Width, Scale(_webUnavailable ? 840 : 510)),
            Math.Min(area.Height, Scale(_webUnavailable ? 610 : 430)));
        if (window.WindowState != FormWindowState.Normal) return;
        int width = Math.Min(area.Width, initial ? Scale(1120) : window.Width);
        int height = Math.Min(area.Height, initial ? Scale(760) : window.Height);
        int x = initial ? area.Left + (area.Width - width) / 2 : Math.Clamp(window.Left, area.Left, area.Right - width);
        int y = initial ? area.Top + (area.Height - height) / 2 : Math.Clamp(window.Top, area.Top, area.Bottom - height);
        window.SetBounds(x, y, width, height);
    }

    private async void OpenGlass()
    {
        if (_web != null || _webUnavailable || closing || !window.Visible) return;
        OfflineSurface? surface = null;
        try
        {
            surface = new OfflineSurface(
                json => { if (surface != null && surface == _web) ReceiveGlass(surface, json); },
                () => { if (surface == _web) FallbackGlass(); });
            _web = surface;
            _webDeadline = Environment.TickCount64 + 20000;
            _native.Visible = false;
            window.Controls.Add(surface);
            surface.BringToFront();
            await surface.StartAsync();
        }
        catch (Exception) { if (surface == _web) FallbackGlass(); }
    }

    private void CloseGlass()
    {
        var surface = _web;
        _web = null;
        _webReady = false;
        if (_webCity != null) SelectWebCity(null);
        surface?.Dispose();
    }

    private void FallbackGlass()
    {
        _webUnavailable = true;
        CloseGlass();
        if (closing || window.IsDisposed) return;
        FitWindow(false);
        _native.Visible = true;
        nav.SelectPage(0);
        Render();
    }

    private static string CityKey(RelayCity city) => city.CountryCode + "-" + city.CityCode;

    private RelayCity? SelectedWebCity(Dashboard view) =>
        _webCity == null ? null : view.Cities.FirstOrDefault(c => CityKey(c) == _webCity);

    private void SelectWebCity(string? key)
    {
        _webCity = key;
        engine.SetCityBrowserOpen(key != null);
    }

    private void PublishGlass(Dashboard v)
    {
        if (_web == null) return;
        if (!_webReady)
        {
            if (Environment.TickCount64 >= _webDeadline) FallbackGlass();
            return;
        }
        try
        {
            var selected = SelectedWebCity(v);
            if (selected == null && _webCity != null) SelectWebCity(null);
            var snapshot = new
            {
                type = "snapshot",
#if EXTENDED
                extended = true,
#else
                extended = false,
#endif
                v.Settings, v.State, v.Node, v.Version, v.DownMbps, v.UpMbps, v.LastRun, v.NextRun,
                v.TotalBytes, v.WindowBytes, busy = v.Busy || runningRequest, checking = verifyingRecovery,
                v.Compatible, v.Message, v.Rankings, v.History, v.Logs, v.RecoveryPending, v.AutomationStatus, v.CityProbe,
                cities = v.Cities.Select(c => new
                {
                    key = CityKey(c), name = Places.Name(c), country = Places.Country(c),
                    code = c.CityCode.ToUpperInvariant(), lat = c.Latitude, lon = c.Longitude, c.Count
                }),
                active = Places.Active(v) is { } active ? CityKey(active) : null,
                city = _webCity,
                relays = (selected?.Relays ?? Array.Empty<Relay>()).Select(r => new
                {
                    host = r.Hostname, r.Provider, r.Owned, history = engine.GetRelayHistory(r.Hostname)
                }),
                round = selected == null ? null : engine.GetCityProbe(selected)
            };
            _web.Send(JsonSerializer.Serialize(snapshot, WebJson));
        }
        catch (Exception) { FallbackGlass(); }
    }

    private void Toast(string message) =>
        _web?.Send(JsonSerializer.Serialize(new { type = "toast", message }, WebJson));

    // Only short identifiers and numeric settings cross into native commands.
    // The renderer never supplies approval, a request token or risk acceptance.
    private static string? ReadText(JsonElement obj, string key) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(key, out var value) &&
        value.ValueKind == JsonValueKind.String && value.GetString() is { Length: <= 64 } text ? text : null;

    private async void ReceiveGlass(OfflineSurface source, string json)
    {
        if (closing || exiting || !window.Visible) return;
        bool dispatching = false;
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 4 });
            var body = doc.RootElement;
            string? command = ReadText(body, "type");
            if (command == "failed") { FallbackGlass(); return; }
            if (command == "ready") { _webReady = true; Render(); return; }
            if (!_webReady || command == null) return;
            var view = engine.View;
            if (command == "cancel")
            {
                if (view.Busy && !verifyingRecovery) engine.Cancel();
                return;
            }
            // Leaving a list and withdrawing automatic consent remain available during work.
            if (command == "city" && ReadText(body, "key") == "")
            {
                SelectWebCity(null);
                Render();
                return;
            }
            if (command == "mode" && body.TryGetProperty("mode", out var requested) &&
                requested.ValueKind == JsonValueKind.Number && requested.TryGetInt32(out int lowerMode) &&
                (lowerMode == (int)RunMode.Monitor ||
                 (lowerMode == (int)RunMode.Manual && view.Settings.Mode == RunMode.Automatic)))
            {
                CommitMode((RunMode)lowerMode);
                Render();
                return;
            }
            if (_webCommand || runningRequest || view.Busy)
            {
                Toast("任务正在进行，请稍后再试。");
                return;
            }
            _webCommand = dispatching = true;
            var city = SelectedWebCity(view);
            string? host = ReadText(body, "host");
            var relay = city?.Relays.FirstOrDefault(r => r.Hostname == host);
            switch (command)
            {
                case "city" when ReadText(body, "key") is { } key:
                    if (key.Length == 0) SelectWebCity(null);
                    else if (view.Cities.Any(c => CityKey(c) == key)) SelectWebCity(key);
                    else Toast("城市列表已更新，请重新选择。");
                    break;
                case "switch" when city != null && relay != null && view.Compatible && !view.RecoveryPending:
                    await SwitchWebRelayAsync(source, city, relay);
                    break;
                case "probe" when city != null && view.Compatible && !view.RecoveryPending:
                    await ProbeWebCityAsync(source, city);
                    break;
                case "global" when _webCity == null: await RunAsync(false); break;
                case "restore" when _webCity == null: await RunAsync(true); break;
                case "verify": await VerifyRecoveryAsync(); break;
                case "mode" when body.TryGetProperty("mode", out var modeValue) &&
                    modeValue.ValueKind == JsonValueKind.Number && modeValue.TryGetInt32(out int value) &&
                    Enum.IsDefined((RunMode)value):
                    CommitMode((RunMode)value);
                    break;
#if EXTENDED
                case "pin" when host == "" || relay != null:
                    string error = engine.SetPinnedRelay(host == "" ? null : relay);
                    Toast(error.Length == 0 ? engine.View.Message : error);
                    break;
#endif
                case "save" when body.TryGetProperty("settings", out var settings):
                    SaveWebPreferences(settings);
                    break;
            }
        }
        catch (JsonException) { Toast("参数无效，请检查设置。"); }
        catch (Exception) { if (source == _web) FallbackGlass(); }
        finally
        {
            if (dispatching)
            {
                _webCommand = false;
                if (!closing && source == _web) Render();
            }
        }
    }

    private void SaveWebPreferences(JsonElement settings)
    {
        int Number(string name, NumericUpDown limits)
        {
            if (settings.ValueKind != JsonValueKind.Object || !settings.TryGetProperty(name, out var n) ||
                n.ValueKind != JsonValueKind.Number || !n.TryGetInt32(out int i) ||
                i < limits.Minimum || i > limits.Maximum) throw new JsonException();
            return i;
        }

        var previous = engine.View.Settings;
        var next = previous with
        {
            IntervalHours = Number("intervalHours", interval),
            ImprovementPercent = Number("improvementPercent", improvement),
            CooldownMinutes = Number("cooldownMinutes", cooldown),
            BudgetMiB = Number("budgetMiB", budget),
            MaxCandidates = Number("maxCandidates", candidates),
            DownloadWeight = Number("downloadWeight", downloadWeight),
            StabilityWeight = Number("stabilityWeight", stabilityWeight),
            UploadWeight = Number("uploadWeight", uploadWeight),
#if EXTENDED
            PingWeight = Number("pingWeight", pingWeight),
#endif
        };
        ApplyPreferences(next);
        Toast(settingsMessage.Text);
    }

    private bool StillBrowsing(OfflineSurface source, RelayCity city) =>
        !closing && !exiting && source == _web && window.Visible && _webCity == CityKey(city);

    private bool ConfirmWebAction(string title, string question) =>
        MessageBox.Show(window, question, title, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.Yes;

    private async Task SwitchWebRelayAsync(OfflineSurface source, RelayCity city, Relay relay)
    {
        if (relay.Hostname == engine.View.Node) { Toast("已连接到此节点。"); return; }
#if EXTENDED
        if (engine.View.Settings.PinnedHostname is { Length: > 0 } pin && pin != relay.Hostname)
        { Toast("请先解除当前固定节点。"); return; }
#endif
        if (engine.View.Settings.Mode == RunMode.Monitor && !AuthorizeCityMode()) return;
        if (!StillBrowsing(source, city)) return;
        var request = engine.PrepareManualSwitch(relay, out var reason);
        if (request == null) { Toast(reason); return; }
        try
        {
            var message = $"当前出口  {request.SourceNode}\n目标节点  {request.Target.Hostname} · {Places.Name(city)}\n\n" +
                request.ActivityWarning + "切换可能中断网络、SSH 和下载。失败时会尝试恢复原位置并核验保护和出口，期间可能再次断网。\n\n确认本次切换？";
            if (!ConfirmWebAction("确认手动切换节点", message) || !StillBrowsing(source, city)) return;
            await ExecuteRequestAsync(() => engine.SwitchConfirmedAsync(request, request.ActivityWarning.Length != 0), "手动切换");
        }
        finally { engine.CancelManualSwitch(request); }
    }

    private async Task ProbeWebCityAsync(OfflineSurface source, RelayCity city)
    {
#if EXTENDED
        if (engine.View.Settings.PinnedHostname.Length != 0) { Toast("请先解除当前固定节点。"); return; }
#endif
        if (!AuthorizeCityMode() || !StillBrowsing(source, city)) return;
        var request = engine.PrepareCityProbe(city, out var reason);
        if (request == null) { Toast(reason); return; }
        try
        {
            var message = $"当前出口  {request.SourceNode}\n{Places.Name(city)} · {request.Count} / {city.Relays.Count} 个节点 · 最多 {request.MaximumMiB} MiB\n\n" +
                request.ActivityWarning + (request.Count < city.Relays.Count ? "受预算或失败等待期限制，仅测部分节点。" : "") +
                "逐个切换可能多次中断 SSH 和下载，其他传输也会影响结果。结束后会尝试恢复原位置并核验保护，最终节点由您自选。\n\n确认本轮测速？";
            if (!ConfirmWebAction("确认城市测速", message) || !StillBrowsing(source, city)) return;
            await ExecuteRequestAsync(() => engine.RunCityProbeAsync(request, request.ActivityWarning.Length != 0), "城市测速");
        }
        finally { engine.CancelCityProbe(request); }
    }
}
