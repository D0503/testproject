import {taskDemos} from './demo-projects.mjs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import JSON5 from 'json5';
import {isDeepStrictEqual} from 'node:util';
import {devecoEnvironment, executionSettings} from './deveco-environment.mjs';
import {signingManifestPath} from './verification-preparation.mjs';
import {signingIdentity, assertProjectSigning} from '../engine/scripts/lib/signing-build.mjs';
import {inspectVerificationEnvironment} from '../engine/scripts/inspect-verification-environment.mjs';
import {listConnectedDevices} from '../engine/scripts/list-connected-devices.mjs';
const identity = environment => ({effective:environment?.effective || {}, tools:environment?.tools || {}});

// A saved choice is reusable; live checks never choose or start a device.
export async function checkVerificationSettings(task, settings, dataRoot, {
  environmentInspector = inspectVerificationEnvironment,
  deviceLister = listConnectedDevices,
  inspectIdentity = signingIdentity,
  checkProjectSigning = assertProjectSigning,
} = {}) {
  const checkedAt = new Date().toISOString();
  const blocked = (code, reason) => ({ok:false, code, reason, checkedAt});
  const saved = task.verificationPreparation;
  if (!saved || !['build-only','emulator','real-device'].includes(saved.kind))
    return blocked('missing', '请打开“验证设置”，首次选择仅构建、真机或模拟器并保存。');
  try {
    let env = devecoEnvironment(executionSettings(task, settings));
    const current = await environmentInspector({sdk:env.DEVECO_SDK_HOME, env});
    if (current.binding) env = devecoEnvironment({buildEnvironment:current.binding}, env);
    if (!current.ok) return blocked('environment_error', '验证环境检查失败：' + current.error + '。请在“验证设置”中处理。');
    if (!saved.environment?.ok || !isDeepStrictEqual(identity(saved.environment), identity(current)))
      return blocked('environment_changed', '构建环境已变化，请打开“验证设置”检查并重新确认。');
    if (saved.kind !== 'build-only') {
      if (!saved.device?.serial) return blocked('missing_device', '尚未选择设备，请打开“验证设置”选择设备。');
      const connected = await deviceLister({env});
      if (!connected.candidates.some(item => item.serial === saved.device.serial))
        return blocked('device_unavailable', '已确认设备不在线，请连接设备，或打开“验证设置”启动原模拟器、重新选择设备。');
    }
    for (const demo of taskDemos(task).length ? taskDemos(task) : [{project:null}]) {
      const demoId = task.context?.implement?.demos ? demo.demoId : undefined;
      const confirmed = demoId ? saved.signingByDemo?.[demoId] : saved.signing;
      if (saved.kind === 'real-device' && confirmed?.status !== 'configured')
        return blocked('missing_signing', (demoId ? demoId + '：' : '') + '原工程签名尚未确认，请在“验证设置”中配置并确认签名。');
      if (confirmed?.status === 'configured') {
        const signing = await inspectIdentity(signingManifestPath(dataRoot, task.id, demoId));
        const project = demo.project;
        if (!project) throw new Error('原工程不存在');
        // The manifest fingerprint includes the entire profile, including product references.
        if (signing.fingerprint !== confirmed.fingerprint) throw new Error('签名确认记录不一致');
        const profile = JSON5.parse(await readFile(join(project, 'build-profile.json5'), 'utf8'));
        const products = profile.app?.products?.filter(product => product.signingConfig === signing.signing.name) || [];
        if (!products.length) throw new Error('原工程 product 未引用已确认签名');
        await checkProjectSigning(project, {product:products[0].name}, signing);
      }
    }
    return {ok:true, code:'reused', checkedAt};
  } catch (error) {
    return blocked('check_failed', '验证设置检查未通过：' + error.message + '。请在“验证设置”中处理后继续。');
  }
}
