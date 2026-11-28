# 报告契约

`review-report.json` 是唯一规范数据源；`review-report.md` 必须由它渲染。契约版本为 `1.1`，模式固定为 `document-review`。

结构参考 [文档审查报告模板](../../assets/report-template/review-report.md)。各问题补充发现日期、官网修复状态、状态记录日期及四维问题分类，字段规则见 [问题记录字段](../issue-record-fields.md)。四维问题分类与原九维评分分别维护，原评分和门禁契约不变。

## 顶层字段

```json
{
  "reviewVersion": "1.1",
  "mode": "document-review",
  "input": {},
  "sourceIntegrity": {},
  "verdict": {},
  "integrationGate": "pass_with_warnings",
  "dimensions": [],
  "findings": [],
  "evidence": [],
  "pendingVerifications": []
}
```

这些字段必须全部存在，不允许使用另一套旧报告字段代替。

## input 与 sourceIntegrity

`input` 至少包含：

- `kind`：`file`、`directory` 或 `url`。`source-manifest.json` 不是外部输入类型；URL 快照目录可在内部使用完整性索引。
- `value`：绝对路径或请求 URL。
- `reviewedSources`：本次实际审查的来源数量。

`sourceIntegrity` 至少包含：

该字段仅用于结构化 JSON 与内部来源校验；面向用户的 Markdown 报告不展示“源完整性”章节、内部快照索引状态或该字段的 warnings 列表。实际审查范围及与结论有关的证据限制仍在相应位置说明。

- `status`：`verified`、`partial` 或 `failed`。
- `manifestUsed`：布尔值。
- `items`：每个输入快照的路径/URL、SHA-256 与抓取元数据。
- `warnings`：字符串数组。

未知官网抓取时间必须为 JSON `null`，不能用本地文件时间填充。

## verdict 与 dimensions

`verdict` 包含 `label`、`score`、`summary`。`label` 使用质量模型固定枚举；九个维度都可评分时，`score` 是按权重加权并四舍五入的整数，否则为 `null`。

`dimensions` 必须恰好包含九项。每项包含 `id`、`name`、`weight`、`score` 和 `notes`。ID、权重和顺序遵循 [质量模型](quality-model.md)。

## findings

每项至少包含：

```json
{
  "id": "DOC-001",
  "title": "简短标题",
  "dimension": "consistency",
  "issue": { "dimension": "准确性" },
  "status": "confirmed",
  "severity": "High",
  "confidence": "certain",
  "integrationAffecting": true,
  "coreTechnicalClaim": true,
  "claimScope": "internal_consistency",
  "location": {
    "source": "绝对路径或规范 URL",
    "section": "章节",
    "line": 45,
    "quote": "必要的短摘录"
  },
  "claim": "被检验的明确主张",
  "analysis": "为什么构成问题",
  "evidenceRefs": ["EVID-001", "EVID-002"],
  "internalConflict": {
    "subject": "两个原文共同讨论的最小主体",
    "left": {
      "evidenceRef": "EVID-001",
      "statement": "第一侧证据中的原子主张",
      "scope": {
        "version": "API 26",
        "mode": "disable",
        "component": "组件级开启",
        "condition": null,
        "environment": null,
        "lifecycle": null
      },
      "outcome": "组件级开启不生效"
    },
    "right": {
      "evidenceRef": "EVID-002",
      "statement": "第二侧证据中的原子主张",
      "scope": {
        "version": "API 26",
        "mode": "disable",
        "component": "组件级开启",
        "condition": null,
        "environment": null,
        "lifecycle": null
      },
      "outcome": "组件级开启仍生效"
    },
    "incompatibility": "同一条件下两个结果不能同时成立"
  },
  "impact": "对开发者或接入的影响",
  "recommendation": "可执行的修改建议",
  "suggestedRewrite": "可选建议改写"
}
```

`claimScope` 固定为 `internal_consistency`、`external_technical` 或 `editorial`。`suggestedRewrite` 可省略。`internalConflict` 仅用于且必须用于 `confirmed/internal_consistency`；其他 finding 不得携带。

