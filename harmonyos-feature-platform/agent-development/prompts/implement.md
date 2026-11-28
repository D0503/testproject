只实施代码，使用上阶段本轮判据、冻结官网及示例。先读取所选能力包的 routing、场景及工程约束，再遵循官方实施流程；标准场景由平台确认，不再依赖前序模型解释路线。改代码前用 snapshot-project-files.mjs 建立基线并登记计划，改后保存 applied 实施记录。Demo 创建于本轮交付目录；
只修改授权工程，不安装、不操作设备。完成 applied 实施记录后，平台按工程分别执行真实 Hvigor 构建（同一工程多个场景共用）；只有编译通过才允许完成实施阶段。若平台返回编译错误，依据日志及冻结官网修复授权工程，更新 applied 记录中的实际位置和变更范围，保留原始 baseline 与判据，再提交本阶段结果；不要重复手动运行构建。输出 data={project,baselines:[{scenarioId,path}],implementations:[{scenarioId,path}]}。
平台针对全部场景校验真实代码、来源、基线与实施记录，再执行真实编译；静态门禁不能替代编译。编译不依赖设备连接，未配置签名时允许未签名构建，设备签名确认仍在运行验证阶段。

默认全部场景复用同一个 Demo。仅当场景的工程结构、依赖、配置或生命周期无法兼容复用时，允许拆成 D01、D02 等多个独立 Demo；不要为了每个场景方便而重复创建工程。拆分时输出 data={demos:[{demoId:"D01",project:"绝对工程路径",scenarioIds:["场景ID"],reason:"无法复用的具体原因"},{demoId:"D02",project:"绝对工程路径",scenarioIds:["场景ID"],reason:"无法复用的具体原因"}],baselines:[{scenarioId,path}],implementations:[{scenarioId,path}]}。编号从 D01 连续递增；每个场景必须且只能归属一个 Demo，全部工程位于本轮交付目录且互不嵌套。各场景的 baseline 和 applied 记录必须对应所属工程。平台逐工程编译，全部通过后才进入运行验证。现有工程任务仍只操作用户授权工程。
