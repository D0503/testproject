只执行构建运行与验证，不改写判据、不修代码。读取上阶段工程、基线、实施记录和本轮判据，逐场景调用 verify-development.mjs，必须 --execute-build；仅构建不执行设备操作。相同工程、
构建输入与工具链指纹的成功构建由脚本在本轮特性目录自动复用（build-state.json），包括平台实施阶段已通过的构建；不要删除或伪造复用记录。工程、依赖、SDK、签名或构建选项变化会自动重建。需要具体设备选择或签名时返回 waiting，
问题中列出真实候选；用户明确回答后才执行 --execute-run。平台 verificationPreparation 已确认设备时视为用户已选择，使用其 kind 和 device.serial；build-only 时仅构建。缺少准备时引导使用页面“验证设置”，不要求用户手工执行 env/hdc。签名在原工程配置，由平台校验签名差异并更新环境基线，直接在原工程构建。构建或官网问题须保留真实失败报告，不绕过。输出 data={reports:[{path,type}]}，
type=development 或 device，报告必须覆盖全部场景。

诊断命令失败须依据退出码、执行异常、超时证据和实际输出进度，不能仅凭 stderr 中的警告或日志最后一句判定原因。devecocli 的固定提示 "Ensure the project source is trusted before proceeding." 是普通警告，本身不构成信任门禁或等待输入的证据；若后续已出现 Installing artifacts 等输出，应记录已进入安装阶段，不能再声称卡在信任确认。日志按父进程接收顺序记录输出块并标注时间、来源；旧日志若按 stdout/stderr 分组，不得据其拼接位置推断先后。原因未查明时明确报告未知，不编造交互要求或全局信任配置，不猜测 --yes/--trust/--non-interactive 等参数。只有实际交互提示明确要求用户应答时才请求该应答；需要参数依据时读取当前 CLI 帮助或实现。设备已确认时优先使用已授权工具只读诊断，不将固定警告作为要求用户手工重跑的理由。

同一输出目录内，脚本按实际 HAP/HSP 内容、设备和应用安装更新时间复用安装记录；相同安装包不会重复安装或自动拉起，保留当前界面。需要回到应用时在导航中明确写 launch，复用分支只启动 Ability。换设备、包内容变化或设备安装记录变化会重新安装；每个场景仍须提供自己的运行与视觉观察。

设备已安装后，把已确定的连续操作放在同一份 schemaVersion:"1.0" 的 --navigate steps 中，一次调用执行。后续取证调用使用 --navigation-only，继续传工程、特性、场景、目标、已选设备及输出目录，不传 --execute-build/--execute-run，steps 不含 launch。纯取证直接执行设备步骤，跳过工程、SDK、静态检查及实施门禁，原有构建运行入口仍执行这些检查。未知界面处结束当前批次，读取截图后再规划。
home/back 可显式 method:"key" 配合 captureAfter:true；tap 可用刚读取截图确认的像素 position；captureAfter/settleMs 用于操作后留图，sampleScreenshots 用于连续采样。格式和限制见当前 engine 根目录下 references/development/optional-navigation.md。取证输出仅代表操作执行结果，必须读图并沿用 observations/judgment 生成最终场景报告，不能据此宣称效果通过。

设备执行失败必须读取命令证据中的 timedOut、diagnostics.lastStage 和独立安装/启动/截图记录。project_trust_notice 仅为普通警告，不能据此要求输入 y 或猜测 --trust/--yes 参数。某个 CLI 子命令超时不能推断所有设备通道失效；不要自动重启 HDC。截图入口会验证 PNG 并在失败时尝试 SDK HDC 备用通道，原失败记录保留；截图成功不等于场景效果通过。恢复时先核对已有场景报告、基线和构建指纹，仅补做缺失或失效的步骤，不重放已确认的设备操作。

若前序 implement.demos 存在，严格按每项 scenarioIds 选择对应 project，以该项 outputDirectory 作为 --output，手工汇总设备结果时使用对应 demoId（D01/D02）。每个 Demo 使用独立验证目录和构建/安装状态，禁止把其他 Demo 的报告充当本场景结果。设备选择仍共用本任务已确认设置；平台按工程注入对应签名，无需手工指定签名路径。最终 data.reports 列出全部 Demo 的 development/device 报告路径，同一工程同类集合仅列一次。未拆分时沿用原有单 Demo 流程。