`internalConflict.left/right.statement` 必须与对应内部证据的 `claim` 完全一致，两侧引用不同的 target/internal 证据。
`scope` 固定包含 `version`、`mode`、`component`、`condition`、`environment`、`lifecycle`，值为原文明确限定的非空字符串或 `null`。
`null` 只表示该侧原文没有给出该轴限定，不能解释为“全部”“任意”或通配范围。两侧每个 scope 值必须相同；一侧为 `null` 而另一侧有值也不允许确认。两侧 `outcome` 必须互斥，
`location.quote` 必须锚定其中一侧陈述。

状态：`confirmed`、`likely`、`ambiguous`、`version_caveat`、`editorial`、`pending`。

严重度：`Blocker`、`High`、`Medium`、`Low`、`Suggestion`。置信度：`certain`、`high`、`medium`、`low`。

## 问题准入记录

新预检声明 findingAdmissionVersion:"1.0" 时，平台将该标记写入报告，每个正式 finding 必须提供 evidence-rules.md 定义的 admission 对象。所有严重度统一校验；pending 状态只允许出现在待核集合，不允许作为正式 finding。历史未启用标记的报告仍可读取。ambiguous/likely/version_caveat 不能代替缺陷成立依据；待核疑问不得进入扣分说明。结构校验不会自动证明语义成立。

## evidence

每项包含：

- `id`：`EVID-001` 形式的稳定编号。
- `type`：`target`、`internal`、`official_api`、`official_guide`、`sdk`、`build`、`simulator` 或 `device`。
- `source`：绝对路径、规范 URL、SDK 路径或验证环境。
- `locator`：章节、行号、符号或日志定位。
- `claim`：该证据具体支持什么。
- `version`：明确版本；未知时为 `null`。
- `capturedAt`：官网抓取/验证时间；未知时为 `null`。
- `sha256`：正文、文件或日志哈希；未知时为 `null`。

外部技术事实的 `confirmed` 必须引用至少一个外部独立证据。内部冲突的 `confirmed` 必须引用至少两个目标/内部证据。

## 审查完成与续做记录（新版预检）

预检声明 `reviewCompletionVersion:"1.0"` 时，在 metadata 中提交 `documentReviews:[{id:"预检 documents 的文档ID",status:"reviewed|partial|unreviewed|blocked",note:"实际阅读范围与结论",nextAction:"剩余工作"}]`。reviewed 仅表示已阅读该篇全部确认范围，不代表全部技术主张已验证；其他状态必须写 nextAction。遗漏文档按 unreviewed 处理，不从 findings 数量或纳入范围推断阅读完成。恢复时保留此前记录并更新实际推进部分；metadata 中 documentReviews 按完整数组替换。

平台计算 `reviewCompletion`，模型不得自行声明完成。只有逐篇阅读完成、无缺失资料、无未复核候选、无待核项、无 limited 结构检查且报告校验通过才为 completed；来源完整性失败或全部文档阻塞时为 blocked；其余为 partial。评分、integrationGate 与完成状态分别表达。未完成记录随报告保留，下一检查点读取 documentReviews、reviewCompletion、crossChecks 和 pendingVerifications 续做；提交报告不等于全部审查完成。旧预检不追溯要求该字段。

预检声明 `sourceReviewVersion:"1.0"` 时，conversion-artifact / requiresSourceReview 候选，以及抓取或 HTML 转换资料中拟确认的代码格式候选，须在对应 preflightChecks 中提供 `sourceReview:{result:"original_issue|tool_artifact|unresolved",observation:"转换结果与原文的具体对照",format:"raw_response|original_html|official_page",evidenceRefs:["E-原始证据"]}`。未经抓取转换的本地原始 Markdown 不额外要求网页证据。已复核的证据必须在 evidence 中有来源、capturedAt 和 sha256；平台校验引用及元数据，内容是否支持判断仍由审查者负责。原网页重新抓取与冻结快照时间不同须注明，不能将当前网页当作历史快照的原文。无原文或不能排除转换影响用 unresolved，并将该候选置 pending、关联待核项。工具伪影用 excluded，不保留为文档 finding；原文问题用 confirmed 并关联 finding。不得用转换后的同一份 Markdown 充当原文复核证据。

## pendingVerifications

