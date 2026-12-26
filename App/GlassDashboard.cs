using System.Drawing;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Win32;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

public sealed partial class TrayApp
{
    private static readonly JsonSerializerOptions WebJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private static readonly string? HelperVersion = typeof(TrayApp).Assembly.GetName().Version?.ToString(3);
    private readonly Control _native;
    private OfflineSurface? _web;
    private string? _webCity;
    private bool _webReady, _webUnavailable, _webCommand;
    private long _webDeadline;
    private readonly string? _appearanceFile;
    private AppearanceChoice _appearance;
    private int _appearanceFailures;
    private bool? _appsDark;
    private Color WindowBackground => _appsDark == true
        ? Color.FromArgb(0x11, 0x13, 0x15) : Color.FromArgb(0xf3, 0xf4, 0xf4);

    // Handle shell notifications on the existing UI thread. Hidden windows
    // recheck before ShowWindow, without a global event subscription.
    private sealed class DashboardWindow : Form
    {
        internal event Action? SettingsChanged;
        protected override void WndProc(ref Message m)
        {
            const int WM_SETTINGCHANGE = 0x001a;
            base.WndProc(ref m);
            if (m.Msg == WM_SETTINGCHANGE && Visible && !Disposing)
                SettingsChanged?.Invoke();
        }
    }

    private static bool? ReadAppTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", writable: false);
            return key?.GetValue("AppsUseLightTheme") switch { 0 => true, 1 => false, _ => null };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            // No host preference. The page can still use prefers-color-scheme.
            return null;
        }
    }

    // Appearance belongs to this dashboard only. Never submit a mode, permission
    // or partially edited measurement form when changing the palette.
    private sealed record AppearanceChoice(string Mode = "system", string Automatic = "system",
        string LightAt = "07:00", string DarkAt = "19:00");

    private static int Minute(string? clock)
    {
        if (clock is not { Length: 5 } || clock[2] != ':' ||
            !TimeOnly.TryParseExact(clock, "HH:mm", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var t)) return -1;
        return t.Hour * 60 + t.Minute;
    }

    private static bool ValidTimes(string? light, string? dark) =>
        Minute(light) >= 0 && Minute(dark) >= 0 && light != dark;

    private static AppearanceChoice ReadAppearance(string? path)
    {
        try
        {
            if (path != null && File.Exists(path) && new FileInfo(path).Length <= 96)
            {
                // Older versions stored only the first word. Fixed themes retain
                // the automatic source and both changeover times for the next use.
                var parts = File.ReadAllText(path).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 1 && parts[0] is "system" or "light" or "dark") return new(parts[0]);
                if (parts.Length == 4 && parts[0] is "system" or "light" or "dark" or "schedule" &&
                    parts[1] is "system" or "schedule" && ValidTimes(parts[2], parts[3]))
                    return new(parts[0], parts[0] is "system" or "schedule" ? parts[0] : parts[1], parts[2], parts[3]);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException) { }
        return new();
    }

    // Both transitions are inclusive at the start of their own interval.
    private static bool IsScheduledDark(int now, int lightAt, int darkAt) =>
        lightAt < darkAt ? now < lightAt || now >= darkAt : now >= darkAt && now < lightAt;

    private bool? ResolveTheme()
    {
        var now = DateTime.Now;
        return _appearance.Mode switch
        {
            "light" => false, "dark" => true,
            "schedule" => IsScheduledDark(now.Hour * 60 + now.Minute, Minute(_appearance.LightAt), Minute(_appearance.DarkAt)),
            _ => ReadAppTheme()
        };
    }

    private void SelectAppearance(JsonElement body)
    {
        var value = ReadText(body, "value");
        if (value is not ("system" or "schedule" or "light" or "dark")) return;
        var next = _appearance with
        {
            Mode = value, Automatic = value is "system" or "schedule" ? value : _appearance.Automatic
        };
        if (body.TryGetProperty("lightAt", out _) || body.TryGetProperty("darkAt", out _))
        {
            var light = ReadText(body, "lightAt");
            var dark = ReadText(body, "darkAt");
            if (value != "schedule" || !ValidTimes(light, dark))
            {
                Toast("请为浅色和深色设置两个不同的有效时间。");
                return;
            }
            next = next with { LightAt = light!, DarkAt = dark! };
        }
        if (next == _appearance) return;
        try
        {
            if (_appearanceFile == null) throw new IOException();
            var temp = _appearanceFile + ".new";
            File.WriteAllText(temp, $"{next.Mode} {next.Automatic} {next.LightAt} {next.DarkAt}");
            File.Move(temp, _appearanceFile, overwrite: true);
            _appearance = next;
            RefreshAppTheme();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            _appearanceFailures++;
            Toast("无法保存外观，已保留原来的主题。");
        }
        PublishGlass(engine.View);
    }

    private bool RefreshAppTheme()
    {
        if (closing || window.IsDisposed) return false;
        var dark = ResolveTheme();
        if (_appsDark == dark) return false;
        _appsDark = dark;
        window.BackColor = WindowBackground;
        if (_web != null) _web.BackColor = WindowBackground;
        ApplyCaptionTheme();
        return true;
    }

    private void ApplyCaptionTheme()
    {
        if (!window.IsHandleCreated || !window.TopLevel || !OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041)) return;
        const int immersiveDarkMode = 20, captionColor = 35;
        int dark = _appsDark == true ? 1 : 0;
        _ = DwmSetWindowAttribute(window.Handle, immersiveDarkMode, ref dark, sizeof(int));
        if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
        {
            int color = SystemInformation.HighContrast || _appsDark == null ? -1 : ColorTranslator.ToWin32(WindowBackground);
            _ = DwmSetWindowAttribute(window.Handle, captionColor, ref color, sizeof(int));
        }
    }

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
                () => { if (surface == _web) FallbackGlass(); }) { BackColor = WindowBackground };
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
                dark = _appsDark, appearance = _appearance.Mode, automaticAppearance = _appearance.Automatic,
                _appearance.LightAt, _appearance.DarkAt, appearanceFailures = _appearanceFailures,
