if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface EditPage_Params {
    logs?: string[];
    editState?: string;
    sceneReady?: boolean;
    selectionInfo?: string;
    host?: GsSceneHost;
    editor?: spatialEdit.GSEdit | null;
    gsNode?: spatialRender.GSNode | null;
    filesDir?: string;
    editCount?: number;
}
import hilog from "@ohos:hilog";
import type { Rect } from "@ohos:graphics.scene";
import type { Color } from "@ohos:graphics.scene";
import type { Mat4x4 } from "@ohos:graphics.scene";
import type { Aabb } from "@ohos:graphics.scene";
import type { Vec3 } from "@ohos:graphics.scene";
import type { Vec2 } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
import type spatialRender from "@hms:graphics.spatialRender";
import spatialEdit from "@hms:graphics.spatialEdit";
import type common from "@ohos:app.ability.common";
import image from "@ohos:multimedia.image";
import fileIo from "@ohos:file.fs";
import { GsView, GsSceneHost } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
class EditPage extends ViewPU {
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__editState = new ObservedPropertySimplePU('未创建编辑句柄', this, "editState");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.__selectionInfo = new ObservedPropertySimplePU('当前选区: 无', this, "selectionInfo");
        this.host = new GsSceneHost();
        this.editor = null;
        this.gsNode = null;
        this.filesDir = '';
        this.editCount = 0;
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: EditPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.editState !== undefined) {
            this.editState = params.editState;
        }
        if (params.sceneReady !== undefined) {
            this.sceneReady = params.sceneReady;
        }
        if (params.selectionInfo !== undefined) {
            this.selectionInfo = params.selectionInfo;
        }
        if (params.host !== undefined) {
            this.host = params.host;
        }
        if (params.editor !== undefined) {
            this.editor = params.editor;
        }
        if (params.gsNode !== undefined) {
            this.gsNode = params.gsNode;
        }
        if (params.filesDir !== undefined) {
            this.filesDir = params.filesDir;
        }
        if (params.editCount !== undefined) {
            this.editCount = params.editCount;
        }
    }
    updateStateVars(params: EditPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__editState.purgeDependencyOnElmtId(rmElmtId);
        this.__sceneReady.purgeDependencyOnElmtId(rmElmtId);
        this.__selectionInfo.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__editState.aboutToBeDeleted();
        this.__sceneReady.aboutToBeDeleted();
        this.__selectionInfo.aboutToBeDeleted();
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
    private __editState: ObservedPropertySimplePU<string>;
    get editState() {
        return this.__editState.get();
    }
    set editState(newValue: string) {
        this.__editState.set(newValue);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(newValue: boolean) {
        this.__sceneReady.set(newValue);
    }
    private __selectionInfo: ObservedPropertySimplePU<string>;
    get selectionInfo() {
        return this.__selectionInfo.get();
    }
    set selectionInfo(newValue: string) {
        this.__selectionInfo.set(newValue);
    }
    private host: GsSceneHost;
    private editor: spatialEdit.GSEdit | null;
    private gsNode: spatialRender.GSNode | null;
    private filesDir: string;
    private editCount: number;
    aboutToAppear(): void {
        const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = context.filesDir;
    }
    log(msg: string): void {
        const time = new Date();
        this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 160) {
            this.logs.pop();
        }
    }
    // SR-S008 GSNode获取前置：loadPlugin → Scene.load → 渲染容器就绪；编辑对象为 loadGSNode 得到的 3DGS 节点
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((msg: string): void => this.log(msg)))) {
            return false;
        }
        try {
            await this.host.createScene((msg: string): void => this.log(msg));
            this.sceneReady = true;
            return true;
        }
        catch (reason) {
            this.log(`Scene.load() 失败: ${JSON.stringify(reason)}`);
            return false;
        }
    }
    sceneRoot(): Node | undefined {
        const scene = this.host.scene;
        if (scene === undefined || scene.root === null) {
            return undefined;
        }
        return scene.root;
    }
    // SR-S008 编辑句柄创建：对真实 3DGS 节点调用 editGSNode，返回 undefined 时降级
    async createEditorFromModel(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        try {
            if (this.gsNode === null) {
                const node: spatialRender.GSNode = await this.host.loadGs('OhosRawFile://model.ply', 0, this.sceneRoot());
                node.visible = true;
                this.gsNode = node;
                this.log(`loadGSNode 成功: path=${node.path}（作为编辑对象）`);
            }
            const editor: spatialEdit.GSEdit | undefined = spatialEdit.GSEdit.editGSNode(this.gsNode);
            if (editor === undefined) {
                this.editor = null;
                this.editState = 'editGSNode 返回 undefined（节点不满足编辑要求，按判据降级）';
            }
            else {
                this.editor = editor;
                this.editState = '编辑句柄已创建（GSEdit）';
            }
            this.log(`${this.editState}`);
        }
        catch (reason) {
            this.log(`编辑句柄创建异常: ${JSON.stringify(reason)}`);
        }
    }
    // 官网示例口径对照：示例经 SceneResourceFactory.createNode({ name: "gs", path: "//gs" }) 获取 GSNode 后 editGSNode
    async createEditorFromDocExample(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const scene = this.host.scene;
        if (scene === undefined) {
            return;
        }
        try {
            const rf = scene.getResourceFactory();
            const node: spatialRender.GSNode = await rf.createNode({ name: 'gs', path: '//gs' });
            const editor: spatialEdit.GSEdit | undefined = spatialEdit.GSEdit.editGSNode(node);
            this.log(`官网示例 createNode({name:"gs",path:"//gs"}) => nodeType=${node.nodeType}，editGSNode => ${editor === undefined ? 'undefined' : 'GSEdit句柄'}`);
        }
        catch (reason) {
            this.log(`官网示例链路异常: ${JSON.stringify(reason)}`);
        }
    }
    checkEditor(): boolean {
        if (this.editor === null) {
            this.log('编辑句柄未创建（editGSNode 返回 undefined 或未初始化），不执行编辑操作');
            return false;
        }
        return true;
    }
    redraw(): void {
        if (this.host.scene !== undefined) {
            this.host.scene.renderFrame({ alwaysRender: true });
        }
    }
    setSelection(desc: string): void {
        this.selectionInfo = `当前选区: ${desc}`;
    }
    select2DBox(rect: Rect, desc: string): void {
        if (this.checkEditor()) {
            this.editor!.selectBy2DBox(rect);
            this.setSelection(desc);
            this.log(`selectBy2DBox(${desc}) 已调用（区域内高斯点添加到当前选区）`);
        }
    }
    select3DBox(): void {
        if (this.checkEditor()) {
            const aabb: Aabb = {
                aabbMin: { x: 0.40, y: -0.05, z: 0.25 },
                aabbMax: { x: 0.72, y: 0.25, z: 0.57 }
            };
            this.editor!.selectBy3DBox(aabb);
            this.setSelection('3D盒(红色球所在范围)');
            this.log('selectBy3DBox(aabbMin={0.40,-0.05,0.25}, aabbMax={0.72,0.25,0.57}) 已调用');
        }
    }
    selectByIndex(): void {
        if (this.checkEditor()) {
            const indices: number[] = [];
            for (let i = 0; i < 5000; i++) {
                indices.push(i);
            }
            this.editor!.selectByIndex(indices);
            this.setSelection('索引0~4999');
            this.log('selectByIndex([0..4999]) 已调用');
        }
    }
    async selectBy2DMask(): Promise<void> {
        if (!this.checkEditor()) {
            return;
        }
        try {
            const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const fileData: Uint8Array = ctx.resourceManager.getRawFileContentSync('mask.png');
            const imageSource: image.ImageSource = image.createImageSource(fileData.buffer);
            const pixelMap: image.PixelMap = imageSource.createPixelMapSync();
            imageSource.release();
            this.editor!.selectBy2DMask(pixelMap);
            this.setSelection('2D遮罩 mask.png(圆形)');
            this.log(`selectBy2DMask(PixelMap ${pixelMap.getImageInfoSync().size.width}x${pixelMap.getImageInfoSync().size.height}) 已调用`);
        }
        catch (reason) {
            this.log(`selectBy2DMask 失败: ${JSON.stringify(reason)}`);
        }
    }
    invertSelection(): void {
        if (this.checkEditor()) {
            this.editor!.invertSelection();
            this.setSelection('反选后的选区');
            this.log('invertSelection() 已调用（反选当前选区）');
        }
    }
    clearSelection(): void {
        if (this.checkEditor()) {
            this.editor!.clearSelection();
            this.setSelection('无');
            this.log('clearSelection() 已调用（清除当前选区）');
        }
    }
    paint(mode: spatialEdit.PaintMode, color: Color, desc: string): void {
        if (this.checkEditor()) {
            this.editor!.paint(color, mode);
            this.editCount++;
            this.redraw();
            this.log(`paint(${desc}, mode=${mode}) 已调用`);
        }
    }
    transformSelection(): void {
        if (this.checkEditor()) {
            const matrix: Mat4x4 = {
                x: { x: 0.5, y: 0, z: 0, w: 0 },
                y: { x: 0, y: 0.5, z: 0, w: 0 },
                z: { x: 0, y: 0, z: 0.5, w: 0 },
                w: { x: 0, y: 0, z: 0, w: 1 }
            };
            this.editor!.transform(matrix);
            this.editCount++;
            this.redraw();
            this.log('transform(0.5缩放矩阵) 已调用');
        }
    }
    removeSelection(): void {
        if (this.checkEditor()) {
            this.editor!.remove();
            this.editCount++;
            this.redraw();
            this.log('remove() 已调用（删除当前选区中的高斯点）');
        }
    }
    undo(times: number): void {
        if (this.checkEditor()) {
            for (let i = 0; i < times; i++) {
                this.editor!.undo();
            }
            this.editCount = Math.max(0, this.editCount - times);
            this.redraw();
            this.log(`undo() x${times} 已调用（支持多次调用连续撤销），累计撤销后剩余编辑数=${this.editCount}`);
        }
    }
    recommendedBox(): void {
        if (this.checkEditor()) {
            const ori: Vec3 = this.host.rig.position();
            const target: Vec3 = this.host.rig.target;
            const len: number = Math.sqrt((target.x - ori.x) * (target.x - ori.x) + (target.y - ori.y) * (target.y - ori.y) +
                (target.z - ori.z) * (target.z - ori.z));
            const dir: Vec3 = { x: (target.x - ori.x) / len, y: (target.y - ori.y) / len, z: (target.z - ori.z) / len };
            const aabb: Aabb = this.editor!.getRecommended3DBox(ori, dir);
            this.log(`getRecommended3DBox(相机→模型中心射线) 返回 aabbMin=${JSON.stringify(aabb.aabbMin)}, aabbMax=${JSON.stringify(aabb.aabbMax)}`);
        }
    }
    // SR-S008：saveToPLY 写入应用沙盒路径（context.filesDir + 文件名）
    async savePly(): Promise<void> {
        if (this.checkEditor()) {
            const filePath: string = `${this.filesDir}/edited_model.ply`;
            try {
                const result: boolean = await this.editor!.saveToPLY(filePath);
                let sizeText = '文件不存在';
                try {
                    const stat: fileIo.Stat = fileIo.statSync(filePath);
                    sizeText = `${stat.size} 字节`;
                }
                catch (e) {
                    // 文件不存在时保持提示
                }
                this.log(`saveToPLY(${filePath}) => ${result}（true=成功），文件: ${sizeText}`);
            }
            catch (reason) {
                this.log(`saveToPLY 异常: ${JSON.stringify(reason)}`);
            }
        }
    }
    // SR-S008：主体提取（抽取结果覆盖内存中的 GSNode 数据；当前输入为 PLY，官网称仅支持 GLB）
    async extractMainBody(): Promise<void> {
        if (this.checkEditor()) {
            const pressPoint: Vec2 = { x: 0.5, y: 0.5 };
            try {
                const result: boolean = await this.editor!.extract3DMainBody(pressPoint);
                this.redraw();
                this.log(`extract3DMainBody({0.5,0.5}) => ${result}（输入模型为 PLY；官网：仅支持GLB格式，结果覆盖内存中的GSNode数据）`);
            }
            catch (reason) {
                this.log(`extract3DMainBody 异常: ${JSON.stringify(reason)}`);
            }
        }
    }
    onDragRect(x: number, y: number, w: number, h: number): void {
        const rect: Rect = { x: x, y: y, width: w, height: h };
        this.select2DBox(rect, `拖拽框选 {x:${x.toFixed(3)},y:${y.toFixed(3)},w:${w.toFixed(3)},h:${h.toFixed(3)}}`);
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('SR-S008 3DGS 模型编辑与导出（spatialEdit）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`状态: ${this.editState} · ${this.selectionInfo}`);
            Text.fontSize(12);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('40%');
        }, __Common__);
        {
            this.observeComponentCreation2((elmtId, isInitialRender) => {
                if (isInitialRender) {
                    let componentCall = new GsView(this, {
                        sceneReady: this.sceneReady,
                        host: this.host,
                        dragMode: true,
                        onDragRect: (x: number, y: number, w: number, h: number): void => this.onDragRect(x, y, w, h)
                    }, undefined, elmtId, () => { }, { page: "entry/src/main/ets/pages/EditPage.ets", line: 296, col: 7 });
                    ViewPU.create(componentCall);
                    let paramsLambda = () => {
                        return {
                            sceneReady: this.sceneReady,
                            host: this.host,
                            dragMode: true,
                            onDragRect: (x: number, y: number, w: number, h: number): void => this.onDragRect(x, y, w, h)
                        };
                    };
                    componentCall.paramsGenerator_ = paramsLambda;
                }
                else {
                    this.updateStateVarsOfChildByElmtId(elmtId, {
                        sceneReady: this.sceneReady,
                        dragMode: true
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
            Button.createWithLabel('加载模型并创建句柄');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.createEditorFromModel();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('官网示例:createNode');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.createEditorFromDocExample();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('2D矩形选区(中心0.5x0.5)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.select2DBox({ x: 0.25, y: 0.25, height: 0.5, width: 0.5 }, '{x:0.25,y:0.25,w:0.5,h:0.5}');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('3D盒选区(红球)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.select3DBox();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('索引选区(0~4999)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.selectByIndex();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('2D遮罩选区');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.selectBy2DMask();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('反选');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.invertSelection();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('清空选区');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.clearSelection();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('选区上色(MULTIPLY黄)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.paint(spatialEdit.PaintMode.MULTIPLY, { r: 1.0, g: 1.0, b: 0.0, a: 1.0 }, '黄色');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('选区上色(REPLACE红)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.paint(spatialEdit.PaintMode.REPLACE, { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }, '红色');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('选区上色(ADD蓝)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.paint(spatialEdit.PaintMode.ADD, { r: 0.0, g: 0.0, b: 1.0, a: 1.0 }, '蓝色');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('变换(缩小0.5)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.transformSelection();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('选区删除');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.removeSelection();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('撤销x1');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.undo(1);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('连续撤销x2');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.undo(2);
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('射线推荐包围盒');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.recommendedBox();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('saveToPLY(沙盒)');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.savePly();
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Button.createWithLabel('extract3DMainBody');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#8A8A8A');
            Button.margin(3);
            Button.onClick(() => {
                this.extractMainBody();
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
        return "EditPage";
    }
}
registerNamedRoute(() => new EditPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/EditPage", pageFullPath: "entry/src/main/ets/pages/EditPage", integratedHsp: "false", moduleType: "followWithHap" });