每项包含 `id`、`claim`、`reason`、`requiredEvidence` 和 `priority`。优先级固定为 `high`、`medium`、`low`。

## integrationGate

门禁必须由 findings 与证据充分性机械映射：`blocked`、`insufficient_evidence`、`pass_with_warnings`、`pass`。映射顺序见 [质量模型](quality-model.md)，校验器会拒绝不一致的值。

JSON 和 Markdown 中的 findings 统一按严重度 `Blocker > High > Medium > Low > Suggestion` 排序；同一严重度保持输入顺序。渲染器不得筛除、隐藏或按“关键/次要/提示”分组。排序不参与 `integrationGate` 计算。

## 文件输出

### 平台逐项记录协议（优先）

预检 `reviewSubmissionVersion:"1.0"` 时，质量和证据阶段均可提交 `data={recordsPath:"/绝对路径/review-records.jsonl"}`，与 draftPath/reportPath/partsPath 三选一。文件总量不超过 32 MiB，每行不超过 64 KiB，空行忽略。每行是一个完整 JSON 对象：`{kind:"findings|evidence|pendingVerifications|crossChecks|preflightChecks|documentReviews|groupDispositions|dimensions",value:{id:"稳定ID",...}}`。相同集合、相同 id 后续记录更新该项，其他项保留。质量从空报告组装，证据默认继承质量草稿。`{kind:"remove",collection:"pendingVerifications",id:"PV-002"}` 仅删除该项，无需模型重新列举完整保留集合；失效引用仍须据真实结论更新，平台不会偷偷清除语义关联。

根字段用 `{kind:"metadata",value:{verdict:{summary:"实际结论"},structureReview:{...}}}` 提供必要语义摘要。九维每项只提供 id、score、notes；固定顺序、名称、权重、输入范围、加权总分、门禁、结论标签和报告组装由平台计算。分数未知仍显式 null，不由平台猜测；未知维度、错误状态、缺少证据和未处置候选仍须修复。JSONL 语法错误定位到具体行，恢复时只修该行或追加更正记录，不能通过重写格式丢失既有发现。既有完整 JSON/分片协议继续兼容，旧绑定快照不启用新协议。

### 分组审查交接

JSONL 的 preflightChecks 兼容公共契约中的批量排除：`{kind:"preflightChecks",value:{ids:["PRE-001","PRE-002"],status:"excluded",reason:"共同适用的具体依据",sourceReview:{...}}}`。ids 至少两个且互异，不同时提供 id。平台按完整 ID 集合匹配增量更新（顺序不影响匹配），保留批量原形，交给同类、同规则、低风险及原文复核门禁校验，不能提前展开来绕过条件。撤回整批用 `{kind:"remove",collection:"preflightChecks",ids:["PRE-001","PRE-002"]}`；需改为逐项处置时先撤回原批，再提交各项，避免重复覆盖。其他集合仍须提供 id。旧绑定接收器若未声明该兼容能力，平台提示使用逐项 id；格式恢复应保留原发现、证据和实际阅读记录。

新预检声明 reviewGroupingVersion 2.0 时，平台先运行 PLAN 规划单元。模型读取全部确认资料的 ID、标题、篇幅、目录摘要，必要时定向读原文，根据规模、主题关联及上下文负担自行确定组数和分工；不预设六组或每组固定篇数，组数可为一组或超过六组，不按进程并发数决定组数。每篇资料恰有一个主读组，方案必须说明整体及各组依据；平台拒绝空组、遗漏、重复及未知 ID，通过后按顺序生成稳定 G01…编号并派发。PLAN 不产出技术结论或完成阅读声明；无效方案不能进入分组审查。方案与原始记录持久化并校验哈希，恢复复用完成规划，不重新分组或丢弃已完成组。

随后由平台调度文档主读组、1 个 SDK 核验组和 1 个跨组复核组。单任务目前最多 2 个并发且共享平台执行名额，分组数与并发数分别控制；模型 task 工具继续禁用，不能递归委派。各组独立目录、会话与每次尝试的数据库，只读资料与 SDK，网络取证由主审统一使用既定预算。平台以确认资料哈希、SDK 声明哈希、模型及绑定版本固定台账；只复用校验通过的完成组，失败/部分完成组恢复到新尝试目录，原始结果不覆盖。SDK 不可用必须记录原因及待核，不能以索引成功宣称核验成功。旧 1.0 预检按原绑定实现恢复，不强制迁移既有方案。

