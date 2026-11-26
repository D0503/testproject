export interface CaptureOptions {
  frameCount?: number;
  previewW?: number;
  previewH?: number;
  push?: boolean;
  intervalMs?: number;
  policy?: number;
}

export interface CaptureResult {
  arCreate: number;
  arPreviewSize: number;
  arConfigure: number;
  arResume: number;
  arFrameCreate: number;
  camImageW: number;
  camImageH: number;
  camTextureW: number;
  camTextureH: number;
  updated: number;
  pushAttempts: number;
  pushed: number;
  pushFailed: number;
  duplicates: number;
  skipped: number;
  lastPushStatus: number;
  firstPushOkIndex: number;
  lastImageW: number;
  lastImageH: number;
  lastTracking: number;
  report: string;
}

export interface ProgressResult {
  status: number;
  progress: number;
  stage: number;
}

export interface TaskStateResult {
  finishedCount: number;
  lastStatus: number;
}

export const isSupportGs: () => number;
export const createSession: (workPath: string) => number;
export const destroySession: () => number;
export const capture: (options?: CaptureOptions) => Promise<CaptureResult>;
export const stopCapture: () => number;
export const startRecon: (modelFile: string, format?: string) => number;
export const setRunningMode: (mode: number) => number;
export const getProgress: () => ProgressResult;
export const saveResultToFile: (modelFile: string, format?: string) => number;
export const getTaskState: () => TaskStateResult;
export const waitTask: (timeoutMs: number) => Promise<string>;
export const getRefinedFrames: () => Promise<string>;
export const fileSize: (path: string) => number;
export const retestSession: (workPath: string, modelFile: string) => Promise<string>;
