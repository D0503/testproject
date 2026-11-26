if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface ReconPage_Params {
    logs?: string[];
    supportResult?: string;
    filesDir?: string;
}
import type common from "@ohos:app.ability.common";
import abilityAccessCtrl from "@ohos:abilityAccessCtrl";
import type { Permissions } from "@ohos:abilityAccessCtrl";
import fileIo from "@ohos:file.fs";
import promptAction from "@ohos:promptAction";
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
function statusText(g19: number): string {
    return STATUS_NAMES[`${g19}`] ?? `未知码(${g19})`;
}
class ReconPage extends ViewPU {
    constructor(a19, b19, c19, d19 = -1, e19 = undefined, f19) {
        super(a19, c19, d19, f19);
        if (typeof e19 === "function") {
            this.paramsGenerator_ = e19;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__supportResult = new ObservedPropertySimplePU('未查询', this, "supportResult");
        this.filesDir = '';
        this.setInitiallyProvidedValue(b19);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(z18: ReconPage_Params) {
        if (z18.logs !== undefined) {
            this.logs = z18.logs;
        }
        if (z18.supportResult !== undefined) {
            this.supportResult = z18.supportResult;
        }
        if (z18.filesDir !== undefined) {
            this.filesDir = z18.filesDir;
        }
    }
    updateStateVars(y18: ReconPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(x18) {
        this.__logs.purgeDependencyOnElmtId(x18);
        this.__supportResult.purgeDependencyOnElmtId(x18);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__supportResult.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __logs: ObservedPropertyObjectPU<string[]>;
    get logs() {
        return this.__logs.get();
    }
    set logs(w18: string[]) {
        this.__logs.set(w18);
    }
    private __supportResult: ObservedPropertySimplePU<string>;
    get supportResult() {
        return this.__supportResult.get();
    }
    set supportResult(v18: string) {
        this.__supportResult.set(v18);
    }
    private filesDir: string;
    aboutToAppear(): void {
        const u18 = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = u18.filesDir;
        this.log(`应用文件目录: ${this.filesDir}`);
    }
    log(r18: string): void {
        const s18 = new Date();
        const t18 = `${s18.getHours()}:${s18.getMinutes()}:${s18.getSeconds()}`;
        this.logs.unshift(`[${t18}] ${r18}`);
        if (this.logs.length > 200) {
            this.logs.pop();
        }
    }
    doIsSupport(): void {
        const q18 = recon.isSupportGs();
        this.supportResult = statusText(q18);
        this.log(`IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) => ${this.supportResult}`);
        promptAction.showToast({ message: this.supportResult, duration: 2500 });
    }
    doCreateSession(): void {
        const n18 = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(n18)) {
                fileIo.mkdirSync(n18, true);
            }
        }
        catch (p18) {
            this.log(`创建工作目录异常: ${JSON.stringify(p18)}`);
        }
        const o18 = recon.createSession(n18);
        this.log(`CreateSession(workPath=${n18}) => ${statusText(o18)}`);
    }
    doCreateSessionBadPath(): void {
        recon.destroySession();
        const l18 = `${this.filesDir}/not_exist_dir_sub/`;
        const m18 = recon.createSession(l18);
        this.log(`CreateSession(不存在目录=${l18}) => ${statusText(m18)}`);
    }
    async doPushFrames(): Promise<void> {
        this.log('推帧x5 进行中（工作线程异步推帧，单帧处理约数秒）...');
        const k18 = await recon.pushSyntheticFrames(5);
        this.log(`PushFrame x5 => status=${statusText(k18.status)}, 成功推入=${k18.pushed}`);
    }
    doPushInvalidFrame(): void {
        const j18 = recon.pushInvalidFrame();
        this.log(`PushFrame(空指针帧) => ${statusText(j18)}`);
    }
    doPushZeroSizeFrame(): void {
        const i18 = recon.pushZeroSizeFrame();
        this.log(`PushFrame(0x0帧) => ${statusText(i18)}`);
    }
    async doArPushFrames(): Promise<void> {
        try {
            const f18 = abilityAccessCtrl.createAtManager();
            const g18 = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const h18 = await f18.requestPermissionsFromUser(g18, ['ohos.permission.CAMERA', 'ohos.permission.GYROSCOPE', 'ohos.permission.ACCELEROMETER'] as Permissions[]);
            this.log(`相机权限申请结果: ${h18.authResults[0] === 0 ? '已授予' : '未授予(' + h18.authResults[0] + ')'}`);
        }
        catch (e18) {
            this.log(`相机权限申请异常: ${JSON.stringify(e18)}`);
        }
        this.log('AR推帧x10 进行中（Update→PushARFrame）...');
        const d18 = await recon.arEnginePushFrames(10);
        this.log(`ARSession_Create=${d18.arCreate}, Resume=${d18.arResume ?? '-'}, 首次Update=${d18.firstUpdate ?? '-'}, ` +
            `PushARFrame x10 => status=${statusText(d18.status)}, 成功=${d18.pushed}`);
    }
    doSaveBeforeFinish(): void {
        const b18 = `${this.filesDir}/spatial_recon_files/early_save.mp4`;
        const c18 = recon.saveResultToFile(b18, 'mp4', 116.4, 39.9, '');
        this.log(`SaveResultToFile(未完成, mp4) => ${statusText(c18)}`);
    }
    doStartNoSave(): void {
        const a18 = recon.startSessionNoSave();
        this.log(`StartSession(writeInfo=null) => ${statusText(a18)}`);
    }
    doStartAutoSaveMp4(): void {
        const y17 = `${this.filesDir}/spatial_recon_files/recon_auto.mp4`;
        const z17 = recon.startSessionAutoSave(y17, 'mp4', 116.4, 39.9, '');
        this.log(`StartSession(writeInfo非空, MP4) => ${statusText(z17)}`);
    }
    doSavePly(): void {
        const w17 = `${this.filesDir}/spatial_recon_files/recon_manual.ply`;
        const x17 = recon.saveResultToFile(w17, 'ply', 116.4, 39.9, '');
        this.log(`SaveResultToFile(PLY) => ${statusText(x17)}（返回值仅初始验证状态，实际结果看回调）`);
    }
    doRegisterNg(): void {
        const v17 = recon.registerNgCallback();
        this.log(`RegisterNGCallbackFunc => ${v17 === -1 ? '运行时dlsym未解析到NG符号(-1)（26.0.0接口，设备库探测结果为准）' : statusText(v17)}`);
    }
    doUnregisterNg(): void {
        const u17 = recon.unregisterNgCallback();
        this.log(`RegisterNGCallbackFunc(nullptr) => ${u17 === -1 ? '运行时dlsym未解析到NG符号(-1)' : statusText(u17)}`);
    }
    doSetMode(s17: number): void {
        const t17 = recon.setRunningMode(s17);
        this.log(`SetRunningMode(${s17 === 0 ? '前台默认' : '后台'}) => ${statusText(t17)}`);
    }
    doProgress(): void {
        const r17 = recon.getProgress();
        this.log(`GetProgress => ${statusText(r17.status)}, progress=${r17.progress.toFixed(3)}, stage=${STAGE_NAMES[`${r17.stage}`] ?? r17.stage}`);
    }
    doPause(): void {
        this.log(`PauseSession => ${statusText(recon.pauseSession())}`);
    }
    doResume(): void {
        this.log(`ResumeSession => ${statusText(recon.resumeSession())}`);
    }
    doDestroy(): void {
        this.log(`DestroySession => ${statusText(recon.destroySession())}`);
    }
    doCallbackStatus(): void {
        const q17 = recon.getLastCallbackStatus();
        this.log(`回调状态: callback=${q17.callback}, ngCallback=${q17.ngCallback}（-1=未触发）`);
    }
    async doRetest(j17: number, k17: string): Promise<void> {
        const l17 = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(l17)) {
                fileIo.mkdirSync(l17, true);
            }
        }
        catch (p17) {
            this.log(`复测工作目录异常: ${JSON.stringify(p17)}`);
            return;
        }
        const m17 = j17 === 3 ? `${l17}retest_cb.ply` : `${l17}retest_save.mp4`;
        this.log(`${k17} 开始（含等待回调，最长约1-2分钟）...`);
        const n17: string = await recon.startRetest(j17, l17, m17);
        for (const o17 of n17.split('\n')) {
            if (o17.length > 0) {
                this.log(o17);
            }
        }
    }
    groupTitle(f17: string, g17 = null) {
        this.observeComponentCreation2((h17, i17) => {
            Text.create(f17);
            Text.fontSize(14);
            Text.fontWeight(FontWeight.Bold);
            Text.fontColor('#0A5EB0');
            Text.alignSelf(ItemAlign.Start);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
    }
    row(u16: ButtonCallback[], v16 = null) {
        this.observeComponentCreation2((d17, e17) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
        }, Flex);
        this.observeComponentCreation2((w16, x16) => {
            ForEach.create();
            const y16 = z16 => {
                const a17 = z16;
                this.observeComponentCreation2((b17, c17) => {
                    Button.createWithLabel(a17.label);
                    Button.fontSize(12);
                    Button.height(34);
                    Button.backgroundColor(a17.negative ? '#8A8A8A' : '#0A5EB0');
                    Button.margin(3);
                    Button.onClick(() => a17.action());
                }, Button);
                Button.pop();
            };
            this.forEachUpdateFunction(w16, u16, y16);
        }, ForEach);
        ForEach.pop();
        Flex.pop();
    }
    initialRender() {
        this.observeComponentCreation2((s16, t16) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((q16, r16) => {
            Text.create('C/C++ 端侧重建流水线（SR-S001~S004）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((o16, p16) => {
            Text.create(`设备支持: ${this.supportResult}`);
            Text.fontSize(12);
            Text.fontColor('#333333');
            Text.margin({ bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((m16, n16) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((k16, l16) => {
            Column.create();
            Column.width('100%');
            Column.padding({ left: 10, right: 10 });
        }, Column);
        this.groupTitle.bind(this)('SR-S001 设备支持与前置约束');
        this.row.bind(this)([
            { label: '查询设备支持', action: () => this.doIsSupport() },
            { label: '创建会话(有效目录)', action: () => this.doCreateSession() },
            { label: '负例:不存在目录', negative: true, action: () => this.doCreateSessionBadPath() }
        ]);
        this.groupTitle.bind(this)('SR-S002 会话全流程（推帧→启动→模式→进度→暂停恢复→销毁）');
        this.row.bind(this)([
            { label: '推帧x5(1080x1440 RGB)', action: () => this.doPushFrames() },
            { label: '负例:0x0帧', negative: true, action: () => this.doPushZeroSizeFrame() },
            { label: '负例:空指针帧(崩溃观察)', negative: true, action: () => this.doPushInvalidFrame() },
            { label: 'StartSession(不保存)', action: () => this.doStartNoSave() },
            { label: '前台模式', action: () => this.doSetMode(0) },
            { label: '后台模式', action: () => this.doSetMode(1) },
            { label: 'GetProgress', action: () => this.doProgress() },
            { label: 'Pause', action: () => this.doPause() },
            { label: 'Resume', action: () => this.doResume() },
            { label: '回调状态', action: () => this.doCallbackStatus() },
            { label: 'DestroySession', action: () => this.doDestroy() }
        ]);
        this.groupTitle.bind(this)('SR-S003 AR Engine 数据帧接入');
        this.row.bind(this)([
            { label: 'AR推帧x10(Update→PushARFrame)', action: () => this.doArPushFrames() }
        ]);
        this.groupTitle.bind(this)('SR-S004 保存与导出（MP4/PLY 与 NG 回调）');
        this.row.bind(this)([
            { label: '负例:未完成即保存', negative: true, action: () => this.doSaveBeforeFinish() },
            { label: 'StartSession自动保存MP4', action: () => this.doStartAutoSaveMp4() },
            { label: '手动保存PLY', action: () => this.doSavePly() },
            { label: '注册NG回调', action: () => this.doRegisterNg() },
            { label: '取消NG回调', action: () => this.doUnregisterNg() }
        ]);
        this.groupTitle.bind(this)('文档问题复测（受控重验）');
        this.row.bind(this)([
            { label: '复测:启动后推帧时序', action: () => { this.doRetest(1, '复测#2/#3'); } },
            { label: '复测:保存时机三状态', action: () => { this.doRetest(2, '复测#7'); } },
            { label: '复测:回调归属', action: () => { this.doRetest(3, '复测#8'); } }
        ]);
        this.groupTitle.bind(this)('运行日志');
        this.observeComponentCreation2((c16, d16) => {
            ForEach.create();
            const e16 = g16 => {
                const h16 = g16;
                this.observeComponentCreation2((i16, j16) => {
                    Text.create(h16);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(c16, this.logs, e16, (f16: string) => f16, false, false);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(b16: Object): void {
    }
    static getEntryName(): string {
        return "ReconPage";
    }
}
interface ButtonCallback {
    label: string;
    action: () => void;
    negative?: boolean;
}
registerNamedRoute(() => new ReconPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/ReconPage", pageFullPath: "entry/src/main/ets/pages/ReconPage", integratedHsp: "false", moduleType: "followWithHap" });
