// Natural-language heuristics only; all results require semantic review.
const HAN = /[\p{Script=Han}]/u;
const mask = (s) => s.replace(/[^\n]/g, '\u0000');
const blank = (s) => s.replace(/[^\n]/g, ' ');

function proseLines(markdown) {
  let text = String(markdown);
  // Preserve offsets; exclude comments, raw HTML code, and matched inline code spans.
  text = text.replace(/<!--[\s\S]*?-->|<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, mask);
  text = text.replace(/(`+)([^`]|(?!\1)`)*?\1/g, mask);
  let fence = null;
  return text.split('\n').map((raw) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(raw);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return blank(raw);
    }
    if (fence || /^(?: {4}|\t)/.test(raw)) return blank(raw);
    let line = raw;
    // Keep link labels but mask destinations, including nested parentheses.
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== ']' || line[i + 1] !== '(') continue;
      let end = i + 2, depth = 1;
      while (end < line.length && depth) {
        if (line[end] === '\\') { end += 2; continue; }
        if (line[end] === '(') depth++;
        if (line[end] === ')') depth--;
        end++;
      }
      line = line.slice(0, i) + mask(line.slice(i, end)) + line.slice(end);
    }
    return line
      .replace(/^\s*\[[^\]]+\]:.*$/, blank)
      .replace(/<[^>]*>|https?:\/\/[^\s<>，。；！？]+/g, mask)
      .replace(/(?:[A-Za-z]:[\\/]|\.{0,2}\/)[\w./\\:@%+?=&-]+/g, mask)
      .replace(/\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\([^()]*\))?/g, mask)
      .replace(/\\[\p{P}\p{S}]/gu, mask);
  });
}

export function punctuationPreflight(documents, locate) {
  const candidates = [];
  for (const document of documents) {
    const content = document.punctuationMarkdown ?? document.contentMarkdown;
    const original = content.split('\n');
    const lines = proseLines(content);
    const sections = original.flatMap((line, i) => {
      const m = /^#{1,6}\s+(.+)/.exec(line);
      return m ? [{ heading: m[1], lineStart: i + 1 }] : [];
    });
    const locationDocument = { ...document, sections };
    const add = (rule, line, column, message, suggestion, strength = 'normal') => {
      candidates.push({
        type: `punctuation-${rule}`, message,
        locations: [locate(locationDocument, line + 1, original[line].trim())],
        details: { featureId: 'common', ruleId: `punctuation-${rule}`,
          requiresSemanticReview: true, column: column + 1,
          suggestedRewrite: suggestion, strength, category: 'punctuation' },
      });
    };
    let paragraph = [];
    const checkPairs = () => {
      const stack = [], pairs = { '（': '）', '“': '”', '‘': '’', '《': '》', '【': '】' };
      for (const [line, value] of paragraph) {
        for (let col = 0; col < value.length; col++) {
          const ch = value[col];
          if (pairs[ch]) stack.push({ ch, line, col });
          else if (Object.values(pairs).includes(ch)) {
            if (stack.length && pairs[stack.at(-1).ch] === ch) stack.pop();
            else add('unpaired', line, col, '中文成对标点未匹配或嵌套顺序异常。', '核对本段的起止标点及引用范围。');
          }
        }
      }
      for (const item of stack) add('unpaired', item.line, item.col, '中文成对标点缺少闭合。', '核对是否遗漏闭合标点；跨段引用需人工排除。');
      paragraph = [];
    };
    const listGroups = [];
    let group = [];
    const flushList = () => { if (group.length > 1) listGroups.push(group); group = []; };
    lines.forEach((line, index) => {
      const list = /^(\s*)(?:[-+*]|\d+[.)、])\s+(.+)$/.exec(line);
      if (!line.trim() || /^\s*#{1,6}\s/.test(line) || list || line.includes('|')) checkPairs();
      if (HAN.test(line)) {
        if (line.includes('|')) {
          // Table cells must not balance punctuation in neighboring cells.
          for (const cell of line.split('|')) { paragraph = [[index, ' '.repeat(line.indexOf(cell)) + cell]]; checkPairs(); }
        } else paragraph.push([index, line]);
        for (const m of line.matchAll(/[，。；：！？、]{2,}/g))
          if (!/^[！？]+$/.test(m[0])) add('repeated', index, m.index, '疑似重复或异常组合的中文标点。', '按句意保留所需标点，排除有意表达。');
        for (const m of line.matchAll(/[\p{Script=Han}][ \t]+[，。；：！？、]/gu))
          add('spacing', index, m.index + 1, '中文文字与标点之间存在空白。', '核对并删除非排版所需的空格。');
        for (const m of line.matchAll(/[，。；：！？、][ \t]+(?=[\p{Script=Han}])/gu))
          add('spacing', index, m.index + 1, '中文标点与后续文字之间存在空白。', '核对是否为有意排版，普通连续叙述可删除空格。');
        for (const m of line.matchAll(/[\p{Script=Han}][,;:](?=\s*[\p{Script=Han}])/gu))
          add('halfwidth', index, m.index + 1, '中文叙述中使用半角逗号、分号或冒号。', '结合语境核对是否应使用对应全角标点。');
        for (const m of line.matchAll(/\([^()]*[\p{Script=Han}][^()]*\)/gu))
          add('mixed-style', index, m.index, '中文叙述使用半角括号，可核对全文样式。', '技术记法或引文可保留；普通中文叙述可统一括号样式。', 'weak');
      }
      if (list) {
        if (group.length && group[0].indent !== list[1].length) flushList();
        const content = list[2];
        if ((content.match(/[\p{Script=Han}]/gu) ?? []).length >= 12 && /[。；]$/.test(content))
          group.push({ line: index, indent: list[1].length, ending: content.at(-1) });
        else flushList();
      } else flushList();
    });
    checkPairs(); flushList();
    for (const entries of listGroups) {
      if (new Set(entries.map((x) => x.ending)).size < 2) continue;
      const first = entries[0];
      add('list-endings', first.line, original[first.line].length - 1, '相邻同级长列表项混用句号和分号。', '结合列表是否为独立句或同一句的分项，人工核对末尾标点。', 'weak');
    }
  }
  return candidates;
}
