if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface RenderPage_Params {
    logs?: string[];
    loadState?: string;
    nodeInfo?: string;
    sceneReady?: boolean;
    textureMode?: boolean;
    autoScene?: Scene | undefined;
    sphereIndex?: number;
    host?: GsSceneHost;
    gsNode?: spatialRender.GSNode | null;
    filesDir?: string;
}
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
    constructor(k24, l24, m24, n24 = -1, o24 = undefined, p24) {
        super(k24, m24, n24, p24);
        if (typeof o24 === "function") {
            this.paramsGenerator_ = o24;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__loadState = new ObservedPropertySimplePU('未加载（基线）', this, "loadState");
        this.__nodeInfo = new ObservedPropertySimplePU('', this, "nodeInfo");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.__textureMode = new ObservedPropertySimplePU(true, this, "textureMode");
        this.__autoScene = new ObservedPropertyObjectPU(undefined, this, "autoScene");
        this.sphereIndex = 0;
        this.host = new GsSceneHost();
        this.gsNode = null;
        this.filesDir = '';
        this.setInitiallyProvidedValue(l24);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(j24: RenderPage_Params) {
        if (j24.logs !== undefined) {
            this.logs = j24.logs;
        }
        if (j24.loadState !== undefined) {
            this.loadState = j24.loadState;
        }
        if (j24.nodeInfo !== undefined) {
            this.nodeInfo = j24.nodeInfo;
        }
        if (j24.sceneReady !== undefined) {
            this.sceneReady = j24.sceneReady;
        }
        if (j24.textureMode !== undefined) {
            this.textureMode = j24.textureMode;
        }
        if (j24.autoScene !== undefined) {
            this.autoScene = j24.autoScene;
        }
        if (j24.sphereIndex !== undefined) {
            this.sphereIndex = j24.sphereIndex;
        }
        if (j24.host !== undefined) {
            this.host = j24.host;
        }
        if (j24.gsNode !== undefined) {
            this.gsNode = j24.gsNode;
        }
        if (j24.filesDir !== undefined) {
            this.filesDir = j24.filesDir;
        }
    }
    updateStateVars(i24: RenderPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(h24) {
        this.__logs.purgeDependencyOnElmtId(h24);
        this.__loadState.purgeDependencyOnElmtId(h24);
        this.__nodeInfo.purgeDependencyOnElmtId(h24);
        this.__sceneReady.purgeDependencyOnElmtId(h24);
        this.__textureMode.purgeDependencyOnElmtId(h24);
        this.__autoScene.purgeDependencyOnElmtId(h24);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__loadState.aboutToBeDeleted();
        this.__nodeInfo.aboutToBeDeleted();
        this.__sceneReady.aboutToBeDeleted();
        this.__textureMode.aboutToBeDeleted();
        this.__autoScene.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __logs: ObservedPropertyObjectPU<string[]>;
    get logs() {
        return this.__logs.get();
    }
    set logs(g24: string[]) {
        this.__logs.set(g24);
    }
    private __loadState: ObservedPropertySimplePU<string>;
    get loadState() {
        return this.__loadState.get();
    }
    set loadState(f24: string) {
        this.__loadState.set(f24);
    }
    private __nodeInfo: ObservedPropertySimplePU<string>;
    get nodeInfo() {
        return this.__nodeInfo.get();
    }
    set nodeInfo(e24: string) {
        this.__nodeInfo.set(e24);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(d24: boolean) {
        this.__sceneReady.set(d24);
    }
    private __textureMode: ObservedPropertySimplePU<boolean>;
    get textureMode() {
        return this.__textureMode.get();
    }
    set textureMode(c24: boolean) {
        this.__textureMode.set(c24);
    }
    private __autoScene: ObservedPropertyObjectPU<Scene | undefined>;
    get autoScene() {
        return this.__autoScene.get();
    }
    set autoScene(b24: Scene | undefined) {
        this.__autoScene.set(b24);
    }
    private sphereIndex: number;
    private host: GsSceneHost;
    private gsNode: spatialRender.GSNode | null;
    private filesDir: string;
    aboutToAppear(): void {
        const a24 = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = a24.filesDir;
        this.prepare();
    }
    log(y23: string): void {
        const z23 = new Date();
        this.logs.unshift(`[${z23.getHours()}:${z23.getMinutes()}:${z23.getSeconds()}] ${y23}`);
        if (this.logs.length > 120) {
            this.logs.pop();
        }
    }
    sceneRoot(): Node | undefined {
        const x23: Scene | undefined = this.host.scene;
        if (x23 === undefined || x23.root === null) {
            return undefined;
        }
        return x23.root;
    }
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((w23: string): void => this.log(w23)))) {
            return false;
        }
        this.host.registerSandboxProtocol('gsrecon', `${this.filesDir}/`, (v23: string): void => this.log(v23));
        try {
            await this.host.createScene((u23: string): void => this.log(u23));
        }
        catch (t23) {
            this.log(`Scene.load() 失败: ${JSON.stringify(t23)}`);
            return false;
        }
        this.sceneReady = true;
        this.loadState = '未加载（基线：空场景）';
        return true;
    }
    async loadModel(j23: string, k23: string, l23: boolean): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        this.removeModel();
        try {
            const n23: number = Date.now();
            const o23: spatialRender.GSNode = await this.host.loadGs(k23, 0, l23 ? this.sceneRoot() : undefined);
            this.gsNode = o23;
            o23.position = { x: 0, y: 0, z: 0 };
            o23.scale = { x: 1, y: 1, z: 1 };
            o23.visible = true;
            this.loadState = `已加载并渲染 3DGS 模型（${j23}）`;
            this.nodeInfo = `GSNode(path=${o23.path}, parent=${o23.parent === null ? 'null' : o23.parent.path}, ` +
                `nodeType=${o23.nodeType}, visible=${o23.visible})`;
            const p23 = this.host.scene;
            const q23: number = p23 === undefined || p23.root === null ? -1 : p23.root.children.count();
            this.log(`loadGSNode 成功(${Date.now() - n23}ms) uri=${k23} parent=${l23 ? 'scene.root' : '缺省'}: ${this.nodeInfo}` +
                `, parent.path='${o23.parent === null ? 'null' : o23.parent.path}', 加载后root子节点数=${q23}`);
            const r23: Position3 = o23.position;
            const s23: Scale3 = o23.scale;
            this.log(`节点属性读回: position=(${r23.x},${r23.y},${r23.z}) scale=(${s23.x},${s23.y},${s23.z}) visible=${o23.visible}`);
        }
        catch (m23) {
            this.gsNode = null;
            this.loadState = '加载失败';
            this.nodeInfo = '';
            this.log(`loadGSNode 失败 uri=${k23}: ${JSON.stringify(m23)}`);
        }
    }
    removeModel(): void {
        const h23 = this.gsNode;
        if (h23 !== null) {
            const i23: Node | null = h23.parent;
            if (i23 !== null) {
                i23.children.remove(h23);
            }
            this.gsNode = null;
        }
    }
    resetUnloaded(): void {
        this.removeModel();
        this.loadState = '未加载（基线：空场景）';
        this.nodeInfo = '';
        this.log('已重置为未加载基线（模型节点已从场景移除）');
    }
    async loadEmptyUri(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        try {
            const g23: spatialRender.GSNode = await this.host.loadGs('', 0, this.sceneRoot());
            this.log(`空uri loadGSNode 意外成功: path=${g23.path}（与官网“加载失败”口径不符）`);
            g23.parent?.children.remove(g23);
        }
        catch (f23) {
            this.log(`空uri loadGSNode 失败（符合官网口径）: ${JSON.stringify(f23)}`);
        }
    }
    async addDebugSphere(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const t22 = this.host.scene;
        const u22: RenderContext | null = Scene.getDefaultRenderContext();
        if (t22 === undefined || u22 === null) {
            return;
        }
        try {
            const w22: SphereGeometry = new SphereGeometry();
            w22.radius = 0.25;
            w22.segmentCount = 24;
            const x22: MeshResource = await u22.getRenderResourceFactory().createMesh({ name: 'dbgSphereMesh' }, w22);
            const y22 = t22.getResourceFactory();
            const z22: UnlitMaterial = await y22.createMaterial({ name: 'dbgSphereMat' }, MaterialType.UNLIT) as UnlitMaterial;
            z22.baseColor.factor = { x: 1, y: 0, z: 0, w: 1 };
            const a23: Position3[] = [
                { x: 0, y: 0.34, z: 0 }, { x: 0, y: 0, z: -3 }, { x: 3, y: 0, z: -3 }, { x: 0, y: 0.34, z: 6 }, { x: 0, y: 4, z: 4 }
            ];
            const b23: Position3 = a23[this.sphereIndex % a23.length];
            this.sphereIndex++;
            const c23: Geometry = await y22.createGeometry({ name: `dbgSphere${this.sphereIndex}`, path: `//dbgSphere${this.sphereIndex}` }, x22);
            c23.mesh.materialOverride = z22;
            c23.position = b23;
            const d23 = this.host.camera;
            if (d23 !== undefined) {
                const e23: Position3 = d23.position;
                this.log(`相机读回: path=${d23.path}, position=(${e23.x.toFixed(2)},${e23.y.toFixed(2)},${e23.z.toFixed(2)}), ` +
                    `rotation=(${d23.rotation.x.toFixed(2)},${d23.rotation.y.toFixed(2)},${d23.rotation.z.toFixed(2)},${d23.rotation.w.toFixed(2)}), ` +
                    `fov=${d23.fov.toFixed(3)}, near=${d23.nearPlane}, far=${d23.farPlane}, enabled=${d23.enabled}`);
            }
            c23.visible = true;
            this.log(`自检球体已添加: position=(${b23.x},${b23.y},${b23.z}), path=${c23.path}, ` +
                `parent.path=${c23.parent === null ? 'null' : c23.parent.path}, nodeType=${c23.nodeType}`);
        }
        catch (v22) {
            this.log(`自检球体添加失败: ${JSON.stringify(v22)}`);
        }
    }
    async importCube(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const o22 = this.host.scene;
        const p22 = this.sceneRoot();
        if (o22 === undefined || p22 === undefined) {
            return;
        }
        try {
            const r22: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            const s22: Node = o22.importScene('cubeImport', r22, p22);
            s22.position = { x: 0, y: 0.34, z: 0 };
            s22.scale = { x: 0.5, y: 0.5, z: 0.5 };
            this.log(`importScene(cube.glb) 成功: path=${s22.path}, nodeType=${s22.nodeType}, root子节点数=${p22.children.count()}`);
        }
        catch (q22) {
            this.log(`importScene 失败: ${JSON.stringify(q22)}`);
        }
    }
    async loadAutoScene(): Promise<void> {
        try {
            const j22: Scene = await Scene.load({ "id": 0, "type": 30000, params: ['cube.glb'], "bundleName": "com.example.sr3dgsdemo", "moduleName": "entry" });
            this.autoScene = j22;
            const k22: string[] = [];
            const l22: Node | null = j22.root;
            for (let m22 = 0; l22 !== null && m22 < l22.children.count(); m22++) {
                const n22 = l22.children.get(m22);
                k22.push(`${n22 === null ? 'null' : n22.name}(${n22 === null ? '-' : n22.nodeType})`);
            }
            this.log(`自动场景 Scene.load(cube.glb) 成功，root子节点: ${k22.join(', ')}`);
        }
        catch (i22) {
            this.log(`自动场景加载失败: ${JSON.stringify(i22)}`);
        }
    }
    async loadReconResult(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const c22: string = `${this.filesDir}/spatial_recon_files/recon_ar.ply`;
        if (!fileIo.accessSync(c22)) {
            this.log(`重建结果不存在: ${c22}（先在 SR-S003 页完成一键链路）`);
            return;
        }
        const d22: PlyInfo | null = PlyProbe.read(c22);
        if (d22 !== null) {
            this.host.rig.fit(d22, 50 * DEG);
            this.host.applyCamera();
            this.log(`重建结果 PLY: 顶点数=${d22.vertexCount}, 中心=(${d22.centerX.toFixed(3)},${d22.centerY.toFixed(3)},` +
                `${d22.centerZ.toFixed(3)}), 半径=${d22.radius.toFixed(3)}，相机已对准`);
        }
        else {
            this.log('重建结果 PLY 头解析失败，保持默认视角');
        }
        const e22: string[] = [`file://${c22}`, 'gsrecon://spatial_recon_files/recon_ar.ply'];
        for (const f22 of e22) {
            try {
                const h22: spatialRender.GSNode = await this.host.loadGs(f22, 0, this.sceneRoot());
                this.removeModel();
                this.gsNode = h22;
                h22.visible = true;
                this.loadState = '已加载并渲染 3DGS 模型（SR-S003 重建结果）';
                this.nodeInfo = `GSNode(path=${h22.path}, uri=${f22})`;
                this.log(`重建结果 loadGSNode 成功 uri=${f22}: ${this.nodeInfo}`);
                return;
            }
            catch (g22) {
                this.log(`重建结果 loadGSNode 失败 uri=${f22}: ${JSON.stringify(g22)}`);
            }
        }
    }
    toggleProps(): void {
        const y21 = this.gsNode;
        if (y21 === null) {
            this.log('未加载模型，先加载后再切换节点属性');
            return;
        }
        const z21: Position3 = y21.position;
        if (z21.x === 0) {
            y21.position = { x: 0.5, y: 0.2, z: 0 };
            y21.scale = { x: 1.5, y: 1.5, z: 1.5 };
            y21.visible = true;
        }
        else {
            y21.position = { x: 0, y: 0, z: 0 };
            y21.scale = { x: 1, y: 1, z: 1 };
        }
        const a22: Position3 = y21.position;
        const b22: Scale3 = y21.scale;
        this.log(`节点属性已切换: position=(${a22.x},${a22.y},${a22.z}) scale=(${b22.x},${b22.y},${b22.z}) visible=${y21.visible}`);
    }
    toggleVisible(): void {
        const x21 = this.gsNode;
        if (x21 === null) {
            this.log('未加载模型');
            return;
        }
        x21.visible = !x21.visible;
        this.log(`节点可见性切换: visible=${x21.visible}`);
    }
    zoom(w21: number): void {
        this.host.rig.zoom(w21);
        this.host.applyCamera();
    }
    flipLook(): void {
        this.host.rig.lookSign = -this.host.rig.lookSign;
        this.host.applyCamera();
        this.log(`相机朝向修正: lookSign=${this.host.rig.lookSign}`);
    }
    initialRender() {
        this.observeComponentCreation2((u21, v21) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((s21, t21) => {
            Text.create('SR-S005 加载与渲染 3DGS 模型');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((q21, r21) => {
            Text.create(`状态: ${this.loadState}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((m21, n21) => {
            If.create();
            if (this.nodeInfo !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((o21, p21) => {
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
        this.observeComponentCreation2((c21, d21) => {
            If.create();
            if (this.autoScene !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((k21, l21) => {
                        Component3D.create({ scene: this.autoScene, modelType: ModelType.TEXTURE });
                        Component3D.width('100%');
                        Component3D.height('46%');
                    }, Component3D);
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                    this.observeComponentCreation2((i21, j21) => {
                        __Common__.create();
                        __Common__.width('100%');
                        __Common__.height('46%');
                    }, __Common__);
                    {
                        this.observeComponentCreation2((e21, f21) => {
                            if (f21) {
                                let g21 = new GsView(this, { sceneReady: this.sceneReady, host: this.host, textureMode: this.textureMode }, undefined, e21, () => { }, { page: "entry/src/main/ets/pages/RenderPage.ets", line: 309, col: 9 });
                                ViewPU.create(g21);
                                let h21 = () => {
                                    return {
                                        sceneReady: this.sceneReady,
                                        host: this.host,
                                        textureMode: this.textureMode
                                    };
                                };
                                g21.paramsGenerator_ = h21;
                            }
                            else {
                                this.updateStateVarsOfChildByElmtId(e21, {
                                    sceneReady: this.sceneReady, textureMode: this.textureMode
                                });
                            }
                        }, { name: "GsView" });
                    }
                    __Common__.pop();
                });
            }
        }, If);
        If.pop();
        this.observeComponentCreation2((a21, b21) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((y20, z20) => {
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
        this.observeComponentCreation2((w20, x20) => {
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
        this.observeComponentCreation2((u20, v20) => {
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
        this.observeComponentCreation2((s20, t20) => {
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
        this.observeComponentCreation2((q20, r20) => {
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
        this.observeComponentCreation2((o20, p20) => {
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
        this.observeComponentCreation2((m20, n20) => {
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
        this.observeComponentCreation2((k20, l20) => {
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
        this.observeComponentCreation2((i20, j20) => {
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
        this.observeComponentCreation2((g20, h20) => {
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
        this.observeComponentCreation2((e20, f20) => {
            Button.createWithLabel('渲染模式切换');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.textureMode = !this.textureMode;
                this.log('Component3D modelType 切换为 ' + (this.textureMode ? 'TEXTURE' : 'SURFACE'));
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((c20, d20) => {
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
        this.observeComponentCreation2((a20, b20) => {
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
        this.observeComponentCreation2((y19, z19) => {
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
        this.observeComponentCreation2((w19, x19) => {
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
        this.observeComponentCreation2((u19, v19) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((s19, t19) => {
            Column.create();
            Column.width('100%');
        }, Column);
        this.observeComponentCreation2((i19, j19) => {
            ForEach.create();
            const k19 = (n19, o19: number) => {
                const p19 = n19;
                this.observeComponentCreation2((q19, r19) => {
                    Text.create(p19);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(i19, this.logs, k19, (l19: string, m19: number) => `${m19}_${l19}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(h19: Object): void {
    }
    static getEntryName(): string {
        return "RenderPage";
    }
}
registerNamedRoute(() => new RenderPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/RenderPage", pageFullPath: "entry/src/main/ets/pages/RenderPage", integratedHsp: "false", moduleType: "followWithHap" });
