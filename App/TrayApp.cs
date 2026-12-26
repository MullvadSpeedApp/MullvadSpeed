using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

public sealed partial class TrayApp : ApplicationContext
{
    private const string BenchmarkAction = "一键测速并优选";
    private const string SweepAction = "全量测速";
    private const string CountrySweepAction = "只测该地区并优选";
    private const string VerifyRecoveryAction = "只读核验恢复记录";
    private const string RestoreAction = "授权恢复原节点";
    private static readonly Color Paper = Theme.Base;
    private static readonly Color Ink = Theme.White;
    private static readonly Color Muted = Theme.Muted;
    private static readonly Color Accent = Theme.Mint;
    private static readonly Color Purple = Theme.Sky;
    private static readonly Color Line = Theme.Border;
    private NavigationBar nav = null!;
    private OverviewPanel overview = null!;
    private CityPanel cityPanel = null!;

    private readonly Engine engine;
    private readonly DashboardWindow window;
    private readonly Icon icon;
    private readonly Icon trayIcon;
    private readonly NotifyIcon tray;
    private readonly ContextMenuStrip trayMenu = new();
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 1500 };
    private readonly Button run = Command(BenchmarkAction, primary: true);
    private readonly Button sweep = Command(SweepAction);
    private readonly Button verifyRecovery = Command(VerifyRecoveryAction, primary: true);
    private readonly Button restore = Command(RestoreAction);
    private readonly Button cancel = Command("停止测速");
    private readonly ToolStripMenuItem trayRun = new(BenchmarkAction);
    private readonly ToolStripMenuItem traySweep = new(SweepAction);
    private readonly ToolStripMenuItem trayVerifyRecovery = new(VerifyRecoveryAction);
    private readonly ToolStripMenuItem trayRestore = new(RestoreAction);
    private readonly ToolStripMenuItem trayStop = new("停止测速");
    private readonly ToolStripMenuItem trayMonitor = new("切回安全监控模式");
    private readonly ToolStripMenuItem trayExit = new("退出辅助程序");
    private readonly DataGridView ranking = Grid();
    private readonly DataGridView logs = Grid();
    private readonly SpeedPlot plot = new();
    private readonly ComboBox historyNode = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 190, AccessibleName = "历史节点" };
    private readonly ComboBox mode = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 212 };
    private static readonly (string Name, int Download, int Stability, int Upload, int Ping)[] Strategies =
    {
        ("下载优先", 75, 20, 5, 0), ("只看下载", 100, 0, 0, 0), ("最低 Ping", 0, 0, 0, 100),
        ("综合均衡", 55, 20, 5, 20), ("日常均衡", 50, 35, 15, 0), ("稳定优先", 35, 60, 5, 0),
        ("上传优先", 30, 20, 50, 0), ("双向传输", 40, 20, 40, 0)
    };
    private readonly NumericUpDown interval = Number(1, 48);
    private readonly NumericUpDown improvement = Number(5, 200);
    private readonly NumericUpDown cooldown = Number(15, 720);
    private readonly NumericUpDown budget = Number(128, 8192);
    private readonly NumericUpDown candidates = Number(2, 10);
    private readonly NumericUpDown downloadWeight = Number(0, 100);
    private readonly NumericUpDown pingWeight = Number(0, 100);
    private readonly ComboBox strategy = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 166 };
    private readonly Button clearPin = Command("解除固定");
    private readonly Label pinnedHost = TextLabel();
    private readonly NumericUpDown stabilityWeight = Number(0, 100);
    private readonly NumericUpDown uploadWeight = Number(0, 100);
    private readonly System.Windows.Forms.Timer parameterTimer = new() { Interval = 650 };
    private readonly Button retryParameters = Command("重试");
    private Preferences? parameterDraft;
    private string parameterFailure = "";
    private string nativeValidation = "";
    private bool fillingNumbers;
    private readonly Label settingsMessage = TextLabel();
    private readonly Label savedMode = TextLabel();
    private IReadOnlyList<RankRow> previousRanks = Array.Empty<RankRow>();
    private IReadOnlyList<LogEntry> previousLogs = Array.Empty<LogEntry>();
    private IReadOnlyList<HistoryPoint> previousHistory = Array.Empty<HistoryPoint>();
    private IReadOnlyList<HistoryPoint> choiceHistory = Array.Empty<HistoryPoint>();
    private string plotNode = "";
    private bool updatingRanks;
    private bool updatingChoices;
    private bool runningRequest;
    private bool verifyingRecovery;
    private bool exiting;
    private bool closing;

    public TrayApp(Engine engine, bool startHidden = false, string? dataDirectory = null)
    {
        this.engine = engine;
        _appearanceFile = dataDirectory == null ? null : Path.Combine(dataDirectory, "appearance.txt");
        _appearance = ReadAppearance(_appearanceFile);
        _appsDark = ResolveTheme();
        icon = Theme.LoadIcon(SystemInformation.IconSize.Width);
        trayIcon = Theme.LoadIcon(SystemInformation.SmallIconSize.Width);
        window = new DashboardWindow
        {
            Text = "Mullvad 节点优选助手",
            Icon = icon,
            StartPosition = FormStartPosition.CenterScreen,
            Size = new Size(1120, 760),
            MinimumSize = new Size(510, 430),
            Font = new Font("Microsoft YaHei UI", 10F),
            ForeColor = Ink,
            BackColor = WindowBackground,
            AutoScaleDimensions = new SizeF(96, 96),
            AutoScaleMode = AutoScaleMode.Dpi
        };
        // ApplicationContext.MainForm is shown automatically when the message loop starts.
        // The notification icon owns the window visibility for tray-only launches.
        window.FormClosing += (_, args) =>
        {
            if (args.CloseReason == CloseReason.UserClosing && !closing)
            {
                args.Cancel = true;
                window.Hide();
            }
        };
        window.FormClosed += (_, _) => CompleteExit();
        window.Resize += (_, _) =>
        {
            if (window.WindowState != FormWindowState.Minimized) return;
            window.Hide();
            window.WindowState = FormWindowState.Normal;
        };
        window.HandleCreated += (_, _) => ApplyCaptionTheme();
        window.SettingsChanged += () =>
        {
            if (RefreshAppTheme() && _webReady) PublishGlass(engine.View);
        };
        _native = BuildWindow();
        window.Controls.Add(_native);
        window.Load += (_, _) =>
        {
            if (window.TopLevel && !_webUnavailable) _native.Visible = false;
            FitWindow(true);
        };
        window.DpiChanged += (_, _) => window.BeginInvoke((Action)(() => FitWindow(false)));
        window.VisibleChanged += (_, _) =>
        {
            if (window.Visible) return;
            if (parameterTimer.Enabled) FlushParameters();
            CloseGlass();
        };

        trayMenu.Items.Add("打开仪表盘", null, (_, _) => ShowWindow());
        trayMenu.Items.AddRange(new ToolStripItem[] { trayRun, traySweep, trayVerifyRecovery, trayRestore, trayStop, trayMonitor, new ToolStripSeparator(), trayExit });
        tray = new NotifyIcon { Icon = trayIcon, Text = "Mullvad 节点优选助手", ContextMenuStrip = trayMenu, Visible = true };
        tray.MouseClick += (_, args) =>
        {
            if (args.Button == MouseButtons.Left) ShowWindow();
        };
        trayRun.Click += async (_, _) => await RunAsync(recovery: false);
        traySweep.Click += async (_, _) => await RunSweepAsync();
        trayVerifyRecovery.Click += async (_, _) => await VerifyRecoveryAsync();
        trayRestore.Click += async (_, _) => await RunAsync(recovery: true);
        trayStop.Click += (_, _) => engine.Cancel();
        trayMonitor.Click += (_, _) => EnterMonitorMode();
        trayExit.Click += (_, _) => RequestExit();
        run.Click += async (_, _) => await RunAsync(recovery: false);
        sweep.Click += async (_, _) => await RunSweepAsync();
        verifyRecovery.Click += async (_, _) => await VerifyRecoveryAsync();
        restore.Click += async (_, _) => await RunAsync(recovery: true);
        cancel.Click += (_, _) => engine.Cancel();
        clearPin.Click += (_, _) =>
        {
            var error = engine.SetPinnedRelay(null);
            settingsMessage.Text = error.Length == 0 ? "已解除固定，恢复原优选策略。" : error;
            Render();
        };
        parameterTimer.Tick += (_, _) => FlushParameters();
        retryParameters.Click += (_, _) => FlushParameters();
        mode.SelectionChangeCommitted += (_, _) => CommitMode((RunMode)mode.SelectedIndex);
        strategy.SelectionChangeCommitted += (_, _) => ApplyStrategy();
        ranking.CurrentCellChanged += (_, _) =>
        {
            if (!updatingRanks && ranking.CurrentRow?.Tag is string selected && historyNode.Items.Contains(selected))
                historyNode.SelectedItem = selected;
        };
        historyNode.SelectedIndexChanged += (_, _) =>
        {
            if (!updatingChoices)
                UpdatePlot(engine.View);
        };

        PopulatePreferences(engine.View.Settings);
        foreach (var number in new[] { interval, improvement, cooldown, budget, candidates,
            downloadWeight, stabilityWeight, uploadWeight, pingWeight })
            number.TextChanged += (_, _) => NativeParameterChanged();
        nav.SelectPage(0);
        timer.Tick += (_, _) =>
        {
            // Also catch settings changes made without a shell broadcast.
            if (window.Visible) RefreshAppTheme();
            Render();
        };
        timer.Start();
        if (!startHidden)
            ShowWindow();
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    private Control BuildWindow()
    {
        var root = new Panel { Dock = DockStyle.Fill, BackColor = Paper };
        var content = new Panel { Dock = DockStyle.Fill };
        overview = new OverviewPanel(run, verifyRecovery, restore, cancel);
        cityPanel = new CityPanel(engine, () => nav.SelectPage(0), AuthorizeCityMode,
            (request, acceptRisk) => ExecuteRequestAsync(() => engine.SwitchConfirmedAsync(request, acceptRisk), "手动切换"),
            (request, acceptRisk) => ExecuteRequestAsync(() => engine.RunCityProbeAsync(request, acceptRisk), "城市测速"));
        content.Controls.Add(cityPanel);
        overview.CityClicked += city =>
        {
            if (exiting || runningRequest || !overview.Visible) return;
            cityPanel.Open(city);
            overview.Visible = false;
            Render();
        };
        var pages = new Control[] { overview, Rankings(), Settings(), Logs() };
        foreach (var page in pages)
        {
            page.Dock = DockStyle.Fill;
            page.Visible = false;
            content.Controls.Add(page);
        }
        nav = new NavigationBar(index =>
        {
            cityPanel.Visible = false;
            for (var i = 0; i < pages.Length; i++) pages[i].Visible = i == index;
            pages[index].BringToFront();
            Render();
        }) { Dock = DockStyle.Top, Height = 70 };
        root.Controls.Add(content);
        root.Controls.Add(nav);
        overview.Visible = true;
        overview.BringToFront();
        return root;
    }

    private Control Rankings()
    {
        AddColumn(ranking, "节点", 120, 128);
        AddColumn(ranking, "供应商", 90, 88);
        AddColumn(ranking, "综合分", 60, 58);
        AddColumn(ranking, "下载", 67, 54);
        AddColumn(ranking, "P10", 62, 49);
        AddColumn(ranking, "上传", 62, 54);
        AddColumn(ranking, "Ping ms", 68, 60);
        AddColumn(ranking, "测速时间", 106, 110);
        var page = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(30, 24, 30, 24), ColumnCount = 1, RowCount = 3 };
        page.RowStyles.Add(new RowStyle(SizeType.Percent, 54));
        page.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        page.RowStyles.Add(new RowStyle(SizeType.Percent, 46));
        page.Controls.Add(ranking, 0, 0);
        var chartOptions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, WrapContents = false, Margin = new Padding(0, 17, 0, 10) };
        var caption = TextLabel("下载历史（Mb/s）", 12F, true);
        caption.Margin = new Padding(0, 0, 10, 0);
        sweep.Margin = new Padding(18, 0, 0, 0);
        sweep.AccessibleDescription = "先快测全球节点，再深测平均下载速度前 10 名。需另行确认本轮流量上限和中断风险。";
        traySweep.ToolTipText = sweep.AccessibleDescription;
        chartOptions.Controls.AddRange(new Control[] { caption, historyNode, sweep });
        page.Controls.Add(chartOptions, 0, 1);
        foreach (int index in new[] { 3, 4, 5 })
            ranking.Columns[index].ToolTipText = "单位为 Mb/s";
        page.Controls.Add(plot, 0, 2);
        return page;
    }

    private Control Settings()
    {
        mode.Items.AddRange(Enum.GetValues<RunMode>().Select(value => value.DisplayName()).ToArray());
        strategy.Items.AddRange(Strategies.Select(preset => preset.Name).ToArray());
        strategy.Items.Add("自定义权重");
        foreach(var combo in new[]{ mode, strategy, historyNode })
        {
            combo.FlatStyle = FlatStyle.Flat;
            combo.BackColor = Theme.Hover;
            combo.ForeColor = Theme.White;
            combo.DrawMode = DrawMode.OwnerDrawFixed;
            combo.ItemHeight = Math.Max(combo.Font.Height + 5, 24);
            combo.DrawItem += (_, e) =>
            {
                if (e.Index < 0 || e.Index >= combo.Items.Count) return;
                var selected = e.State.HasFlag(DrawItemState.Selected) && !e.State.HasFlag(DrawItemState.ComboBoxEdit);
                var highlight = combo == historyNode ? Color.FromArgb(23, 71, 77) : Color.FromArgb(70, 74, 80);
                using var brush = new SolidBrush(selected ? highlight : Theme.Hover);
                e.Graphics.FillRectangle(brush, e.Bounds);
                TextRenderer.DrawText(e.Graphics, combo.Items[e.Index].ToString(), combo.Font, Rectangle.Inflate(e.Bounds,-3,0),
                    selected && combo == historyNode ? Theme.Mint : Theme.White,
                    TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
                e.DrawFocusRectangle();
            };
        }
        var page = new Panel { Dock = DockStyle.Fill, AutoScroll = true, Padding = new Padding(30, 20, 30, 26) };
        var controls = Stack(new Padding(0));
        var columns = new TableLayoutPanel { AutoSize = true, Dock = DockStyle.Top, ColumnCount = 2, RowCount = 1 };
        columns.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        columns.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        TableLayoutPanel Section(string title, int col)
        {
            var table = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2, BackColor = Theme.Panel,
                Padding = new Padding(20,16,15,20), Margin = col == 0 ? new Padding(0,0,8,0) : new Padding(8,0,0,0) };
            table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 51));
            table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 49));
            var heading = TextLabel(title,13,true);
            heading.Margin = new Padding(0,0,0,17);
            table.RowCount = 1;
            table.Controls.Add(heading,0,0);
            table.SetColumnSpan(heading,2);
            columns.Controls.Add(table,col,0);
            return table;
        }
        var fields = Section("工作模式与计划",0);
        mode.Width = 166;
        AddField(fields,"工作模式",mode);
        savedMode.ForeColor = Accent;
        AddField(fields,"下次启动",savedMode);
        AddField(fields,"评估间隔（小时）",interval);
        AddField(fields,"自动优选冷却（分钟）",cooldown);
        AddField(fields,"最低切换提升（%）",improvement);
        pinnedHost.ForeColor = Theme.Sky;
        AddField(fields,"固定节点",pinnedHost);
        clearPin.Size = new Size(132, 32);
        AddField(fields,"固定管理",clearPin);
        var limits = Section("测速预算与评分",1);
        AddField(limits,"优选策略",strategy);
        AddField(limits,"流量预算（MiB）",budget);
        AddField(limits,"全球优选候选上限",candidates);
        AddField(limits,"下载速度权重（%）",downloadWeight);
        AddField(limits,"持续稳定性权重（%）",stabilityWeight);
        AddField(limits,"上传速度权重（%）",uploadWeight);
        AddField(limits,"Ping 权重（%）",pingWeight);
        Add(controls,columns);
        var pingHint = TextLabel("Ping 权重大于 0 时，通过已核验隧道测量至 1.1.1.1 的往返时间。缺测节点不参与加权优选。", 9);
        pingHint.ForeColor = Muted;
        pingHint.Margin = new Padding(0,12,0,0);
        Add(controls,pingHint);
        settingsMessage.Margin = new Padding(0,8,0,0);
        settingsMessage.ForeColor = Muted;
        settingsMessage.Text = "";
        controls.SizeChanged += (_, _) => settingsMessage.MaximumSize = new Size(Math.Max(320,controls.Width-12),0);
        Add(controls,settingsMessage);
        retryParameters.Visible = false;
        Add(controls,retryParameters);
        page.Controls.Add(controls);
        return page;
    }

    private Control Logs()
    {
        AddColumn(logs, "时间", 132, 157);
        AddColumn(logs, "事件", 65, 98);
        AddColumn(logs, "详情", 390, 250);
        logs.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
        logs.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.DisplayedCellsExceptHeaders;
        var page = new Panel { Dock = DockStyle.Fill, Padding = new Padding(30,24,30,24) };
        page.Controls.Add(logs);
        return page;
    }

    private void Render()
    {
        var view = engine.View;
        string connection = ConnectionText(view.State);
        string activeMode = view.Settings.Mode.DisplayName();
        if (view.Settings.Mode != RunMode.Monitor && !view.Settings.Approval)
            activeMode += "（待授权）";
        savedMode.Text = activeMode;
        nav.SetMode(activeMode);
        string latestTask = verifyingRecovery ? "正在只读核验恢复记录…" : exiting ? "正在停止测速并等待连接恢复…" : view.Message;
        bool idle = !view.Busy && !runningRequest && !exiting;
        bool canMutate = view.Compatible && view.Settings.Mode != RunMode.Monitor && view.Settings.Approval;
        bool showRecovery = view.RecoveryPending || verifyingRecovery;
        bool browsing = cityPanel.Visible || _webCity != null;
        trayRun.Available = canMutate && idle && !showRecovery && !browsing;
        sweep.Visible = canMutate && !showRecovery;
        sweep.Enabled = traySweep.Enabled = traySweep.Available = trayRun.Available;
        trayStop.Available = view.Busy && !verifyingRecovery;
        trayMonitor.Available = view.Settings.Mode != RunMode.Monitor;
        trayVerifyRecovery.Available = view.RecoveryPending && idle;
        trayRestore.Available = view.RecoveryPending && canMutate && idle && !browsing;
        if (_web == null)
        {
            overview.Display(view, latestTask, verifyingRecovery, exiting);
            cityPanel.RefreshView(view);
        }
        bool pinned = view.Settings.PinnedHostname.Length != 0;
        pinnedHost.Text = pinned ? view.Settings.PinnedHostname : "未固定";
        clearPin.Enabled = pinned && idle && !showRecovery;
        run.Enabled = trayRun.Enabled = !pinned && canMutate && idle && !browsing;
        verifyRecovery.Enabled = trayVerifyRecovery.Enabled = view.RecoveryPending && idle;
        restore.Enabled = trayRestore.Enabled = canMutate && idle && !browsing;
        cancel.Enabled = trayStop.Enabled = view.Busy && !verifyingRecovery && !exiting;
        retryParameters.Enabled = idle;
        trayMonitor.Enabled = view.Settings.Mode != RunMode.Monitor && !exiting;
        trayExit.Enabled = !exiting;
        var tip = $"Mullvad 优选 · {connection} · {activeMode}";
        if (tray.Text != tip)
            tray.Text = tip.Length > 63 ? tip[..63] : tip;

        if (window.Visible && _web != null) PublishGlass(view);
        else if (window.Visible)
        {
            UpdateRanks(view.Rankings);
            UpdateLogs(view.Logs);
            UpdateHistoryChoices(view.History);
            UpdatePlot(view);
        }
        if (exiting && !view.Busy && !runningRequest)
            CompleteExit();
    }

    private async Task VerifyRecoveryAsync()
    {
        var view = engine.View;
        if (runningRequest || exiting || view.Busy || !view.RecoveryPending)
            return;
        ShowWindow();
        await ExecuteRequestAsync(engine.VerifyPendingReadOnlyAsync, "只读核验", readOnly: true);
    }

    private async Task RunAsync(bool recovery)
    {
        if (runningRequest || exiting || _webCity != null || cityPanel.Visible)
            return;
        var view = engine.View;
        if (!view.Compatible || view.Busy || !view.Settings.Approval || view.Settings.Mode == RunMode.Monitor || view.RecoveryPending != recovery)
            return;
        ShowWindow();
        if (recovery)
        {
            if (MessageBox.Show(window, "将尝试恢复上次记录的原节点位置设置。网络可能短暂中断。允许现在恢复？",
                RestoreAction, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                MessageBoxDefaultButton.Button2) == DialogResult.Yes && engine.View.RecoveryPending)
                await ExecuteRequestAsync(engine.RestorePendingAsync, "恢复原节点");
            return;
        }

        var request = engine.PrepareGlobalProbe(out var reason);
        if (request == null)
        {
            MessageBox.Show(window, reason, BenchmarkAction, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        runningRequest = true;
        try
        {
            using var dialog = BuildGlobalConfirmation(request);
            if (dialog.ShowDialog(window) != DialogResult.OK || exiting || closing) return;
            await ExecuteRequestAsync(() => engine.RunGlobalProbeAsync(request, request.ActivityWarning.Length != 0), "测速");
        }
        finally
        {
            engine.CancelGlobalProbe(request);
            runningRequest = false;
            if (!closing) Render();
        }
    }

    private static RelayCity? SweepCountry(Dashboard view, string code) =>
        code.Length == 2 && code.All(c => c is >= 'a' and <= 'z')
            ? view.Cities.FirstOrDefault(c => CountryGroups.For(c.CountryCode) == code && c.Count > 0) : null;

    private async Task RunSweepAsync(OfflineSurface? source = null, string countryCode = "")
    {
        var initial = engine.View;
        bool regional = countryCode.Length != 0;
        string action = regional ? "地区测速" : SweepAction;
        bool Ready(Dashboard v) => !closing && !exiting && !v.Busy && !v.RecoveryPending && v.Compatible &&
            v.Settings.Mode is RunMode.Manual or RunMode.Automatic && v.Settings.Approval &&
            v.Settings == initial.Settings && _webCity == null && !cityPanel.Visible &&
            (!regional || SweepCountry(v, countryCode) != null) &&
#if EXTENDED
            v.Settings.PinnedHostname.Length == 0 &&
#endif
            (source == null || (source == _web && _webReady));
        bool Editing() => parameterDraft != null || parameterFailure.Length != 0 || nativeValidation.Length != 0;
        if (runningRequest || (source == null && _webCommand) || !Ready(initial)) return;
        ShowWindow();
        if (Editing())
        {
            string message = $"请先完成设置并等待参数保存，再开始{action}。";
            if (_webReady) Toast(message);
            else MessageBox.Show(window, message, action, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        GlobalProbeRequest? pending = null;
        runningRequest = true;
        try
        {
            Render();
            var (request, reason) = regional
                ? await engine.PrepareCountrySweepAsync(countryCode)
                : await engine.PrepareFullSweepAsync();
            pending = request;
            if (!window.Visible || !Ready(engine.View) || Editing()) return;
            if (request is not { FullSweep: true, RelayCount: > 0, MaximumMiB: > 0, QuickMiBPerRelay: > 0, DeepMiBPerRelay: > 0 }
                || request.CountryCode != countryCode || request.DeepLimit != Math.Min(10, request.RelayCount))
            {
                MessageBox.Show(window, string.IsNullOrWhiteSpace(reason) ? "未能确认节点清单和本轮流量上限。" : reason,
                    action, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            using var dialog = BuildSweepConfirmation(request);
            if (dialog.ShowDialog(window) != DialogResult.OK || !window.Visible || !Ready(engine.View) || Editing()) return;
            if (_web == null) nav.SelectPage(0);
            await ExecuteRequestAsync(() => engine.RunGlobalProbeAsync(request,
                acceptRisk: request.ActivityWarning.Length != 0, approveSweepBudget: true), action);
        }
        catch (Exception ex)
        {
            if (!closing && !exiting && window.Visible)
                MessageBox.Show(window, $"无法完成{action}（{ex.GetType().Name}）。", action,
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        finally
        {
            if (pending != null) engine.CancelGlobalProbe(pending);
            runningRequest = false;
            if (!closing) Render();
        }
    }

    private Form BuildSweepConfirmation(GlobalProbeRequest request)
    {
        bool regional = request.CountryCode.Length != 0;
        string scope = regional
            ? Places.Country(SweepCountry(engine.View, request.CountryCode) ?? throw new InvalidOperationException())
            : "全球";
        bool outside = regional && !request.SourceInScope;
        bool dark = _appsDark == true;
        var textColor = dark ? Ink : Color.FromArgb(25, 28, 31);
        var secondary = dark ? Color.FromArgb(186, 190, 195) : Color.FromArgb(76, 81, 87);
        var warning = dark ? Theme.Amber : Color.FromArgb(137, 73, 9);
        var dialog = new Form
        {
            Text = regional ? $"{scope} · {CountrySweepAction}" : SweepAction,
            BackColor = WindowBackground, ForeColor = textColor, ShowIcon = false, ShowInTaskbar = false,
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false, AutoScaleDimensions = new SizeF(96, 96),
            AutoScaleMode = AutoScaleMode.Dpi, AutoScroll = true, ClientSize = new Size(596, 536)
        };
        dialog.SuspendLayout();
        void LineAt(string text, int y, int height, Color color, float size = 10, bool bold = false)
        {
            var label = TextLabel(text, size, bold);
            label.AutoSize = false;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.ForeColor = color;
            label.SetBounds(26, y, 544, height);
            dialog.Controls.Add(label);
        }
        string cap = $"{request.MaximumMiB:N0} MiB（约 {request.MaximumMiB / 1024m:0.###} GiB）";
        LineAt($"{scope}快测，再深测前 {request.DeepLimit} 名", 14, 42, textColor, 15, true);
        LineAt("当前出口    " + request.SourceNode + (outside ? "    ·    区外原节点只核验，不测速、不参选" : ""), 56, 26, secondary);
        string range = regional ? $"仅在{scope}快测" : "先快测";
        string inclusion = outside ? "" : "（含当前节点）";
        LineAt($"{range}全部 {request.RelayCount} 个节点{inclusion}，按本轮快测平均下载速度排名。有效节点不足 {request.DeepLimit} 个时，深测全部有效节点。",
            88, 52, textColor);
        LineAt(outside ? "仅按本轮深测综合分选择区内最高分节点，不设最低提升门槛。" :
            "仅按本轮深测综合分选择最高分节点，同分优先原节点，不设最低提升门槛。",
            142, 48, textColor);
        LineAt("本轮流量上限    " + cap, 196, 34, textColor, 12, true);
        LineAt($"快测 {request.RelayCount} × {request.QuickMiBPerRelay} MiB    ＋    深测最多 {request.DeepLimit} × {request.DeepMiBPerRelay} MiB",
            230, 30, textColor);
        LineAt($"6 小时常规预算剩余 {Math.Max(0, request.AvailableMiB):N0} MiB。本轮可超出常规预算，实际测速流量仍计入总量和 6 小时滚动窗口，不更改长期设置。上限只计测速数据，协议开销另计。",
            264, 74, secondary);
        LineAt(request.ActivityWarning + (regional ? "地区测速" : SweepAction) +
            "可能耗时数小时。逐个切换节点可能多次中断 SSH 和下载，其他传输也会影响结果。",
            342, 72, warning);
        var consent = new CheckBox
        {
            Text = "仅本轮允许最多使用 " + cap + " 测速流量", ForeColor = textColor,
            Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Bold), AutoSize = false, Checked = false
        };
        consent.SetBounds(26, 416, 544, 44);
        var decline = Command("取消");
        decline.DialogResult = DialogResult.Cancel;
        decline.SetBounds(26, 470, 132, 42);
        var start = Command(regional ? CountrySweepAction : "开始全量测速", true);
        start.SetBounds(392, 470, 178, 42);
        start.Enabled = false;
        consent.CheckedChanged += (_, _) => start.Enabled = consent.Checked;
        // Only a click with this round's explicit consent may return OK.
        start.Click += (_, _) => { if (consent.Checked) dialog.DialogResult = DialogResult.OK; };
        dialog.Controls.AddRange(new Control[] { consent, decline, start });
        dialog.CancelButton = decline;
        dialog.ActiveControl = decline;
        dialog.Load += (_, _) =>
        {
            // Measure after DPI scaling. Push subsequent rows down when a long country name
            // or activity warning wraps, and scroll within small work areas.
            int extra = 0;
            foreach (var control in dialog.Controls.Cast<Control>().OrderBy(c => c.Top))
            {
                control.Top += extra;
                if (control is not Label label) continue;
                var text = TextRenderer.MeasureText(label.Text, label.Font, new Size(label.Width, int.MaxValue),
                    TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
                int growth = Math.Max(0, text.Height + 2 - label.Height);
                label.Height += growth;
                extra += growth;
            }
            dialog.Height += extra;
            dialog.MaximumSize = Screen.FromControl(dialog).WorkingArea.Size;
        };
        dialog.ResumeLayout(false);
        return dialog;
    }

    private Form BuildGlobalConfirmation(GlobalProbeRequest request)
    {
        bool risk = request.ActivityWarning.Length != 0;
        var dialog = new Form
        {
            Text = BenchmarkAction, BackColor = Theme.Panel, ForeColor = Ink, ShowIcon = false, ShowInTaskbar = false,
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false, AutoScaleDimensions = new SizeF(96, 96),
            AutoScaleMode = AutoScaleMode.Dpi, ClientSize = new Size(550, 350)
        };
        dialog.SuspendLayout();
        void LabelAt(string text, int y, int height, float size, Color color, bool bold = false)
        {
            var label = TextLabel(text, size, bold);
            label.AutoSize = false;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.ForeColor = color;
            label.SetBounds(26, y, 498, height);
            dialog.Controls.Add(label);
        }
        LabelAt(risk ? "本轮优选可能多次中断连接" : "确认测速并优选", 16, 44, 15, Ink, true);
        LabelAt("当前出口    " + request.SourceNode, 66, 30, 10, Ink);
        LabelAt($"最多 {request.CandidateLimit} 个候选节点    ·    剩余预算 {request.AvailableMiB} MiB", 98, 36, 12, Accent, true);
        LabelAt(request.ActivityWarning + "本轮会依次切换节点，可能多次中断 SSH 和下载。其他传输也会影响测速结果。",
            140, 72, 10, Theme.Amber);
        LabelAt($"综合表现提升至少 {request.ImprovementPercent}% 时保留优选节点，否则尝试恢复原位置。本次确认仅对本轮及必要的恢复有效。",
            210, 58, 10, Ink);
        var decline = Command("取消");
        var start = Command(risk ? "仍要优选" : "开始优选", true);
        decline.DialogResult = DialogResult.Cancel;
        start.DialogResult = DialogResult.OK;
        decline.SetBounds(26, 282, 132, 42);
        start.SetBounds(362, 282, 162, 42);
        dialog.Controls.AddRange(new Control[] { decline, start });
        dialog.CancelButton = decline;
        dialog.ActiveControl = decline;
        dialog.ResumeLayout(false);
        return dialog;
    }

    private async Task<string> ExecuteRequestAsync(Func<Task<string>> request, string operation, bool readOnly = false)
    {
        runningRequest = true;
        verifyingRecovery = readOnly;
        Render();
        string? result = null;
        try
        {
            result = await request();
        }
        catch (Exception ex)
        {
            result = $"无法完成{operation}（{ex.GetType().Name}）。";
        }
        finally
        {
            runningRequest = false;
            verifyingRecovery = false;
            Render();
        }
        if (!string.IsNullOrWhiteSpace(result) && !closing && !exiting && result != engine.View.Message)
            MessageBox.Show(window, result, $"{operation}结果", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return result ?? "";
    }

    private bool AuthorizeCityMode()
    {
        var previous = engine.View.Settings;
        if (exiting || runningRequest || engine.View.Busy) return false;
        if (previous.Mode == RunMode.Automatic &&
            MessageBox.Show(window, "城市测速完成后由您选节点。是否切换并保存为手动优选，停止自动调度？\n\n下一步会单独确认本次测速。",
                "保留手动选择", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            return false;
        if (previous.Mode != RunMode.Manual || !previous.Approval) CommitMode(RunMode.Manual);
        return engine.View.Settings is { Mode: RunMode.Manual, Approval: true };
    }

    private bool ConfirmMode(RunMode selected, Preferences previous)
    {
        if (selected == RunMode.Monitor || (previous.Approval && previous.Mode == selected) ||
            (previous.Mode == RunMode.Automatic && selected == RunMode.Manual)) return true;
        string frequency = selected == RunMode.Automatic
            ? "全自动模式会按已保存的参数在后台评估、测速和切换节点。"
            : "手动模式只在您另行确认后执行测速或切换。";
        return MessageBox.Show(window,
            $"{frequency}\n\n测速会通过官方客户端依次切换节点，网络可能短暂中断。切换失败时会尝试恢复原节点。\n\n确认立即启用{selected.DisplayName()}，并在下次启动时沿用？",
            "授权节点切换", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    private void CommitMode(RunMode selected)
    {
        var previous = engine.View.Settings;
        // The CLI may have changed since this mode was last approved.
        if (selected == previous.Mode && (previous.Approval || selected == RunMode.Monitor)) return;
        if (!ConfirmMode(selected, previous))
        {
            mode.SelectedIndex = (int)engine.View.Settings.Mode;
            return;
        }
        // A mode change must be durable even when numeric edits are still incomplete.
        ApplyMode(engine.View.Settings with { Mode = selected, Approval = selected != RunMode.Monitor });
    }

    private void EnterMonitorMode() => CommitMode(RunMode.Monitor);

    private void ApplyMode(Preferences settings)
    {
        string outcome;
        try { outcome = engine.Configure(settings); }
        catch (Exception ex) { outcome = $"无法保存工作模式（{ex.GetType().Name}）。"; }
        var active = engine.View.Settings;
        mode.SelectedIndex = (int)active.Mode;
        if (outcome.Length > 0)
            MessageBox.Show(window, $"{outcome}\n当前模式为{active.Mode.DisplayName()}。", "工作模式未保存",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        Render();
    }

    // The debounce lives on the UI thread, independently of the web page.
    // A partial replacement cancels the previous valid draft immediately.
    private void StageParameters(Preferences? values, string validation = "")
    {
        parameterTimer.Stop();
        parameterDraft = values;
        nativeValidation = validation;
        bool clearFailure = parameterFailure.Length != 0;
        parameterFailure = settingsMessage.Text = "";
        retryParameters.Visible = false;
        if (values != null || validation.Length > 0) parameterTimer.Start();
        if (clearFailure && window.Visible && _webReady) PublishGlass(engine.View);
    }

    private void FlushParameters()
    {
        parameterTimer.Stop();
        if (closing) return;
        if (parameterDraft == null)
        {
            settingsMessage.Text = nativeValidation;
            return;
        }
        bool deferred = _webCommand || runningRequest || engine.View.Busy;
        if (!deferred)
        {
            try { parameterFailure = engine.SaveParameters(parameterDraft, out deferred); }
            catch (Exception) { parameterFailure = "参数未保存，请稍后重试。"; }
        }
        if (deferred)
        {
            if (!exiting) parameterTimer.Start();
            return;
        }
        if (parameterFailure.Length == 0)
        {
            parameterDraft = null;
            if (_web != null) PopulatePreferences(engine.View.Settings);
        }
        settingsMessage.Text = parameterFailure;
        retryParameters.Visible = parameterFailure.Length != 0;
        Render();
    }

    private void ApplyStrategy()
    {
        int index = strategy.SelectedIndex;
        if (index < 0 || fillingNumbers || closing || exiting || _web != null || !_native.Visible) return;
        if (index == Strategies.Length)
        {
            strategy.BeginInvoke((Action)(() => { if (downloadWeight.CanSelect) downloadWeight.Select(); }));
            return;
        }
        var preset = Strategies[index];
        fillingNumbers = true;
        try { SetWeights(preset.Download, preset.Stability, preset.Upload, preset.Ping); }
        finally { fillingNumbers = false; }
        NativeParameterChanged();
    }

    private void NativeParameterChanged()
    {
        if (fillingNumbers || closing || exiting || _web != null || !_native.Visible) return;
        int Read(NumericUpDown input, string name)
        {
            if (!int.TryParse(input.Text, NumberStyles.None, CultureInfo.InvariantCulture, out int n) ||
                n < input.Minimum || n > input.Maximum)
                throw new FormatException($"{name}请填写 {input.Minimum}–{input.Maximum} 的整数。");
            return n;
        }
        try
        {
            var values = engine.View.Settings with
            {
                IntervalHours = Read(interval, "评估间隔"),
                CooldownMinutes = Read(cooldown, "冷却时间"),
                ImprovementPercent = Read(improvement, "最低提升"),
                BudgetMiB = Read(budget, "流量预算"),
                MaxCandidates = Read(candidates, "候选上限"),
                DownloadWeight = Read(downloadWeight, "下载权重"),
                StabilityWeight = Read(stabilityWeight, "稳定性权重"),
                UploadWeight = Read(uploadWeight, "上传权重"),
                PingWeight = Read(pingWeight, "Ping 权重")
            };
            SelectStrategy((decimal)values.DownloadWeight, (decimal)values.StabilityWeight,
                (decimal)values.UploadWeight, (decimal)values.PingWeight);
            if (values.DownloadWeight + values.StabilityWeight + values.UploadWeight + values.PingWeight != 100 ||
                values.DownloadWeight + values.PingWeight == 0)
                StageParameters(null, "四项合计须为 100%，下载或 Ping 至少一项须大于 0。");
            else StageParameters(values);
        }
        catch (FormatException ex) { StageParameters(null, ex.Message); }
    }

    private void PopulatePreferences(Preferences settings)
    {
        fillingNumbers = true;
        try
        {
            mode.SelectedIndex = (int)settings.Mode;
            SetNumber(interval, settings.IntervalHours);
            SetNumber(improvement, settings.ImprovementPercent);
            SetNumber(cooldown, settings.CooldownMinutes);
            SetNumber(budget, settings.BudgetMiB);
            SetNumber(candidates, settings.MaxCandidates);
            SetWeights((decimal)settings.DownloadWeight, (decimal)settings.StabilityWeight,
                (decimal)settings.UploadWeight, (decimal)settings.PingWeight);
        }
        finally { fillingNumbers = false; }
    }

    private void SetWeights(decimal down, decimal stability, decimal up, decimal ping)
    {
        SetNumber(downloadWeight, down);
        SetNumber(stabilityWeight, stability);
        SetNumber(uploadWeight, up);
        SetNumber(pingWeight, ping);
        SelectStrategy(down, stability, up, ping);
    }

    private void SelectStrategy(decimal down, decimal stability, decimal up, decimal ping)
    {
        int match = Array.FindIndex(Strategies, p => p.Download == down && p.Stability == stability &&
            p.Upload == up && p.Ping == ping);
        strategy.SelectedIndex = match < 0 ? Strategies.Length : match;
    }

    private static string PingText(PingSample? sample) =>
        sample?.MedianMs is double ms && double.IsFinite(ms) && ms >= 0 ? Value(ms) : "—";

    private static string PingHelp(PingSample? sample) => sample is { Sent: > 0 }
        ? $"ICMP · 1.1.1.1 · 收到 {sample.Received}/{sample.Sent} 个回应" : "未测或路径不可用";

    private void UpdateRanks(IReadOnlyList<RankRow> rows)
    {
        if (ReferenceEquals(previousRanks, rows) || previousRanks.SequenceEqual(rows))
            return;
        previousRanks = rows;
        string? selected = ranking.CurrentRow?.Tag as string;
        updatingRanks = true;
        try
        {
            ranking.Rows.Clear();
            foreach (var row in rows)
            {
                int index = ranking.Rows.Add(row.Node, row.Provider, row.Score > 0 ? Value(row.Score) : "—", Value(row.DownMbps),
                    Value(row.P10Mbps), Value(row.UpMbps), PingText(row.Ping), ShortDate(row.At));
                ranking.Rows[index].Cells[6].ToolTipText = PingHelp(row.Ping);
                ranking.Rows[index].Tag = row.Node;
                if (row.Node == selected)
                    ranking.CurrentCell = ranking.Rows[index].Cells[0];
            }
        }
        finally
        {
            updatingRanks = false;
        }
    }

    private void UpdateLogs(IReadOnlyList<LogEntry> entries)
    {
        if (ReferenceEquals(previousLogs, entries) || previousLogs.SequenceEqual(entries))
            return;
        previousLogs = entries;
        logs.Rows.Clear();
        foreach (var entry in entries.OrderByDescending(item => item.At).Take(250))
        {
            int i = logs.Rows.Add(LocalDate(entry.At), entry.Kind, entry.Message);
            logs.Rows[i].Cells[1].Style.ForeColor = entry.Kind switch
            {
                "异常" => Theme.Amber, "切换" or "恢复" => Theme.Mint, "监控" or "计划" => Theme.Sky, _ => Theme.Muted
            };
        }
    }

    private void UpdateHistoryChoices(IReadOnlyList<HistoryPoint> history)
    {
        if (ReferenceEquals(choiceHistory, history) || choiceHistory.SequenceEqual(history))
            return;
        choiceHistory = history;
        string? chosen = historyNode.SelectedItem as string ?? ranking.CurrentRow?.Tag as string;
        var nodes = history.Select(point => point.Node).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(name => name, StringComparer.OrdinalIgnoreCase).ToArray();
        updatingChoices = true;
        try
        {
            historyNode.Items.Clear();
            historyNode.Items.AddRange(nodes);
            int index = Array.FindIndex(nodes, name => name.Equals(chosen, StringComparison.OrdinalIgnoreCase));
            if (nodes.Length > 0)
                historyNode.SelectedIndex = Math.Max(0, index);
        }
        finally
        {
            updatingChoices = false;
        }
    }

    private void UpdatePlot(Dashboard view)
    {
        var selected = historyNode.SelectedItem as string ?? ranking.CurrentRow?.Tag as string ?? view.Node;
        if (selected == plotNode && (ReferenceEquals(previousHistory, view.History) || previousHistory.SequenceEqual(view.History)))
            return;
        plotNode = selected;
        previousHistory = view.History;
        plot.SetData(selected, view.History.Where(point => string.Equals(point.Node, selected, StringComparison.OrdinalIgnoreCase))
            .Where(point => double.IsFinite(point.DownMbps) && double.IsFinite(point.P10Mbps) && point.DownMbps >= 0 && point.P10Mbps >= 0)
            .OrderBy(point => point.At).TakeLast(90).ToArray());
    }

    public void ShowWindow()
    {
        RefreshAppTheme();
        if (window.WindowState == FormWindowState.Minimized)
            window.WindowState = FormWindowState.Normal;
        window.Show();
        if (window.TopLevel) OpenGlass();
        // The first Show can inherit SW_HIDE from the process launcher.
        if (!IsWindowVisible(window.Handle)) ShowNativeWindow(window.Handle, 5); // SW_SHOW
        window.Activate();
        Render();
    }

    private void RequestExit()
    {
        if (exiting)
            return;
        exiting = true;
        if (engine.View.Busy || runningRequest)
        {
            if (!verifyingRecovery)
                engine.Cancel();
            ShowWindow();
            return;
        }
        CompleteExit();
    }

    private void CompleteExit()
    {
        if (closing)
            return;
        if (parameterTimer.Enabled) FlushParameters();
        closing = true;
        parameterTimer.Stop();
        timer.Stop();
        tray.Visible = false;
        ExitThread();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            closing = true;
            CloseGlass();
            parameterTimer.Dispose();
            timer.Dispose();
            tray.Visible = false;
            tray.Dispose();
            trayIcon.Dispose();
            trayMenu.Dispose();
            window.Dispose();
            icon.Dispose();
        }
        base.Dispose(disposing);
    }

    private static string ConnectionText(string value) => value?.Trim().ToLowerInvariant() switch
    {
        "connected" => "已连接",
        "disconnected" => "未连接",
        "connecting" => "正在连接",
        "disconnecting" => "正在断开",
        "error" => "连接异常",
        "unknown" or "" or null => "等待检测",
        _ => value
    };

    private static string LocalDate(DateTimeOffset? value) => value?.ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) ?? "—";
    private static string ShortDate(DateTimeOffset value) => value.ToLocalTime().ToString("MM-dd HH:mm", CultureInfo.InvariantCulture);
    private static string Value(double value) => double.IsFinite(value) && value >= 0 ? value.ToString("0.##", CultureInfo.InvariantCulture) : "—";
    private static Label TextLabel(string text = "", float size = 10F, bool bold = false) => new()
    {
        Text = text,
        AutoSize = true,
        ForeColor = Ink,
        Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular)
    };

    private static Button Command(string title, bool primary = false) => new SurfaceButton
    {
        Text = title, Primary = primary, AccessibleName = title, Size = new Size(166,42),
        Symbol = title switch { BenchmarkAction => "\uE9D9", VerifyRecoveryAction => "\uEA18", "返回地球" => "\uE72B", _ => "" }
    };

    // Do not let WinForms silently clamp an unfinished edit on focus loss.
    private sealed class ParameterNumber : NumericUpDown
    {
        protected override void ValidateEditText()
        {
            if (int.TryParse(Text, NumberStyles.None, CultureInfo.InvariantCulture, out int n) &&
                n >= Minimum && n <= Maximum) base.ValidateEditText();
        }
    }

    private static NumericUpDown Number(int min, int max) => new ParameterNumber()
    {
        Minimum = min, Maximum = max, Width = 128, ThousandsSeparator = false, BackColor = Theme.Hover,
        ForeColor = Theme.White, BorderStyle = BorderStyle.FixedSingle, TextAlign = HorizontalAlignment.Center
    };
    private static void SetNumber(NumericUpDown input, decimal value) => input.Value = Math.Clamp(Math.Round(value), input.Minimum, input.Maximum);

    private static TableLayoutPanel Stack(Padding padding)
    {
        var stack = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 1, Padding = padding, Margin = new Padding(0) };
        stack.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        return stack;
    }

    private static void Add(TableLayoutPanel table, Control control)
    {
        int row = table.RowCount++;
        table.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        table.Controls.Add(control, 0, row);
    }

    private static void AddField(TableLayoutPanel table, string title, Control input)
    {
        int row = table.RowCount++;
        table.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var label = TextLabel(title);
        label.Anchor = AnchorStyles.Left;
        label.Margin = new Padding(0, 11, 5, 11);
        input.Margin = new Padding(0, 8, 0, 8);
        input.Anchor = AnchorStyles.Left;
        input.AccessibleName = title;
        table.Controls.Add(label, 0, row);
        table.Controls.Add(input, 1, row);
    }

    private sealed class BufferedGrid : DataGridView
    {
        [DllImport("uxtheme.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern int SetWindowTheme(IntPtr handle, string subApp, string? subId);

        public BufferedGrid()
        {
            DoubleBuffered = true;
            foreach (var bar in new ScrollBar[] { VerticalScrollBar, HorizontalScrollBar })
            {
                bar.HandleCreated += (_, _) =>
                {
                    if (!SystemInformation.HighContrast && OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
                        SetWindowTheme(bar.Handle, "DarkMode_Explorer", null);
                };
            }
        }
    }

    private static DataGridView Grid() => new BufferedGrid()
    {
        Dock = DockStyle.Fill,
        BackgroundColor = Theme.Panel,
        RowTemplate = { Height = 36 },
        CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal,
        ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None,
        ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.DisableResizing,
        ColumnHeadersHeight = 40,
        BorderStyle = BorderStyle.None,
        GridColor = Line,
        ReadOnly = true,
        RowHeadersVisible = false,
        AllowUserToAddRows = false,
        AllowUserToDeleteRows = false,
        AllowUserToResizeRows = false,
        AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill,
        SelectionMode = DataGridViewSelectionMode.FullRowSelect,
        MultiSelect = false,
        Font = new Font("Microsoft YaHei UI", 9F),
        EnableHeadersVisualStyles = false,
        ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Hover, ForeColor = Ink, SelectionBackColor = Theme.Hover, Padding = new Padding(6,3,4,3) },
        DefaultCellStyle = new DataGridViewCellStyle
        {
            ForeColor = Ink,
            BackColor = Theme.Panel,
            SelectionBackColor = Color.FromArgb(25, 55, 65),
            SelectionForeColor = Ink,
            Padding = new Padding(6, 6, 4, 6)
        },
        AlternatingRowsDefaultCellStyle = new DataGridViewCellStyle { BackColor = Color.FromArgb(19, 26, 42) }
    };

    private static void AddColumn(DataGridView target, string title, int weight, int minimum) => target.Columns.Add(new DataGridViewTextBoxColumn
    {
        HeaderText = title,
        FillWeight = weight,
        MinimumWidth = minimum,
        SortMode = DataGridViewColumnSortMode.NotSortable
    });

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern bool IsWindowVisible(IntPtr handle);

    [DllImport("user32.dll", EntryPoint = "ShowWindow", ExactSpelling = true)]
    private static extern bool ShowNativeWindow(IntPtr handle, int show);

    private sealed class SpeedPlot : Control
    {
        private readonly Motion entrance;
        private HistoryPoint[] data = Array.Empty<HistoryPoint>();
        private string server = "";
        private float reveal = 1;
        private int hover = -1;
        private RectangleF plot;

        public SpeedPlot()
        {
            Dock = DockStyle.Fill;
            BackColor = Theme.Panel;
            DoubleBuffered = ResizeRedraw = true;
            AccessibleName = "平均下载和 P10 下载历史。将指针移到曲线上查看各次测速。";
            entrance = new Motion(this);
        }

        public void SetData(string name, HistoryPoint[] points)
        {
            if (server == name && data.SequenceEqual(points)) return;
            server = name;
            data = points;
            hover = -1;
            if (points.Length == 0) { ResetMotion(); Invalidate(); return; }
            reveal = 0;
            entrance.Start(240, t => { reveal = t; Invalidate(); });
            Invalidate();
        }

        private void ResetMotion()
        {
            entrance.Stop();
            hover = -1;
            reveal = 1;
        }
        protected override void OnVisibleChanged(EventArgs e)
        {
            if (!Visible) ResetMotion();
            base.OnVisibleChanged(e);
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) entrance.Dispose();
            base.Dispose(disposing);
        }

        private float TimeX(DateTimeOffset at)
        {
            var seconds = (data[^1].At - data[0].At).TotalSeconds;
            return plot.Left + plot.Width * (seconds <= 0 ? .5f : (float)((at - data[0].At).TotalSeconds / seconds));
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            int nearest = -1;
            float distance = float.MaxValue;
            if (plot.Contains(e.Location))
                for (int i = 0; i < data.Length; i++)
                {
                    float dx = Math.Abs(TimeX(data[i].At) - e.X);
                    if (dx <= distance) { distance = dx; nearest = i; }
                }
            if (nearest != hover) { hover = nearest; Invalidate(); }
        }
        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (hover >= 0) { hover = -1; Invalidate(); }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var g = e.Graphics;
            float s = Math.Min(DeviceDpi / 96f, Width / 346f);
            if (s <= 0 || Height < 70 * s) return;
            if (data.Length == 0)
            {
                Theme.Text(g, server == "深测 · 当前网络" ? "当前网络暂无有效深测记录" : "暂无已完成的测速记录",
                    13 * s, Theme.Muted, 0, 0, Width, Height, center: true);
                return;
            }

            g.SmoothingMode = SmoothingMode.AntiAlias;
            plot = RectangleF.FromLTRB(49 * s, 39 * s, Width - 21 * s, Height - 28 * s);
            int current = hover >= 0 ? hover : data.Length - 1;
            var point = data[current];
            float right = Width - 14 * s;
            void Key(string title, double value, Color color, bool dashed)
            {
                string label = hover >= 0 || Width >= 485 * s ? $"{title}  {Value(value)}" : title;
                float w = Theme.Measure(g, label, 12 * s);
                Theme.Text(g, label, 12 * s, color, right - w - s, 0, w + s, 28 * s);
                right -= w + 7 * s;
                using var sample = new Pen(color, 2 * s) { DashStyle = dashed ? DashStyle.Dash : DashStyle.Solid };
                g.DrawLine(sample, right - 16 * s, 14 * s, right, 14 * s);
                right -= 31 * s;
            }
            Key(hover < 0 ? "P10 下载" : "P10", point.P10Mbps, Theme.Sky, true);
            Key(hover < 0 ? "平均下载" : "平均", point.DownMbps, Theme.Mint, false);
            Theme.Text(g, hover >= 0 ? ShortDate(point.At) : server, 12 * s, Theme.White,
                14 * s, 0, right - 14 * s, 28 * s, true);

            int steps = plot.Height < 90 * s ? 2 : 3;
            double peak = Math.Max(0.01, data.Max(p => Math.Max(p.DownMbps, p.P10Mbps)));
            double quantum = Math.Max(.01, Math.Pow(10, Math.Floor(Math.Log10(peak / steps))) / 2);
            double tick = Math.Ceiling(peak / steps / quantum) * quantum;
            using var grid = new Pen(Theme.Border);
            for (int i = 0; i <= steps; i++)
            {
                float y = plot.Bottom - plot.Height * i / steps;
                g.DrawLine(grid, plot.Left, y, plot.Right, y);
                Theme.Text(g, Value(i * tick), 11 * s, Theme.Muted, 0, y - 9 * s, plot.Left - 9 * s,
                    18 * s, face: Theme.Latin, right: true);
            }
            var start = data[0].At;
            var end = data[^1].At;
            bool shortSpan = (end - start).TotalMinutes < 2;
            string Stamp(DateTimeOffset at) => shortSpan && start != end
                ? at.ToLocalTime().ToString("HH:mm:ss", CultureInfo.InvariantCulture) : ShortDate(at);
            void Caption(DateTimeOffset at, bool center, bool alignRight) =>
                Theme.Text(g, Stamp(at), 11 * s, Theme.Muted, plot.Left, plot.Bottom + 4 * s,
                    plot.Width, 20 * s, center: center, face: Theme.Latin, right: alignRight);
            Caption(start, start == end, false);
            if (start != end)
            {
                if (plot.Width >= 330 * s && (end - start).TotalSeconds > 4)
                    Caption(start + (end - start) / 2, true, false);
                Caption(end, false, true);
            }

            float Y(double value) => plot.Bottom - (float)(value / (tick * steps)) * plot.Height;
            var mean = data.Select(p => new PointF(TimeX(p.At), Y(p.DownMbps))).ToArray();
            var floor = data.Select(p => new PointF(TimeX(p.At), Y(p.P10Mbps))).ToArray();
            if (start != end)
            {
                using var area = new GraphicsPath();
                area.AddLines(mean);
                area.AddLine(plot.Right, plot.Bottom, plot.Left, plot.Bottom);
                area.CloseFigure();
                using var fill = new LinearGradientBrush(plot, Color.FromArgb((int)(60 * reveal), Theme.Mint),
                    Color.FromArgb(0, Theme.Mint), 90);
                g.FillPath(fill, area);
            }
            if (hover >= 0)
            {
                using var cursor = new Pen(Color.FromArgb(115, Theme.Muted)) { DashStyle = DashStyle.Dot };
                g.DrawLine(cursor, mean[current].X, plot.Top, mean[current].X, plot.Bottom);
            }
            DrawSeries(g, floor, current, Theme.Sky, s, true);
            DrawSeries(g, mean, current, Theme.Mint, s, false);
        }

        private void DrawSeries(Graphics g, PointF[] series, int current, Color color, float s, bool dashed)
        {
            using var pen = new Pen(Color.FromArgb((int)(160 + 95 * reveal), color), (dashed ? 1.6f : 2f) * s)
                { LineJoin = LineJoin.Round, DashStyle = dashed ? DashStyle.Dash : DashStyle.Solid };
            if (series.Length > 1) g.DrawLines(pen, series);
            using var dot = new SolidBrush(color);
            if (series.Length < 22)
                foreach (var p in series)
                    g.FillEllipse(dot, p.X - 2 * s, p.Y - 2 * s, 4 * s, 4 * s);
            var focus = series[current];
            float radius = (7 + 5 * (1 - reveal)) * s;
            dot.Color = Color.FromArgb(42, color);
            g.FillEllipse(dot, focus.X - radius, focus.Y - radius, radius * 2, radius * 2);
            dot.Color = Theme.Panel;
            g.FillEllipse(dot, focus.X - 4 * s, focus.Y - 4 * s, 8 * s, 8 * s);
            dot.Color = color;
            g.FillEllipse(dot, focus.X - 3 * s, focus.Y - 3 * s, 6 * s, 6 * s);
        }
    }
}
