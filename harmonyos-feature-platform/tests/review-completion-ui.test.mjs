import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {renderTaskDetail} from '../dist/task-detail.js';

test('报告已交付的任务仍明确显示部分完成与逐篇续做，转义记录内容', t => {
  const dom = new JSDOM('<main id="app"></main>');
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  t.after(() => {globalThis.document = previous; dom.window.close();});
  renderTaskDetail({task: {id: 'T1', name: '审查', mode: 'review', status: 'completed', stages: [],
    context: {evidence: {reviewCompletion: {status: 'partial', totalDocuments: 2, reviewedDocuments: 1, missingDocumentCount: 0,
      pendingVerificationIds: ['PV-1'], documents: [{id: 'B', status: 'partial', note: '未读后半篇 <script>bad</script>', nextAction: '继续第三节'}]}}}},
    settings: {}, head: title => `<h1>${title}</h1>`, notice: () => '', badge: () => '', featureOf: () => null,
    stagesFor: () => [], detailTab: 'criteria'});
  assert.match(document.querySelector('#app').textContent, /审查进度：部分完成/);
  assert.match(document.querySelector('#app').textContent, /继续第三节/);
  assert.equal(document.querySelector('script'), null);
});
