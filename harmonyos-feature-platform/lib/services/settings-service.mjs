import { defaults } from '../store.mjs';
import { BACKEND_OPTIONS, CONCURRENCY_OPTIONS } from '../meta.mjs';
import { validModel } from '../model-config.mjs';
import { reject, absolute, optional } from '../http.mjs';
export function createSettingsService(store, executor) {
  return {
    read: () => store.read().settings,
    async save(input) {
      if (Object.keys(input).some((key) => !Object.hasOwn(defaults, key))) reject('设置包含不支持的字段');
      const patch = structuredClone(input);
      // Read, merge and validate inside the same serialized transaction.
      const setting = await store.update((state) => {
        const setting = { ...defaults, ...state.settings, ...patch };
        if (!BACKEND_OPTIONS.includes(setting.backend) || !CONCURRENCY_OPTIONS.includes(String(setting.concurrency)))
          reject('执行后端或并发数无效');
        const modelDefaults = { ...defaults.modelDefaults, ...state.settings.modelDefaults, ...patch.modelDefaults };
        for (const mode of ['review', 'development'])
          if (!validModel(modelDefaults[mode])) reject(`默认模型必须是 provider/model（${mode}）`);
        setting.modelDefaults = modelDefaults;
        const modelChoices = Array.isArray(setting.modelChoices) ? setting.modelChoices : [];
        if (modelChoices.length > 8) reject('模型预设最多 8 个');
        const seenChoices = new Set();
        for (const choice of modelChoices) {
          if (!validModel(choice?.id) || typeof choice?.label !== 'string' || !choice.label.trim() || choice.label.length > 40)
            reject('模型预设必须包含合法 provider/model 与不超过 40 字的名称');
          if (seenChoices.has(choice.id)) reject('模型预设重复：' + choice.id);
          seenChoices.add(choice.id);
        }
        setting.modelChoices = modelChoices.map((choice) => ({ id: choice.id, label: choice.label.trim() }));
        for (const key of ['sdk', 'studio', 'output']) setting[key] = optional(setting[key], key, 1000);
        for (const key of ['sdk', 'studio', 'output'])
          if (setting[key] && !absolute(setting[key])) reject('SDK、Studio 和输出目录必须为绝对路径');
        setting.concurrency = String(setting.concurrency);
        state.settings = setting;
        return structuredClone(setting);
      });
      await executor?.reschedule();
      return setting;
    },
  };
}
