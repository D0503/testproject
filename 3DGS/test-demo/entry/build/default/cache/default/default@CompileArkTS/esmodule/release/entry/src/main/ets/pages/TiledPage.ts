if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface TiledPage_Params {
    logs?: string[];
    loadState?: string;
    tileSummary?: string;
    sceneReady?: boolean;
    host?: GsSceneHost;
    filesDir?: string;
    tiledNode?: spatialRender.TiledGSNode | null;
    requestedTiles?: number;
    notifiedTiles?: number;
    tileUris?: string[];
}
import type { Camera } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
import spatialRender from "@hms:graphics.spatialRender";
import type common from "@ohos:app.ability.common";
import fileIo from "@ohos:file.fs";
import { GsView, GsSceneHost } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
class TiledPage extends ViewPU {
    constructor(w27, x27, y27, z27 = -1, a28 = undefined, b28) {
        super(w27, y27, z27, b28);
        if (typeof a28 === "function") {
            this.paramsGenerator_ = a28;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__loadState = new ObservedPropertySimplePU('未启用瓦片（基线）', this, "loadState");
        this.__tileSummary = new ObservedPropertySimplePU('', this, "tileSummary");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.host = new GsSceneHost();
        this.filesDir = '';
        this.tiledNode = null;
        this.requestedTiles = 0;
        this.notifiedTiles = 0;
        this.tileUris = [];
        this.setInitiallyProvidedValue(x27);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(v27: TiledPage_Params) {
        if (v27.logs !== undefined) {
            this.logs = v27.logs;
        }
        if (v27.loadState !== undefined) {
            this.loadState = v27.loadState;
        }
        if (v27.tileSummary !== undefined) {
            this.tileSummary = v27.tileSummary;
        }
        if (v27.sceneReady !== undefined) {
            this.sceneReady = v27.sceneReady;
        }
        if (v27.host !== undefined) {
            this.host = v27.host;
        }
        if (v27.filesDir !== undefined) {
            this.filesDir = v27.filesDir;
        }
        if (v27.tiledNode !== undefined) {
            this.tiledNode = v27.tiledNode;
        }
        if (v27.requestedTiles !== undefined) {
            this.requestedTiles = v27.requestedTiles;
        }
        if (v27.notifiedTiles !== undefined) {
            this.notifiedTiles = v27.notifiedTiles;
        }
        if (v27.tileUris !== undefined) {
            this.tileUris = v27.tileUris;
        }
    }
    updateStateVars(u27: TiledPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(t27) {
        this.__logs.purgeDependencyOnElmtId(t27);
        this.__loadState.purgeDependencyOnElmtId(t27);
        this.__tileSummary.purgeDependencyOnElmtId(t27);
        this.__sceneReady.purgeDependencyOnElmtId(t27);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__loadState.aboutToBeDeleted();
        this.__tileSummary.aboutToBeDeleted();
        this.__sceneReady.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __logs: ObservedPropertyObjectPU<string[]>;
    get logs() {
        return this.__logs.get();
    }
    set logs(s27: string[]) {
        this.__logs.set(s27);
    }
    private __loadState: ObservedPropertySimplePU<string>;
    get loadState() {
        return this.__loadState.get();
    }
    set loadState(r27: string) {
        this.__loadState.set(r27);
    }
    private __tileSummary: ObservedPropertySimplePU<string>;
    get tileSummary() {
        return this.__tileSummary.get();
    }
    set tileSummary(q27: string) {
        this.__tileSummary.set(q27);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(p27: boolean) {
        this.__sceneReady.set(p27);
    }
    private host: GsSceneHost;
    private filesDir: string;
    private tiledNode: spatialRender.TiledGSNode | null;
    private requestedTiles: number;
    private notifiedTiles: number;
    private tileUris: string[];
    aboutToAppear(): void {
        const o27 = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = o27.filesDir;
    }
    log(m27: string): void {
        const n27 = new Date();
        this.logs.unshift(`[${n27.getHours()}:${n27.getMinutes()}:${n27.getSeconds()}] ${m27}`);
        if (this.logs.length > 120) {
            this.logs.pop();
        }
    }
    prepareAssets(): string {
        const f27 = `${this.filesDir}/uav-lod/`;
        try {
            if (!fileIo.accessSync(f27)) {
                fileIo.mkdirSync(f27, true);
            }
            const h27 = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const i27: Uint8Array = h27.resourceManager.getRawFileContentSync('tiles/scene.json');
            const j27 = fileIo.openSync(`${f27}scene.json`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            fileIo.writeSync(j27.fd, i27.buffer);
            fileIo.closeSync(j27);
            const k27: Uint8Array = h27.resourceManager.getRawFileContentSync('tiles/tile_0.sog');
            const l27 = fileIo.openSync(`${f27}tile_0.sog`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            fileIo.writeSync(l27.fd, k27.buffer);
            fileIo.closeSync(l27);
            this.log(`清单与瓦片已持久化到 ${f27}`);
            return `file://${f27}scene.json`;
        }
        catch (g27) {
            this.log(`素材准备失败: ${JSON.stringify(g27)}`);
            return '';
        }
    }
    sceneRoot(): Node | undefined {
        const e27 = this.host.scene;
        if (e27 === undefined || e27.root === null) {
            return undefined;
        }
        return e27.root;
    }
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((d27: string): void => this.log(d27)))) {
            return false;
        }
        try {
            await this.host.createScene((c27: string): void => this.log(c27));
        }
        catch (b27) {
            this.log(`Scene.load() 失败: ${JSON.stringify(b27)}`);
            return false;
        }
        this.sceneReady = true;
        return true;
    }
    async loadTiled(): Promise<void> {
        if (this.tiledNode !== null) {
            this.log('分块节点已加载（先切回基线再重新加载）');
            return;
        }
        if (!(await this.prepare())) {
            return;
        }
        const q26: Node | undefined = this.sceneRoot();
        if (q26 === undefined) {
            this.log('scene.root 为空');
            return;
        }
        const r26: string = this.prepareAssets();
        if (r26 === '') {
            return;
        }
        const s26 = this.host.scene;
        if (s26 === undefined) {
            return;
        }
        try {
            const u26: spatialRender.TiledGSImportSettings = {
                uri: r26
            };
            this.log('TiledGSImportSettings.renderPreference 默认BALANCED（26.0.1接口，本机SDK 26.0.0.105未提供，未显式设置）');
            const v26: number = Date.now();
            const w26: spatialRender.TiledGSNode = await spatialRender.GSPlugin.loadTiledGSNode(s26, u26, q26);
            this.tiledNode = w26;
            const x26: Camera | undefined = this.host.camera;
            if (x26 !== undefined) {
                w26.setCamera(x26);
            }
            w26.position = { x: 0, y: 0, z: 0 };
            w26.scale = { x: 1, y: 1, z: 1 };
            w26.visible = true;
            this.log(`loadTiledGSNode 成功(${Date.now() - v26}ms) path=${w26.path} parent=${w26.parent === null ? 'null' : w26.parent.path}` +
                ` nodeType=${w26.nodeType}，setCamera(//gsCam) 已设置驱动相机`);
            w26.setTileRequestCallback((y26: spatialRender.GSTile[]) => {
                if (!y26 || y26.length <= 0) {
                    return;
                }
                for (const a27 of y26) {
                    this.requestedTiles += 1;
                    if (this.tileUris.length < 10) {
                        this.tileUris.push(a27.uri);
                    }
                    w26.notifyTileReady(a27);
                    this.notifiedTiles += 1;
                }
                this.tileSummary = `请求瓦片=${this.requestedTiles}, notifyTileReady=${this.notifiedTiles}`;
                this.log(`瓦片请求回调: ${y26.map((z26: spatialRender.GSTile): string => z26.uri).join(', ')}`);
            });
            this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
            this.tileSummary = `请求瓦片=0, notifyTileReady=0`;
        }
        catch (t26) {
            this.loadState = '分块加载失败';
            this.log(`loadTiledGSNode 失败: ${JSON.stringify(t26)}`);
        }
    }
    async loadEmptyUri(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const m26: Node | undefined = this.sceneRoot();
        const n26 = this.host.scene;
        if (m26 === undefined || n26 === undefined) {
            return;
        }
        try {
            const p26: spatialRender.TiledGSNode = await spatialRender.GSPlugin.loadTiledGSNode(n26, { uri: '' }, m26);
            this.log(`空uri loadTiledGSNode 意外成功: path=${p26.path}（与官网“加载失败”口径不符）`);
        }
        catch (o26) {
            this.log(`空uri loadTiledGSNode 失败（符合官网口径）: ${JSON.stringify(o26)}`);
        }
    }
    setBaseline(): void {
        const k26 = this.tiledNode;
        if (k26 !== null) {
            k26.setTileRequestCallback(null);
            const l26: Node | null = k26.parent;
            if (l26 !== null) {
                l26.children.remove(k26);
            }
            this.tiledNode = null;
        }
        this.loadState = '未启用瓦片（基线）';
        this.tileSummary = '';
        this.log('切换为未启用瓦片基线（分块节点已移除）');
    }
    orbit(j26: number): void {
        this.host.rig.rotate(j26 * Math.PI / 180, 0);
        this.host.applyCamera();
        this.log(`相机水平旋转 ${j26}°（驱动相机移动，触发瓦片选择）`);
    }
    initialRender() {
        this.observeComponentCreation2((h26, i26) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((f26, g26) => {
            Text.create('SR-S007 大规模分块 3DGS 模型加载');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((d26, e26) => {
            Text.create(`当前变体: ${this.loadState}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((z25, a26) => {
            If.create();
            if (this.tileSummary !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((b26, c26) => {
                        Text.create(this.tileSummary);
                        Text.fontSize(12);
                        Text.fontColor('#333333');
                        Text.margin({ bottom: 4 });
                    }, Text);
                    Text.pop();
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                });
            }
        }, If);
        If.pop();
        this.observeComponentCreation2((x25, y25) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('46%');
        }, __Common__);
        {
            this.observeComponentCreation2((t25, u25) => {
                if (u25) {
                    let v25 = new GsView(this, { sceneReady: this.sceneReady, host: this.host }, undefined, t25, () => { }, { page: "entry/src/main/ets/pages/TiledPage.ets", line: 206, col: 7 });
                    ViewPU.create(v25);
                    let w25 = () => {
                        return {
                            sceneReady: this.sceneReady,
                            host: this.host
                        };
                    };
                    v25.paramsGenerator_ = w25;
                }
                else {
                    this.updateStateVarsOfChildByElmtId(t25, {
                        sceneReady: this.sceneReady
                    });
                }
            }, { name: "GsView" });
        }
        __Common__.pop();
        this.observeComponentCreation2((r25, s25) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((p25, q25) => {
            Button.createWithLabel('分块加载渲染');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.loadTiled();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((n25, o25) => {
            Button.createWithLabel('未启用瓦片基线');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.setBaseline();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((l25, m25) => {
            Button.createWithLabel('负例:空uri');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.loadEmptyUri();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((j25, k25) => {
            Button.createWithLabel('相机右转30°');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.orbit(30);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((h25, i25) => {
            Button.createWithLabel('相机左转30°');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.orbit(-30);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((f25, g25) => {
            Button.createWithLabel('视角复位');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.host.resetRig();
            });
        }, Button);
        Button.pop();
        Flex.pop();
        this.observeComponentCreation2((d25, e25) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((b25, c25) => {
            Column.create();
            Column.width('100%');
        }, Column);
        this.observeComponentCreation2((r24, s24) => {
            ForEach.create();
            const t24 = (w24, x24: number) => {
                const y24 = w24;
                this.observeComponentCreation2((z24, a25) => {
                    Text.create(y24);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(r24, this.logs, t24, (u24: string, v24: number) => `${v24}_${u24}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(q24: Object): void {
    }
    static getEntryName(): string {
        return "TiledPage";
    }
}
registerNamedRoute(() => new TiledPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/TiledPage", pageFullPath: "entry/src/main/ets/pages/TiledPage", integratedHsp: "false", moduleType: "followWithHap" });
