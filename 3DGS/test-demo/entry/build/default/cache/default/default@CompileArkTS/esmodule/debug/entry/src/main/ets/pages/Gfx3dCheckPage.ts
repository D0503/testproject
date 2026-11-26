if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface Gfx3dCheckPage_Params {
    logs?: string[];
    modeLabel?: string;
    shown?: Scene | undefined;
    surfaceMode?: boolean;
}
import hilog from "@ohos:hilog";
import { Scene } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
class Gfx3dCheckPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__modeLabel = new ObservedPropertySimplePU('未创建', this, "modeLabel");
        this.__shown = new ObservedPropertyObjectPU(undefined, this, "shown");
        this.__surfaceMode = new ObservedPropertySimplePU(false, this, "surfaceMode");
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: Gfx3dCheckPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.modeLabel !== undefined) {
            this.modeLabel = params.modeLabel;
        }
        if (params.shown !== undefined) {
            this.shown = params.shown;
        }
        if (params.surfaceMode !== undefined) {
            this.surfaceMode = params.surfaceMode;
        }
    }
    updateStateVars(params: Gfx3dCheckPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__modeLabel.purgeDependencyOnElmtId(rmElmtId);
        this.__shown.purgeDependencyOnElmtId(rmElmtId);
        this.__surfaceMode.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__modeLabel.aboutToBeDeleted();
        this.__shown.aboutToBeDeleted();
        this.__surfaceMode.aboutToBeDeleted();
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
    private __modeLabel: ObservedPropertySimplePU<string>;
    get modeLabel() {
        return this.__modeLabel.get();
    }
    set modeLabel(newValue: string) {
        this.__modeLabel.set(newValue);
    }
    private __shown: ObservedPropertyObjectPU<Scene | undefined>;
    get shown() {
        return this.__shown.get();
    }
    set shown(newValue: Scene | undefined) {
        this.__shown.set(newValue);
    }
    private __surfaceMode: ObservedPropertySimplePU<boolean>;
    get surfaceMode() {
        return this.__surfaceMode.get();
    }
    set surfaceMode(newValue: boolean) {
        this.__surfaceMode.set(newValue);
    }
    log(msg: string): void {
        const time = new Date();
        this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 60) {
            this.logs.pop();
        }
    }
    describe(scene: Scene): string {
        const root: Node | null = scene.root;
        const names: string[] = [];
        for (let i = 0; root !== null && i < root.children.count(); i++) {
            const child = root.children.get(i);
            names.push(`${child === null ? 'null' : child.name}(type=${child === null ? -1 : child.nodeType},path=${child === null ? '-' : child.path})`);
        }
        return `root.path=${root === null ? 'null' : root.path}, 子节点: ${names.join(' | ')}`;
    }
    // 自动场景模式：直接加载 glTF，由框架自动创建相机、光源
    async loadAuto(label: string, useRawfile: boolean): Promise<void> {
        try {
            const scene: Scene = useRawfile ? await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" }) : await Scene.load('OhosRawFile://cube.glb');
            this.shown = scene;
            this.modeLabel = label;
            this.log(`自动场景 ${label} 加载成功: ${this.describe(scene)}`);
        }
        catch (reason) {
            this.log(`自动场景 ${label} 加载失败: ${JSON.stringify(reason)}`);
        }
    }
    // 自定义场景模式：空场景后导入 glTF 场景（不手动创建相机）
    async loadCustom(): Promise<void> {
        try {
            const scene: Scene = await Scene.load();
            const src: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            const root: Node | null = scene.root;
            if (root !== null) {
                scene.importScene('cubeImport', src, root);
            }
            this.shown = scene;
            this.modeLabel = '自定义场景+导入cube';
            this.log(`自定义场景创建成功: ${this.describe(scene)}`);
        }
        catch (reason) {
            this.log(`自定义场景创建失败: ${JSON.stringify(reason)}`);
        }
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`ArkGraphics 3D 渲染自检（不加载 Spatial Recon 插件）· ${this.modeLabel}`);
            Text.fontSize(15);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 6 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Row.create({ space: 6 });
            Row.width('100%');
            Row.padding({ left: 10, right: 10 });
        }, Row);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel(this.surfaceMode ? '模式:SURFACE' : '模式:TEXTURE');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.onClick(() => {
                this.surfaceMode = !this.surfaceMode;
                this.log(`Component3D modelType 切换为 ${this.surfaceMode ? 'SURFACE' : 'TEXTURE'}（需重新选择场景生效）`);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自动场景(rawfile)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                this.loadAuto('rawfile', true);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自动场景(uri字符串)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                this.loadAuto('uri字符串', false);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自定义场景+导入cube');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                this.loadCustom();
            });
        }, Button);
        Button.pop();
        Row.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height(500);
            Column.backgroundColor('#EEEEEE');
            Column.justifyContent(FlexAlign.Center);
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.shown !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        Component3D.create({ scene: this.shown, modelType: this.surfaceMode ? ModelType.SURFACE : ModelType.TEXTURE });
                        Component3D.width('100%');
                        Component3D.height(480);
                        Component3D.renderWidth('100%');
                        Component3D.renderHeight('100%');
                    }, Component3D);
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                });
            }
        }, If);
        If.pop();
        Column.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
        }, Column);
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
        return "Gfx3dCheckPage";
    }
}
registerNamedRoute(() => new Gfx3dCheckPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/Gfx3dCheckPage", pageFullPath: "entry/src/main/ets/pages/Gfx3dCheckPage", integratedHsp: "false", moduleType: "followWithHap" });
