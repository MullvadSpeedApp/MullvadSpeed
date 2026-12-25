using System.Drawing.Drawing2D;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

internal sealed class OverviewPanel : Panel
{
    private readonly Atlas _atlas = new();
    internal event Action<RelayCity>? CityClicked;
    private readonly Button _run, _verify, _restore, _cancel;
    private readonly SurfaceButton _choose = new() { Text = "设置优选模式", Primary = true, Symbol = "\uE774" };
    private readonly Queue<(double Down, double Up)> _samples = new();
    private readonly ToolTip _details = new() { AutoPopDelay = 15000 };
    private Dashboard? _view;
    private string _message = "";
    private long _lastTick;
    private readonly Motion _numbers, _scan;
    private float _roll = 1, _phase;
    private double _oldDown, _oldUp;
    private bool _working;
    private Rectangle MeterBounds => new((int)LeftPad - 2, (int)((Height - Footer) * .386f) - 3,
        Math.Max(1, Split - (int)LeftPad), Math.Max(1, (int)((Height - Footer) * .30f) + 10));
    private int Footer => Math.Min((int)(136 * DeviceDpi / 96f), Height / 4);
    private int Split => (int)(Width * .408);
    private float Unit => Math.Min(Math.Min(Width / 950f, (Height - Footer) / 452f), DeviceDpi / 96f * 1.2f);
    private float LeftPad => Split * .098f;

    internal OverviewPanel(Button run, Button verify, Button restore, Button cancel, Action chooseMode)
    {
        DoubleBuffered = ResizeRedraw = true;
        BackColor = Theme.Base;
        _numbers = new(this); _scan = new(this);
        _run = run; _verify = verify; _restore = restore; _cancel = cancel;
        _atlas.CityClicked += city => CityClicked?.Invoke(city);
        _choose.Click += (_, _) =>
        {
            if (_view != null && Places.Active(_view) is { } city) CityClicked?.Invoke(city);
            else chooseMode();
        };
        Controls.AddRange(new Control[] { _atlas, _run, _verify, _restore, _cancel, _choose });
        AccessibleName = "当前连接、实时速率和测速计划";
    }

    internal void Display(Dashboard view, string message, bool checking, bool exiting)
    {
        var before = _view;
        _view = view;
        _message = message;
        _working = view.Busy && !checking && !exiting;
        UpdateScan();
        if (before?.Node != view.Node || view.State != "已连接")
        {
            _samples.Clear();
            _numbers.Stop();
            _roll = 1;
        }
        else if (before != null && (before.DownMbps != view.DownMbps || before.UpMbps != view.UpMbps))
        {
            _oldDown = before.DownMbps; _oldUp = before.UpMbps;
            _roll = 0;
            _numbers.Start(275, t => { _roll = t; Invalidate(MeterBounds); });
        }
        if (view.State == "已连接" && (Environment.TickCount64 - _lastTick >= 2500 || _samples.Count == 0) && !ReferenceEquals(before, view))
        {
            _lastTick = Environment.TickCount64;
            _samples.Enqueue((view.DownMbps, view.UpMbps));
            while (_samples.Count > 36) _samples.Dequeue();
        }
        _atlas.UpdateData(view);
        bool busy = view.Busy || checking || exiting;
        bool needMode = view.Settings.Mode == RunMode.Monitor || !view.Settings.Approval;
        _choose.Text = Places.Active(view) is { } city ? $"查看{Places.Name(city)}节点" : "设置优选模式";
        _choose.Visible = !view.RecoveryPending && !busy && needMode;
        _run.Visible = !view.RecoveryPending && !busy && !needMode;
        _cancel.Visible = busy && !checking && !exiting;
        _verify.Visible = view.RecoveryPending && !busy;
        _restore.Visible = view.RecoveryPending && !busy && !needMode && view.Compatible;
        _choose.Enabled = !exiting;
        if (before?.AutomationStatus != view.AutomationStatus || before?.Message != view.Message)
            _details.SetToolTip(this, view.AutomationStatus + Environment.NewLine + message);
        AccessibleDescription = $"{view.State}，{view.Node}。下载 {view.DownMbps:0.00}，上传 {view.UpMbps:0.00} 兆比特每秒。{view.AutomationStatus}";
        if (before?.RecoveryPending != view.RecoveryPending || before?.Settings != view.Settings || before?.Compatible != view.Compatible)
            PerformLayout();
        Invalidate();
    }

