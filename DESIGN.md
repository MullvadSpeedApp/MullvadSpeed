# MullvadSpeed 界面规范

面向在 Windows 上保持 VPN、下载或 SSH 会话的中文用户。宿主是托盘与 WinForms，主界面以 React、WebView2、CSS、WebGL 和 Canvas 离线渲染。首屏要让用户看清连接是否安全、当前城市、正在传输的速度和下一步能做什么。

**采用 Fluent 2 的间距和对齐规则。** 延续项目的银白与黑曜主题、地图、轻透导航及灰度权重图。这里的数值是项目约定。其他体系用于校验交互和信息密度，不向运行时引入第二套组件主题。适用范围是 `Web/` 中的一方前端，Windows 原生确认框继续遵守系统缩放和既有安全流程。

## 阅读与交付

新建或修改页面前，先读本文件、[前端设计 Skill](design/skills/frontend-design-acceptance/SKILL.md) 与 [令牌表](Web/tokens.css)，检查涉及的组件和同尺寸页面。明确本次主任务、第一视觉焦点、权限和必须保留的动作。修改已有页面先保留基线。新增页面须同时为 [截图场景](sprint-smoke/Design.cjs) 增加入口、稳定的就绪选择器和对应的布局断言。

从项目根目录运行以下命令。首次准备依赖时使用锁文件安装，构建和截图不依赖任何外部页面。

```powershell
npm --prefix Web run design:check
npm --prefix Web run design:test
npm --prefix Web run design:verify
npm --prefix Web run design:motion
npm --prefix Web run design:preview
```

静态检查覆盖源样式表、常见 JSX 和行内样式，单元测试用违规与合规样例验证规则。动态生成样式和图形绘制还需看图。普通 `npm --prefix Web run build` 和 `design:verify` 走同一流程。先在内存中构建离线 HTML，使用本机 Edge 和模拟桥接渲染，检查通过才写入 `Web/dist`。默认覆盖概览、安全监控、恢复核验、测速进度、城市搜索、国家或地区列表、选中地区、城市、排行、日志、设置和权重。新增页面时同步维护 `views` 与截图步骤。

核对 `output/playwright/design/report.json` 的构建哈希、截图数量、视口和失败明细。逐张查看受影响页面，至少打开一张桌面和一张手机原尺寸截图。几何通过并不代表视觉通过。修复问题后在原尺寸、相邻断点和另一主题复测，保留前后证据。看不到图、脚本失败、缺少页面或遗漏状态时不得报告通过。更改测速、授权或连接入口还须跑原有离线交互测试。

## 一套尺度

- CSS 中用 `var(--…)`。基础刻度在 `Web/tokens.css`，重复的组合采用角色名。图标、弹层定位和需要 JavaScript 数字的场合用 `Web/layout.mjs`。禁止在组件 CSS、JSX 行内样式或图标参数随手加尺寸。新增刻度必须说明现有值为何无法满足，连同规范、令牌检查与边界截图一并修改。
- 容器负责相邻元素的 `gap` 和边界内衬。同行同类控件等高，同组间隔小于跨组间隔。使用 4px 基准，常规间距为 0、4、8、12、16、20、24、28、32、36、40、48、52、56。2、6、10 用于图标与紧凑行的光学校正。负向校正必须引用同一个刻度。
- 边框、焦点线、阴影、渐变和动画轨迹按绘制用途处理。允许零、分数轨道、百分比自适应、图表数据和实测坐标。地图经纬度、Canvas 像素、SVG 路径和第三方授权源码不参与页面尺寸舍入。媒体查询不支持用 CSS 变量做条件，允许值由断点表校验。
- 正常正文 14px，次级信息 12–13px，控件 14–16px，分区标题 18–20px，页标题 24–32px。使用 Segoe UI 和微软雅黑 UI 回退，等宽数字、右对齐速率和分数，单位降一级。地名与吞吐量用有上下限的流式字号。极少量 10–11px 仅限键帽、代码或图表辅助标识，关键状态须有正文。
- 紧凑圆角 4、8、12px，面板扩展为 16、20、24px。圆点 50%，胶囊用统一大圆角。常规交互高度 40–44px，主操作 44–52px，触屏主要热区至少 44×44 CSS px。图标采用 14、16、18、20、24、28、32，按用途复用。
- 前景、次级文字、表面、焦点、边界、图表、异常均从主题角色取值。正常文字目标对比度 4.5∶1，大字和关键图形 3∶1。颜色要有文字或形状补充。高对比和减弱动态效果下保留焦点、选中、数值和停止操作。

