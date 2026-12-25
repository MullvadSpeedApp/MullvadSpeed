<p align="center"><img src="docs/mullvadspeed.svg" width="104" height="104" alt=""></p>
<h1 align="center">MullvadSpeed</h1>

[English](README.md) · [隐私与联网说明](PRIVACY.md) · [GPL-3.0-only](LICENSE)

非官方 Windows 托盘助手，配合已安装的 Mullvad VPN 使用。点地球上的城市，比较不同节点的真实下载表现，或者固定一个节点，暂停自动选择。

![东京演示节点和地球概览](docs/globe.png)

*截图中的节点、供应商和测速结果都是模拟数据。*

## 先看连接，再决定是否测速

首次安装默认使用**安全监控模式**。打开窗口、浏览地球、查看历史和固定节点不会改变连接。手动优选需要单独授权，全自动模式会在后台触发评估。工作模式立即保存，其他参数点「保存设置」后生效。

测速会通过官方客户端依次切换出口，可能多次中断 SSH、下载和远程会话。遇到 SSH 或下载时，手动操作显示本次风险，默认取消。确认页 90 秒后失效。确认只适用于本次操作及必要的恢复。后台自动任务继续等待网络空闲，不会继承授权。

Windows 准备关机、重启或注销时，助手会暂停状态轮询并丢弃被打断的查询结果。取消后会重新核对连接，第一轮只监控。正常使用时的 CLI 异常仍会提醒。

## 在城市里选节点

打开面板后，可旋转地球、点选浮签或搜索城市。列表以蓝色高亮选中行，绿点标出当前节点。快测和深测曲线分开显示。窄窗口会把详情移到列表下方，点击节点可跳转。最小化后释放浏览控件，加载失败时回退到原生界面。关闭 Windows 动画效果后仍可查看读数和进度。

地球使用 WebGL 和内置陆地数据，缺少 WebGL 时使用 Canvas。数字滚动改编自 [Motion Primitives](https://github.com/ibelick/motion-primitives/tree/120f64f6ca60348e251f929e9c81f11ccbe45eda)，按钮与测速反馈使用 [Metal](https://libraries.dev/metal) 和 [Beam](https://libraries.dev/beam)。构建时第三方许可会汇总到 Web.NOTICE.txt。

![模拟城市快测进度与历史曲线](docs/progress.png)

- 点城市圆点，查看节点、供应商、下载速度、Ping 和历史曲线。P10 表示较慢时段的传输水平。没有有效样本的 Ping 显示为「—」。
- 点「固定节点」保存选择。助手会暂停自动优选和批量测速，手动只允许切到该节点。固定不会自动连接，也不会反复纠正您在官方客户端中的选择。可从当前城市或设置页解除固定，恢复原策略。
- 「只测这个城市」会在流量预算内对符合条件的节点做双源快测。默认按平均下载速度排名，启用 Ping 后按本轮选择的策略排名。快测没有上传阶段。只给上传和 Ping 分配权重时，先按 Ping 快筛，自动优选再用双方都有上传数据的深测结果作决定。测完尝试恢复原位置，由您另选节点并确认切换。
- 「一键测速并优选」会先深测当前出口，快测候选，再用相同来源深测入围节点。默认得分至少提升 20% 才保留新节点。恢复按原位置约束执行。原来选的是城市或国家时，恢复后服务器可能不同。

![模拟节点固定及测速历史](docs/pin.png)

## 调整评分

| 策略 | 下载 | 稳定性 | 上传 | Ping |
| --- | ---: | ---: | ---: | ---: |
| 下载优先（默认） | 75% | 20% | 5% | 0% |
| 只看下载 | 100% | 0% | 0% | 0% |
| 最低 Ping | 0% | 0% | 0% | 100% |
| 综合均衡 | 55% | 20% | 5% | 20% |

还可以在「设置」里自定义四项权重，合计 100%，其中下载或 Ping 至少有一项大于 0。

![评分设置](docs/weights.png)

Ping 权重为 0 时不发送 ICMP。启用后，通过当前隧道向 1.1.1.1 尝试发送三次 IPv4 ICMP 回显请求，至少收到两次有效响应才取中位数。测得的是经过当前出口到同一目标的往返时延。缺测节点不参加要求 Ping 的优选。

「最低 Ping」按时延倒数评分。混合策略把原速度评分和时延分别转换为有界分量，以 100 Mb/s 和 50 ms 为各自的半分点，时延分量还会考虑回应比例。所有自动选择结果仍需通过双源 HTTPS 深测验证。即使 Ping 权重是 100%，也会产生测速流量。

## 安装与卸载

切换接口当前只适配 Mullvad **2026.5**。助手会核对 CLI、后台版本和保护配置。兼容性未通过时不执行切换。

在 Windows 上准备带 Windows Desktop 目标包的 .NET SDK。工程目标是 `net6.0-windows`，支持使用较新主版本的运行时。本次离线构建环境为 SDK 6.0.428 和 Windows Desktop Runtime 10.0.16。在项目根目录打开 PowerShell 并执行以下命令。

构建前准备 Node.js 22、npm 和可访问 NuGet 的 .NET SDK。新面板需要 WebView2 Runtime，使用时无需 Node.js。修改 Web 目录后重新构建前端，再执行发布。

```powershell
npm --prefix .\Web ci --ignore-scripts
npm --prefix .\Web run build
dotnet publish .\App\MullvadSpeed.csproj -c Release -o .\publish
.\Install.ps1
```

安装目录为 `%LOCALAPPDATA%\MullvadSpeed`。登录时启动轻量监听器，检测到官方桌面客户端后再启动助手。也可以从开始菜单打开 **Mullvad Speed Selector**。安装器遇到其他路径的同名任务或快捷方式会停止，避免接管原安装。

退出助手后，使用以下命令卸载。默认保留历史与设置。只有明确需要清除助手数据时才加 `-RemoveData`。

```powershell
& "$env:LOCALAPPDATA\MullvadSpeed\Uninstall.ps1"
```

## 不切节点的离线检查

先完成本地构建。下列检查使用合成数据和模拟 VPN。界面测试需要交互式 Windows 桌面。

```powershell
dotnet run --project .\Tests\MullvadSpeed.Tests.csproj -c Release
.\Tests\SetupChecks.ps1
.\sprint-smoke\Render.ps1
dotnet .\sprint-smoke\bin\Release\net6.0-windows\CitySmoke.dll --glass
# Optional Edge layout checks with synthetic data
npm --prefix .\Web install --no-save --package-lock=false --ignore-scripts playwright@1.59.1
node .\sprint-smoke\Web.cjs
```

这是开发版。真实 Ping 路径、节点切换、故障恢复及干净系统安装仍待单独验收。

## 许可证

MullvadSpeed 是独立项目，与 Mullvad 官方无隶属关系。项目代码采用 [GNU 通用公共许可证第 3 版](LICENSE)（`GPL-3.0-only`，仅限第 3 版）。您可以按该许可使用、修改和再分发本项目。软件不提供担保。

分发 Windows 程序包时，请随附许可证，并依照 GPL 要求提供对应版本的源码。地图地理数据属于公有领域，来源见 [Land.NOTICE.txt](App/Land.NOTICE.txt)。
