const categories = {
  session_history: ['模型会话历史异常', '会话包含接口拒绝的空 assistant 消息。恢复执行时将新建会话，保留原工作目录、已有产物与已完成检查点。'],
  image_input: ['模型图片输入失败', '检查具体图片；恢复时重建当前阶段会话，保留原工作目录和已完成检查点。无法读取的图片如实保留待核，不重复发送损坏附件。'],
  tool_protocol: ['模型工具调用异常', '模型生成了不可执行的工具调用；审查任务可手动恢复并分批生成。'],
  output_limit: ['模型输出截断', '报告应分批生成；审查任务可从失败阶段手动恢复。'],
  idle_timeout: ['执行器长时间无响应', '检查模型服务与网络；审查任务可从失败阶段手动恢复。'],
  version: ['执行快照不可用', '任务绑定的能力或 Agent 快照缺失或已变化，请使用当前版本重新执行。'],
  preflight: ['运行前检查未通过', '修复检查中的阻断项后重试。'],
  timeout: ['执行超时', '检查当前阶段日志和网络，再重新执行。'],
  authentication: ['模型认证失败', '在本机 OpenCode 修复认证配置后重试。'],
  network: ['网络连接失败', '检查网络或官网访问情况后重试。'],
  process: ['执行进程失败', '根据上述进程输出修复原因后重试；完整输出见阶段日志。'],
  source_fetch: ['官网资料冻结失败', '检查上述官网入口的抓取结果，确认正文与内容哈希有效后重新执行。'],
  checkpoint: ['阶段检查点失效', '已完成阶段产物发生变化，请重新执行任务。'],
  contract: ['产物校验失败', '根据阶段错误修复报告或证据格式后重新执行。'],
  storage: ['文件读写失败', '检查目录权限、磁盘空间和资料路径。'],
  unknown: ['执行错误', '查看当前阶段日志，修复原因后重新执行。'],
};
export function classified(error, code) {
  const text = error.message || String(error);
  code =
    code ||
    error.codeCategory ||
    (/message at position \d+ with role ['"]assistant['"] must not be empty/i.test(text)
      ? 'session_history'
      : /prepare image failed|failed to decode image|invalid or unsupported image format/i.test(text)
      ? 'image_input'
      : /unavailable tool ['"]invalid['"]/i.test(text)
      ? 'tool_protocol'
      : /检查点|已变化/.test(text)
      ? 'checkpoint'
      : /超时/.test(text)
        ? 'timeout'
        : /认证|unauthorized|invalid.*key|api key|credentials|401|403/i.test(text)
          ? 'authentication'
          : /ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(text)
            ? 'network'
            : /EACCES|ENOSPC|ENOENT|日志写入/.test(text)
              ? 'storage'
              : /退出码|进程失败/.test(text)
                ? 'process'
                : /校验|契约|result.json|JSON|阶段.*结构/.test(text)
                  ? 'contract'
                  : 'unknown');
  const [title, action] = categories[code] || categories.unknown;
  return { code, title, message: text, action, at: new Date().toISOString() };
}
export function executionError(message, codeCategory) {
  return Object.assign(new Error(message), { codeCategory });
}