#if EXTENDED
                extended = true,
#else
                extended = false,
#endif
                helperVersion = HelperVersion, parameterFailure,
                parameterDraft = parameterDraft is { } draft ? new
                {
                    draft.IntervalHours, draft.ImprovementPercent, draft.CooldownMinutes, draft.BudgetMiB,
                    draft.MaxCandidates, draft.DownloadWeight, draft.StabilityWeight, draft.UploadWeight,
#if EXTENDED
                    draft.PingWeight,
#endif
                } : null,
                v.Settings, v.State, v.Node, v.Version, v.DownMbps, v.UpMbps, v.LastRun, v.NextRun,
                v.TotalBytes, v.WindowBytes, busy = v.Busy || runningRequest, checking = verifyingRecovery,
                v.Compatible, v.Message, v.Rankings, v.History, v.Logs, v.RecoveryPending, v.AutomationStatus, v.CityProbe, v.FullSweep,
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
            // Parameter edits cannot request a mode change. An in-progress task
            // may delay the write, but must not discard the newest draft.
            if (command == "parameters")
            {
                StageParameters(null);
                if (body.TryGetProperty("settings", out var numbers) && numbers.ValueKind != JsonValueKind.Null)
                    StageParameters(ReadWebParameters(numbers));
                return;
            }
            if (command == "retryParameters")
            {
                if (parameterFailure.Length != 0 && parameterDraft != null) FlushParameters();
                return;
            }
            if (command == "appearance")
            {
                SelectAppearance(body);
                return;
            }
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
                case "region" when _webCity == null && ReadText(body, "country") is { } countryCode &&
                    ReadText(body, "city") is { } cityCode:
                    await SwitchWebRegionAsync(source, countryCode, cityCode);
                    break;
                case "global" when _webCity == null: await RunAsync(false); break;
                case "sweep" when _webCity == null: await RunSweepAsync(source); break;
                case "countrySweep" when _webCity == null:
                    // Reject a missing or stale country before dispatch. An empty code is never a regional request.
                    if (ReadText(body, "country") is not { } code || SweepCountry(view, code) == null)
                        Toast("请选择有效的测速国家或地区。");
                    else if (!view.Compatible || view.RecoveryPending || !view.Settings.Approval ||
                        view.Settings.Mode is not (RunMode.Manual or RunMode.Automatic))
                        Toast("当前不允许地区测速，请检查工作模式和连接状态。");
                    else await RunSweepAsync(source, code);
                    break;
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

    private Preferences ReadWebParameters(JsonElement settings)
    {
        int Number(string name, decimal min, decimal max)
        {
            if (settings.ValueKind != JsonValueKind.Object || !settings.TryGetProperty(name, out var n) ||
                n.ValueKind != JsonValueKind.Number || !n.TryGetInt32(out int i) ||
                i < min || i > max) throw new JsonException();
            return i;
        }

        var previous = engine.View.Settings;
        var next = previous with
        {
            IntervalHours = Number("intervalHours", interval.Minimum, interval.Maximum),
            ImprovementPercent = Number("improvementPercent", improvement.Minimum, improvement.Maximum),
            CooldownMinutes = Number("cooldownMinutes", cooldown.Minimum, cooldown.Maximum),
            BudgetMiB = Number("budgetMiB", budget.Minimum, budget.Maximum),
            MaxCandidates = Number("maxCandidates", candidates.Minimum, candidates.Maximum),
            DownloadWeight = Number("downloadWeight", downloadWeight.Minimum, downloadWeight.Maximum),
            StabilityWeight = Number("stabilityWeight", stabilityWeight.Minimum, stabilityWeight.Maximum),
            UploadWeight = Number("uploadWeight", uploadWeight.Minimum, uploadWeight.Maximum),
#if EXTENDED
            PingWeight = Number("pingWeight", pingWeight.Minimum, pingWeight.Maximum),
#endif
        };
        return next;
    }

    private bool StillBrowsing(OfflineSurface source, RelayCity city) =>
        !closing && !exiting && source == _web && window.Visible && _webCity == CityKey(city);

    private bool ConfirmWebAction(string title, string question) =>
        MessageBox.Show(window, question, title, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.Yes;

    private async Task SwitchWebRegionAsync(OfflineSurface source, string countryCode, string cityCode)
    {
        var initial = engine.View;
        bool Allowed(Dashboard v) => !closing && !exiting && !runningRequest && !v.Busy &&
            source == _web && _webReady && window.Visible && _webCity == null && !cityPanel.Visible &&
            v.Compatible && !v.RecoveryPending && v.Settings.Approval && v.Settings.Mode == initial.Settings.Mode &&
#if EXTENDED
            v.Settings.PinnedHostname.Length == 0 &&
#endif
            v.Settings.Mode is RunMode.Manual or RunMode.Automatic;
        if (!Allowed(initial))
        {
            Toast("当前不允许切换地区，请检查工作模式和连接状态。");
            return;
        }
        bool Matches(RelayCity c) => c.CountryCode == countryCode &&
            (cityCode.Length == 0 || c.CityCode == cityCode) && c.Count > 0;
        if (countryCode.Length == 0 || countryCode != countryCode.ToLowerInvariant() ||
            cityCode != cityCode.ToLowerInvariant() || initial.Cities.FirstOrDefault(Matches) is not { } target)
        {
            Toast("地区列表已更新，请重新选择。");
            return;
        }
        var request = engine.PrepareRegionSwitch(countryCode, cityCode, out var reason);
        if (request == null) { Toast(reason); return; }
        try
        {
            string place = Places.Country(target);
            if (cityCode.Length > 0) place += " · " + Places.Name(target);
            else place += countryCode switch
            {
                "hk" => " · 香港（HK）", "mo" => " · 澳门（MO）", "tw" => " · 台湾（TW）",
                "cn" => "（仅限 CN 节点）", _ => "（不限城市）"
            };
            string automatic = initial.Settings.Mode == RunMode.Automatic
                ? "\n本次选择不会限制后台自动优选，之后仍可能切换到其他地区。" : "";
            string question = $"当前节点    {request.SourceNode}\n目标地区    {place}\n\n" +
                "具体节点由 Mullvad 在所选地区内分配。" + automatic + "\n\n" +
                request.ActivityWarning + "切换可能中断网络、SSH 和下载。失败时会尝试恢复原位置并核验保护和出口。\n\n确认本次切换？";
            if (MessageBox.Show(window, question, "确认切换地区", MessageBoxButtons.OKCancel,
                MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
            var current = engine.View;
            if (!Allowed(current) || current.Node != request.SourceNode || !current.Cities.Any(Matches)) return;
            await ExecuteRequestAsync(() => engine.SwitchConfirmedAsync(request,
                request.ActivityWarning.Length != 0), "地区连接");
        }
        finally { engine.CancelManualSwitch(request); }
    }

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
