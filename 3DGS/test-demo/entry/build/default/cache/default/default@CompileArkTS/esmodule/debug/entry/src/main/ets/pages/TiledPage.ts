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
import hilog from "@ohos:hilog";
import type { Camera } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
import spatialRender from "@hms:graphics.spatialRender";
import type common from "@ohos:app.ability.common";
import fileIo from "@ohos:file.fs";
import { GsView, GsSceneHost } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
class TiledPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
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
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: TiledPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.loadState !== undefined) {
            this.loadState = params.loadState;
        }
        if (params.tileSummary !== undefined) {
            this.tileSummary = params.tileSummary;
        }
        if (params.sceneReady !== undefined) {
            this.sceneReady = params.sceneReady;
        }
        if (params.host !== undefined) {
            this.host = params.host;
        }
        if (params.filesDir !== undefined) {
            this.filesDir = params.filesDir;
        }
        if (params.tiledNode !== undefined) {
            this.tiledNode = params.tiledNode;
        }
        if (params.requestedTiles !== undefined) {
            this.requestedTiles = params.requestedTiles;
        }
        if (params.notifiedTiles !== undefined) {
            this.notifiedTiles = params.notifiedTiles;
        }
        if (params.tileUris !== undefined) {
            this.tileUris = params.tileUris;
        }
    }
    updateStateVars(params: TiledPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__loadState.purgeDependencyOnElmtId(rmElmtId);
        this.__tileSummary.purgeDependencyOnElmtId(rmElmtId);
        this.__sceneReady.purgeDependencyOnElmtId(rmElmtId);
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
    set logs(newValue: string[]) {
        this.__logs.set(newValue);
    }
    private __loadState: ObservedPropertySimplePU<string>;
    get loadState() {
        return this.__loadState.get();
    }
    set loadState(newValue: string) {
        this.__loadState.set(newValue);
    }
    private __tileSummary: ObservedPropertySimplePU<string>;
    get tileSummary() {
        return this.__tileSummary.get();
    }
    set tileSummary(newValue: string) {
        this.__tileSummary.set(newValue);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(newValue: boolean) {
        this.__sceneReady.set(newValue);
    }
    private host: GsSceneHost;
    private filesDir: string;
    private tiledNode: spatialRender.TiledGSNode | null;
    private requestedTiles: number;
    private notifiedTiles: number;
    private tileUris: string[];
    aboutToAppear(): void {
        const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = context.filesDir;
    }
    log(msg: string): void {
        const time = new Date();
        this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 120) {
            this.logs.pop();
        }
    }
    // 搭建前提：清单 JSON 与 .sog 瓦片复制到应用沙箱，供 file:// uri 访问
    prepareAssets(): string {
        const destDir = `${this.filesDir}/uav-lod/`;
        try {
            if (!fileIo.accessSync(destDir)) {
                fileIo.mkdirSync(destDir, true);
            }
            const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const sceneJson: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/scene.json');
            const fileOut = fileIo.openSync(`${destDir}scene.json`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            fileIo.writeSync(fileOut.fd, sceneJson.buffer);
            fileIo.closeSync(fileOut);
            const tileData: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/tile_0.sog');
            const tileOut = fileIo.openSync(`${destDir}tile_0.sog`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            fileIo.writeSync(tileOut.fd, tileData.buffer);
            fileIo.closeSync(tileOut);
            this.log(`清单与瓦片已持久化到 ${destDir}`);
            return `file://${destDir}scene.json`;
        }
        catch (e) {
            this.log(`素材准备失败: ${JSON.stringify(e)}`);
            return '';
        }
    }
    sceneRoot(): Node | undefined {
        const scene = this.host.scene;
        if (scene === undefined || scene.root === null) {
            return undefined;
        }
        return scene.root;
    }
    // SR-S007 插件前置：loadPlugin(GSPlugin.PLUGIN_ID) → Scene.load，随后才可调用分块接口
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((msg: string): void => this.log(msg)))) {
            return false;
        }
        try {
            await this.host.createScene((msg: string): void => this.log(msg));
        }
        catch (reason) {
            this.log(`Scene.load() 失败: ${JSON.stringify(reason)}`);
            return false;
        }
        this.sceneReady = true;
        return true;
    }
    // SR-S007：loadTiledGSNode → setCamera → setTileRequestCallback → notifyTileReady
    async loadTiled(): Promise<void> {
        if (this.tiledNode !== null) {
            this.tiledNode.visible = true;
            this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
            this.log('分块节点已存在，重新设为可见');
            return;
        }
        if (!(await this.prepare())) {
            return;
        }
        const root: Node | undefined = this.sceneRoot();
        if (root === undefined) {
            this.log('scene.root 为空');
            return;
        }
        const manifestUri: string = this.prepareAssets();
        if (manifestUri === '') {
            return;
        }
        const scene = this.host.scene;
        if (scene === undefined) {
            return;
        }
        try {
            const params: spatialRender.TiledGSImportSettings = {
                uri: manifestUri
            };
            this.log('TiledGSImportSettings.renderPreference 默认BALANCED（26.0.1接口，本机SDK 26.0.0.105未提供，未显式设置）');
            const started: number = Date.now();
            const tiled: spatialRender.TiledGSNode = await spatialRender.GSPlugin.loadTiledGSNode(scene, params, root);
            this.tiledNode = tiled;
            const camera: Camera | undefined = this.host.camera;
            if (camera !== undefined) {
                tiled.setCamera(camera);
            }
            tiled.position = { x: 0, y: 0, z: 0 };
            tiled.scale = { x: 1, y: 1, z: 1 };
            tiled.visible = true;
            this.log(`loadTiledGSNode 成功(${Date.now() - started}ms) path=${tiled.path} parent=${tiled.parent === null ? 'null' : tiled.parent.path}` +
                ` nodeType=${tiled.nodeType}，setCamera(//gsCam) 已设置驱动相机`);
            // 向渲染器注册瓦片请求回调；瓦片就绪后 notifyTileReady
            tiled.setTileRequestCallback((tiles: spatialRender.GSTile[]) => {
                if (!tiles || tiles.length <= 0) {
                    return;
                }
                for (const tile of tiles) {
                    this.requestedTiles += 1;
                    if (this.tileUris.length < 10) {
                        this.tileUris.push(tile.uri);
                    }
                    // 瓦片数据已持久化至 tile.uri 相对路径后，通知渲染器可加载
                    tiled.notifyTileReady(tile);
                    this.notifiedTiles += 1;
                }
                this.tileSummary = `请求瓦片=${this.requestedTiles}, notifyTileReady=${this.notifiedTiles}`;
                this.log(`瓦片请求回调: ${tiles.map((tile: spatialRender.GSTile): string => tile.uri).join(', ')}`);
            });
            this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
            this.tileSummary = `请求瓦片=0, notifyTileReady=0`;
        }
        catch (reason) {
            this.loadState = '分块加载失败';
            this.log(`loadTiledGSNode 失败: ${JSON.stringify(reason)}`);
        }
    }
    // SR-S007 负例：清单 uri 为空字符串，官网口径“传入空字符串将导致加载失败”
    async loadEmptyUri(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const root: Node | undefined = this.sceneRoot();
        const scene = this.host.scene;
        if (root === undefined || scene === undefined) {
            return;
        }
        try {
            const tiled: spatialRender.TiledGSNode = await spatialRender.GSPlugin.loadTiledGSNode(scene, { uri: '' }, root);
            this.log(`空uri loadTiledGSNode 意外成功: path=${tiled.path}（与官网“加载失败”口径不符）`);
        }
        catch (reason) {
            this.log(`空uri loadTiledGSNode 失败（符合官网口径）: ${JSON.stringify(reason)}`);
        }
    }
    setBaseline(): void {
        const node = this.tiledNode;
        if (node !== null) {
            node.visible = false;
        }
        this.loadState = '未启用瓦片（基线）';
        this.tileSummary = '';
        this.log('切换为未启用瓦片基线（分块节点 visible=false）');
    }
    orbit(deltaDeg: number): void {
        this.host.rig.rotate(deltaDeg * Math.PI / 180, 0);
        this.host.applyCamera();
        this.log(`相机水平旋转 ${deltaDeg}°（驱动相机移动，触发瓦片选择）`);
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('SR-S007 大规模分块 3DGS 模型加载');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`当前变体: ${this.loadState}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.tileSummary !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('46%');
        }, __Common__);
        {
            this.observeComponentCreation2((elmtId, isInitialRender) => {
                if (isInitialRender) {
                    let componentCall = new GsView(this, { sceneReady: this.sceneReady, host: this.host }, undefined, elmtId, () => { }, { page: "entry/src/main/ets/pages/TiledPage.ets", line: 205, col: 7 });
                    ViewPU.create(componentCall);
                    let paramsLambda = () => {
                        return {
                            sceneReady: this.sceneReady,
                            host: this.host
                        };
                    };
                    componentCall.paramsGenerator_ = paramsLambda;
                }
                else {
                    this.updateStateVarsOfChildByElmtId(elmtId, {
                        sceneReady: this.sceneReady
                    });
                }
            }, { name: "GsView" });
        }
        __Common__.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        return "TiledPage";
    }
}
registerNamedRoute(() => new TiledPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/TiledPage", pageFullPath: "entry/src/main/ets/pages/TiledPage", integratedHsp: "false", moduleType: "followWithHap" });