组内稳定编号只在本组有效。主审逐条提交 groupDispositions，id 为 `G01/DOC-001`、`SDK/DOC-001`、`CROSS/DOC-001` 等完整候选引用，status 为 retained/excluded/pending，附具体 reason；retained 须关联 findingRefs，pending 须关联 pendingRefs。多个候选可经亲证合并到同一个最终 finding，不按候选数量重复扣分；excluded 不关联交付问题。平台校验全部候选已处置；高风险还须经 CROSS 对照原文。分组结果只是候选，证据、作用域及最终结论仍沿用同一严格标准。

SDK 组逐个文件记录 sdkChecks；verified 必须关联同文件路径、SHA-256、版本及定位的 SDK 证据。主审在证据阶段补完组内 pending 文件时，可追加 `{kind:"sdkResolutions",value:{id:"SDK-0001",status:"verified",note:"实际补核内容",evidenceRefs:["EVID-001"]}}`，并提交对应 SDK evidence。平台保留原始组内结果，计算续核后的覆盖状态；无有效证据不能移除 SDK 待核。SDK 不可用时不提供虚构的续核记录。

报告始终落盘到 `<交付目录>/<特性ID>/`，与同特性的开发和设备验证报告同目录。交付目录默认是本次执行开始时的当前工作目录；用户指定时使用指定根目录。渲染器通过 `--feature <特性ID>` 追加特性子目录，不从输入文件名推测特性。目录中固定生成：

- `review-report.json`
- `review-report.md`
官网快照、原始响应、预检材料和续做记录保存在任务工作目录，由平台按任务生命周期管理；未完成审查不得清理恢复所需材料，模型不得自行删除。必要摘录与来源哈希写入报告，特性交付目录不复制整套过程材料。

本地输入不复制，只在报告中记录绝对路径和 SHA-256。不得修改原始 Markdown。
重复运行覆盖上述固定报告；不得删除或覆盖未知用户文件。

## 审查范围与核验覆盖（平台生成）

完整报告序列化后不超过 64KB 时可直接提交一个 JSON：质量阶段为 `data={draftPath}`，证据阶段为 `data={reportPath}`。完整报告包含全部保留的结论、证据和核验记录，不与前序草稿隐式合并；空数组表示清空。超过该大小、已有分片或中断恢复时沿用 `data={partsPath}`，按 id 合并增量，集合替换使用 `replace`。分片清单为 `{parts:[{kind:"metadata",path:"/绝对路径/meta.json"},{kind:"findings",path:"/绝对路径/findings.json"}]}`；metadata 是根字段对象，其他 kind（dimensions/findings/evidence/pendingVerifications/crossChecks/preflightChecks）是数组，每文件最多 20 项且不超过 64KB，建议约 32KB。恢复时复用完整文件，修复不完整文件，不为换格式重写已有工作；超长 JSON 使用 read 分段或 extract-json.mjs 提取字段。两种方式共用预检处置、覆盖、证据和最终契约校验；直接提交不能绕过核验要求。模型自检仅为可选诊断，正常情况下直接提交。需要诊断时，完整报告用 `precheck-review-report.mjs --report <文件>`，分片自检用 `--manifest <清单> --base <前序草稿>`，两种模式均传入本轮 preflight、inventory 和 scope（后两项存在时）。

新任务附带 `reviewScope` 和 `reviewCoverage`。`reviewScope.documents` 记录用户选择的文档、类型及 included/missing；只有实际抓取的文档计入审查来源数。范围外证据页面不自动计入已审查文档。抓取失败保留缺口。

prepare 阶段生成 `reviewScopePath` 和 `inventoryPath`，后者从审查输入提取 API、枚举和模板术语候选，并保留来源与行号。它不是完整语义审查的证明，也不直接产生技术问题。

质量与取证阶段使用 `crossChecks` 数组（分片模式为同名分片）逐项记录技术核验候选结果：

