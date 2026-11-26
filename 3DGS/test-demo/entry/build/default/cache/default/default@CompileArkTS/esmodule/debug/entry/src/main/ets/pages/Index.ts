if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface Index_Params {
    deviceSummary?: string;
}
import router from "@ohos:router";
import deviceInfo from "@ohos:deviceInfo";
class Index extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__deviceSummary = new ObservedPropertySimplePU('', this, "deviceSummary");
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: Index_Params) {
        if (params.deviceSummary !== undefined) {
            this.deviceSummary = params.deviceSummary;
        }
    }
    updateStateVars(params: Index_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__deviceSummary.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__deviceSummary.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __deviceSummary: ObservedPropertySimplePU<string>;
    get deviceSummary() {
        return this.__deviceSummary.get();
    }
    set deviceSummary(newValue: string) {
        this.__deviceSummary.set(newValue);
    }
    aboutToAppear(): void {
        this.deviceSummary = `${deviceInfo.marketName} · ${deviceInfo.productModel} · API ${deviceInfo.sdkApiVersion} · ${deviceInfo.osReleaseType}`;
    }
    navButton(label: string, sub: string, path: string, parent = null) {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel(label);
            Button.width('90%');
            Button.height(56);
            Button.fontSize(16);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                router.pushUrl({ url: path });
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(sub);
            Text.fontSize(12);
            Text.fontColor('#666666');
            Text.margin({ bottom: 8 });
        }, Text);
        Text.pop();
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Scroll.create();
            Scroll.width('100%');
            Scroll.height('100%');
            Scroll.scrollBar(BarState.Auto);
        }, Scroll);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create({ space: 6 });
            Column.width('100%');
            Column.alignItems(HorizontalAlign.Center);
            Column.padding({ bottom: 24 });
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('Spatial Recon Kit 3DGS 验证 Demo');
            Text.fontSize(20);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 24, bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(this.deviceSummary);
            Text.fontSize(12);
            Text.fontColor('#666666');
            Text.margin({ bottom: 12 });
        }, Text);
        Text.pop();
        this.navButton.bind(this)('SR-S001~S004 C/C++ 端侧重建流水线', '设备支持 / 会话全流程 / AR推帧 / 保存导出', 'pages/ReconPage');
        this.navButton.bind(this)('SR-S003 AR Engine 数据帧接入（逐帧诊断）', 'ARSession_Update → PushARFrame → 重建 → 保存', 'pages/ArReconPage');
        this.navButton.bind(this)('ArkGraphics 3D 渲染自检', '不加载 Spatial Recon 插件，仅验证 3D 视图显示链路', 'pages/Gfx3dCheckPage');
        this.navButton.bind(this)('SR-S005 加载与渲染3DGS模型', 'loadPlugin → Scene.load → loadGSNode', 'pages/RenderPage');
        this.navButton.bind(this)('SR-S006 3DGS渲染滤镜效果', '复古 / 漫画 / 黑白bit / 颜色编辑', 'pages/FilterPage');
        this.navButton.bind(this)('SR-S007 大规模分块3DGS模型加载', 'loadTiledGSNode / 瓦片回调', 'pages/TiledPage');
        this.navButton.bind(this)('SR-S008 3DGS模型编辑与导出', 'spatialEdit 选区 / 编辑 / saveToPLY', 'pages/EditPage');
        Column.pop();
        Scroll.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(params: Object): void {
    }
    static getEntryName(): string {
        return "Index";
    }
}
registerNamedRoute(() => new Index(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/Index", pageFullPath: "entry/src/main/ets/pages/Index", integratedHsp: "false", moduleType: "followWithHap" });
