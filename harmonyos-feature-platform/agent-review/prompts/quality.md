当前是完整文档审查的“质量审查”检查点。读取 preflightPath 和实际审查范围。上下文存在 reviewGroups 时，平台已完成独立分组、SDK 核验及跨组复核：读取 aggregatePath、各组结果及 CROSS 结果，复用各组已完成的阅读和证据，不再全量重读；高风险候选必须定向亲证原文。SDK unavailable 不能宣称核验通过。每个分组候选都须在 groupDispositions 中明确保留、合并到同一问题、排除或待核；排除必须有实质依据，不能按数量截断或仅保留 High。各组编号互相独立，以 groupId/itemId 追溯，再整合成最终稳定编号，不能直接拼接后计分。首次审查未分组时读取全部已选文档；恢复时继续未完成部分。按公共规则完成内部质量、跨文档比较及必要的同版本取证；新证据仍可产生新问题，不把分组清单当发现边界。

只在当前阶段写入草稿，输出 data={draftPath}；大报告或分片恢复输出 data={partsPath}。完整 JSON、分片、预检候选处置和技术核验记录统一遵循 references/review/report-contract.md，不在本阶段重复定义。草稿保留全部已有结论、证据及未完成范围，供下一检查点续接。新版预检须按 documentReviews 记录每篇实际阅读进度与续做动作；疑似伪影按 sourceReview 对照原始响应或 HTML，无法核对则保留待核。纳入范围、报告已提交与审查完成分别表达。

预检 reviewSubmissionVersion 为 1.0 时优先输出 data={recordsPath}：逐项 JSONL 记录交给平台组装，省去根字段、名称、权重、加权总分、门禁、清单分片和集合全量替换。只提供语义结论、证据、九维 score/notes、结构检查与 verdict.summary。恢复时按 id 更新；移除已解决项用 remove 记录。不要为了格式重写整份报告；平台不替你决定技术结论、严重度、证据或评分。

先应用 evidence-rules.md 的问题准入标准：缺失项证明覆盖责任；差异项排除兼容写法、分类维度和场景差异。未证明缺陷的技术疑问只写 pendingVerifications，不进入 findings 或扣分。所有严重度均复核证据对缺陷、影响和改写的支持程度；正式问题提供 admission，不因原文存在或无同源代码入口就判错。