覆盖统计区分未复核和已复核待核：无 crossChecks 记录的候选为 `status: "unreviewed"`、`modelStatus: "unrecorded"`，表示尚未提交逐项判断，不等于已判断证据不足。模型明确 pending，或已有判断但程序发现证据/版本缺口的候选才为有效状态 pending。`reviewCoverage.unreviewed` 与 `reviewedPending` 分别计数，`unresolved` 为两者总数；旧字段 `pending` 保持未解决总数语义以兼容旧调用，`checked` 为有效结论数。报告与网页分开展示两类，既有关键项门禁不变，历史报告不自动改写。

预检的格式、结构、上下文等候选用 `preflightChecks` 数组（分片模式为同名分片）处理。`preflightDispositionVersion: "1.0"` 的新预检要求覆盖每个 PRE 编号，逐项记录为 `{id, status: "confirmed|pending|excluded", reason, findingRefs?, pendingRefs?}`。确认项必须关联 `findings`，待核项必须关联 `pendingVerifications`；排除项只写内部依据，不关联交付集合。确认问题和待核项保留逐项记录；多个同类缩进候选可以关联同一个问题，保留代表性原文、证据及范围说明。同类同规则的低风险格式排除可合并为 `{ids:["PRE-001","PRE-002"],status:"excluded",reason:"共同的具体排除依据"}`，不另写每项正常理由。仅限 code-formatting-anomaly、unlabeled-code-fence 和 punctuation-*；高优先级及 requiresExampleReview 候选仍逐项处理。平台展开 ids 逐项检查覆盖与重复编号，反馈保留对应关系，未知、遗漏或重复候选仍会报错；普通规范偏差一般用 `editorial / Suggestion`，不要作为技术错误；ArkTS/TS 默认每层两空格，不能仅因整段一致使用四空格而排除，续行、有意对齐或抓取失真须说明具体依据。未处理、无依据或引用无效会反馈模型修复；无法确定时保留待核，不编造结论。内部台账保留在阶段 `validation-feedback.json`，从正式报告 JSON 移除，Markdown 不展示排除项。历史未声明该版本的预检不追溯强制校验。

```json
[{"id":"RC-0001","status":"pending","reason":"需核对同版本 API 声明","evidenceRefs":[],"findingRefs":[]}]
```

核验可指定 focus:"mechanism|signature|version|terminology"，分别表示机制、接口签名、版本、术语；默认 API/枚举为 signature，术语为 terminology。机制证据只能支持机制判断，不能据此宣称某版本的签名成立。verified 关联独立官方或 SDK/构建证据；签名和版本层级需明确版本，不得从目标文档或其他功能推填。证据或版本不足时，平台保留模型原判断，另标程序检查未通过并列为待核，不因此使执行失败。confirmed 技术问题的证据及版本要求仍按原报告契约执行。
平台按候选风险分级：权限、版本和强制前置条件优先；构造调用、局部函数先判断是否属于系统 API。可用 priority:"high" 和 priorityReason 提升优先级。普通覆盖缺口列为中优先级 PV-COVERAGE，不单独导致 insufficient_evidence；关键待核或所选文档缺失才影响门禁。已有模型待核项保持原判。不要声称完成全部语义审查；发现独立新问题必须增补 finding。
平台收到 evidence 结果后始终执行最终校验，不依赖模型是否调用自检或自检是否通过。校验失败时，模型依据平台返回的具体错误和 `validation-feedback.json` 修复当前阶段产物及关联引用后重新提交；无需强制调用自检。可选自检在任务工作区内执行，与平台共用组装、覆盖和报告校验。程序提示允许作为待核交付，不要编造版本或删除模型判断来消除提示。

