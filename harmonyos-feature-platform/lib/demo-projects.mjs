// Single-project records stay valid. Only exceptional splits carry a demos list.
export function taskDemos(task) {
  const implementation = task.context?.implement;
  if (implementation?.demos?.length) return implementation.demos;
  const project = implementation?.project || task.resultProject || (task.target === 'existing' ? task.project : null);
  return project ? [{demoId:'D01',project,scenarioIds:task.scenarios || [],signingBaselinePath:implementation?.signingBaselinePath}] : [];
}
export function demoTask(task, demo) {
  if (!task.context?.implement?.demos) return task;
  const implementation = task.context?.implement || {};
  const select = entries => Object.fromEntries(Object.entries(entries || {}).filter(([id]) => demo.scenarioIds.includes(id)));
  return {...task, scenarios:demo.scenarioIds, context:{...task.context, implement:{...implementation,
    project:demo.project,signingBaselinePath:demo.signingBaselinePath,
    baselines:select(implementation.baselines),implementations:select(implementation.implementations)}}};
}