| 设计意图 | 代码中的主要令牌 | 约束 |
| --- | --- | --- |
| 窗口留白、面板内衬 | `--pad`、`--detail-inset`、`--tools-narrow-inset` | 同一区域沿同一条边对齐，分栏后用容器自己的内衬 |
| 组内和组间 | `--space-8`、`--space-12`、`--section-gap`、`--columns-gap` | 间距由父容器分配，不对子项逐个定位 |
| 状态与数据 | `--body-text`、`--caption-text`、`--type-city`、`--type-rate` | 缩放时保留单位和完整动作名，长地名用已有多档字号 |
| 操作 | `--control-height`、`--primary-height`、`--radius-pill`、`icons.action` | 命中区域与图标尺寸分开，窄屏先重排 |
| 主题 | `--surface`、`--ink`、`--muted`、`--accent`、`--focus`、`--t-bad` | 亮暗共用角色，避免为单个页面建立另一套主题 |

## 布局与断点

宽度按 WebView 的可用 CSS 像素计算，Windows 缩放后按实测视口重新排布。使用 12 栏的比例关系和 CSS Grid 弹性轨道。空白用来区分操作组和数据组，避免给每项加边框。正常窗口左右边距在 16–80px 内随宽度变化，内容宽度封顶。主栏标题、搜索、速率和主操作共用起始线。跨栏文字按基线对齐，图标与文字盒垂直居中。

| 条件 | 行为 |
| --- | --- |
| 大于 970 | 概览按约 5∶7 分配状态和地球，城市列表与详情并列。底部四项等节奏，长文本允许换行 |
| 846–970 | 收紧栏距与导航，保留任务状态和停止入口 |
| 701–845 | 隐藏品牌全称，适当加宽状态区。784 及以下城市详情移到列表下 |
| 700 及以下 | 地球和控制区上下排列，底部信息两列，次要说明允许折行 |
| 605 及以下 | 图标导航保留可访问名称，540 及以下缩短元数据。窄手机可隐藏冗余键帽，禁止隐藏确认、失败与恢复信息 |
| 高度 670 及以下 | 收紧头部与纵向间距。宽度不超过 700 时把进度与停止操作并列。高度不超过 580 或 570 时压缩地球和辅助空间，510 及以下优先保证进度条、停止键可见，允许垂直滚动 |
| 局部容器 | 设置和数据页按自身 820、760、640、610、550、460、438 阈值拆栏，搜索条在 305、245 阈值减去次要提示。不得用屏幕品牌、设备型号或缩放比例决定布局 |

以上是项目既有内容的适应点。用 320、360、390、500、768、1120 等宽度检查回流，覆盖窄高、窄矮和桌面，测试亮暗主题和减弱动态效果。DPR 只能模拟像素密度，另需改变 CSS 宽高。调整断点时要看前后各 1px。常规验收通过后可以对同一离线包追加检查，例如运行 `node sprint-smoke/Design.cjs 479x454-light 480x454-dark 481x454-light`。额外截图与报告默认在 `output/playwright/design-boundaries/`，不会替代常规验收。

## 信息和操作

1. **概览**。连接状态、城市和实时速度优先。搜索和选择地区只浏览。一次只强调一个主动作，忙碌时变为停止。保持安全监控、确认及恢复记录的限制。城市和地区分组不改写实际节点代码。
2. **节点和排行**。节点名、供应商、速率列保持固定对齐，数字变化时单位和按钮不得左右跳。列表可滚动，长主机名可查看全文。快测、深测及历史证据区分呈现，未知值不用零替代。
3. **设置和日志**。先呈现工作模式、策略和外观，进阶参数折叠。权重、输入错误和保存反馈紧邻控件。用户选择主题、时间或系统模式时只展示相关项。日志时间与正文分列，手机上允许上下排列。
4. **反馈**。焦点立即可见，悬停离开立即复位，悬停不得改变选择。滑块和地图跟手，导航短淡变，装饰动画只服务当前焦点。只在可悬停设备上依赖悬停预览，同时保留键盘和触摸入口。菜单关闭归还焦点。减弱动效时直接显示目标状态。
5. **检查并修复**。检查同组边缘、控件中心、标题基线、组内与组间留白、正文对比、长文本、数值位数、键盘焦点、触控热区和滚动到底部的可达性。小屏先重排再收紧，不压缩整页、不裁掉异常信息。修正规则或组件的根因，禁止掩盖检测失败、用全局裁切消除溢出或以旧截图代替新渲染。

## 动效与反馈