    private void UpdateScan()
    {
        if (!_working || !Visible)
        {
            _scan.Stop();
            _phase = 0;
        }
        else if (!_scan.Running)
            _scan.Loop(2160, t => { _phase = t; Invalidate(MeterBounds); });
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (_numbers == null) return;
        if (!Visible) { _numbers.Stop(); _roll = 1; }
        UpdateScan();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { _numbers.Dispose(); _scan.Dispose(); _details.Dispose(); }
        base.Dispose(disposing);
    }
    protected override void OnLayout(LayoutEventArgs e)
    {
        base.OnLayout(e);
        if (_run == null || Width < 140 || Height < 100) return;
        int height = Height - Footer;
        _atlas.SetBounds(Split, 0, Width - Split, height);
        int x = (int)LeftPad, width = Split - x - (int)(14 * Unit), y = (int)(height * .731f), h = (int)(45 * Unit);
        foreach (var button in new Button[] { _run, _verify, _cancel, _choose })
            button.SetBounds(x, y, width, h);
        if (_view is { RecoveryPending: true, Compatible: true, Settings.Approval: true } && _view.Settings.Mode != RunMode.Monitor)
        {
            int first = (int)(width * .54f), gap = (int)(7 * Unit);
            _verify.SetBounds(x, y, first, h);
            _restore.SetBounds(x + first + gap, y, width - first - gap, h);
        }
    }

    private static string Time(DateTimeOffset? value) => value?.ToLocalTime().ToString("MM-dd  HH:mm") ?? "未安排";
    private static string Volume(long bytes)
    {
        double mib = Math.Max(0, bytes) / 1048576d;
        return mib >= 1024 ? $"{mib / 1024:0.##} GiB" : $"{mib:0.#} MiB";
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (_view is not { } v || Width < 300 || Height < 260) return;
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float s = Unit, h = Height - Footer, x = LeftPad, width = Split - x - 14 * s;
        bool connected = v.State == "已连接";
        Color status = connected ? Theme.Mint : Theme.Amber;
        var city = Places.Active(v);
        var label = city == null ? (connected ? "当前出口" : v.State) : Places.Name(city);
        var country = city == null ? "" : Places.Country(city);
        float badgeY = h * .105f;
        Theme.Glyph(g, connected ? "\uE73E" : "\uE7BA", 18 * s, status, x - s, badgeY - 12 * s, 21 * s, 24 * s);
        Theme.Text(g, connected ? "VPN 已连接" : "VPN  ·  " + v.State, 13 * s, status,
            x + 26 * s, badgeY - 13 * s, width - 26 * s, 26 * s, true);

        float titleSize = Math.Min(44 * s, 44 * s * width / Math.Max(width, Theme.Measure(g, label, 44 * s, true) + 4 * s));
        float titleW = Theme.Measure(g, label, titleSize, true) + 4 * s;
        Theme.Text(g, label, titleSize, Theme.White, x - 2 * s, h * .145f, width, h * .138f, true);
        if (width - titleW > 68 * s)
            Theme.Text(g, country, 16 * s, Theme.Muted, x + titleW + 10 * s, h * .191f, width - titleW - 10 * s, h * .085f);
        Theme.Glyph(g, "\uE968", 15 * s, Theme.Muted, x, h * .292f, 18 * s, h * .055f);
        Theme.Text(g, v.Node, 15 * s, Theme.Muted, x + 24 * s, h * .292f, width - 25 * s, h * .055f, face: Theme.Mono);
        var meter = new RectangleF(x + s, h * .386f, width - 2 * s, h * .297f);
        Theme.Box(g, meter, 16 * s, Theme.Panel, _working ? Color.FromArgb(106, Theme.Mint) : Theme.Border);
        if (_working) Theme.Beam(g, meter, 16 * s, Theme.Mint, _phase);
        float padding = 15 * s, column = width / 2 - padding * 2, middle = x + width / 2;
        using var divider = new Pen(Theme.Border);
        g.DrawLine(divider, middle, meter.Top + 18 * s, middle, meter.Bottom - 18 * s);
        DrawRate(g, x + padding, meter.Top + 13 * s, column, meter.Height - 28 * s, true, v.DownMbps, Theme.Mint, s);
        DrawRate(g, middle + padding, meter.Top + 13 * s, column, meter.Height - 28 * s, false, v.UpMbps, Theme.Sky, s);
        var prompt = v.Busy ? _message : v.AutomationStatus;
        if (v.Busy && !_cancel.Visible)
            Theme.Text(g, "正在核验或恢复连接…", 14 * s, Theme.Amber, x, h * .731f, width, 45 * s, true);
        Theme.Text(g, prompt, 12 * s, _working ? Theme.Mint : Theme.Muted, x, h * .839f, width, h * .13f, wrap: true);
        DrawFooter(g, v, h, Math.Min(s, Footer / 124f));
    }

