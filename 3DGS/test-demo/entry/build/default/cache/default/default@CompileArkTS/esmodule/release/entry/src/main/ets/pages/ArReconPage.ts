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
function statusText(u3: number): string {
    return STATUS_NAMES[`${u3}`] ?? `未知码(${u3})`;
}
class ArReconPage extends ViewPU {
    constructor(o3, p3, q3, r3 = -1, s3 = undefined, t3) {
        super(o3, q3, r3, t3);
        if (typeof s3 === "function") {
            this.paramsGenerator_ = s3;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__supportResult = new ObservedPropertySimplePU('未查询', this, "supportResult");
        this.__progressText = new ObservedPropertySimplePU('空闲', this, "progressText");
        this.__busy = new ObservedPropertySimplePU(false, this, "busy");
        this.filesDir = '';
        this.timerId = -1;
        this.setInitiallyProvidedValue(p3);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(n3: ArReconPage_Params) {
        if (n3.logs !== undefined) {
            this.logs = n3.logs;
        }
        if (n3.supportResult !== undefined) {
            this.supportResult = n3.supportResult;
        }
        if (n3.progressText !== undefined) {
            this.progressText = n3.progressText;
        }
        if (n3.busy !== undefined) {
            this.busy = n3.busy;
        }
        if (n3.filesDir !== undefined) {
            this.filesDir = n3.filesDir;
        }
        if (n3.timerId !== undefined) {
            this.timerId = n3.timerId;
        }
    }
    updateStateVars(m3: ArReconPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(l3) {
        this.__logs.purgeDependencyOnElmtId(l3);
        this.__supportResult.purgeDependencyOnElmtId(l3);
        this.__progressText.purgeDependencyOnElmtId(l3);
        this.__busy.purgeDependencyOnElmtId(l3);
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
    set logs(k3: string[]) {
        this.__logs.set(k3);
    }
    private __supportResult: ObservedPropertySimplePU<string>;
    get supportResult() {
        return this.__supportResult.get();
    }
    set supportResult(j3: string) {
        this.__supportResult.set(j3);
    }
    private __progressText: ObservedPropertySimplePU<string>;
    get progressText() {
        return this.__progressText.get();
    }
    set progressText(i3: string) {
        this.__progressText.set(i3);
    }
    private __busy: ObservedPropertySimplePU<boolean>;
    get busy() {
        return this.__busy.get();
    }
    set busy(h3: boolean) {
        this.__busy.set(h3);
    }
    private filesDir: string;
    private timerId: number;
    aboutToAppear(): void {
        const g3 = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = g3.filesDir;
        this.log(`应用文件目录: ${this.filesDir}`);
    }
    aboutToDisappear(): void {
        this.stopTimer();
    }
    log(d3: string): void {
        const e3 = new Date();
        const f3 = `${e3.getHours()}:${e3.getMinutes()}:${e3.getSeconds()}`;
        this.logs.unshift(`[${f3}] ${d3}`);
        if (this.logs.length > 400) {
            this.logs.pop();
        }
    }
    logReport(b3: string): void {
        for (const c3 of b3.split('\n')) {
            if (c3.length > 0) {
                this.log(c3);
            }
        }
    }
    startTimer(): void {
        this.stopTimer();
        this.timerId = setInterval((): void => {
            const a3 = arcap.getProgress();
            this.progressText = `progress=${a3.progress.toFixed(3)}, stage=${STAGE_NAMES[`${a3.stage}`] ?? a3.stage}, ` +
                `status=${a3.status}, 回调次数=${arcap.getTaskState().finishedCount}`;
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
            const v2 = abilityAccessCtrl.createAtManager();
            const w2 = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const x2 = await v2.requestPermissionsFromUser(w2, ['ohos.permission.CAMERA', 'ohos.permission.GYROSCOPE', 'ohos.permission.ACCELEROMETER'] as Permissions[]);
            const y2 = x2.authResults.every((z2: number): boolean => z2 === 0);
            this.log(`相机/陀螺仪/加速度计权限: ${y2 ? '已全部授予' : '未全部授予(' + x2.authResults.join(',') + ')'}`);
            return y2;
        }
        catch (u2) {
            this.log(`权限申请异常: ${JSON.stringify(u2)}`);
            return false;
        }
    }
    workDir(): string {
        const s2 = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(s2)) {
                fileIo.mkdirSync(s2, true);
            }
        }
        catch (t2) {
            this.log(`工作目录准备异常: ${JSON.stringify(t2)}`);
        }
        return s2;
    }
    doIsSupport(): void {
        const r2 = arcap.isSupportGs();
        this.supportResult = statusText(r2);
        this.log(`IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) => ${this.supportResult}`);
    }
    doCreateSession(): void {
        const p2 = this.workDir();
        const q2 = arcap.createSession(p2);
        this.log(`CreateSession(workPath=${p2}) => ${statusText(q2)}（1023700005 表示本库会话已存在）`);
    }
    doDestroy(): void {
        this.stopTimer();
        this.log(`DestroySession => ${statusText(arcap.destroySession())}`);
    }
    async doCapture(l2: string, m2: arcap.CaptureOptions): Promise<void> {
        if (this.busy) {
            this.log('已有任务在执行，请稍候');
            return;
        }
        this.busy = true;
        this.log(`${l2} 开始...`);
        try {
            const o2: arcap.CaptureResult = await arcap.capture(m2);
            this.logReport(o2.report);
            this.log(`${l2} 结果: Update成功=${o2.updated}, 推帧尝试=${o2.pushAttempts}, ` +
                `推帧成功=${o2.pushed}, 推帧失败=${o2.pushFailed}, 首个成功帧=${o2.firstPushOkIndex}, ` +
                `末帧图像=${o2.lastImageW}x${o2.lastImageH}, 跟踪=${o2.lastTracking}, ` +
                `末次推帧=${o2.lastPushStatus}, 相机配置=${o2.camImageW}x${o2.camImageH}`);
        }
        catch (n2) {
            this.log(`${l2} 异常: ${JSON.stringify(n2)}`);
        }
        this.busy = false;
    }
    doStopCapture(): void {
        arcap.stopCapture();
        this.log('已请求停止采集');
    }
    doStartRecon(i2: boolean): void {
        const j2 = i2 ? `${this.workDir()}recon_ar.ply` : '';
        const k2 = arcap.startRecon(j2, 'ply');
        this.log(`StartSession(${i2 ? 'writeInfo非空, 自动保存PLY' : 'writeInfo=null'}) => ${statusText(k2)}`);
        if (k2 === 0) {
            this.log(`StartSession后 SetRunningMode(前台) => ${statusText(arcap.setRunningMode(0))}`);
            this.startTimer();
        }
    }
    doSetMode(h2: number): void {
        this.log(`SetRunningMode(${h2 === 0 ? '前台默认' : '后台'}) => ${statusText(arcap.setRunningMode(h2))}`);
    }
    doProgress(): void {
        const g2 = arcap.getProgress();
        this.log(`GetProgress => ${statusText(g2.status)}, progress=${g2.progress.toFixed(3)}, ` +
            `stage=${STAGE_NAMES[`${g2.stage}`] ?? g2.stage}`);
    }
    doSave(d2: string): void {
        const e2 = `${this.workDir()}recon_manual.${d2}`;
        const f2 = arcap.saveResultToFile(e2, d2);
        this.log(`SaveResultToFile(${d2.toUpperCase()}) => ${statusText(f2)}（返回值仅初始验证状态，实际结果看回调）`);
        if (f2 === 0) {
            this.startTimer();
        }
    }
    async doWait(b2: number): Promise<void> {
        this.log(`等待任务结束（最长${b2 / 1000}s）...`);
        const c2: string = await arcap.waitTask(b2);
        this.stopTimer();
        this.logReport(c2);
    }
    async doRefined(): Promise<void> {
        const a2: string = await arcap.getRefinedFrames();
        this.logReport(a2);
    }
    doFile(y1: string): void {
        const z1 = arcap.fileSize(`${this.workDir()}${y1}`);
        this.log(`文件 ${y1}: ${z1 >= 0 ? `${z1} 字节` : '不存在'}`);
    }
    doCallback(): void {
        const x1 = arcap.getTaskState();
        this.log(`任务结束回调: 次数=${x1.finishedCount}, 最近状态=${x1.lastStatus}（-1=未触发）`);
    }
    async doPipeline(o1: number): Promise<void> {
        if (this.busy) {
            this.log('已有任务在执行，请稍候');
            return;
        }
        this.busy = true;
        try {
            const q1 = this.workDir();
            recon.destroySession();
            if (!(await this.ensurePermissions())) {
                this.busy = false;
                return;
            }
            const r1 = arcap.isSupportGs();
            this.supportResult = statusText(r1);
            if (r1 !== 0) {
                this.log(`设备不支持，流程中止: ${this.supportResult}`);
                this.busy = false;
                return;
            }
            arcap.destroySession();
            this.log(`CreateSession => ${statusText(arcap.createSession(q1))}`);
            const s1 = Math.max(1, Math.round(o1 * 1000 / 100));
            this.log(`AR 采集 ${o1}s（约${s1}帧，间隔100ms）并推帧，请缓慢移动设备环绕被摄物体...`);
            const t1: arcap.CaptureResult = await arcap.capture({ frameCount: s1, previewW: 1080, previewH: 1440, push: true, intervalMs: 100, policy: 0 });
            this.logReport(t1.report);
            this.log(`采集汇总: Update成功=${t1.updated}, 推帧成功=${t1.pushed}, 推帧失败=${t1.pushFailed}`);
            if (t1.pushed > 0) {
                const u1 = `${q1}recon_ar.ply`;
                this.log(`StartSession(writeInfo非空) => ${statusText(arcap.startRecon(u1, 'ply'))}`);
                this.log(`SetRunningMode(前台) => ${statusText(arcap.setRunningMode(0))}`);
                this.startTimer();
                const v1: string = await arcap.waitTask(900000);
                this.stopTimer();
                this.logReport(v1);
                this.log(`GetProgress(结束) => ${JSON.stringify(arcap.getProgress())}`);
                const w1: string = await arcap.getRefinedFrames();
                this.logReport(w1);
                this.doFile('recon_ar.ply');
            }
            else {
                this.log('无成功推入的AR帧，不启动重建');
            }
        }
        catch (p1) {
            this.log(`一键流程异常: ${JSON.stringify(p1)}`);
            this.stopTimer();
        }
        this.busy = false;
    }
    groupTitle(k1: string, l1 = null) {
        this.observeComponentCreation2((m1, n1) => {
            Text.create(k1);
            Text.fontSize(14);
            Text.fontWeight(FontWeight.Bold);
            Text.fontColor('#0A5EB0');
            Text.alignSelf(ItemAlign.Start);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
    }
    row(z: ButtonCallback[], a1 = null) {
        this.observeComponentCreation2((i1, j1) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
        }, Flex);
        this.observeComponentCreation2((b1, c1) => {
            ForEach.create();
            const d1 = e1 => {
                const f1 = e1;
                this.observeComponentCreation2((g1, h1) => {
                    Button.createWithLabel(f1.label);
                    Button.fontSize(12);
                    Button.height(34);
                    Button.enabled(!this.busy);
                    Button.backgroundColor(f1.negative ? '#8A8A8A' : '#0A5EB0');
                    Button.margin(3);
                    Button.onClick(() => f1.action());
                }, Button);
                Button.pop();
            };
            this.forEachUpdateFunction(b1, z, d1);
        }, ForEach);
        ForEach.pop();
        Flex.pop();
    }
    initialRender() {
        this.observeComponentCreation2((x, y) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((v, w) => {
            Text.create('SR-S003 AR Engine 数据帧接入（逐帧诊断与成功链路）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((t, u) => {
            Text.create(`设备支持: ${this.supportResult} · ${this.progressText}`);
            Text.fontSize(12);
            Text.fontColor('#333333');
            Text.margin({ bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((r, s) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((p, q) => {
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
        this.groupTitle.bind(this)('一键链路：采集→推帧→重建→自动保存→优化帧');
        this.row.bind(this)([
            { label: '一键(采集10s)', action: () => this.doPipeline(10) },
            { label: '一键(采集30s)', action: () => this.doPipeline(30) }
        ]);
        this.groupTitle.bind(this)('运行日志');
        this.observeComponentCreation2((f, g) => {
            ForEach.create();
            const h = (k, l: number) => {
                const m = k;
                this.observeComponentCreation2((n, o) => {
                    Text.create(m);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(f, this.logs, h, (i: string, j: number) => `${j}_${i}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(e: Object): void {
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
