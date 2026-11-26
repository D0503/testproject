if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface Gfx3dCheckPage_Params {
    logs?: string[];
    modeLabel?: string;
    shown?: Scene | undefined;
    surfaceMode?: boolean;
}
import { Scene } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
class Gfx3dCheckPage extends ViewPU {
    constructor(w14, x14, y14, z14 = -1, a15 = undefined, b15) {
        super(w14, y14, z14, b15);
        if (typeof a15 === "function") {
            this.paramsGenerator_ = a15;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__modeLabel = new ObservedPropertySimplePU('未创建', this, "modeLabel");
        this.__shown = new ObservedPropertyObjectPU(undefined, this, "shown");
        this.__surfaceMode = new ObservedPropertySimplePU(false, this, "surfaceMode");
        this.setInitiallyProvidedValue(x14);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(v14: Gfx3dCheckPage_Params) {
        if (v14.logs !== undefined) {
            this.logs = v14.logs;
        }
        if (v14.modeLabel !== undefined) {
            this.modeLabel = v14.modeLabel;
        }
        if (v14.shown !== undefined) {
            this.shown = v14.shown;
        }
        if (v14.surfaceMode !== undefined) {
            this.surfaceMode = v14.surfaceMode;
        }
    }
    updateStateVars(u14: Gfx3dCheckPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(t14) {
        this.__logs.purgeDependencyOnElmtId(t14);
        this.__modeLabel.purgeDependencyOnElmtId(t14);
        this.__shown.purgeDependencyOnElmtId(t14);
        this.__surfaceMode.purgeDependencyOnElmtId(t14);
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
    set logs(s14: string[]) {
        this.__logs.set(s14);
    }
    private __modeLabel: ObservedPropertySimplePU<string>;
    get modeLabel() {
        return this.__modeLabel.get();
    }
    set modeLabel(r14: string) {
        this.__modeLabel.set(r14);
    }
    private __shown: ObservedPropertyObjectPU<Scene | undefined>;
    get shown() {
        return this.__shown.get();
    }
    set shown(q14: Scene | undefined) {
        this.__shown.set(q14);
    }
    private __surfaceMode: ObservedPropertySimplePU<boolean>;
    get surfaceMode() {
        return this.__surfaceMode.get();
    }
    set surfaceMode(p14: boolean) {
        this.__surfaceMode.set(p14);
    }
    log(n14: string): void {
        const o14 = new Date();
        this.logs.unshift(`[${o14.getHours()}:${o14.getMinutes()}:${o14.getSeconds()}] ${n14}`);
        if (this.logs.length > 60) {
            this.logs.pop();
        }
    }
    describe(i14: Scene): string {
        const j14: Node | null = i14.root;
        const k14: string[] = [];
        for (let l14 = 0; j14 !== null && l14 < j14.children.count(); l14++) {
            const m14 = j14.children.get(l14);
            k14.push(`${m14 === null ? 'null' : m14.name}(type=${m14 === null ? -1 : m14.nodeType},path=${m14 === null ? '-' : m14.path})`);
        }
        return `root.path=${j14 === null ? 'null' : j14.path}, 子节点: ${k14.join(' | ')}`;
    }
    async loadAuto(e14: string, f14: boolean): Promise<void> {
        try {
            const h14: Scene = f14 ? await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" }) : await Scene.load('OhosRawFile://cube.glb');
            this.shown = h14;
            this.modeLabel = e14;
            this.log(`自动场景 ${e14} 加载成功: ${this.describe(h14)}`);
        }
        catch (g14) {
            this.log(`自动场景 ${e14} 加载失败: ${JSON.stringify(g14)}`);
        }
    }
    async loadCustom(): Promise<void> {
        try {
            const b14: Scene = await Scene.load();
            const c14: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            const d14: Node | null = b14.root;
            if (d14 !== null) {
                b14.importScene('cubeImport', c14, d14);
            }
            this.shown = b14;
            this.modeLabel = '自定义场景+导入cube';
            this.log(`自定义场景创建成功: ${this.describe(b14)}`);
        }
        catch (a14) {
            this.log(`自定义场景创建失败: ${JSON.stringify(a14)}`);
        }
    }
    initialRender() {
        this.observeComponentCreation2((y13, z13) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((w13, x13) => {
            Text.create(`ArkGraphics 3D 渲染自检（不加载 Spatial Recon 插件）· ${this.modeLabel}`);
            Text.fontSize(15);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 6 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((u13, v13) => {
            Row.create({ space: 6 });
            Row.width('100%');
            Row.padding({ left: 10, right: 10 });
        }, Row);
        this.observeComponentCreation2((s13, t13) => {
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
        this.observeComponentCreation2((q13, r13) => {
            Button.createWithLabel('自动场景(rawfile)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                this.loadAuto('rawfile', true);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((o13, p13) => {
            Button.createWithLabel('自动场景(uri字符串)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.onClick(() => {
                this.loadAuto('uri字符串', false);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((m13, n13) => {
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
        this.observeComponentCreation2((k13, l13) => {
            Column.create();
            Column.width('100%');
            Column.height(500);
            Column.backgroundColor('#EEEEEE');
            Column.justifyContent(FlexAlign.Center);
        }, Column);
        this.observeComponentCreation2((g13, h13) => {
            If.create();
            if (this.shown !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((i13, j13) => {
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
        this.observeComponentCreation2((e13, f13) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((c13, d13) => {
            Column.create();
            Column.width('100%');
        }, Column);
        this.observeComponentCreation2((s12, t12) => {
            ForEach.create();
            const u12 = (x12, y12: number) => {
                const z12 = x12;
                this.observeComponentCreation2((a13, b13) => {
                    Text.create(z12);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(s12, this.logs, u12, (v12: string, w12: number) => `${w12}_${v12}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(r12: Object): void {
    }
    static getEntryName(): string {
        return "Gfx3dCheckPage";
    }
}
registerNamedRoute(() => new Gfx3dCheckPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/Gfx3dCheckPage", pageFullPath: "entry/src/main/ets/pages/Gfx3dCheckPage", integratedHsp: "false", moduleType: "followWithHap" });
