import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareReview } from '../scripts/prepare-review.mjs';
const dir = await mkdtemp(join(tmpdir(), 'punctuation-eval-'));
let count = 0;
async function review(body, ext = 'md') {
  const path = join(dir, `fixture-${count++}.${ext}`);
  await writeFile(path, body);
  const result = await prepareReview(path);
  return { result, candidates: result.preflightCandidates.filter(x => x.type.startsWith('punctuation-')) };
}
try {
  const {result,candidates} = await review('# 标点规范\n\n说明: 支持开启，默认关闭，，请确认 。\n\n缺少“右引号。\n\n中文说明(可选)。\n\n- 这是第一条可以独立阅读的完整说明。\n- 这是第二条可以独立阅读的完整说明；');
  for (const type of ['halfwidth','repeated','spacing','unpaired','mixed-style','list-endings'])
    assert(candidates.some(x => x.type === `punctuation-${type}`), type);
  assert(result.preflightCoverage.common.includes('chinese-punctuation'));
  assert(result.preflightCoverage.punctuation.candidateOnly);
  for (const c of candidates) {
    assert(c.details.requiresSemanticReview);
    assert(c.locations[0].line > 0);
    assert(c.locations[0].quote);
    assert(c.details.suggestedRewrite);
    assert(!('severity' in c) && !('status' in c));
  }
  for (const body of [
    '# 正确\n\n说明：支持开启，默认关闭。使用“中文（嵌套）引号”。\n\n版本 API 26.0.0，比例 1:2，宽度 600vp，数值 1.25。',
    '# 排除代码\n\n```ts\nconst x = "中文: 错误，，（";\n```\n\n~~~ts\n中文: 错误，，（\n~~~\n\n    中文: 错误，，（\n\n正文 `中文: 错误，，（` 正常。\n正文 ``中文: 错误，，（`` 正常。',
    '# 链接\n\n说明 [官方接口](https://example.com/api(foo(bar)))，另见 https://example.com/a(b)。\n\n调用 foo(a,b)，配置 /tmp/foo.json，参考 `a:b`。',
    '# 分段引用\n\n“这一段引用\n在下一行闭合”。\n\n这是合法省略号……以及有意感叹！？',
    '# 英文与数学\n\nEnglish: example(a, b); v1.2.3.\n\n取值 [0, 1)，区间 (0, 1]。',
    '# 短列表\n\n- 第一步。\n- 第二步；',
    '# 表格\n\n| 名称 | 说明 |\n|---|---|\n| 参数 | 使用“完整”引用，支持开启。 |',
  ]) assert.equal((await review(body)).candidates.length, 0, body);
  const cells = await review('# 表格\n\n| 第一列 | 第二列 |\n|---|---|\n| 缺少“结束 | 不匹配”开头 |');
  assert.equal(cells.candidates.filter(x => x.type === 'punctuation-unpaired').length, 2);
  const pair = await review('# 段落边界\n\n缺少“结束\n\n另一段”文字');
  assert.equal(pair.candidates.filter(x => x.type === 'punctuation-unpaired').length, 2);
  const html = await review('<h1>中文</h1><p>说明: 支持开启，，请核对。</p><pre><code>中文: 错误，，（</code></pre>', 'html');
  assert(html.candidates.some(x => x.type === 'punctuation-halfwidth'));
  assert.equal(html.candidates.filter(x => x.type === 'punctuation-repeated').length, 1);
  console.log(`Punctuation integration tests passed (${count} fixtures).`);
} finally { await rm(dir, {recursive:true,force:true}); }
