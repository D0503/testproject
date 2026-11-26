# HarmonyOS 文档质量审查报告

## 问题明细

以下问题按严重度从高到低排列；同一严重度保持原始顺序。

### DOC-002 · 空间音频能力查询指南将 on() 订阅接口描述为返回 true/false

- 验证方式：文档审视
- 发现日期：待补充
- 官网修复状态：未核实
- 状态记录日期：待补充
- 官网状态依据：尚未记录官网复查依据
- 维度：待分类（完整性 / 清晰性 / 准确性 / 规范性）
- 审查评分维度：`technical_correctness`
- 状态 / 严重度 / 置信度：`confirmed` / `Medium` / `certain`
- 位置：[https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/public-audio-spatialization-management](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/public-audio-spatialization-management) · 订阅当前发声设备空间音频渲染效果的开关状态变化事件:62
- 原文：该接口返回true表示空间音频渲染被开启，返回false表示空间音频渲染被关闭。
- 被检验主张：on('spatializationEnabledChangeForCurrentDevice') 接口返回 true/false 表示空间音频渲染开关状态。
- 证据：`EVID-003`、`EVID-014`、`EVID-007`

SDK d.ts 与该页指向的接口参考均声明 on(type, callback: Callback<boolean>): void，布尔结果经 callback 参数异步回传，接口本身无返回值。该句套用了上一节 isSpatializationEnabledForCurrentDevice（同步返回 boolean）的句式。失败路径：开发者按文字描述书写 let enabled = manager.on(...) 或以返回值做条件判断，TypeScript 编译报错（void 不可赋值/不可作为条件）；同页代码示例本身写法正确，但文字与示例矛盾增加理解成本。

影响：文字描述误导开发者误用返回值，造成编译错误与语义误解（订阅接口被当作查询接口）。

建议：改为说明回调参数语义：该接口通过 callback 参数异步返回结果，参数为 true 表示空间音频渲染被开启，false 表示被关闭。

建议改写：该接口使用callback异步回调，callback参数为true表示空间音频渲染被开启，参数为false表示空间音频渲染被关闭。

### DOC-003 · AudioSpatializationManager 概述声称提供开关设置能力，实际接口集仅查询与订阅

