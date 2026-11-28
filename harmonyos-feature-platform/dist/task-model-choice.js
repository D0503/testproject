// 模型选项与默认模型来自后端 GET /api/meta（app.js 注入），此处只保留纯表单读取逻辑。
import { esc } from './ui.js';

export function modelDatalist(choices = []) {
  return choices.map((choice) => `<option value="${esc(choice.id)}">${esc(choice.label)}</option>`).join('');
}

export function modelCatalogStatus(catalog) {
  if (catalog?.status === 'ready') return `已从本机 OpenCode 读取 ${catalog.ids.length} 个模型`;
  if (catalog?.status === 'empty') return 'OpenCode 未返回模型，请先在本机配置模型后重新读取。';
  return catalog?.error || '尚未读取 OpenCode 模型，可重新读取或手动输入 provider/model。';
}

export function selectedModel(form) {
  return form.elements.model.value === 'custom' ? form.elements.customModel.value.trim() : form.elements.model.value;
}
