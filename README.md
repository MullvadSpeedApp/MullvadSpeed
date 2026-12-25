<p align="center"><img src="docs/mullvadspeed.svg" width="104" height="104" alt=""></p>
<h1 align="center">MullvadSpeed</h1>

[简体中文](README.zh-CN.md) · [Privacy and network activity](PRIVACY.md) · [GPL-3.0-only](LICENSE)

An unofficial Windows tray companion for Mullvad VPN. Compare actual downloads through the official client, explore a city on the globe, or pin a relay so the assistant leaves it alone. The interface is in Simplified Chinese.

![Globe with a fictional relay in Tokyo](docs/globe.png)

*Simulated data. All screenshots use the offline test harness.*

## Before you start

The initial mode is **Monitor**. Opening the window, browsing cities and pinning a relay do not change the VPN connection. Active comparisons use the official client to switch relays **in sequence**. An evaluation can interrupt SSH, downloads and other sessions several times. Concurrent transfers also affect the results.

The switching adapter targets the Mullvad **2026.5** CLI and daemon. It checks compatibility and the current policy before it permits changes. Unsupported versions and incompatible configurations block switching. This companion does not replace the VPN client.

During shutdown, restart or sign-out, the assistant pauses polling and discards interrupted status checks. If Windows cancels the request, the first fresh check only restores monitoring. CLI errors during normal use still raise alerts.

Drag the globe or search for a city. A green dot identifies the current relay and the selected row is highlighted in blue. Quick and deep measurements have separate charts. On narrow windows the selected relay’s history appears below the list. The dashboard releases the web view when hidden. Reduced motion keeps readings and progress visible. The native dashboard remains available as a fallback.

The globe uses a bundled land mask with WebGL and a Canvas fallback. The rolling digits adapt [Motion Primitives](https://github.com/ibelick/motion-primitives/tree/120f64f6ca60348e251f929e9c81f11ccbe45eda). The controls use [Metal](https://libraries.dev/metal) and [Beam](https://libraries.dev/beam). The build collects third-party notices in Web.NOTICE.txt.

![City test in progress using simulated relays and speeds](docs/progress.png)

## Choose what matters

| Preset | Download | Stability | Upload | Ping |
| --- | ---: | ---: | ---: | ---: |
| Download first (default) | 75% | 20% | 5% | 0% |
| Download only | 100% | 0% | 0% | 0% |
| Lowest Ping | 0% | 0% | 0% | 100% |
| Balanced | 55% | 20% | 5% | 20% |

Select a preset or enter custom weights in **设置**, then click **保存设置**. The total must be 100% and download or Ping must have a positive weight. The default makes no ICMP requests.

- **Pin** in a city row saves one hostname locally and suspends scheduled and multi-relay comparisons. Selecting the pinned relay still requires manual confirmation. Unpin from the city or Settings to resume the saved strategy. Changes made in Mullvad itself are never forced back.
- **City test** measures only eligible relays in that city under the rolling budget and attempts to restore the previous location. With Ping disabled, the list sorts by average download speed. With Ping enabled, it sorts by the selected score. Quick tests have no upload phase. When only upload and Ping are weighted, quick tests shortlist by Ping. Final automatic selection then requires upload results from both relays. The user chooses the final relay.
- **One-click selection** tests a baseline, shortlists candidates, then compares longer transfers on matching sources. By default, the winner must improve the score by at least 20%. Otherwise the assistant attempts to restore the original selector. A city or country selector may return a different relay in that location.

![Synthetic history, pinned relay and Ping readings](docs/pin.png)

### How Ping participates

When enabled, each valid measurement attempts three IPv4 ICMP echoes to **1.1.1.1** via the current tunnel. The median needs two replies. This measures a path through the selected exit to a common target. It does not measure the distance to the relay entrance. A missing observation is shown as a dash and cannot win a Ping-weighted comparison.

Lowest Ping uses inverse median latency. Mixed scoring combines bounded throughput and latency components, with half-scale points at 100 Mb/s and 50 ms. The latency component also discounts packet loss. All global strategies still require real two-source HTTPS transfer evidence before accepting a change. Even the latency preset consumes the speed-test budget.

## Build on Windows

Use the .NET SDK with Windows Desktop targeting packs. The source targets `net6.0-windows` and permits major runtime roll-forward. The offline build was checked with SDK 6.0.428 and Windows Desktop Runtime 10.0.16. Install the official Mullvad VPN client separately. Run these commands from the repository root in PowerShell.

Build with Node.js 22, npm and a .NET SDK with NuGet access. The dashboard uses the installed WebView2 Runtime. Node.js is only needed during development. Rebuild the web bundle after editing the Web directory.

```powershell
npm --prefix .\Web ci --ignore-scripts
npm --prefix .\Web run build
dotnet publish .\App\MullvadSpeed.csproj -c Release -o .\publish
.\Install.ps1
```

The installer uses `%LOCALAPPDATA%\MullvadSpeed` and registers a current-user logon listener. It starts the helper when it detects the Mullvad desktop client. Open **Mullvad Speed Selector** in the Start menu for immediate access. Setup refuses conflicting registrations from another installation.

To uninstall the helper and retain local history, exit the tray app and run the command below.

```powershell
& "$env:LOCALAPPDATA\MullvadSpeed\Uninstall.ps1"
```

The optional `-RemoveData` switch also removes helper settings and history. Neither command uninstalls Mullvad.

## Validate without a live VPN

After publishing the local build, run the following on Windows. The UI checks use an interactive desktop and fake transfers. The installer checks use simulated registrations.

```powershell
dotnet run --project .\Tests\MullvadSpeed.Tests.csproj -c Release
.\Tests\SetupChecks.ps1
.\sprint-smoke\Render.ps1
dotnet .\sprint-smoke\bin\Release\net6.0-windows\CitySmoke.dll --glass
# Optional Edge layout checks with synthetic data
npm --prefix .\Web install --no-save --package-lock=false --ignore-scripts playwright@1.59.1
node .\sprint-smoke\Web.cjs
```

This is a development build. Offline checks cover simulated switching, cancellation, rollback, scoring, pinning and UI behavior. Live ICMP routing, real relay changes, recovery under real failure and installation on a clean PC still require separate validation. See [privacy, safeguards and data flow](PRIVACY.md) before testing.

## License

MullvadSpeed is an independent project, unaffiliated with Mullvad. The project code is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`). You may use, modify and redistribute it under those terms. The software comes without warranty.

When distributing a Windows build, include the license and make the corresponding source available as required by the GPL. Geographic data is in the public domain. See [Land.NOTICE.txt](App/Land.NOTICE.txt) for attribution and provenance.
