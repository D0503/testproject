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
function statusText(code: number): string {
    return STATUS_NAMES[`${code}`] ?? `未知码(${code})`;
}
class ReconPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__supportResult = new ObservedPropertySimplePU('未查询', this, "supportResult");
        this.filesDir = '';
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: ReconPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.supportResult !== undefined) {
            this.supportResult = params.supportResult;
        }
        if (params.filesDir !== undefined) {
            this.filesDir = params.filesDir;
        }
    }
    updateStateVars(params: ReconPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__supportResult.purgeDependencyOnElmtId(rmElmtId);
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
    private filesDir: string;
    aboutToAppear(): void {
        const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = context.filesDir;
        this.log(`应用文件目录: ${this.filesDir}`);
    }
    log(msg: string): void {
        const time = new Date();
        const ts = `${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}`;
        this.logs.unshift(`[${ts}] ${msg}`);
        if (this.logs.length > 200) {
            this.logs.pop();
        }
    }
    // SR-S001：查询设备支持 HMS_SpatialRecon_IsSupport(SPATIAL_RECON_MODEL_TYPE_GS)
    doIsSupport(): void {
        const ret = recon.isSupportGs();
        this.supportResult = statusText(ret);
        this.log(`IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) => ${this.supportResult}`);
        promptAction.showToast({ message: this.supportResult, duration: 2500 });
    }
    // SR-S001：用已存在的应用文件目录子目录创建会话（先确保目录存在）
    doCreateSession(): void {
        const workDir = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(workDir)) {
                fileIo.mkdirSync(workDir, true);
            }
        }
        catch (e) {
            this.log(`创建工作目录异常: ${JSON.stringify(e)}`);
        }
        const ret = recon.createSession(workDir);
        this.log(`CreateSession(workPath=${workDir}) => ${statusText(ret)}`);
    }
    // SR-S001 负例：workPath 传入不存在的目录，预期 INVALID_WORK_PATH(1023700002)
    //（先销毁活动会话，避免Demo守护逻辑提前拦截，观察系统真实返回）
    doCreateSessionBadPath(): void {
        recon.destroySession();
        const badPath = `${this.filesDir}/not_exist_dir_sub/`;
        const ret = recon.createSession(badPath);
        this.log(`CreateSession(不存在目录=${badPath}) => ${statusText(ret)}`);
    }
    // SR-S002：组装 1080x1440 RGB 合成 DataFrame 并推帧（StartSession 前）
    async doPushFrames(): Promise<void> {
        this.log('推帧x5 进行中（工作线程异步推帧，单帧处理约数秒）...');
        const result = await recon.pushSyntheticFrames(5);
        this.log(`PushFrame x5 => status=${statusText(result.status)}, 成功推入=${result.pushed}`);
    }
    // SR-S002 负例A：空指针帧（imageData=null）。官网称返回FAILED；实测进程崩溃（记录为文档偏差观察项），按钮保留供人工复现
    doPushInvalidFrame(): void {
        const ret = recon.pushInvalidFrame();
        this.log(`PushFrame(空指针帧) => ${statusText(ret)}`);
    }
    // SR-S002 负例B：0x0尺寸帧（有效指针+非法规格），验证文档承诺的错误码路径
    doPushZeroSizeFrame(): void {
        const ret = recon.pushZeroSizeFrame();
        this.log(`PushFrame(0x0帧) => ${statusText(ret)}`);
    }
    // SR-S003：AR Engine 路径：先 ARSession_Update 再 PushARFrame（AR会话需相机权限，运行时申请）
    async doArPushFrames(): Promise<void> {
        try {
            const atManager = abilityAccessCtrl.createAtManager();
            const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const result = await atManager.requestPermissionsFromUser(ctx, ['ohos.permission.CAMERA', 'ohos.permission.GYROSCOPE', 'ohos.permission.ACCELEROMETER'] as Permissions[]);
            this.log(`相机权限申请结果: ${result.authResults[0] === 0 ? '已授予' : '未授予(' + result.authResults[0] + ')'}`);
        }
        catch (e) {
            this.log(`相机权限申请异常: ${JSON.stringify(e)}`);
        }
        this.log('AR推帧x10 进行中（Update→PushARFrame）...');
        const result = await recon.arEnginePushFrames(10);
        this.log(`ARSession_Create=${result.arCreate}, Resume=${result.arResume ?? '-'}, 首次Update=${result.firstUpdate ?? '-'}, ` +
            `PushARFrame x10 => status=${statusText(result.status)}, 成功=${result.pushed}`);
    }
    // SR-S004 负例：构建未完成时手动保存，预期 STAGE_NOT_FINISHED(1023700006)
    doSaveBeforeFinish(): void {
        const model = `${this.filesDir}/spatial_recon_files/early_save.mp4`;
        const ret = recon.saveResultToFile(model, 'mp4', 116.4, 39.9, '');
        this.log(`SaveResultToFile(未完成, mp4) => ${statusText(ret)}`);
    }
    // SR-S002：启动重建（writeInfo=null，不自动保存）
    doStartNoSave(): void {
        const ret = recon.startSessionNoSave();
        this.log(`StartSession(writeInfo=null) => ${statusText(ret)}`);
    }
    // SR-S004：writeInfo 非空随 StartSession 自动保存（MP4 运镜视频）
    doStartAutoSaveMp4(): void {
        const model = `${this.filesDir}/spatial_recon_files/recon_auto.mp4`;
        const ret = recon.startSessionAutoSave(model, 'mp4', 116.4, 39.9, '');
        this.log(`StartSession(writeInfo非空, MP4) => ${statusText(ret)}`);
    }
    // SR-S004：手动保存 PLY 点云（重建完成后调用）
    doSavePly(): void {
        const model = `${this.filesDir}/spatial_recon_files/recon_manual.ply`;
        const ret = recon.saveResultToFile(model, 'ply', 116.4, 39.9, '');
        this.log(`SaveResultToFile(PLY) => ${statusText(ret)}（返回值仅初始验证状态，实际结果看回调）`);
    }
    // SR-S004：注册/取消 NG 回调（26.0.0 起；注册后覆盖旧风格 callback）
    doRegisterNg(): void {
        const ret = recon.registerNgCallback();
        this.log(`RegisterNGCallbackFunc => ${ret === -1 ? '运行时dlsym未解析到NG符号(-1)（26.0.0接口，设备库探测结果为准）' : statusText(ret)}`);
    }
    doUnregisterNg(): void {
        const ret = recon.unregisterNgCallback();
        this.log(`RegisterNGCallbackFunc(nullptr) => ${ret === -1 ? '运行时dlsym未解析到NG符号(-1)' : statusText(ret)}`);
    }
    // SR-S002：StartSession 后按前后台设置运行模式
    doSetMode(mode: number): void {
        const ret = recon.setRunningMode(mode);
        this.log(`SetRunningMode(${mode === 0 ? '前台默认' : '后台'}) => ${statusText(ret)}`);
    }
    doProgress(): void {
        const p = recon.getProgress();
        this.log(`GetProgress => ${statusText(p.status)}, progress=${p.progress.toFixed(3)}, stage=${STAGE_NAMES[`${p.stage}`] ?? p.stage}`);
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
        const c = recon.getLastCallbackStatus();
        this.log(`回调状态: callback=${c.callback}, ngCallback=${c.ngCallback}（-1=未触发）`);
    }
    // 复测控件：观察项受控重验（原生工作线程执行完整序列，多行报告逐行入日志）
    async doRetest(mode: number, label: string): Promise<void> {
        const workDir = `${this.filesDir}/spatial_recon_files/`;
        try {
            if (!fileIo.accessSync(workDir)) {
                fileIo.mkdirSync(workDir, true);
            }
        }
        catch (e) {
            this.log(`复测工作目录异常: ${JSON.stringify(e)}`);
            return;
        }
        const model = mode === 3 ? `${workDir}retest_cb.ply` : `${workDir}retest_save.mp4`;
        this.log(`${label} 开始（含等待回调，最长约1-2分钟）...`);
        const report: string = await recon.startRetest(mode, workDir, model);
        for (const line of report.split('\n')) {
            if (line.length > 0) {
                this.log(line);
            }
        }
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
            Text.create('C/C++ 端侧重建流水线（SR-S001~S004）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`设备支持: ${this.supportResult}`);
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            ForEach.create();
            const forEachItemGenFunction = _item => {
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
            this.forEachUpdateFunction(elmtId, this.logs, forEachItemGenFunction, (line: string) => line, false, false);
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
        return "ReconPage";
    }
}
interface ButtonCallback {
    label: string;
    action: () => void;
    negative?: boolean;
}
registerNamedRoute(() => new ReconPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/ReconPage", pageFullPath: "entry/src/main/ets/pages/ReconPage", integratedHsp: "false", moduleType: "followWithHap" });
