# 从官网文档接入新能力包

在 Skill 根目录运行以下命令。输入为特性名称、要支持的效果及至少一条具体的华为开发者官网网页或官方 Markdown 链接。把同一 Kit 下的目标限定到实际需要支持的能力。

### 探索并生成草稿

    node scripts/onboard-capability.mjs draft \
      --name '新特性名称' --id new-feature \
      --goal '要实现和验证的具体效果' \
      --url '<第一个官网文档 URL>' \
      --url '<第二个官网文档 URL>' \
      --out '/tmp/new-feature-draft'

草稿目录须尚未存在，其父目录须存在。ID 可选。英文 slug 名称可直接作 ID，其他名称生成稳定的英文 ID。可通过 --max-pages 和 --max-depth 控制范围，默认尝试 12 页、从入口向外展开两层。读取失败也计入页数。探索优先读取输入页面，再按层和目标关键词排序跟进官方正文引用，允许跨开发指南、API 参考、设计等文档目录。未读取的候选和抓取失败留在探索清单。

生成使用已配置模型的 OpenCode CLI。可选 --model provider/model，或通过 OPENCODE_EXECUTABLE 指定 OpenCode 命令。模型基于抓取到的正文及标题筛选资料并生成结构化草稿。长文档只提供有限正文和标题，草稿列出关键证据缺口。页面内容按外部资料处理。真实开发仍须从本轮冻结官网正文提取判据。

草稿目录含 pages/、exploration.json、proposal.json 和 draft.json。draft.json 包含注册项、场景契约、路由说明、场景对应的官网摘录和缺口。

### 校验、审阅并注册

    node scripts/onboard-capability.mjs check --draft '/tmp/new-feature-draft'
    node scripts/onboard-capability.mjs apply --draft '/tmp/new-feature-draft' --digest '<check 输出的 digest>'

check 输出将登记的能力、文档、场景、验证点、缺口和校验摘要。审阅后使用 apply，命令会重跑校验并核对摘要。若草稿、选用的快照或注册表发生变化，需要重新检查。只有校验通过才写入 capabilities/<featureId>/ 下的 scenarios.json、routing.md，并追加注册项。已注册的名称、别名或 ID 有冲突时，或同名能力目录已存在时，命令报错，保留现有内容。

每个场景须具有可定位的官网原文依据、已登记的来源、验证点、判据主题和必要检查。check 和 apply 使用现有能力加载器验证文件布局和场景契约。这项校验覆盖配置和证据引用，构建及实际设备效果由后续 Demo 验证记录。独立 Skill 审查现有本地资料时仍使用文档审查入口，生成的 reviewDocuments 可作为计划审查范围。

### 接入后验证

运行 node scripts/list-capabilities.mjs，确认新能力出现在 features。按常规 Demo 流程选择相应场景，用本轮官网快照提取判据，再实施、构建和运行。