| 场景 | 动作与边界 |
| --- | --- |
| 启动、概览、地球 | 首次读取状态时只显示品牌和等待提示，数据就绪即进入主界面。光泽和城市定位脉冲有终点，拖动优先。 |
| 主导航、搜索、城市 | 导航选中背景保持胶囊形，沿等宽标签平移。快速反向从当前位置接续，全程不拉伸、不收腰、不越过目标。导航图标只做轻微等比缩放。切页立即提交目标，搜索结果和城市面板从各自入口折叠展开。输入框与点击热区不跟着漂移。 |
| 测速、核验、停止 | 状态胶囊按任务变形，阶段进度来自宿主。运行中用流光边框突出停止操作。任务回到空闲时短暂消散，粒子不表示成功，结果以文字为准。 |
| 节点、排行、日志 | 列表按位置平滑重排，历史曲线可用键盘或指针读取。数值和选中项始终可辨。果冻回弹由点击触发，划过按钮不触发。 |
| 设置和外观 | 常用设置用层叠卡片，展开高级设置保持焦点。主题用对称镜像过渡，连续操作以最后一次选择为准，不支持视图过渡时直接应用外观。 |

快速反馈用 `--motion-fast`，面板定位用 `--motion-settle`，空间展开用 `--motion-fold`，主题切换用 `--motion-lens`。粒子最多 48 个，620ms 后清除。装饰层不接受指针输入。遵循系统减弱动态效果设置，移除位移、粒子和镜像过渡，保留文字、焦点和进度。

修改交互时在常规验收后运行 `design:motion`，查看 `output/playwright/motion/report.json` 和正常、减弱两组中间帧。检查快速切页、键盘焦点、短时间切回主题以及进度结束的清理。使用 `design:preview` 生成带常驻模拟标识的单文件预览。它只使用已验收前端和内存夹具，生成时移除原生桥接，不能作为真实连接验收。

## 取舍与依据

| 规范 | 对本项目的用途 |
| --- | --- |
| [Fluent 2 布局](https://fluent2.microsoft.design/layout) · [令牌](https://fluent2.microsoft.design/design-tokens) · [字体](https://fluent2.microsoft.design/typography) · [形状](https://fluent2.microsoft.design/shapes) · [可访问性](https://fluent2.microsoft.design/accessibility) | 唯一基础尺度。官方窗口档从 320、480、640、1024、1366、1920 起。项目按实际内容折行，保留更圆的玻璃面板 |
| [Apple 布局](https://developer.apple.com/design/human-interface-guidelines/layout) · [材质](https://developer.apple.com/design/human-interface-guidelines/materials) | 重要信息靠阅读起点，独立考虑宽高，把玻璃留给功能层，保证数据层可读 |
| [Material 3 布局](https://m3.material.io/foundations/layout/layout-overview) · [栅格](https://m3.material.io/foundations/layout/grids-spacing) · [断点](https://m3.material.io/foundations/layout/breakpoints) · [窗口分类](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes) | 参考 600、840、1200、1600dp 对应的单栏与多栏决策，窄窗重排，短窗另处理，不直接换算 Windows px |
| [Carbon 间距](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview) · [2x Grid](https://www.carbondesignsystem.com/building-blocks/foundations/2x-grid/overview) | 现行间距表范围 2–160px，栅格在 320、672、1056、1312、1584px 分别为 4、8、16、16、16 列。借用密集列表的对齐线、固定控件配弹性内容 |
| [Atlassian 间距](https://atlassian.design/foundations/spacing/) | 用邻近、相似和节奏表达层级。其 8px 基准下 0–8px 用于紧凑关系，12–24px 用于一般组合，32–80px 用于大组间留白 |
| [Ant Design 布局](https://ant.design/docs/spec/layout/) · [栅格](https://ant.design/components/grid/) | 参考固定槽宽、可伸缩列与 24 栏比例表达。栅格组件从 576、768、992、1200、1600、1920px 逐级扩展。项目保留 CSS Grid，避免再引入一套断点 |

交互参考与运行依赖分开维护。下列资料只决定动效行为，几何规则仍以上表为准。

- [React Bits 胶囊导航](https://reactbits.dev/components/pill-nav) 和 [Aceternity Tabs](https://ui.aceternity.com/components/tabs) 用于区分停留、选中和点击。导航标签保持稳定。
- [Motion Primitives 数字](https://motion-primitives.com/docs/sliding-number) 与 [上游实现](https://github.com/ibelick/motion-primitives/blob/main/components/core/sliding-number.tsx) 用于等宽数字滚动，沿用项目内已有版本和许可。
- [Cult UI 可展开工具栏](https://www.cult-ui.com/docs/components/toolbar-expandable) 用于理解受控展开。[Animate UI 可访问性](https://animate-ui.com/docs/accessibility) 用于键盘、悬停能力与退出时机。
- [Libraries.dev Metal](https://libraries.dev/metal) 与 [Beam](https://libraries.dev/beam) 只用于主操作反馈。丢失 WebGL 时保留普通按钮和文字状态，遵循[减弱动效原则](https://libraries.dev/accessibility)。
