只解析所选场景和适用路线，读取能力注册表、所选 scenarios、routing 与现有工程约束。保留全部用户场景；有歧义时返回 waiting。输出 data={featureId,scenarioIds}，scenarioIds 必须与任务所选场景完全一致。不要冻结官网或修改工程。

自定义场景（task.scenarioSource=custom）：根据 customScenario 和任务目标生成本轮专属场景，禁止将其仅匹配替换成已有场景。读取所选特性的 scenarios.json，以已有场景结构为参考，选择已注册且就绪的 route 和官网 sources，不新增特性、路线或官网入口。超出能力范围、路线歧义或关键描述缺失时返回 waiting 并提出具体问题。
在当前阶段目录写入 JSON 文件 {featureId,scenario:{...}}，scenario.id 固定为 CUSTOM-S001。必须包含 displayName、route、intentPatterns、sources、criteriaSpec（required 和 conflictProbes）、staticRules、requiredChecks（至少 static、build）、expectedOutcomeTemplates、demoValidation。demoValidation 按能力包契约包含单页布局策略和非空 points，每个验证点含 D01-01 格式 ID、title、execution、criteriaTopics、variants（id、label、parameters）。操作步骤与预期效果要对应用户描述；权限等前置条件作为准备步骤，不扩大业务验证范围。业务预期不伪装成官方规范，criteriaSpec 只列待官网核实的规范主题，不提前编造判据。不要复制无关场景验证点或冲突探针。
输出 data={featureId,scenarioIds:["CUSTOM-S001"],customScenarioPath:"生成的 JSON 绝对路径"}。平台校验并固化到 work/custom-scenario.json 后，后续执行脚本通过 HARMONY_CUSTOM_SCENARIO 环境变量加载该场景；不修改注册能力文件。
criteriaSpec.conflictProbes 可为空数组；非空时每项必须有非空且唯一的 id，不能仅填写 topic/hint。后续 conflictResolutions.probeId 必须引用该 id。
