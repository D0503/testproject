import { codeViews } from './review-feature-rules.mjs';

// 仅生成待复核线索；单位、配置契约及字符串协议都需结合版本和上下文裁决。
export function semanticPreflight(documents, locate) {
  const candidates = [], messages = new Map();
  const add = (type, message, locations, details = {}) => candidates.push({ type, message, locations,
    details: { featureId: 'common', ruleId: type, requiresSemanticReview: true, requiresExampleReview: true, ...details } });
  const prose = documents.map(document => ({ document, lines: document.contentMarkdown
    .replace(/<!--[\s\S]*?-->|(`{3,}|~{3,})[^\n]*\n[\s\S]*?\1/g, value => value.replace(/[^\n]/g, ' ')).split('\n') }));
  for (const { document, lines } of prose) {
    for (const [index, line] of lines.entries()) {
      if (/坐标|位置信息/.test(line) && /窗口|屏幕|原点/.test(line) && /getFormRect|返回|获取/.test(line))
        add('return-coordinate-contract', '返回位置的参考系需与同版本 API 返回值说明对照；签名一致不能代替坐标系核验。',
          [locate(document, index + 1, line)], { requiredEvidence: '同版本 API 返回语义、坐标原点和单位；回查相关调用与计算示例' });
      if (/(?:仅支持|只支持|支持[一二两三四五六七八九十\d]+种|必须|禁止)/.test(line)) {
        // 按主题关联原文，提供对照材料而不以关键词相同确认冲突。
        const topic = /触发/.test(line) ? /触发|定时|定点/ : /坐标|原点/.test(line) ? /坐标|原点/ : null;
        const related = topic ? prose.flatMap(other => other.document === document ? [] : other.lines.flatMap((value, i) =>
          topic.test(value) ? [locate(other.document, i + 1, value)] : [])).slice(0, 20) : [];
        if (related.length) add('cross-document-assertion', '封闭枚举或强制断言需跨文档对照；逐字核对主体、版本、场景和例外，不能直接判冲突。',
          [locate(document, index + 1, line), ...related]);
      }
    }
    const captions = new Map(lines.flatMap((line, i) => {
      const match = /^\s*(?:\*\*)?图\s*(\d+)\s+(.+)/.exec(line);
      return match ? [[match[1], { line: i + 1, text: line }]] : [];
    }));
    for (const [i, line] of lines.entries()) {
      if (/^\s*(?:\*\*)?图\s*\d+\s+/.test(line)) continue;
      for (const match of line.matchAll(/图\s*(\d+)(?:中|所示|的)/g)) {
        const caption = captions.get(match[1]);
        if (!caption || (/[A-Z]点|矩形[A-Z]/.test(line) && /时序|流程/.test(caption.text)))
          add('figure-reference', '图号缺少本页图题或几何正文引用了流程图，需对照实际图片与章节确认。',
            [locate(document, i + 1, line), ...(caption ? [locate(document, caption.line, caption.text)] : [])]);
      }
    }
    for (const block of document.codeBlocks || []) {
      const readable = codeViews(block.content).readable;
      const location = offset => locate(document, block.startLine + readable.slice(0, offset).split('\n').length,
        readable.split('\n')[readable.slice(0, offset).split('\n').length - 1]?.trim());
      for (const match of readable.matchAll(/\.(fontSize|width|height|margin|padding|borderRadius)\(\s*(['"])(-?\d+(?:\.\d+)?)([A-Za-z%]+)\2/g))
        if (!['vp', 'fp', 'px', 'lpx', '%'].includes(match[4])) add('example-length-unit', '示例字符串长度单位异常，需核对接口支持单位；不据此推定编译或运行失败。', [location(match.index)], { value: match[3] + match[4] });
      for (const match of readable.matchAll(/\.fontFamily\(\s*(['"])([^'"\n]+)\1/g))
        if (/HarmonyOS Scans\b/.test(match[2])) add('example-font-name', '字体族名称疑似拼写错误，需核对系统字体或工程自定义字体注册。', [location(match.index)]);
      if (/["']uiSyntax["']\s*:\s*["']arkts["']/.test(readable)) {
        for (const field of ['window', 'colorMode']) {
          const match = new RegExp('["\u0027]' + field + '["\u0027]\\s*:').exec(readable);
          if (match) add('configuration-field-contract', 'ArkTS 卡片示例字段需核对官方适用范围及废弃版本，确认当前版本是否有效。', [location(match.index)], { field, requiredEvidence: '同版本配置字段说明中的适用范围、废弃信息；取得证据后回查全部相关示例' });
        }
      }
      for (const match of readable.matchAll(/(?:\bmessage\s*:|\bshortMessage\s*===?)\s*(['"])([A-Za-z][A-Za-z0-9_]*)\1/g)) {
        const key = match[2].toLowerCase();
        if (!messages.has(key)) messages.set(key, []);
        messages.get(key).push({ value: match[2], location: location(match.index) });
      }
    }
  }
  for (const variants of messages.values()) if (new Set(variants.map(item => item.value)).size > 1)
    add('message-literal-case', '发送或接收消息存在仅大小写不同的字面量，需核对是否属于同一通信链路。', variants.map(item => item.location));
  return candidates;
}