- 验证方式：文档审视
- 发现日期：待补充
- 官网修复状态：未核实
- 状态记录日期：待补充
- 官网状态依据：尚未记录官网复查依据
- 维度：待分类（完整性 / 清晰性 / 准确性 / 规范性）
- 审查评分维度：`completeness`
- 状态 / 严重度 / 置信度：`confirmed` / `Medium` / `certain`
- 位置：[https://developer.huawei.com/consumer/cn/doc/harmonyos-references/arkts-apis-audio-audiospatializationmanager](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/arkts-apis-audio-audiospatializationmanager) · 概述:6
- 原文：本模块提供空间音频渲染能力，包括开启或关闭当前设备的空间音频渲染、监听空间音频渲染开关状态变化等。
- 被检验主张：AudioSpatializationManager 模块提供开启或关闭当前设备空间音频渲染的能力。
- 证据：`EVID-007`、`EVID-014`

该页接口清单与 SDK 26.0.0 d.ts 中的 interface AudioSpatializationManager 均只包含 isSpatializationEnabledForCurrentDevice（查询）、on/off（订阅）三个接口，不存在任何设置/开关类接口；配套指南同样只覆盖查询与订阅。概述与接口集互斥。失败路径：开发者按概述寻找开/关设置接口，遍历文档与 IDE 均无法找到，误判资料缺失或版本不足，接入阻塞在选型阶段。

影响：概述夸大规模，开发者无法定位并不存在的设置能力，浪费接入成本并可能错误申报功能可行。

建议：删除“开启或关闭当前设备的空间音频渲染”表述，改为如实描述查询开关状态与订阅状态变化；若后续版本提供设置接口再补充。

建议改写：本模块提供空间音频渲染状态的查询能力，包括查询当前设备的空间音频渲染开关状态、监听空间音频渲染开关状态变化等。

### DOC-004 · DestroyNode 描述与返回码对非停止态销毁条件结论互斥

- 验证方式：文档审视
- 发现日期：待补充
- 官网修复状态：未核实
- 状态记录日期：待补充
- 官网状态依据：尚未记录官网复查依据
- 维度：待分类（完整性 / 清晰性 / 准确性 / 规范性）
- 审查评分维度：`consistency`
- 状态 / 严重度 / 置信度：`confirmed` / `Medium` / `certain`
- 位置：[https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-native-audio-suite-engine-h](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-native-audio-suite-engine-h) · OH_AudioSuiteEngine_DestroyNode():1217
- 原文：如果管线不处于AUDIOSUITE_PIPELINE_STOPPED停止状态，而节点处于管线处理路径中，将销毁失败。
- 被检验主张：DestroyNode 在管线非停止态时的销毁条件与返回码。
- 证据：`EVID-016`、`EVID-017`、`EVID-013`

描述段（1217 行）给出的失败条件是管线非停止态且节点处于处理路径，蕴含非停止态但节点不在处理路径时可以销毁；返回值表（1251 行）无条件给出管线不在停止状态返回 AUDIOSUITE_ERROR_INVALID_STATE。SDK 26.0.0 头文件注释存在同样的两歧表述（描述称非停止态且节点在处理路径时不支持删除，返回值列 INVALID_STATE if the pipeline is not stopped），官网与 SDK 一致但无法据此判定真值，文档内部两侧结论不能同时成立。失败路径：开发者在运行态销毁已脱离处理路径的节点，按描述预期成功、按返回码预期 INVALID_STATE，错误处理分支设计无所适从。

影响：销毁前置条件与错误码语义不确定，开发者无法设计确定性的资源释放与错误处理逻辑。

### DOC-005 · GetNodeBypassStatus 对输入/输出节点的错误码描述与返回表互斥

- 验证方式：文档审视
- 发现日期：待补充
- 官网修复状态：未核实
- 状态记录日期：待补充
- 官网状态依据：尚未记录官网复查依据
- 维度：待分类（完整性 / 清晰性 / 准确性 / 规范性）
- 审查评分维度：`consistency`
- 状态 / 严重度 / 置信度：`confirmed` / `Medium` / `certain`
- 位置：[https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-native-audio-suite-engine-h](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-native-audio-suite-engine-h) · OH_AudioSuiteEngine_GetNodeBypassStatus():1273
- 原文：若对输入或输出节点调用此接口，将返回AUDIOSUITE_ERROR_INVALID_PARAM错误码。
- 被检验主张：对输入或输出节点调用 OH_AudioSuiteEngine_GetNodeBypassStatus 的返回码。
- 证据：`EVID-018`、`EVID-019`、`EVID-013`

描述段（1273 行）称对输入/输出节点调用返回 AUDIOSUITE_ERROR_INVALID_PARAM；返回值表（1311 行）称 AUDIOSUITE_ERROR_UNSUPPORTED_OPERATION 对应节点类型为非效果类节点。输入/输出节点即非效果类节点，同一调用场景给出两个互斥错误码。SDK 26.0.0 头文件注释同样两歧（描述段写 INVALID_PARAM，返回值列 UNSUPPORTED_OPERATION if audioNode is not an effect node type），无法据此判定哪侧为真。失败路径：开发者按其一编写错误码分支，真机返回另一错误码时分支不命中，错误被吞或误判。

影响：错误码分支设计不确定，运行期错误处理可能失效。

### DOC-009 · SpaceRenderExtensionParams 结构体页声明缺少 typedef，与同站另两页及 SDK 不一致

- 验证方式：文档审视
- 发现日期：待补充
- 官网修复状态：未核实
- 状态记录日期：待补充
- 官网状态依据：尚未记录官网复查依据
- 维度：待分类（完整性 / 清晰性 / 准确性 / 规范性）
- 审查评分维度：`technical_correctness`
- 状态 / 严重度 / 置信度：`likely` / `Low` / `medium`
- 位置：[https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-ohaudiosuite-oh-audiosuite-spaceracerenderextensionparams](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/capi-ohaudiosuite-oh-audiosuite-spaceracerenderextensionparams) · 声明:7
- 原文：struct OH_AudioSuite_SpaceRenderExtensionParams {...} OH_AudioSuite_SpaceRenderExtensionParams
- 被检验主张：OH_AudioSuite_SpaceRenderExtensionParams 的 C 声明不带 typedef。
- 证据：`EVID-010`、`EVID-012`、`EVID-008`、`EVID-009`

SDK 26.0.0 native_audio_suite_base.h 第 846/861 行为 typedef struct OH_AudioSuite_SpaceRenderExtensionParams { ... } OH_AudioSuite_SpaceRenderExtensionParams;；同站 Position/Rotation 两个结构体页均为 typedef struct 写法。若官网该页确实缺少 typedef，则展示声明不是合法 C 语法且与 SDK 不符。因原网页为 JS 渲染、静态抓取无法核对，不能排除转换丢字，故记 likely 并列入待核。

影响：照抄声明无法编译；阅读者对结构体定义形式产生困惑。

建议：核对官网源码，补齐 typedef 关键字，与另两个结构体页保持一致。

建议改写：typedef struct OH_AudioSuite_SpaceRenderExtensionParams {...} OH_AudioSuite_SpaceRenderExtensionParams
