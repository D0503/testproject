export interface PushFramesResult {
  status: number;
  pushed: number;
}

export interface ArPushResult {
  arCreate: number;
  arConfig?: number;
  arResume?: number;
  firstUpdate?: number;
  status: number;
  pushed: number;
}

export interface ProgressResult {
  status: number;
  progress: number;
  stage: number;
}

export interface CallbackStatusResult {
  callback: number;
  ngCallback: number;
}

export const isSupportGs: () => number;
export const createSession: (workPath: string) => number;
export const pushSyntheticFrames: (frameCount: number) => Promise<PushFramesResult>;
export const pushInvalidFrame: () => number;
  export const pushZeroSizeFrame: () => number;
export const startSessionNoSave: () => number;
export const startSessionAutoSave: (
  modelFile: string, format: string, longitude: number, latitude: number, audioFile: string) => number;
export const registerNgCallback: () => number;
export const unregisterNgCallback: () => number;
export const setRunningMode: (mode: number) => number;
export const getProgress: () => ProgressResult;
export const pauseSession: () => number;
export const resumeSession: () => number;
export const saveResultToFile: (
  modelFile: string, format: string, longitude: number, latitude: number, audioFile: string) => number;
export const destroySession: () => number;
export const arEnginePushFrames: (frameCount: number) => Promise<ArPushResult>;
export const getLastCallbackStatus: () => CallbackStatusResult;
export const startRetest: (mode: number, workPath: string, modelFile: string) => Promise<string>;
