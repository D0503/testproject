# 报告契约

`review-report.json` 是唯一规范数据源；`review-report.md` 必须由它渲染。契约版本为 `1.1`。模式固定为 `document-review`。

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

`internalConflict.left/right.statement` 必须与对应内部证据的 `claim` 完全一致，两侧引用不同的 target/internal 证据。`scope` 固定包含 `version`、`mode`、`component`、`condition`、`environment`、`lifecycle`，值为原文明确限定的非空字符串或 `null`。`null` 只表示该侧原文没有给出该轴限定，不能解释为“全部”“任意”或通配范围。两侧每个 scope 值必须相同；一侧为 `null` 而另一侧有值也不允许确认。两侧 `outcome` 必须互斥，`location.quote` 必须锚定其中一侧陈述。

状态：`confirmed`、`likely`、`ambiguous`、`version_caveat`、`editorial`、`pending`。

严重度：`Blocker`、`High`、`Medium`、`Low`、`Suggestion`。置信度：`certain`、`high`、`medium`、`low`。

版本范围使用正整数数组 `apiLevels`，数组须非空且无重复。新报告中的 `confirmed/external_technical` 问题须在 finding 中填写被检验主张的 API 级别，并引用至少一条独立外部证据。该证据的 `apiLevels` 须覆盖该问题列出的每个级别，例如主张 `[25, 26]` 可引用覆盖 `[25, 26, 27]` 的证据，只有 `[25]` 不够。仅记录来源明确覆盖的级别，不能从相邻 API 或未知 SDK 到 API 的映射推断。不同级别依赖不同证据时，按实际版本拆分主张。范围无法确认时写入 `pendingVerifications`。 问题或其引用的外部证据提供 `apiLevels` 时，校验器检查对应级别覆盖。历史记录两侧均未填写时，按原 1.1 规则核验外部证据及其版本标注。`apiLevels` 只写入 JSON。

## evidence

每项包含：

- `id`：`EVID-001` 形式的稳定编号。
- `type`：`target`、`internal`、`official_api`、`official_guide`、`sdk`、`build`、`simulator` 或 `device`。
- `source`：绝对路径、规范 URL、SDK 路径或验证环境。
- `locator`：章节、行号、符号或日志定位。
- `claim`：该证据具体支持什么。
- `version`：保留来源的明确版本描述，例如 SDK 版本或官方版本标注。未知时为 `null`。
- `apiLevels`：可选，证据实际覆盖的 API 级别数组。为新报告的外部技术结论提供确认依据时须填写，同时保留 `version` 及证据位置。
- `capturedAt`：官网抓取/验证时间；未知时为 `null`。
- `sha256`：正文、文件或日志哈希；未知时为 `null`。

外部技术事实的 `confirmed` 必须引用至少一个外部独立证据。内部冲突的 `confirmed` 必须引用至少两个目标/内部证据。

## pendingVerifications

每项包含 `id`、`claim`、`reason`、`requiredEvidence` 和 `priority`。优先级固定为 `high`、`medium`、`low`。

## integrationGate

门禁必须由 findings 与证据充分性机械映射：`blocked`、`insufficient_evidence`、`pass_with_warnings`、`pass`。映射顺序见 [质量模型](quality-model.md)，校验器会拒绝不一致的值。

JSON 和 Markdown 中的 findings 统一按严重度 `Blocker > High > Medium > Low > Suggestion` 排序；同一严重度保持输入顺序。渲染器不得筛除、隐藏或按“关键/次要/提示”分组。排序不参与 `integrationGate` 计算。

## 文件输出

报告始终落盘到 `<交付目录>/<特性ID>/`，与同特性的开发和设备验证报告同目录。交付目录默认是本次执行开始时的当前工作目录；用户指定时使用指定根目录。渲染器通过 `--feature <特性ID>` 追加特性子目录，不从输入文件名推测特性。目录中固定生成：

- `review-report.json`
- `review-report.md`
官网快照与预检材料存于本轮临时目录；必要摘录与来源哈希写入报告，交付前清理，不在特性交付目录保存过程证据。

本地输入不复制，只在报告中记录绝对路径和 SHA-256。不得修改原始 Markdown。
重复运行覆盖上述固定报告；不得删除或覆盖未知用户文件。
