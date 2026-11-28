import { JSDOM } from 'jsdom';
import MarkdownIt from 'markdown-it';
import createDOMPurify from 'dompurify';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, displayDate } from '../dist/ui.js';
import { markdown, jsonView } from '../dist/reports.js';
import { taskRows, canDeleteTask, canCancelTask } from '../dist/task-table.js';
import { renderCapabilityView } from '../dist/capabilities.js';
import { groupArtifacts, artifactRows } from '../dist/artifact-list.js';
import { menuItems } from '../dist/dropdown.js';
import { labels, filterGroups, statusGroup } from '../dist/task-model.js';
const dom = new JSDOM('');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
window.markdownit = MarkdownIt;
window.DOMPurify = createDOMPurify(window);

test('拆分后的任务与报告视图保留操作状态并转义不可信内容', () => {
  const html = taskRows(
    [{ id: 'HE-test', name: '<script>', feature: 'demo', status: 'pausing', mode: 'review', date: 'today' }],
    {
      selectedTasks: new Set(['HE-test']),
      featureOf: () => ({ name: 'Demo' }),
      badge: () => '<span>状态</span>',
      progress: () => 25,
      labels,
    },
  );
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /checked/);
  assert.equal(canDeleteTask({ status: 'pausing' }), false);
  assert.equal(canCancelTask({ status: 'paused' }), true);
  assert.match(markdown('# 标题\n<script>evil</script>\n```\n<code>\n```'), /<h1 id="md-标题">标题<\/h1>/);
  assert.ok(!markdown('<img src=x onerror=evil>').includes('<img'));
  assert.equal(esc('"'), '&quot;');
  assert.ok(displayDate('2026-10-14T00:00:00Z').includes('08:00'));
});
test('独立能力页展示能力版本号', () => {
  let html;
  renderCapabilityView({
    commit: (value) => {
      html = value;
    },
    features: [
      {
        id: 'demo',
        name: 'Demo',
        packageHash: 'abcdef',
        schemaVersion: '1.0',
        versionLabel: '1.0.0',
        scenarios: [],
      },
    ],
    head: () => '',
    notice: () => '',
    capabilityNotice: () => '',
    featureSymbol: () => '',
    featureDescription: () => '',
  });
  assert.match(html, /1\.0\.0/);
});
test('状态筛选用粗粒度分组，未知状态归入全部', () => {
  assert.equal(statusGroup('running'), 'active');
  assert.equal(statusGroup('cancelling'), 'active');
  assert.equal(statusGroup('pending'), 'attention');
  assert.equal(statusGroup('waiting'), 'attention');
  assert.equal(statusGroup('done'), 'done');
  assert.equal(statusGroup('failed'), 'failed');
  assert.equal(statusGroup('cancelled'), 'stopped');
  assert.equal(statusGroup('interrupted'), 'stopped');
  assert.equal(statusGroup('unknown-status'), '');
  assert.equal(Object.keys(filterGroups).length, 6, '筛选选项：全部+5 组');
});
test('下拉菜单项从原生 select 选项生成并标记选中项', () => {
  const options = [
    { value: '', textContent: '全部状态', selected: true },
    { value: 'active', textContent: '进行中', selected: false },
  ];
  const items = menuItems({ options });
  assert.deepEqual(items, [
    { value: '', label: '全部状态', selected: true },
    { value: 'active', label: '进行中', selected: false },
  ]);
});
test('交付产物按报告配对分组，交付包独立', () => {
  const artifacts = [
    { id: 'a1', name: 'development-verification-report.json', type: 'development', format: 'json' },
    { id: 'a2', name: 'development-verification-report.md', type: 'development', format: 'md' },
    { id: 'a3', name: 'device-report.json', type: 'device', format: 'json' },
    { id: 'a4', name: 'device-report.md', type: 'device', format: 'md' },
    { id: 'a5', name: 'delivery.zip', type: '交付包', format: 'zip' },
  ];
  const { reports, zips } = groupArtifacts(artifacts);
  assert.equal(reports.length, 2, 'json/md 配对为两行报告');
  assert.equal(reports[0].type, 'development');
  assert.ok(reports[0].files.json && reports[0].files.md, '配对行同时持有两种格式');
  assert.equal(zips.length, 1, '交付包独立分组');
  const html = artifactRows('HE-t', artifacts, { development: '开发验证报告', 交付包: '交付包' });
  assert.match(html, /开发验证报告/);
  assert.match(html, /预览/);
  assert.ok(html.indexOf('data-artifact="a2"') > 0, '预览默认指向 Markdown');
});
test('JSON 预览着色并转义内容，非法 JSON 回退纯文本', () => {
  const html = jsonView('{"name":"<script>","ok":true,"n":3}');
  assert.match(html, /j-key/);
  assert.match(html, /j-str/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /j-lit/);
  const fallback = jsonView('不是 JSON');
  assert.match(fallback, /report-sheet/);
  assert.ok(!fallback.includes('j-key'));
});


test('第三方 Markdown 渲染表格与两类图片，移除脚本、事件和危险地址', () => {
  const output = markdown('# 证据\n\n[查看](#证据)\n\n| 场景 | 状态 |\n| --- | --- |\n| A | 通过 |\n\n![截图](screenshots/a.png)\n\n<img src="screenshots/b.png" onerror="evil()" width="240">\n\n<script>evil()</script>\n\n[恶意](javascript:evil())', {
    headingPrefix: 'report', resolveAssetUrl: (ref) => '/image?path=' + encodeURIComponent(ref),
  });
  assert.match(output, /<table>/);
  assert.match(output, /href="#report-证据"/);
  assert.match(output, /src="\/image\?path=screenshots%2Fa.png"/);
  assert.match(output, /src="\/image\?path=screenshots%2Fb.png"/);
  assert.ok(!output.includes('<script'));
  assert.ok(!output.includes('onerror'));
  assert.ok(!output.includes('href="javascript:'));
});