    private static string Rate(double speed) =>
        speed.ToString(speed >= 1000 ? "0" : speed >= 100 ? "0.0" : "0.00", System.Globalization.CultureInfo.InvariantCulture);

    private void DrawRate(Graphics g, float x, float y, float w, float h, bool down, double speed, Color color, float s)
    {
        Theme.Glyph(g, down ? "\uE896" : "\uE898", 14 * s, color, x, y, 16 * s, 19 * s);
        Theme.Text(g, down ? "实时下载" : "实时上传", 12 * s, Theme.Muted, x + 20 * s, y, w - 20 * s, 19 * s);
        string value = Rate(speed);
        double prior = down ? _oldDown : _oldUp;
        string previous = Rate(prior);
        float size = Math.Min(30 * s, (w - 37 * s) * 30 * s / Math.Max(1, Theme.Measure(g, value, 30 * s, true, Theme.Latin)));
        float valueWidth = Theme.Measure(g, value, size, true, Theme.Latin);
        float top = y + h * .18f, line = h * .423f;
        // Roll between two received strings. No extrapolated intermediate measurement.
        if (_roll < 1 && previous != value)
        {
            var saved = g.Save();
            g.SetClip(new RectangleF(x - s, top, valueWidth + s, line), CombineMode.Intersect);
            float step = speed > prior ? -line : line;
            Theme.Text(g, previous, size, Theme.Muted, x, top + step * _roll, w, line, true, face: Theme.Latin);
            Theme.Text(g, value, size, Theme.White, x, top + step * (_roll - 1), w, line, true, face: Theme.Latin);
            g.Restore(saved);
        }
        else Theme.Text(g, value, size, Theme.White, x, top, w, line, true, face: Theme.Latin);
        Theme.Text(g, "Mb/s", 11.5f * s, Theme.Muted, x + valueWidth + 5 * s, y + h * .303f, 33 * s, h * .27f, face: Theme.Latin);
        double max = Math.Max(.1, _samples.Select(t => down ? t.Down : t.Up).DefaultIfEmpty(0).Max());
        float bottom = y + h, chart = .312f * h;
        var points = _samples.Select((t, i) => new PointF(x + w - w * (_samples.Count - i - 1) / 35f,
            bottom - (float)(Math.Clamp((down ? t.Down : t.Up) / max, 0, 1) * chart))).ToArray();
        using var axis = new Pen(Color.FromArgb(55, color), Math.Max(1,s)) { DashPattern = new[] { 2f, 3f } };
        g.DrawLine(axis, x, bottom, x + w, bottom);
        if (points.Length == 0) return;
        if (points.Length > 1)
        {
            using var stroke = new Pen(color, 1.6f * s) { LineJoin = LineJoin.Round };
            using var shade = new LinearGradientBrush(new RectangleF(x, bottom - chart - 1, w, chart + 2),
                Color.FromArgb(80, color), Color.FromArgb(3, color), 90);
            using var fill = new GraphicsPath();
            fill.AddLines(points);
            fill.AddLine(points[^1].X, bottom, points[0].X, bottom);
            fill.CloseFigure();
            g.FillPath(shade, fill);
            g.DrawLines(stroke, points);
        }
        var last = points[^1];
        using var dot = new SolidBrush(Color.FromArgb(40, color));
        g.FillEllipse(dot, last.X - 5 * s, last.Y - 5 * s, 10 * s, 10 * s);
        dot.Color = color;
        g.FillEllipse(dot, last.X - 2.3f * s, last.Y - 2.3f * s, 4.6f * s, 4.6f * s);
    }
    private void DrawFooter(Graphics g, Dashboard v, float top, float s)
    {
        using var panelBrush = new SolidBrush(Color.FromArgb(13, 18, 31));
        using var border = new Pen(Theme.Border);
        g.FillRectangle(panelBrush, 0, top, Width, Footer);
        g.DrawLine(border, 0, top, Width, top);
        float x = LeftPad, w = Width - 2 * x, y = top + Footer * .12f;
        void Fact(float left, string icon, string name, string value)
        {
            Theme.Glyph(g, icon, 14 * s, Theme.Muted, left, y, 16 * s, 21 * s);
            Theme.Text(g, name, 12.5f * s, Theme.Muted, left + 22 * s, y, w * .23f, 21 * s);
            Theme.Text(g, value, 17 * s, Theme.White, left, y + 24 * s, w * .246f, 28 * s, true, face: value.Contains('未') || value.Contains('暂') ? Theme.Chinese : Theme.Latin);
        }
        Fact(x, "\uE81C", "上次测速", v.LastRun.HasValue ? Time(v.LastRun) : "暂无记录");
        Fact(x + w * .235f, "\uE823", "下次评估", Time(v.NextRun));
        Fact(x + w * .47f, "\uE9D9", "累计测速流量", Volume(v.TotalBytes));
        foreach (float fraction in new[] { .205f, .44f, .675f })
            g.DrawLine(border, x + w * fraction, y + 4 * s, x + w * fraction, y + 46 * s);
        float left = x + w * .712f, span = w * .288f;
        Theme.Text(g, "本期测速预算", 12.5f * s, Theme.Muted, left, y, span, 21 * s);
        long cap = v.Settings.BudgetMiB * 1048576L;
        Theme.Text(g, $"{Volume(v.WindowBytes)} / {Volume(cap)}", 12 * s, Theme.White, left, y, span, 21 * s, right: true, face: Theme.Latin);
        var track = new RectangleF(left, y + 35 * s, span, 5 * s);
        Theme.Box(g, track, 2.5f * s, Theme.Border, Color.Transparent);
        track.Width *= (float)Math.Clamp((double)v.WindowBytes / cap, 0, 1);
        if (track.Width > 1) Theme.Box(g, track, 2.5f * s, Theme.Mint, Color.Transparent);
        float line = top + Footer * .655f;
        g.DrawLine(border, x, line, x + w, line);
        Theme.Text(g, "最近任务", 12 * s, Theme.Muted, x, line, 60 * s, Height - line);
        Theme.Text(g, _message, 12 * s, Color.FromArgb(180, 199, 218), x + 67 * s, line, w - 230 * s, Height - line);
        Theme.Text(g, "Mullvad CLI  " + v.Version, 12 * s, Theme.Muted, x + w - 170 * s, line, 170 * s, Height - line, right: true, face: Theme.Latin);
    }
}