报告表达要求：固定字段按现有契约完整保留（验证方式、日期、官网修复状态、维度、状态/严重度/置信度、位置、原文、被检验主张、证据等），不要删除或改名。自由文本按职责书写：claim 只写待检验的具体主张；analysis 只解释证据如何支持或限制结论；impact 只写实际后果；recommendation 写可执行修改；suggestedRewrite 仅在确有可直接采用的改写时填写，避免重复建议。不要在标题、claim、analysis、impact 中重复整段现象或原文。最终报告只陈述最终事实和证据边界，不写“本检查点新增”“本会话累计”“上一轮保持”等执行过程；抓取失败可以概括为“官方页面未取得，仍缺少某项依据”，详细尝试记录留在执行日志。维度评分说明用一两句说明扣分依据并引用问题编号，避免重述问题全文。待确认项仅写未解决事实、对结论的影响和所需证据，不重复列举全部候选。不得因简化文字而提升状态、补造事实或删掉未解决问题。完整覆盖记录和证据元数据保留在 JSON，Markdown 正文采用摘要。

文档命名：正文使用来源文档的正式标题，不得用 URL 路径标识或内部简称代替。比如 bpta-always-on-market-watch 对应的文档应写实际标题（如《桌面盯盘开发实践》），不要写“bpta”；guide、UX、API 也优先写明确文档名。若不能确定正式标题，用“实践文档”等清晰类别称谓，不要猜造标题。原文引文、代码、URL 及证据定位保持原样，不为统一称谓而改写。

问题字段规则（以本条为准）：每条 finding 必须由模型提供 issue.dimension，限“完整性 / 清晰性 / 准确性 / 规范性”，按问题实质判断，禁止留空或写“待分类”；它与 finding.dimension 的内部九维评分归属是两个字段。finding.status、severity、confidence 也必须按证据强度、影响及确定性逐项判断，不能使用统一默认值。平台负责把 discoveredAt 与 officialFix.recordedAt 登记为本次报告生成当天（Asia/Shanghai），初始官网修复状态统一登记为“未修复”，不要求模型猜日期或官网修复进展。正文只展示验证方式、发现日期、官网修复状态、状态记录日期、模型判断的四类维度和状态/严重度/置信度；不展示“官网状态依据”和“审查评分维度”，内部九维评分与完整跟踪元数据仍保留。初始“未修复”是问题登记状态，不能据此声称已完成官网复查。

## 文档框架与结构覆盖摘要

新规则要求提交顶层 `structureReview`（分片模式放在 metadata），格式与三类 ID 见 [随文审查规则](structure-review.md)。它是一个小对象，不新增分片种类；证据阶段沿用或整体替换。校验版本、三类覆盖、状态、说明和问题/待核引用，摘要不单独参与评分或门禁。历史报告可省略该字段；存在时必须符合契约。已检查不等于无缺陷或穷尽语义覆盖。

预检声明 `structureReviewVersion: "1.1"` 时，平台最终检查（以及可选自检）均要求摘要存在，防止整体遗漏；旧预检不追加要求。摘要内部允许未充分检查并如实说明，不强制额外取证。

当前摘要版本为 `1.1`，仅包含章节职责一致性、标题命名一致性、内容汇总完整性；历史 `1.0` 十类摘要继续支持校验及渲染，新预检不接受旧版摘要替代。

### 覆盖统计与排除边界

reviewCoverage 分列 verified（已核验）、mismatched（发现差异）、excluded（排除）、reviewedPending（待核）、unreviewed（未审查）；checked 仅为已核验与发现差异之和，assessed 包含合理排除。不得用 assessed 或“逐项记录齐全”表述全量技术主张通过。

crossChecks 的 reason 必须说明实际检查的主张及其边界。focus=signature 只能支持签名结论，不代表坐标系、返回语义、单位、适用条件或示例均一致。总结和维度说明只能覆盖实际核对的主张；有范围缺口应说明限制，不得宣称全部技术主张一致。

以“通用、非特性、非系统接口”等理由标记 not_applicable 时，必须附 exampleReview 字符串，记录示例参数、单位、字面量及路径的实际检查结果；没有完成则记 pending。排除独立签名取证不能排除示例正确性。新语义预检候选 details.requiresExampleReview=true 时，excluded 记录也必须提供 exampleReview，解释原文条件或对照结果，不能仅写“与特性无关”。

## Markdown 展示边界

Markdown 不展示“审查完成状态”“分组审查与独立复核”“原文与转换伪影复核”章节及其过程记录。reviewCompletion、groupReview、sourceIntegrity.artifactReviews 仍完整保留在 JSON 中用于校验与续做；实际审查范围、问题及必要的待核事实照常展示。
