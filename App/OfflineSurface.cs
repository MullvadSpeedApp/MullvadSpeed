using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MullvadSpeed.App;

// The only document is an immutable application resource. There is no HTTP
// server, file URL, general-purpose host object or remote content in this view.
internal sealed class OfflineSurface : UserControl
{
    private const string Page = "https://mullvadspeed.invalid/index.html";
    private const string Headers =
        "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
        "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" +
        "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; " +
        "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data:; " +
        "worker-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

    private readonly Action<string> _receive;
    private readonly Action _failed;
    private readonly System.Windows.Forms.Timer _deadline = new() { Interval = 15000 };
    private WebView2? _browser;
    private CoreWebView2? _core;
    private Stream? _document;
    private string? _queued;
    private bool _started, _navigated, _served, _ready, _closed;

    internal OfflineSurface(Action<string> receive, Action failed)
    {
        _receive = receive;
        _failed = failed;
        Dock = DockStyle.Fill;
        _deadline.Tick += (_, _) => Fail();
    }

    protected override void OnBackColorChanged(EventArgs e)
    {
        base.OnBackColorChanged(e);
        if (_closed || _browser is not { IsDisposed: false } browser) return;
        try { browser.DefaultBackgroundColor = BackColor; }
        catch (Exception e1) when (e1 is InvalidOperationException or System.Runtime.InteropServices.COMException)
        { Fail(); }
    }

    internal async Task StartAsync()
    {
        if (_closed || _started) return;
        _started = true;
        _deadline.Start();
        try
        {
            // Fall back to the native UI if inherited overrides would change
            // the runtime, profile or debugging policy for this process.
            foreach (var name in new[] { "ADDITIONAL_BROWSER_ARGUMENTS", "BROWSER_EXECUTABLE_FOLDER",
                "USER_DATA_FOLDER", "PIPE_FOR_SCRIPT_DEBUGGER", "WAIT_FOR_SCRIPT_DEBUGGER" })
                if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_" + name)))
                { Fail(); return; }

            var folder = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "Data", "WebView"));
            var options = new CoreWebView2EnvironmentOptions
            {
                AdditionalBrowserArguments = "--disable-background-networking --disable-sync " +
                    "--disable-component-update --disable-domain-reliability --no-first-run",
                IsCustomCrashReportingEnabled = true
            };
            var environment = await CoreWebView2Environment.CreateAsync(null, folder, options);
            if (_closed) return;
            var controller = environment.CreateCoreWebView2ControllerOptions();
            controller.IsInPrivateModeEnabled = true;
            // Paint the right color before the first frame. Older runtimes
            // still receive the regular WebView2 property below.
            try { controller.DefaultBackgroundColor = BackColor; }
            catch (Exception e) when (e is NotImplementedException or NotSupportedException) { }
            var browser = _browser = new WebView2
            {
                Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor, AllowExternalDrop = false
            };
            Controls.Add(browser);
            await browser.EnsureCoreWebView2Async(environment, controller);
            if (_closed) return;
            var core = _core = browser.CoreWebView2;
            var settings = core.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsWebMessageEnabled = true;

            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.DownloadStarting += (_, e) => e.Cancel = true;
            core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.FrameNavigationStarting += (_, e) => e.Cancel = true;
            core.NavigationStarting += (_, e) =>
            {
                if (_closed || _navigated || e.Uri != Page || e.IsRedirected) e.Cancel = true;
                else _navigated = true;
            };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (_, e) =>
            {
                if (!_closed && !_served && e.ResourceContext == CoreWebView2WebResourceContext.Document &&
                    e.Request.Method == "GET" && e.Request.Uri == Page)
                {
                    _document = typeof(OfflineSurface).Assembly.GetManifestResourceStream("MullvadSpeed.Web.html");
                    if (_document != null)
                    {
                        e.Response = environment.CreateWebResourceResponse(_document, 200, "OK", Headers);
                        _served = true;
                        return;
                    }
                    Fail();
                }
                e.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", "Cache-Control: no-store");
            };
            core.ProcessFailed += (_, _) => Fail();
            core.WebMessageReceived += OnMessage;
            core.NavigationCompleted += (_, e) =>
            {
                if (_closed || _ready) return;
                if (!e.IsSuccess || !_served || core.Source != Page) { Fail(); return; }
                _ready = true;
                _deadline.Stop();
                if (_queued is { } json) { _queued = null; Send(json); }
            };
            core.Navigate(Page);
        }
        catch (Exception) { Fail(); }
    }

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_closed || !_served || e.Source != Page || _core?.Source != Page) return;
        string message;
        try { message = e.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (string.IsNullOrWhiteSpace(message) || message.Length > 16384) return;
        // Modal confirmation must run outside WebView2's synchronous callback.
        BeginInvoke((Action)(() =>
        {
            if (!_closed && Visible && _core?.Source == Page) _receive(message);
        }));
    }

    internal void Send(string json)
    {
        if (_closed) return;
        if (!_ready) { _queued = json; return; }
        try { if (_core?.Source == Page) _core.PostWebMessageAsJson(json); }
        catch (Exception) { Fail(); }
    }

    private void Fail()
    {
        if (_closed) return;
        _closed = true;
        _deadline.Stop();
        if (IsHandleCreated) BeginInvoke((Action)(() => { if (!IsDisposed) _failed(); }));
        else _failed();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _closed = true;
            _deadline.Dispose();
            _queued = null;
            _core = null;
            _browser?.Dispose();
            _browser = null;
            _document?.Dispose();
            _document = null;
        }
        base.Dispose(disposing);
    }
}
