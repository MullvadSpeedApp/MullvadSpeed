using MullvadSpeed.Core;

namespace MullvadSpeed.App;

// A tray-only launch may never show a Form. Message-only windows do not
// receive broadcasts, so use an invisible top-level window on the UI thread.
internal sealed class SessionWindow : NativeWindow, IDisposable
{
    private const int WM_QUERYENDSESSION = 0x0011;
    private const int WM_ENDSESSION = 0x0016;
    private readonly MonitorSession _session;

    internal SessionWindow(MonitorSession session)
    {
        _session = session;
        CreateHandle(new CreateParams { Caption = "MullvadSpeed.Session", ExStyle = 0x80 });
    }

    protected override void WndProc(ref Message m)
    {
        switch (m.Msg)
        {
            case WM_QUERYENDSESSION:
                _session.NotifyEnding(true);
                m.Result = (IntPtr)1; // Never delay or veto shutdown.
                return;
            case WM_ENDSESSION:
                _session.NotifyEnding(m.WParam != IntPtr.Zero);
                m.Result = IntPtr.Zero;
                return;
            default:
                base.WndProc(ref m);
                return;
        }
    }

    public void Dispose() => DestroyHandle();
}
