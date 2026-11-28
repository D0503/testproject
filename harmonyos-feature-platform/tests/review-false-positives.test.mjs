import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reviewSystemInstructions } from '../lib/review-agent.mjs';
import { parseHtml } from '../engine/scripts/lib/document-parser.mjs';
import { buildOpenCodeCommand } from '../lib/backends/opencode.mjs';

test('同一审查会话注入三条排除规则，质量和最终复核均应用且说明撤回方式', async () => {
  const instructions = reviewSystemInstructions(new URL('../engine', import.meta.url).pathname);
  for (const text of ['不以成功读取链接为前提', '只有确认原网页也存在时才报告', '后续连续片段未重复展示，不报缺失', '不新增阶段或模型调用', 'replace:["findings"]', '同步修正维度说明、评分与结论']) assert.ok(instructions.includes(text), text);
  for (const stage of ['quality', 'evidence']) {
    const command = buildOpenCodeCommand({ executable: 'opencode', task: { mode: 'review', stageId: stage },
      settings: { model: 'test/model' }, workspace: '/run',
      engineRoot: new URL('../engine', import.meta.url).pathname, prompt: '审查检查点' });
    const config = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT);
    const prompt = config.agent['harmony-review'].prompt;
    assert.ok(prompt.includes(instructions), stage + ': 最终 Agent 指令须包含完整公共审查规则');
    assert.ok(prompt.includes(await readFile(new URL(`../agent-review/prompts/${stage}.md`, import.meta.url), 'utf8')),
      stage + ': 保留当前检查点职责');
  }
});

test('HTML快照保留代码块旁同源代码链接，前文声明与后续片段不丢失', () => {
  const parsed = parseHtml('<pre><code>const value = 1;</code></pre><p>继续使用上述变量</p><pre><code>consume(value);</code></pre><a href="https://example.test/sample">同源代码</a>', { baseUrl: 'https://developer.huawei.com/doc' });
  assert.ok(parsed.contentMarkdown.includes('const value = 1;'));
  assert.ok(parsed.contentMarkdown.includes('consume(value);'));
  assert.ok(parsed.contentMarkdown.includes('[同源代码](https://example.test/sample)'));
  assert.ok(parsed.links.some(link => link.text === '同源代码'));
});
