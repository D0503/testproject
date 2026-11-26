if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface ArReconPage_Params {
    logs?: string[];
    supportResult?: string;
    progressText?: string;
    busy?: boolean;
    filesDir?: string;
    timerId?: number;
}
import hilog from "@ohos:hilog";
import type common from "@ohos:app.ability.common";
import abilityAccessCtrl from "@ohos:abilityAccessCtrl";
import type { Permissions } from "@ohos:abilityAccessCtrl";
import fileIo from "@ohos:file.fs";
import arcap from "@normalized:Y&&&libarcap.so&";
import recon from "@normalized:Y&&&librecon.so&";
const STATUS_NAMES: Record<string, string> = {
    '0': 'SPATIAL_RECON_STATUS_SUCCESS(0)',
    '801': 'SPATIAL_RECON_STATUS_DEVICE_NOT_SUPPORT(801)',
    '1023700001': 'SPATIAL_RECON_STATUS_EXCEEDS_MAXIMUM(1023700001)',
    '1023700002': 'SPATIAL_RECON_STATUS_INVALID_WORK_PATH(1023700002)',
    '1023700003': 'SPATIAL_RECON_STATUS_INVALID_FRAME_DATA(1023700003)',
    '1023700004': 'SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED(1023700004)',
    '1023700005': 'SPATIAL_RECON_STATUS_STAGE_BUILDING(1023700005)',
    '1023700006': 'SPATIAL_RECON_STATUS_STAGE_NOT_FINISHED(1023700006)',
    '1023700007': 'SPATIAL_RECON_STATUS_FAILED(1023700007)'
};
const STAGE_NAMES: Record<string, string> = {
    '0': 'INIT', '1': 'BUILDING', '2': 'PAUSED', '3': 'FINISHED', '4': 'SAVING', '5': 'UNKNOWN'
};
function statusText(code: number): string {
    return STATUS_NAMES[`${code}`] ?? `未知码(${code})`;
}
class ArReconPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__supportResult = new ObservedPropertySimplePU('未查询', this, "supportResult");
        this.__progressText = new ObservedPropertySimplePU('空闲', this, "progressText");
        this.__busy = new ObservedPropertySimplePU(false, this, "busy");
        this.filesDir = '';
        this.timerId = -1;
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: ArReconPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.supportResult !== undefined) {
            this.supportResult = params.supportResult;
        }
        if (params.progressText !== undefined) {
            this.progressText = params.progressText;
        }
        if (params.busy !== undefined) {
            this.busy = params.busy;
        }
        if (params.filesDir !== undefined) {
            this.filesDir = params.filesDir;
        }
        if (params.timerId !== undefined) {
            this.timerId = params.timerId;
        }
    }
    updateStateVars(params: ArReconPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__supportResult.purgeDependencyOnElmtId(rmElmtId);
        this.__progressText.purgeDependencyOnElmtId(rmElmtId);
        this.__busy.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__supportResult.aboutToBeDeleted();
        this.__progressText.aboutToBeDeleted();
        this.__busy.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __logs: ObservedPropertyObjectPU<string[]>;
    get logs() {
        return this.__logs.get();
    }
    set logs(newValue: string[]) {
        this.__logs.set(newValue);
    }
    private __supportResult: ObservedPropertySimplePU<string>;
    get supportResult() {
        return this.__supportResult.get();
    }
    set supportResult(newValue: string) {
        this.__supportResult.set(newValue);
    }
    private __progressText: ObservedPropertySimplePU<string>;
    get progressText() {
        return this.__progressText.get();
    }
    set progressText(newValue: string) {
        this.__progressText.set(newValue);
    }
    private __busy: ObservedPropertySimplePU<boolean>;
    get busy() {
        return this.__busy.get();
    }
    set busy(newValue: boolean) {
        this.__busy.set(newValue);
    }
    private filesDir: string;
    private timerId: number;
    aboutToAppear(): void {
        const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = context.filesDir;
        this.log(`应用文件目录: ${this.filesDir}`);
    }
    aboutToDisappear(): void {
        this.stopTimer();
    }
    log(msg: string): void {
        const time = new Date();
        const ts = `${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}`;
        this.logs.unshift(`[${ts}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 400) {
            this.logs.pop();
        }
    }
    logReport(report: string): void {
        for (const line of report.split('\n')) {
            if (line.length > 0) {
                this.log(line);
            }
        }
    }
    startTimer(): void {
        this.stopTimer();
        this.timerId = setInterval((): void => {
            const p = arcap.getProgress();
            this.progressText = `progress=${p.progress.toFixed(3)}, stage=${STAGE_NAMES[`${p.stage}`] ?? p.stage}, ` +
                `status=${p.status}, 回调次数=${arcap.getTaskState().finishedCount}`;
        }, 1000);
    }
    stopTimer(): void {
        if (this.timerId >= 0) {
            clearInterval(this.timerId);
            this.timerId = -1;
        }
        this.progressText = '空闲';
    }
    async ensurePermissions(): Promise<boolean> {
        try {
            const atManager = abilityAccessCtrl.createAtManager();
            const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const result = await atManager.requestPermissionsFromUser(ctx, ['ohos.permission.CAMERA', 'ohos.permission.GYROSCOPE', 'ohos.permission.ACCELEROMETER'] as Permissions[]);
            const granted = result.authResults.every((value: number): boolean => value === 0);
            this.log(`相机/陀螺仪/加速度计权限: ${granted ? '已全部授予' : '未全部授予(' + result.authResults.join(',') + ')'}`);
            return granted;
        }
        catch (e) {
            this.log(`权限申请异常: ${JSON.stringify(e)}`);
            return false;
        }
    }
    workDir(): string {
        const dir = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(dir)) {
                fileIo.mkdirSync(dir, true);
            }
        }
        catch (e) {
            this.log(`工作目录准备异常: ${JSON.stringify(e)}`);
        }
        return dir;
    }
    doIsSupport(): void {
        const ret = arcap.isSupportGs();
        this.supportResult = statusText(ret);
        this.log(`IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) => ${this.supportResult}`);
    }
    doCreateSession(): void {
        const dir = this.workDir();
        const ret = arcap.createSession(dir);
        this.log(`CreateSession(workPath=${dir}) => ${statusText(ret)}（1023700005 表示本库会话已存在）`);
    }
    doDestroy(): void {
        this.stopTimer();
        this.log(`DestroySession => ${statusText(arcap.destroySession())}`);
    }
    async doCapture(label: string, options: arcap.CaptureOptions): Promise<void> {
        if (this.busy) {
            this.log('已有任务在执行，请稍候');
            return;
        }
        this.busy = true;
        this.log(`${label} 开始...`);
        try {
            const result: arcap.CaptureResult = await arcap.capture(options);
            this.logReport(result.report);
            this.log(`${label} 结果: Update成功=${result.updated}, 推帧尝试=${result.pushAttempts}, ` +
                `推帧成功=${result.pushed}, 推帧失败=${result.pushFailed}, 首个成功帧=${result.firstPushOkIndex}, ` +
                `末帧图像=${result.lastImageW}x${result.lastImageH}, 跟踪=${result.lastTracking}, ` +
                `末次推帧=${result.lastPushStatus}, 相机配置=${result.camImageW}x${result.camImageH}`);
        }
        catch (e) {
            this.log(`${label} 异常: ${JSON.stringify(e)}`);
        }
        this.busy = false;
    }
    doStopCapture(): void {
        arcap.stopCapture();
        this.log('已请求停止采集');
    }
    doStartRecon(autoSave: boolean): void {
        const model = autoSave ? `${this.workDir()}recon_ar.ply` : '';
        const ret = arcap.startRecon(model, 'ply');
        this.log(`StartSession(${autoSave ? 'writeInfo非空, 自动保存PLY' : 'writeInfo=null'}) => ${statusText(ret)}`);
        if (ret === 0) {
            this.log(`StartSession后 SetRunningMode(前台) => ${statusText(arcap.setRunningMode(0))}`);
            this.startTimer();
        }
    }
    doSetMode(mode: number): void {
        this.log(`SetRunningMode(${mode === 0 ? '前台默认' : '后台'}) => ${statusText(arcap.setRunningMode(mode))}`);
    }
    doProgress(): void {
        const p = arcap.getProgress();
        this.log(`GetProgress => ${statusText(p.status)}, progress=${p.progress.toFixed(3)}, ` +
            `stage=${STAGE_NAMES[`${p.stage}`] ?? p.stage}`);
    }
    doSave(format: string): void {
        const model = `${this.workDir()}recon_manual.${format}`;
        const ret = arcap.saveResultToFile(model, format);
        this.log(`SaveResultToFile(${format.toUpperCase()}) => ${statusText(ret)}（返回值仅初始验证状态，实际结果看回调）`);
        if (ret === 0) {
            this.startTimer();
        }
    }
    async doWait(timeoutMs: number): Promise<void> {
        this.log(`等待任务结束（最长${timeoutMs / 1000}s）...`);
        const report: string = await arcap.waitTask(timeoutMs);
        this.stopTimer();
        this.logReport(report);
    }
    async doRefined(): Promise<void> {
        const report: string = await arcap.getRefinedFrames();
        this.logReport(report);
    }
    doFile(name: string): void {
        const size = arcap.fileSize(`${this.workDir()}${name}`);
        this.log(`文件 ${name}: ${size >= 0 ? `${size} 字节` : '不存在'}`);
    }
    doCallback(): void {
        const s = arcap.getTaskState();
        this.log(`任务结束回调: 次数=${s.finishedCount}, 最近状态=${s.lastStatus}（-1=未触发）`);
    }
    // 自检：把 rawfile 中的合成 3DGS 模型复制为沙箱 recon_ar.ply，用于验证 SR-S005 的重建结果加载路径（非重建产物）
    stageSandboxPly(): void {
        try {
            const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const data: Uint8Array = ctx.resourceManager.getRawFileContentSync('model.ply');
            const dir = this.workDir();
            const file = fileIo.openSync(`${dir}recon_ar.ply`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            fileIo.writeSync(file.fd, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            fileIo.closeSync(file);
            this.log(`已生成沙箱自检文件 recon_ar.ply（合成模型副本，${data.byteLength} 字节），可到 SR-S005 页点击“加载重建结果”`);
        }
        catch (e) {
            this.log(`生成沙箱自检文件失败: ${JSON.stringify(e)}`);
        }
    }
    // 受控重验：按官网时序逐项采样返回码（合成帧，独立会话，结束后销毁）
    async doRetest(): Promise<void> {
        if (this.busy) {
            this.log('已有任务在执行，请稍候');
            return;
        }
        this.busy = true;
        try {
            recon.destroySession();
            arcap.destroySession();
            const dir = this.workDir();
            this.log('受控重验开始（最长约2.5分钟）...');
            const report: string = await arcap.retestSession(dir, `${dir}retest_runmode.mp4`);
            this.logReport(report);
        }
        catch (e) {
            this.log(`受控重验异常: ${JSON.stringify(e)}`);
        }
        this.busy = false;
    }
    // 一键链路：权限 → IsSupport → 会话 → AR采集推帧 → StartSession(自动保存) → 前台模式 → 等待 → 优化帧 → 销毁
    async doPipeline(seconds: number): Promise<void> {
        if (this.busy) {
            this.log('已有任务在执行，请稍候');
            return;
        }
        this.busy = true;
        try {
            const dir = this.workDir();
            recon.destroySession();
            if (!(await this.ensurePermissions())) {
                this.busy = false;
                return;
            }
            const support = arcap.isSupportGs();
            this.supportResult = statusText(support);
            if (support !== 0) {
                this.log(`设备不支持，流程中止: ${this.supportResult}`);
                this.busy = false;
                return;
            }
            arcap.destroySession();
            this.log(`CreateSession => ${statusText(arcap.createSession(dir))}`);
            const frames = Math.max(1, Math.round(seconds * 1000 / 100));
            this.log(`AR 采集 ${seconds}s（约${frames}帧，间隔100ms）并推帧，请缓慢移动设备环绕被摄物体...`);
            const result: arcap.CaptureResult = await arcap.capture({ frameCount: frames, previewW: 1080, previewH: 1440, push: true, intervalMs: 100, policy: 0 });
            this.logReport(result.report);
            this.log(`采集汇总: Update成功=${result.updated}, 推帧成功=${result.pushed}, 推帧失败=${result.pushFailed}`);
            if (result.pushed > 0) {
                const model = `${dir}recon_ar.ply`;
                this.log(`StartSession(writeInfo非空) => ${statusText(arcap.startRecon(model, 'ply'))}`);
                this.log(`SetRunningMode(前台) => ${statusText(arcap.setRunningMode(0))}`);
                this.startTimer();
                const waitReport: string = await arcap.waitTask(900000);
                this.stopTimer();
                this.logReport(waitReport);
                this.log(`GetProgress(结束) => ${JSON.stringify(arcap.getProgress())}`);
                const refined: string = await arcap.getRefinedFrames();
                this.logReport(refined);
                this.doFile('recon_ar.ply');
            }
            else {
                this.log('无成功推入的AR帧，不启动重建');
            }
        }
        catch (e) {
            this.log(`一键流程异常: ${JSON.stringify(e)}`);
            this.stopTimer();
        }
        this.busy = false;
    }
    groupTitle(title: string, parent = null) {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(title);
            Text.fontSize(14);
            Text.fontWeight(FontWeight.Bold);
            Text.fontColor('#0A5EB0');
            Text.alignSelf(ItemAlign.Start);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
    }
    row(btns: ButtonCallback[], parent = null) {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
        }, Flex);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            ForEach.create();
            const forEachItemGenFunction = _item => {
                const item = _item;
                this.observeComponentCreation2((elmtId, isInitialRender) => {
                    Button.createWithLabel(item.label);
                    Button.fontSize(12);
                    Button.height(34);
                    Button.enabled(!this.busy);
                    Button.backgroundColor(item.negative ? '#8A8A8A' : '#0A5EB0');
                    Button.margin(3);
                    Button.onClick(() => item.action());
                }, Button);
                Button.pop();
            };
            this.forEachUpdateFunction(elmtId, btns, forEachItemGenFunction);
        }, ForEach);
        ForEach.pop();
        Flex.pop();
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('SR-S003 AR Engine 数据帧接入（逐帧诊断与成功链路）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`设备支持: ${this.supportResult} · ${this.progressText}`);
            Text.fontSize(12);
            Text.fontColor('#333333');
            Text.margin({ bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.padding({ left: 10, right: 10 });
        }, Column);
        this.groupTitle.bind(this)('前置：设备支持与会话');
        this.row.bind(this)([
            { label: '查询设备支持', action: () => this.doIsSupport() },
            { label: '创建会话(有效目录)', action: () => this.doCreateSession() },
            { label: '销毁会话', action: () => this.doDestroy() }
        ]);
        this.groupTitle.bind(this)('AR帧诊断（不推帧，记录每帧图像尺寸与跟踪状态）');
        this.row.bind(this)([
            { label: 'AR诊断x30(1080x1440)', action: () => this.doCapture('AR诊断', { frameCount: 30, push: false, intervalMs: 100 }) },
            { label: 'AR诊断x30(预览1440x1080)', negative: true, action: () => this.doCapture('AR诊断(1440x1080)', { frameCount: 30, previewW: 1440, previewH: 1080, push: false, intervalMs: 100 }) },
            { label: '停止采集', negative: true, action: () => this.doStopCapture() }
        ]);
        this.groupTitle.bind(this)('AR推帧：先ARSession_Update再PushARFrame');
        this.row.bind(this)([
            { label: 'AR推帧x30(全部更新帧)', action: () => this.doCapture('AR推帧(全部)', { frameCount: 30, push: true, intervalMs: 100, policy: 0 }) },
            { label: 'AR推帧x30(仅1080x1440帧)', action: () => this.doCapture('AR推帧(规格帧)', { frameCount: 30, push: true, intervalMs: 100, policy: 1 }) },
            { label: 'AR推帧x30(规格+TRACKING帧)', action: () => this.doCapture('AR推帧(规格+跟踪)', { frameCount: 30, push: true, intervalMs: 100, policy: 2 }) }
        ]);
        this.groupTitle.bind(this)('启动重建与运行模式');
        this.row.bind(this)([
            { label: 'StartSession(不保存)', action: () => this.doStartRecon(false) },
            { label: 'StartSession(自动保存PLY)', action: () => this.doStartRecon(true) },
            { label: '前台模式', action: () => this.doSetMode(0) },
            { label: '后台模式', action: () => this.doSetMode(1) },
            { label: 'GetProgress', action: () => this.doProgress() },
            { label: '等待任务结束(3分钟)', action: () => this.doWait(180000) },
            { label: '回调状态', action: () => this.doCallback() }
        ]);
        this.groupTitle.bind(this)('结果保存与优化帧');
        this.row.bind(this)([
            { label: '手动保存PLY', action: () => this.doSave('ply') },
            { label: '手动保存MP4', action: () => this.doSave('mp4') },
            { label: 'GetRefinedFrame遍历', action: () => this.doRefined() },
            { label: '查看recon_ar.ply', action: () => this.doFile('recon_ar.ply') },
            { label: '查看recon_manual.ply', action: () => this.doFile('recon_manual.ply') }
        ]);
        this.groupTitle.bind(this)('受控重验：时序返回码（合成帧）');
        this.row.bind(this)([
            { label: '受控重验:时序返回码', negative: true, action: () => this.doRetest() },
            { label: '自检:生成沙盒PLY副本', negative: true, action: () => this.stageSandboxPly() }
        ]);
        this.groupTitle.bind(this)('一键链路：采集→推帧→重建→自动保存→优化帧');
        this.row.bind(this)([
            { label: '一键(采集10s)', action: () => this.doPipeline(10) },
            { label: '一键(采集30s)', action: () => this.doPipeline(30) }
        ]);
        this.groupTitle.bind(this)('运行日志');
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            ForEach.create();
            const forEachItemGenFunction = (_item, index: number) => {
                const line = _item;
                this.observeComponentCreation2((elmtId, isInitialRender) => {
                    Text.create(line);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(elmtId, this.logs, forEachItemGenFunction, (line: string, index: number) => `${index}_${line}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(params: Object): void {
    }
    static getEntryName(): string {
        return "ArReconPage";
    }
}
interface ButtonCallback {
    label: string;
    action: () => void;
    negative?: boolean;
}
registerNamedRoute(() => new ArReconPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/ArReconPage", pageFullPath: "entry/src/main/ets/pages/ArReconPage", integratedHsp: "false", moduleType: "followWithHap" });
