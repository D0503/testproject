# 可选系统导航动作

旧 `launch/tap/swipe/input/wait` 的默认行为保持不变。导航文件可以显式增加 `home/back/longPress/drag`，不使用这些动作时不执行系统手势、长按、拖拽或 HDC 按键。

手势动作必须提供非空 `expectPage`，取自实际组件树且能区分目标界面。长按以 `locator:{by:"id|text|type",value:"..."}` 或截图确认的归一化 `position:[x,y]` 定位；拖拽以 `locator` 或 `from:[x,y]` 定位，`to:[x,y]` 表示目标。比例均为 0～1。每步读取组件树边界并保存前后证据，边界或目标无法确认时停止。

`home` 从底部快速上划，不停顿；`back` 默认从左边缘内划，可用 `edge:"right"` 改为右边缘。只有显式 `allowKeyFallback:true` 且手势未达目标时才检查当前设备 UiTest `keyEvent` 支持，尝试 Home/Back 并重新检查目标。按键不是无条件执行的第二次返回。

新增动作无法确认成功时输出 `status:"waiting"`、`requiresUserAction:true` 和具体原因，后续导航与截图停止，runtime/visual 记录 blocked。执行 Agent 应据此返回阶段 waiting，等待用户协助后重新检查现场。此能力不增加所有特性必须通过的桌面检查；互动卡片专属编排见对应能力包。

## 连续执行与取证

沿用 schemaVersion:"1.0"，一份 steps 在脚本内依次执行，不在动作之间等待模型。每批最多 20 步，命令或断言失败时停止并保留已有证据；不自动重放动作。UI 命令超时为 15 秒。未知入口处分批读取截图再规划。

- `home/back` 显式 `method:"key"` 时直接调用所选设备的 UiTest Home/Back，支持探测每批复用。可带 `expectPage`；无可靠组件树标识时必须 `captureAfter:true` 留图待判断。默认仍走原有手势路径。
- `tap` 可用 `position:[x,y]` 表示刚读取截图确认的**像素坐标**；原 `longPress/drag` 仍使用 0～1 比例，不能混用。
- 动作可用 `settleMs:0～5000` 等待稳定、`captureAfter:true` 留图；独立截图为 `action:"screenshot"`。
- `action:"sampleScreenshots",count:2,intervalMs:200` 连续取样：count 为 1～20，intervalMs 为 50～5000，总间隔不超过 30 秒。间隔指上次截图完成后的等待；实际截图时间见证据，不能假定为精确帧率。

首次构建安装仍走原验证入口；后续用同一入口加 `--navigation-only --navigate <文件> --device <已选序列号>`，不传构建/安装参数且不含 launch。纯取证直接进入设备执行，不扫描工程源码、SDK 或静态规则，也不重新校验实施基线。它写入独立的 navigation-batch.json 和截图，保留原场景报告。读取截图并形成判图结论后，再沿用 observations/judgment 汇总场景报告。

```json
{"schemaVersion":"1.0","steps":[
  {"stepId":"desktop","action":"home","method":"key","captureAfter":true},
  {"stepId":"next-page","action":"swipe","from":[800,1000],"to":[200,1000],"settleMs":800,"captureAfter":true},
  {"stepId":"observe","action":"sampleScreenshots","count":3,"intervalMs":300}
]}
```

示例坐标须按实际设备截图调整。取证成功不代表桌面卡片存在或场景验证通过。

普通验证入口在同一特性输出目录保存 installation-state.json：实际 HAP/HSP 内容、设备及应用安装更新时间一致时复用安装，保留当前界面；显式 launch 只启动 Ability。换设备、包变化、应用卸载或外部重装时重新安装。复用安装仍需逐场景完成运行观察与判图。
