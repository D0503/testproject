import { appView } from './dom-patch.js';
import { $, esc, icon } from './ui.js';
export function renderCapabilityView({
  features,
  head,
  notice,
  capabilityNotice,
  featureSymbol,
  featureDescription,
  commit = (html) => {
    appView().html = html;
  },
}) {
  const cards = features
    .map((f) => {
      const scenarios = f.scenarios
        .slice(0, 4)
        .map((s) => `<span>${esc(s.name)}</span>`)
        .join('');
      const more = f.scenarios.length > 4 ? `<span>另 ${f.scenarios.length - 4} 个场景</span>` : '';
      const disabled = f.status !== 'ready' ? 'disabled' : '';
      return (
        `<section class="panel cap-card"><div class="cap-title"><span class="feature-icon">${featureSymbol(f)}</span>` +
        `<div><h2>${esc(f.name)}</h2><small class="muted">${esc(f.id)} · ${esc(f.versionLabel)}</small>` +
        `<small class="muted">SHA-256 ${esc(f.packageHash?.slice(0, 12))} · 协议 ${esc(f.schemaVersion)}</small></div></div>` +
        `<p>${esc(featureDescription(f))}</p>` +
        `<div class="scenario-list">${scenarios}${more}</div>` +
        `<div class="actions"><span class="muted" style="font-size:12px">${f.scenarios.length} 个场景 · 支持多选</span>` +
        `<button class="btn primary small" data-feature="${esc(f.id)}" ${disabled}>创建任务 ${icon('arrow')}</button></div></section>`
      );
    })
    .join('');
  commit(
    head(
      '能力中心',
      '查看已注册能力的场景与版本，支持接入新特性、编辑 Skill 与追溯执行版本。',
      `<button class="btn" data-action="skill-editor">${icon('document')} 编辑 Skill</button><button class="btn primary" data-action="onboard-feature">${icon('plus')} 自动接入新特性</button>`,
    ) +
      notice() +
      capabilityNotice() +
      `<div class="caps-head"><span>已注册能力 <span class="muted">${features.length} 个</span></span>` +
      `<div class="caps-head-actions"><button class="btn small" data-action="onboard-history">${icon('clock')} 接入记录</button><button class="btn small" data-action="versions">执行版本记录</button><button class="btn small" data-action="refresh-capabilities">↻ 重新读取能力</button></div></div>` +
      `<div class="caps-grid">${cards}</div>`,
  );
}
