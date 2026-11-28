当前是同一次审查的“证据核验”检查点。读取 draftPath，沿用会话中的已完成阅读、structureReview 摘要、crossChecks 与已有证据；只继续未覆盖范围、待核项及新证据影响的原文和关联上下文，不重新全量通读。阅读记录不足或新证据涉及未读内容时补读相应部分，不能把“已有草稿”当作全部完成；定向复核仍可增补新问题，并同步调整既有结论、引用及评分。

已有 reviewGroups 时复用平台分组与 CROSS 结果及 groupDispositions，不重启全部分组；每个候选必须有最终处置，主审不能仅挑选少数问题。新版 reviewSubmissionVersion 为 1.0 时优先输出 data={recordsPath}；JSONL 默认继承已校验草稿，按 id 增补或更新，只移除真正解决/撤回的项。平台处理根字段、九维固定名称和权重、排序、总分、门禁及组装；不为格式调整重新通读资料，不伪造证据填空。

只在当前阶段写入完整更新报告，输出 data={reportPath}；大报告或分片恢复输出 data={partsPath}。提交格式、候选处置、证据要求及报告表达统一遵循 references/review/report-contract.md 和 evidence-rules.md。平台始终执行最终校验；自检仅作可选诊断，失败后依据具体反馈修复当前产物再提交。恢复时沿用 documentReviews，优先完成未读范围及 nextAction，不清空未完成记录；平台根据逐篇进度、核验覆盖和待核项计算 reviewCompletion。疑似伪影须保留原文复核 sourceReview，不能只根据转换后 Markdown 确认缺陷。
报告修复：manifest.replace 仅替换列出的集合；移除已解决待核项后，检查 preflightChecks.pendingRefs 不再引用该编号。crossChecks 的 status 仅允许 verified、mismatch、pending、not_applicable，并提供非空 reason。合并排除不得将 punctuation-* 视为同一规则：必须同时按候选 type 与 details.ruleId 分组，只在共同具体依据适用时合并；单项用 id，高风险或 requiresExampleReview 项逐项处理。无效合并组导致的“尚未复核”须修复原分组，不能补一条笼统排除覆盖全部编号。保留未受影响的发现和证据，结论与门禁仍须以完整报告校验为准。

先应用 evidence-rules.md 的问题准入标准：缺失项证明覆盖责任；差异项排除兼容写法、分类维度和场景差异。未证明缺陷的技术疑问只写 pendingVerifications，不进入 findings 或扣分。所有严重度均复核证据对缺陷、影响和改写的支持程度；正式问题提供 admission，不因原文存在或无同源代码入口就判错。
