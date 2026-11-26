if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface RenderPage_Params {
    logs?: string[];
    loadState?: string;
    nodeInfo?: string;
    sceneReady?: boolean;
    autoScene?: Scene | undefined;
    sphereIndex?: number;
    host?: GsSceneHost;
    gsNode?: spatialRender.GSNode | null;
    filesDir?: string;
}
import hilog from "@ohos:hilog";
import { Scene } from "@ohos:graphics.scene";
import type { RenderContext } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
import type { Position3 } from "@ohos:graphics.scene";
import type { Scale3 } from "@ohos:graphics.scene";
import { SphereGeometry } from "@ohos:graphics.scene";
import { MaterialType } from "@ohos:graphics.scene";
import type { UnlitMaterial } from "@ohos:graphics.scene";
import type { MeshResource } from "@ohos:graphics.scene";
import type { Geometry } from "@ohos:graphics.scene";
import type spatialRender from "@hms:graphics.spatialRender";
import type common from "@ohos:app.ability.common";
import fileIo from "@ohos:file.fs";
import { GsView, GsSceneHost, PlyProbe } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
import type { PlyInfo } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
const DEG: number = Math.PI / 180.0;
class RenderPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__loadState = new ObservedPropertySimplePU('未加载（基线）', this, "loadState");
        this.__nodeInfo = new ObservedPropertySimplePU('', this, "nodeInfo");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.__autoScene = new ObservedPropertyObjectPU(undefined, this, "autoScene");
        this.sphereIndex = 0;
        this.host = new GsSceneHost();
        this.gsNode = null;
        this.filesDir = '';
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: RenderPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.loadState !== undefined) {
            this.loadState = params.loadState;
        }
        if (params.nodeInfo !== undefined) {
            this.nodeInfo = params.nodeInfo;
        }
        if (params.sceneReady !== undefined) {
            this.sceneReady = params.sceneReady;
        }
        if (params.autoScene !== undefined) {
            this.autoScene = params.autoScene;
        }
        if (params.sphereIndex !== undefined) {
            this.sphereIndex = params.sphereIndex;
        }
        if (params.host !== undefined) {
            this.host = params.host;
        }
        if (params.gsNode !== undefined) {
            this.gsNode = params.gsNode;
        }
        if (params.filesDir !== undefined) {
            this.filesDir = params.filesDir;
        }
    }
    updateStateVars(params: RenderPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__loadState.purgeDependencyOnElmtId(rmElmtId);
        this.__nodeInfo.purgeDependencyOnElmtId(rmElmtId);
        this.__sceneReady.purgeDependencyOnElmtId(rmElmtId);
        this.__autoScene.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__loadState.aboutToBeDeleted();
        this.__nodeInfo.aboutToBeDeleted();
        this.__sceneReady.aboutToBeDeleted();
        this.__autoScene.aboutToBeDeleted();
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
    private __nodeInfo: ObservedPropertySimplePU<string>;
    get nodeInfo() {
        return this.__nodeInfo.get();
    }
    set nodeInfo(newValue: string) {
        this.__nodeInfo.set(newValue);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(newValue: boolean) {
        this.__sceneReady.set(newValue);
    }
    private __autoScene: ObservedPropertyObjectPU<Scene | undefined>;
    get autoScene() {
        return this.__autoScene.get();
    }
    set autoScene(newValue: Scene | undefined) {
        this.__autoScene.set(newValue);
    }
    private sphereIndex: number;
    private host: GsSceneHost;
    private gsNode: spatialRender.GSNode | null;
    private filesDir: string;
    aboutToAppear(): void {
        const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = context.filesDir;
        this.prepare();
    }
    log(msg: string): void {
        const time = new Date();
        this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 120) {
            this.logs.pop();
        }
    }
    sceneRoot(): Node | undefined {
        const scene: Scene | undefined = this.host.scene;
        if (scene === undefined || scene.root === null) {
            return undefined;
        }
        return scene.root;
    }
    // SR-S005 插件加载与初始化顺序：先获取默认渲染上下文并 loadPlugin(GSPlugin.PLUGIN_ID)，再 Scene.load()
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((msg: string): void => this.log(msg)))) {
            return false;
        }
        this.host.registerSandboxProtocol('gsrecon', `${this.filesDir}/`, (msg: string): void => this.log(msg));
        try {
            await this.host.createScene((msg: string): void => this.log(msg));
        }
        catch (reason) {
            this.log(`Scene.load() 失败: ${JSON.stringify(reason)}`);
            return false;
        }
        this.sceneReady = true;
        this.loadState = '未加载（基线：空场景）';
        return true;
    }
    // SR-S005：按官网顺序加载 3DGS 模型，loadGSNode 为链路最后一步；useParent=false 时 parent 缺省
    async loadModel(label: string, uri: string, useParent: boolean): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        this.gsNode = null;
        this.sceneReady = false;
        try {
            await this.host.recreateScene((msg: string): void => this.log(msg));
            this.sceneReady = true;
            const started: number = Date.now();
            const node: spatialRender.GSNode = await this.host.loadGs(uri, 0, useParent ? this.sceneRoot() : undefined);
            this.gsNode = node;
            node.position = { x: 0, y: 0, z: 0 };
            node.scale = { x: 1, y: 1, z: 1 };
            node.visible = true;
            this.loadState = `已加载并渲染 3DGS 模型（${label}）`;
            this.nodeInfo = `GSNode(path=${node.path}, parent=${node.parent === null ? 'null' : node.parent.path}, ` +
                `nodeType=${node.nodeType}, visible=${node.visible})`;
            const scene = this.host.scene;
            const rootChildren: number = scene === undefined || scene.root === null ? -1 : scene.root.children.count();
            this.log(`loadGSNode 成功(${Date.now() - started}ms) uri=${uri} parent=${useParent ? 'scene.root' : '缺省'}: ${this.nodeInfo}` +
                `, parent.path='${node.parent === null ? 'null' : node.parent.path}', 加载后root子节点数=${rootChildren}`);
            const pos: Position3 = node.position;
            const scl: Scale3 = node.scale;
            this.log(`节点属性读回: position=(${pos.x},${pos.y},${pos.z}) scale=(${scl.x},${scl.y},${scl.z}) visible=${node.visible}`);
        }
        catch (reason) {
            this.gsNode = null;
            this.sceneReady = true;
            this.loadState = '加载失败';
            this.nodeInfo = '';
            this.log(`loadGSNode 失败 uri=${uri}: ${JSON.stringify(reason)}`);
        }
    }
    // SR-S005 变体：未加载基线（模型节点设为不可见，画面回到空场景）
    removeModel(): void {
        const node = this.gsNode;
        if (node !== null) {
            node.visible = false;
            this.gsNode = null;
        }
        this.host.scene?.renderFrame({ alwaysRender: true });
    }
    resetUnloaded(): void {
        this.removeModel();
        this.loadState = '未加载（基线：空场景）';
        this.nodeInfo = '';
        this.log('已重置为未加载基线（模型节点 visible=false）');
    }
    // SR-S005 负例：uri 为空字符串，官网口径“传入空字符串将导致加载失败”
    async loadEmptyUri(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        try {
            const node: spatialRender.GSNode = await this.host.loadGs('', 0, this.sceneRoot());
            this.log(`空uri loadGSNode 意外成功: path=${node.path}（与官网“加载失败”口径不符）`);
            node.parent?.children.remove(node);
        }
        catch (reason) {
            this.log(`空uri loadGSNode 失败（符合官网口径）: ${JSON.stringify(reason)}`);
        }
    }
    // 渲染管线自检：添加普通球体网格（非3DGS），用于区分“视图/相机未生效”与“模型未被3DGS插件解析”
    async addDebugSphere(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const scene = this.host.scene;
        const rc: RenderContext | null = Scene.getDefaultRenderContext();
        if (scene === undefined || rc === null) {
            return;
        }
        try {
            const shape: SphereGeometry = new SphereGeometry();
            shape.radius = 0.25;
            shape.segmentCount = 24;
            const mesh: MeshResource = await rc.getRenderResourceFactory().createMesh({ name: 'dbgSphereMesh' }, shape);
            const rf = scene.getResourceFactory();
            const material: UnlitMaterial = await rf.createMaterial({ name: 'dbgSphereMat' }, MaterialType.UNLIT) as UnlitMaterial;
            material.baseColor.factor = { x: 1, y: 0, z: 0, w: 1 };
            const spots: Position3[] = [
                { x: 0, y: 0.34, z: 0 }, { x: 0, y: 0, z: -3 }, { x: 3, y: 0, z: -3 }, { x: 0, y: 0.34, z: 6 }, { x: 0, y: 4, z: 4 }
            ];
            const spot: Position3 = spots[this.sphereIndex % spots.length];
            this.sphereIndex++;
            const geometry: Geometry = await rf.createGeometry({ name: `dbgSphere${this.sphereIndex}`, path: `//dbgSphere${this.sphereIndex}` }, mesh);
            geometry.mesh.materialOverride = material;
            geometry.position = spot;
            const cam = this.host.camera;
            if (cam !== undefined) {
                const cp: Position3 = cam.position;
                this.log(`相机读回: path=${cam.path}, position=(${cp.x.toFixed(2)},${cp.y.toFixed(2)},${cp.z.toFixed(2)}), ` +
                    `rotation=(${cam.rotation.x.toFixed(2)},${cam.rotation.y.toFixed(2)},${cam.rotation.z.toFixed(2)},${cam.rotation.w.toFixed(2)}), ` +
                    `fov=${cam.fov.toFixed(3)}, near=${cam.nearPlane}, far=${cam.farPlane}, enabled=${cam.enabled}`);
            }
            geometry.visible = true;
            this.log(`自检球体已添加: position=(${spot.x},${spot.y},${spot.z}), path=${geometry.path}, ` +
                `parent.path=${geometry.parent === null ? 'null' : geometry.parent.path}, nodeType=${geometry.nodeType}`);
        }
        catch (reason) {
            this.log(`自检球体添加失败: ${JSON.stringify(reason)}`);
        }
    }
    // 自定义场景自检：把标准 glTF 立方体场景导入自定义空场景，验证相机/视图是否生效
    async importCube(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const scene = this.host.scene;
        const root = this.sceneRoot();
        if (scene === undefined || root === undefined) {
            return;
        }
        try {
            const src: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            const node: Node = scene.importScene('cubeImport', src, root);
            node.position = { x: 0, y: 0.34, z: 0 };
            node.scale = { x: 0.5, y: 0.5, z: 0.5 };
            this.log(`importScene(cube.glb) 成功: path=${node.path}, nodeType=${node.nodeType}, root子节点数=${root.children.count()}`);
        }
        catch (reason) {
            this.log(`importScene 失败: ${JSON.stringify(reason)}`);
        }
    }
    // 自动场景模式自检：直接加载 glTF 模型，由框架自动创建相机、光源（不经自定义场景与3DGS插件）
    async loadAutoScene(): Promise<void> {
        try {
            const scene: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            this.autoScene = scene;
            const names: string[] = [];
            const root: Node | null = scene.root;
            for (let i = 0; root !== null && i < root.children.count(); i++) {
                const child = root.children.get(i);
                names.push(`${child === null ? 'null' : child.name}(${child === null ? '-' : child.nodeType})`);
            }
            this.log(`自动场景 Scene.load(cube.glb) 成功，root子节点: ${names.join(', ')}`);
        }
        catch (reason) {
            this.log(`自动场景加载失败: ${JSON.stringify(reason)}`);
        }
    }
    // SR-S005 变体：加载 SR-S003 重建并保存到应用沙箱的 PLY（file:// 与自定义协议两种 uri 依次尝试）
    async loadReconResult(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const path: string = `${this.filesDir}/spatial_recon_files/recon_ar.ply`;
        if (!fileIo.accessSync(path)) {
            this.log(`重建结果不存在: ${path}（先在 SR-S003 页完成一键链路）`);
            return;
        }
        const info: PlyInfo | null = PlyProbe.read(path);
        if (info !== null) {
            this.host.rig.fit(info, 50 * DEG);
            this.host.applyCamera();
            this.log(`重建结果 PLY: 顶点数=${info.vertexCount}, 中心=(${info.centerX.toFixed(3)},${info.centerY.toFixed(3)},` +
                `${info.centerZ.toFixed(3)}), 半径=${info.radius.toFixed(3)}，相机已对准`);
        }
        else {
            this.log('重建结果 PLY 头解析失败，保持默认视角');
        }
        const uris: string[] = [`file://${path}`, 'gsrecon://spatial_recon_files/recon_ar.ply'];
        for (const uri of uris) {
            try {
                const node: spatialRender.GSNode = await this.host.loadGs(uri, 0, this.sceneRoot());
                this.removeModel();
                this.gsNode = node;
                node.visible = true;
                this.loadState = '已加载并渲染 3DGS 模型（SR-S003 重建结果）';
                this.nodeInfo = `GSNode(path=${node.path}, uri=${uri})`;
                this.log(`重建结果 loadGSNode 成功 uri=${uri}: ${this.nodeInfo}`);
                return;
            }
            catch (reason) {
                this.log(`重建结果 loadGSNode 失败 uri=${uri}: ${JSON.stringify(reason)}`);
            }
        }
    }
    // SR-S005：GSNode 节点属性（位置/缩放/可见性）运行时切换
    toggleProps(): void {
        const node = this.gsNode;
        if (node === null) {
            this.log('未加载模型，先加载后再切换节点属性');
            return;
        }
        const pos: Position3 = node.position;
        if (pos.x === 0) {
            node.position = { x: 0.5, y: 0.2, z: 0 };
            node.scale = { x: 1.5, y: 1.5, z: 1.5 };
            node.visible = true;
        }
        else {
            node.position = { x: 0, y: 0, z: 0 };
            node.scale = { x: 1, y: 1, z: 1 };
        }
        const p: Position3 = node.position;
        const s: Scale3 = node.scale;
        this.log(`节点属性已切换: position=(${p.x},${p.y},${p.z}) scale=(${s.x},${s.y},${s.z}) visible=${node.visible}`);
    }
    toggleVisible(): void {
        const node = this.gsNode;
        if (node === null) {
            this.log('未加载模型');
            return;
        }
        node.visible = !node.visible;
        this.log(`节点可见性切换: visible=${node.visible}`);
    }
    zoom(factor: number): void {
        this.host.rig.zoom(factor);
        this.host.applyCamera();
    }
    flipLook(): void {
        this.host.rig.lookSign = -this.host.rig.lookSign;
        this.host.applyCamera();
        this.log(`相机朝向修正: lookSign=${this.host.rig.lookSign}`);
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('SR-S005 加载与渲染 3DGS 模型');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`状态: ${this.loadState}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.nodeInfo !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        Text.create(this.nodeInfo);
                        Text.fontSize(11);
                        Text.fontColor('#333333');
                        Text.margin({ bottom: 4 });
                        Text.maxLines(2);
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
            If.create();
            if (this.autoScene !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        Component3D.create({ scene: this.autoScene, modelType: ModelType.TEXTURE });
                        Component3D.width('100%');
                        Component3D.height('46%');
                    }, Component3D);
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        __Common__.create();
                        __Common__.width('100%');
                        __Common__.height('46%');
                    }, __Common__);
                    {
                        this.observeComponentCreation2((elmtId, isInitialRender) => {
                            if (isInitialRender) {
                                let componentCall = new GsView(this, { sceneReady: this.sceneReady, host: this.host }, undefined, elmtId, () => { }, { page: "entry/src/main/ets/pages/RenderPage.ets", line: 312, col: 9 });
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
                });
            }
        }, If);
        If.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('加载3DGS模型(PLY)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.loadModel('完整布局PLY', 'OhosRawFile://model.ply', true);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('缺省parent加载(精简PLY)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.loadModel('精简布局PLY', 'OhosRawFile://model_mini.ply', false);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('加载重建结果(沙盒PLY)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.loadReconResult();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('未加载基线');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.resetUnloaded();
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
            Button.createWithLabel('节点属性切换');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.toggleProps();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('可见性切换');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.toggleVisible();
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('放大');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.zoom(0.6);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('缩小');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.zoom(1.6);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自检:导入cube到自定义场景');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.importCube();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自检:自动场景cube.glb');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.loadAutoScene();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('自检:添加球体网格');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.addDebugSphere();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('朝向取反');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.flipLook();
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
        return "RenderPage";
    }
}
registerNamedRoute(() => new RenderPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/RenderPage", pageFullPath: "entry/src/main/ets/pages/RenderPage", integratedHsp: "false", moduleType: "followWithHap" });
