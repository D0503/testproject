export const runPipelineLifecycle: (durationMs: number) => Promise<string[]>;
export const runDestroyConstraints: () => string[];
export const runPipelineLimit: (count: number) => string[];
export const runSpaceRenderParams: (mode: string, x: number, y: number, z: number,
  surroundTime: number, surroundDirection: number, extRadius: number, extAngle: number) => string[];
export const runHoaDemo: (validTopology: boolean) => string[];
