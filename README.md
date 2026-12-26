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

Drag the globe, hover over a country or search for a city. Select a region to explore available locations. The current relay has a dot beside its name. Select a row to compare quick and deep measurement history. On narrow windows, details appear below the list. The interface follows Windows, switches on a schedule or stays light or dark. Reduced motion keeps the selected tab, readings and progress visible. Hiding the dashboard releases the web view. A native dashboard is available as a fallback.

The globe uses a bundled land mask with WebGL and a Canvas fallback. The rolling digits adapt [Motion Primitives](https://github.com/ibelick/motion-primitives/tree/120f64f6ca60348e251f929e9c81f11ccbe45eda). The controls use [Metal](https://libraries.dev/metal) and [Beam](https://libraries.dev/beam). The build collects third-party notices in Web.NOTICE.txt.

![Global shortlist in progress with simulated results](docs/progress.png)

## Choose what matters

| Preset | Download | Stability | Upload | Ping |
| --- | ---: | ---: | ---: | ---: |
| Download first (default) | 75% | 20% | 5% | 0% |
| Download only | 100% | 0% | 0% | 0% |
| Everyday | 50% | 35% | 15% | 0% |
| Stability | 35% | 60% | 5% | 0% |
| Upload | 30% | 20% | 50% | 0% |
| Bidirectional | 40% | 20% | 40% | 0% |
| Lowest Ping | 0% | 0% | 0% | 100% |
| Balanced | 55% | 20% | 5% | 20% |

Choose a preset in **设置** or open **高级设置** to adjust the four linked sliders. The remaining weights redistribute to keep the total at 100%. Download or Ping must have a positive weight. Valid settings save automatically. Changing mode requires separate approval to enable switching. The default makes no ICMP requests.

![Linked scoring weights](docs/weights.png)

- **Pin** in a city row saves one hostname locally and suspends scheduled and multi-relay comparisons. Selecting the pinned relay still requires manual confirmation. Unpin from the city or Settings to resume the saved strategy. Changes made in Mullvad itself are never forced back.
- **City test** measures only eligible relays in that city under the rolling budget and attempts to restore the previous location. With Ping disabled, the list sorts by average download speed. With Ping enabled, it sorts by the selected score. Quick tests have no upload phase. When only upload and Ping are weighted, quick tests shortlist by Ping. Final automatic selection then requires upload results from both relays. The user chooses the final relay.
- **One-click selection** tests a baseline, shortlists candidates, then compares longer transfers on matching sources. By default, the winner must improve the score by at least 20%. Otherwise the assistant attempts to restore the original selector. A city or country selector may return a different relay in that location.
- **Full sweep** and **regional selection** are separately confirmed manual actions. A quick download test ranks eligible relays in the chosen area. Up to ten advance to sustained tests. The highest valid score wins without the usual minimum improvement. Check the one-time traffic limit before confirming. The run can exceed the regular budget, still counts toward six-hour usage and may interrupt active connections repeatedly.

![Synthetic history, pinned relay and Ping readings](docs/pin.png)

### How Ping participates

When enabled, each valid measurement attempts three IPv4 ICMP echoes to **1.1.1.1** via the current tunnel. The median needs two replies. This measures a path through the selected exit to a common target. It does not measure the distance to the relay entrance. A missing observation is shown as a dash and cannot win a Ping-weighted comparison.

Lowest Ping uses inverse median latency. Mixed scoring combines bounded throughput and latency components, with half-scale points at 100 Mb/s and 50 ms. The latency component also discounts packet loss. All global strategies still require real two-source HTTPS transfer evidence before accepting a change. Even the latency preset consumes the speed-test budget.

## Build on Windows

Use the .NET SDK with Windows Desktop targeting packs. The source targets `net6.0-windows` and permits major runtime roll-forward. The offline build was checked with SDK 6.0.428 and Windows Desktop Runtime 10.0.16. Install the official Mullvad VPN client separately. Run these commands from the repository root in PowerShell.

Use Node.js 22, npm, Microsoft Edge and a .NET SDK with NuGet access. The build checks the dashboard in an isolated browser using synthetic data. The installed app uses WebView2 and needs no Node.js. Rebuild the web bundle after editing the Web directory.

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
# Optional offline interaction checks
npm --prefix .\Web run design:motion
npm --prefix .\Web run design:preview
node .\sprint-smoke\Web.cjs light quick
node .\sprint-smoke\Web.cjs dark quick
node .\sprint-smoke\Country.cjs light
node .\sprint-smoke\Country.cjs dark
```

See [design and acceptance](DESIGN.md) for the viewport matrix and motion rules. The standalone preview in `output/playwright/MullvadSpeed-preview.html` uses an in-memory fixture and has no native bridge.

This is a development build. Offline checks cover simulated switching, cancellation, rollback, scoring, pinning and UI behavior. Live ICMP routing, real relay changes, recovery under real failure and installation on a clean PC still require separate validation. See [privacy, safeguards and data flow](PRIVACY.md) before testing.

## License

MullvadSpeed is an independent project, unaffiliated with Mullvad. The project code is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`). You may use, modify and redistribute it under those terms. The software comes without warranty.

When distributing a Windows build, include the license and make the corresponding source available as required by the GPL. Geographic data is in the public domain. See [Land.NOTICE.txt](App/Land.NOTICE.txt) for attribution and provenance.
