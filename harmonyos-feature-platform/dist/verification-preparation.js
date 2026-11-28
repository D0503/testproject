import { api } from './api.js';
import { esc, $, icon } from './ui.js';

export async function openVerificationPreparation(id, onSaved) {
  const root = '/api/tasks/' + encodeURIComponent(id) + '/verification-preparation';
  const saved = await api(root);
  const dialog = $('#createDialog');
  dialog.innerHTML = `<form id="verificationPreparationForm"><div class="dialog-head"><h2>验证设置</h2><button type="button" class="close" data-close="createDialog" aria-label="关闭">${icon('close')}</button></div>
    <div class="dialog-body"><p class="notice">任务执行和恢复使用本轮绑定环境。此处检查当前全局 SDK／Studio，保存成功后才切换本任务环境。每次进入验证阶段会自动检查环境、设备和签名。</p><div class="form-grid">
    <label class="field wide">验证环境<select name="kind"><option value="build-only">仅构建</option><option value="real-device">真机</option><option value="emulator">模拟器</option></select></label>
    <div class="wide"><button type="button" class="btn" id="inspectVerification">重新检查环境与设备</button></div>
    <pre class="wide" id="verificationEnvironment" style="white-space:pre-wrap;overflow-wrap:anywhere" role="status">正在自动检查环境…</pre>
    <label class="field wide">设备候选<select name="selectionId"><option value="">请先枚举设备</option></select></label>
    <div class="notice wide">仅构建无需设备。确认模拟器时会按所选名称启动并检查连接；不会创建或下载模拟器。特性不支持的场景仍须记录为待真机验证。</div>
    <div class="wide"><button type="button" class="btn" id="createSigningWorkspace">准备原工程签名</button><button type="button" class="btn" id="abandonSigningWorkspace" hidden>放弃签名准备</button><p id="signingWorkspaceHint" style="overflow-wrap:anywhere" role="status">工程已有有效签名且构建目标已引用时，可直接保存验证设置。需要新增或修改签名时，先准备，再在 DevEco Studio 配置。</p></div>
    <div class="notice wide">签名配置和名称从原工程自动识别。已有有效签名直接检查接入；新增或修改签名时检查差异并登记环境基线。此页面不收集密码或私钥。配置检查通过不代表签名已获设备授权，最终以安装结果为准。</div>
    <p class="wide" id="verificationPreparationError" role="alert"></p></div></div>
    <div class="dialog-foot"><button type="button" class="btn" data-close="createDialog">取消</button><button class="btn primary" type="submit">保存验证设置</button></div></form>`;
  const form = $('#verificationPreparationForm');
  form.elements.kind.value = saved.kind || 'build-only';
  let inspectedKind = null;
  let confirmSigning = Boolean(saved.signingPreparation);
  const signingHint = $('#signingWorkspaceHint');
  const abandon = $('#abandonSigningWorkspace');
  const showSigningSession = project => {
    abandon.hidden = !project;
    if (project) signingHint.textContent = '已记录工程状态并占用原工程。请在 DevEco Studio 完成配置，再保存验证设置，平台会自动识别签名；只有一套签名时自动补齐产品引用：' + project + '。关闭弹窗仍保留占用；保存成功或放弃签名准备后释放。';
  };
  showSigningSession(saved.signingPreparation?.projects?.join('；') || saved.signingPreparation?.project);
  if (saved.demos?.length > 1 && !saved.signingPreparation) signingHint.textContent = '本任务包含 ' + saved.demos.length + ' 个 Demo。准备签名将记录并占用全部工程，请逐个在 DevEco Studio 配置，再统一保存：' + saved.demos.map(demo => demo.demoId + '：' + demo.project).join('；');
  abandon.onclick = async () => {
    abandon.disabled = true;
    try {
      await api(root + '/signing-workspace', {method:'DELETE'});
      confirmSigning = false;
      abandon.hidden = true;
      signingHint.textContent = '已放弃签名准备并释放工程占用；工程中已发生的修改保留。再次配置签名前请重新准备。';
      await onSaved({abandonedSigning:true});
    } catch (error) { $('#verificationPreparationError').textContent = error.message; }
    finally { abandon.disabled = false; }
  };
  const status = $('#verificationEnvironment');
  $('#createSigningWorkspace').onclick = async event => {
    event.target.disabled = true;
    try {
      const result = await api(root + '/signing-workspace', {method: 'POST', body: {}});
      confirmSigning = true;
      showSigningSession(result.projects?.join('；') || result.project);
    } catch (error) { $('#verificationPreparationError').textContent = error.message; }
    finally { event.target.disabled = false; }
  };
  let inspectionRequest = 0;
  async function inspectCurrent() {
    const request = ++inspectionRequest;
    const kind = form.elements.kind.value;
    const selected = inspectedKind === kind ? form.elements.selectionId.value :
      saved.kind === kind ? saved.device?.selectionId || saved.device?.serial || '' : '';
    inspectedKind = null;
    const button = $('#inspectVerification');
    button.disabled = true;
    status.textContent = '正在自动检查环境…';
    $('#verificationPreparationError').textContent = '';
    try {
      const result = await api(root + '/inspect', {method:'POST', body:{kind}});
      if (request !== inspectionRequest || form.elements.kind.value !== kind) return;
      status.textContent = result.environment.ok ? '构建环境检查通过。' : result.environment.error || '构建环境检查失败。';
      if (result.error) status.textContent += '\n' + result.error;
      form.elements.selectionId.innerHTML = '<option value="">请选择设备</option>' + (result.candidates || []).map(item =>
        '<option value="' + esc(item.selectionId) + '">' + esc([item.name,item.status,item.osVersion,item.serial].filter(Boolean).join(' · ')) + '</option>').join('');
      // Restore only the user's previous choice, never auto-select a new candidate.
      if ((result.candidates || []).some(item => item.selectionId === selected)) form.elements.selectionId.value = selected;
      inspectedKind = result.environment.ok && !result.error ? kind : null;
      if (kind !== 'build-only' && !result.candidates?.length && !result.error) status.textContent += '\n没有可选设备，请连接设备后重新检查。';
    } catch (error) {
      if (request === inspectionRequest) status.textContent = error.message;
    } finally {
      if (request === inspectionRequest) button.disabled = false;
    }
  }
  form.elements.kind.onchange = () => {
    form.elements.selectionId.innerHTML = '<option value="">正在读取设备…</option>';
    return inspectCurrent();
  };
  $('#inspectVerification').onclick = inspectCurrent;
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const value = Object.fromEntries(new FormData(form));
      if (inspectedKind !== value.kind) throw new Error('请等待环境检查通过，或点击重新检查');
      value.confirmSigning = confirmSigning;
      await api(root, {method: 'PUT', body: value});
      dialog.close();
      await onSaved();
    } catch (error) { $('#verificationPreparationError').textContent = error.message; }
    finally { button.disabled = false; }
  };
  dialog.showModal();
  await inspectCurrent();
}
