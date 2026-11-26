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
    constructor(y8, z8, a9, b9 = -1, c9 = undefined, d9) {
        super(y8, a9, b9, d9);
        if (typeof c9 === "function") {
            this.paramsGenerator_ = c9;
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
        this.setInitiallyProvidedValue(z8);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(x8: EditPage_Params) {
        if (x8.logs !== undefined) {
            this.logs = x8.logs;
        }
        if (x8.editState !== undefined) {
            this.editState = x8.editState;
        }
        if (x8.sceneReady !== undefined) {
            this.sceneReady = x8.sceneReady;
        }
        if (x8.selectionInfo !== undefined) {
            this.selectionInfo = x8.selectionInfo;
        }
        if (x8.host !== undefined) {
            this.host = x8.host;
        }
        if (x8.editor !== undefined) {
            this.editor = x8.editor;
        }
        if (x8.gsNode !== undefined) {
            this.gsNode = x8.gsNode;
        }
        if (x8.filesDir !== undefined) {
            this.filesDir = x8.filesDir;
        }
        if (x8.editCount !== undefined) {
            this.editCount = x8.editCount;
        }
    }
    updateStateVars(w8: EditPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(v8) {
        this.__logs.purgeDependencyOnElmtId(v8);
        this.__editState.purgeDependencyOnElmtId(v8);
        this.__sceneReady.purgeDependencyOnElmtId(v8);
        this.__selectionInfo.purgeDependencyOnElmtId(v8);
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
    set logs(u8: string[]) {
        this.__logs.set(u8);
    }
    private __editState: ObservedPropertySimplePU<string>;
    get editState() {
        return this.__editState.get();
    }
    set editState(t8: string) {
        this.__editState.set(t8);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(s8: boolean) {
        this.__sceneReady.set(s8);
    }
    private __selectionInfo: ObservedPropertySimplePU<string>;
    get selectionInfo() {
        return this.__selectionInfo.get();
    }
    set selectionInfo(r8: string) {
        this.__selectionInfo.set(r8);
    }
    private host: GsSceneHost;
    private editor: spatialEdit.GSEdit | null;
    private gsNode: spatialRender.GSNode | null;
    private filesDir: string;
    private editCount: number;
    aboutToAppear(): void {
        const q8 = this.getUIContext().getHostContext() as common.UIAbilityContext;
        this.filesDir = q8.filesDir;
    }
    log(o8: string): void {
        const p8 = new Date();
        this.logs.unshift(`[${p8.getHours()}:${p8.getMinutes()}:${p8.getSeconds()}] ${o8}`);
        if (this.logs.length > 160) {
            this.logs.pop();
        }
    }
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((n8: string): void => this.log(n8)))) {
            return false;
        }
        try {
            await this.host.createScene((m8: string): void => this.log(m8));
            this.sceneReady = true;
            return true;
        }
        catch (l8) {
            this.log(`Scene.load() 失败: ${JSON.stringify(l8)}`);
            return false;
        }
    }
    sceneRoot(): Node | undefined {
        const k8 = this.host.scene;
        if (k8 === undefined || k8.root === null) {
            return undefined;
        }
        return k8.root;
    }
    async createEditorFromModel(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        try {
            if (this.gsNode === null) {
                const j8: spatialRender.GSNode = await this.host.loadGs('OhosRawFile://model.ply', 0, this.sceneRoot());
                j8.visible = true;
                this.gsNode = j8;
                this.log(`loadGSNode 成功: path=${j8.path}（作为编辑对象）`);
            }
            const i8: spatialEdit.GSEdit | undefined = spatialEdit.GSEdit.editGSNode(this.gsNode);
            if (i8 === undefined) {
                this.editor = null;
                this.editState = 'editGSNode 返回 undefined（节点不满足编辑要求，按判据降级）';
            }
            else {
                this.editor = i8;
                this.editState = '编辑句柄已创建（GSEdit）';
            }
            this.log(`${this.editState}`);
        }
        catch (h8) {
            this.log(`编辑句柄创建异常: ${JSON.stringify(h8)}`);
        }
    }
    async createEditorFromDocExample(): Promise<void> {
        if (!(await this.prepare())) {
            return;
        }
        const c8 = this.host.scene;
        if (c8 === undefined) {
            return;
        }
        try {
            const e8 = c8.getResourceFactory();
            const f8: spatialRender.GSNode = await e8.createNode({ name: 'gs', path: '//gs' });
            const g8: spatialEdit.GSEdit | undefined = spatialEdit.GSEdit.editGSNode(f8);
            this.log(`官网示例 createNode({name:"gs",path:"//gs"}) => nodeType=${f8.nodeType}，editGSNode => ${g8 === undefined ? 'undefined' : 'GSEdit句柄'}`);
        }
        catch (d8) {
            this.log(`官网示例链路异常: ${JSON.stringify(d8)}`);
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
    setSelection(b8: string): void {
        this.selectionInfo = `当前选区: ${b8}`;
    }
    select2DBox(z7: Rect, a8: string): void {
        if (this.checkEditor()) {
            this.editor!.selectBy2DBox(z7);
            this.setSelection(a8);
            this.log(`selectBy2DBox(${a8}) 已调用（区域内高斯点添加到当前选区）`);
        }
    }
    select3DBox(): void {
        if (this.checkEditor()) {
            const y7: Aabb = {
                aabbMin: { x: 0.40, y: -0.05, z: 0.25 },
                aabbMax: { x: 0.72, y: 0.25, z: 0.57 }
            };
            this.editor!.selectBy3DBox(y7);
            this.setSelection('3D盒(红色球所在范围)');
            this.log('selectBy3DBox(aabbMin={0.40,-0.05,0.25}, aabbMax={0.72,0.25,0.57}) 已调用');
        }
    }
    selectByIndex(): void {
        if (this.checkEditor()) {
            const w7: number[] = [];
            for (let x7 = 0; x7 < 5000; x7++) {
                w7.push(x7);
            }
            this.editor!.selectByIndex(w7);
            this.setSelection('索引0~4999');
            this.log('selectByIndex([0..4999]) 已调用');
        }
    }
    async selectBy2DMask(): Promise<void> {
        if (!this.checkEditor()) {
            return;
        }
        try {
            const s7 = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const t7: Uint8Array = s7.resourceManager.getRawFileContentSync('mask.png');
            const u7: image.ImageSource = image.createImageSource(t7.buffer);
            const v7: image.PixelMap = u7.createPixelMapSync();
            u7.release();
            this.editor!.selectBy2DMask(v7);
            this.setSelection('2D遮罩 mask.png(圆形)');
            this.log(`selectBy2DMask(PixelMap ${v7.getImageInfoSync().size.width}x${v7.getImageInfoSync().size.height}) 已调用`);
        }
        catch (r7) {
            this.log(`selectBy2DMask 失败: ${JSON.stringify(r7)}`);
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
    paint(o7: spatialEdit.PaintMode, p7: Color, q7: string): void {
        if (this.checkEditor()) {
            this.editor!.paint(p7, o7);
            this.editCount++;
            this.redraw();
            this.log(`paint(${q7}, mode=${o7}) 已调用`);
        }
    }
    transformSelection(): void {
        if (this.checkEditor()) {
            const n7: Mat4x4 = {
                x: { x: 0.5, y: 0, z: 0, w: 0 },
                y: { x: 0, y: 0.5, z: 0, w: 0 },
                z: { x: 0, y: 0, z: 0.5, w: 0 },
                w: { x: 0, y: 0, z: 0, w: 1 }
            };
            this.editor!.transform(n7);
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
    undo(l7: number): void {
        if (this.checkEditor()) {
            for (let m7 = 0; m7 < l7; m7++) {
                this.editor!.undo();
            }
            this.editCount = Math.max(0, this.editCount - l7);
            this.redraw();
            this.log(`undo() x${l7} 已调用（支持多次调用连续撤销），累计撤销后剩余编辑数=${this.editCount}`);
        }
    }
    recommendedBox(): void {
        if (this.checkEditor()) {
            const g7: Vec3 = this.host.rig.position();
            const h7: Vec3 = this.host.rig.target;
            const i7: number = Math.sqrt((h7.x - g7.x) * (h7.x - g7.x) + (h7.y - g7.y) * (h7.y - g7.y) +
                (h7.z - g7.z) * (h7.z - g7.z));
            const j7: Vec3 = { x: (h7.x - g7.x) / i7, y: (h7.y - g7.y) / i7, z: (h7.z - g7.z) / i7 };
            const k7: Aabb = this.editor!.getRecommended3DBox(g7, j7);
            this.log(`getRecommended3DBox(相机→模型中心射线) 返回 aabbMin=${JSON.stringify(k7.aabbMin)}, aabbMax=${JSON.stringify(k7.aabbMax)}`);
        }
    }
    async savePly(): Promise<void> {
        if (this.checkEditor()) {
            const a7: string = `${this.filesDir}/edited_model.ply`;
            try {
                const c7: boolean = await this.editor!.saveToPLY(a7);
                let d7 = '文件不存在';
                try {
                    const f7: fileIo.Stat = fileIo.statSync(a7);
                    d7 = `${f7.size} 字节`;
                }
                catch (e7) {
                }
                this.log(`saveToPLY(${a7}) => ${c7}（true=成功），文件: ${d7}`);
            }
            catch (b7) {
                this.log(`saveToPLY 异常: ${JSON.stringify(b7)}`);
            }
        }
    }
    async extractMainBody(): Promise<void> {
        if (this.checkEditor()) {
            const x6: Vec2 = { x: 0.5, y: 0.5 };
            try {
                const z6: boolean = await this.editor!.extract3DMainBody(x6);
                this.redraw();
                this.log(`extract3DMainBody({0.5,0.5}) => ${z6}（输入模型为 PLY；官网：仅支持GLB格式，结果覆盖内存中的GSNode数据）`);
            }
            catch (y6) {
                this.log(`extract3DMainBody 异常: ${JSON.stringify(y6)}`);
            }
        }
    }
    onDragRect(s6: number, t6: number, u6: number, v6: number): void {
        const w6: Rect = { x: s6, y: t6, width: u6, height: v6 };
        this.select2DBox(w6, `拖拽框选 {x:${s6.toFixed(3)},y:${t6.toFixed(3)},w:${u6.toFixed(3)},h:${v6.toFixed(3)}}`);
    }
    initialRender() {
        this.observeComponentCreation2((q6, r6) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((o6, p6) => {
            Text.create('SR-S008 3DGS 模型编辑与导出（spatialEdit）');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((m6, n6) => {
            Text.create(`状态: ${this.editState} · ${this.selectionInfo}`);
            Text.fontSize(12);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 4 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((k6, l6) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('40%');
        }, __Common__);
        {
            this.observeComponentCreation2((y5, z5) => {
                if (z5) {
                    let a6 = new GsView(this, {
                        sceneReady: this.sceneReady,
                        host: this.host,
                        dragMode: true,
                        onDragRect: (g6: number, h6: number, i6: number, j6: number): void => this.onDragRect(g6, h6, i6, j6)
                    }, undefined, y5, () => { }, { page: "entry/src/main/ets/pages/EditPage.ets", line: 294, col: 7 });
                    ViewPU.create(a6);
                    let b6 = () => {
                        return {
                            sceneReady: this.sceneReady,
                            host: this.host,
                            dragMode: true,
                            onDragRect: (c6: number, d6: number, e6: number, f6: number): void => this.onDragRect(c6, d6, e6, f6)
                        };
                    };
                    a6.paramsGenerator_ = b6;
                }
                else {
                    this.updateStateVarsOfChildByElmtId(y5, {
                        sceneReady: this.sceneReady,
                        dragMode: true
                    });
                }
            }, { name: "GsView" });
        }
        __Common__.pop();
        this.observeComponentCreation2((w5, x5) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((u5, v5) => {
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
        this.observeComponentCreation2((s5, t5) => {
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
        this.observeComponentCreation2((q5, r5) => {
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
        this.observeComponentCreation2((o5, p5) => {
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
        this.observeComponentCreation2((m5, n5) => {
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
        this.observeComponentCreation2((k5, l5) => {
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
        this.observeComponentCreation2((i5, j5) => {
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
        this.observeComponentCreation2((g5, h5) => {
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
        this.observeComponentCreation2((e5, f5) => {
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
        this.observeComponentCreation2((c5, d5) => {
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
        this.observeComponentCreation2((a5, b5) => {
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
        this.observeComponentCreation2((y4, z4) => {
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
        this.observeComponentCreation2((w4, x4) => {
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
        this.observeComponentCreation2((u4, v4) => {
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
        this.observeComponentCreation2((s4, t4) => {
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
        this.observeComponentCreation2((q4, r4) => {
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
        this.observeComponentCreation2((o4, p4) => {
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
        this.observeComponentCreation2((m4, n4) => {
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
        this.observeComponentCreation2((k4, l4) => {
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
        this.observeComponentCreation2((i4, j4) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((g4, h4) => {
            Column.create();
            Column.width('100%');
        }, Column);
        this.observeComponentCreation2((w3, x3) => {
            ForEach.create();
            const y3 = (b4, c4: number) => {
                const d4 = b4;
                this.observeComponentCreation2((e4, f4) => {
                    Text.create(d4);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(w3, this.logs, y3, (z3: string, a4: number) => `${a4}_${z3}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(v3: Object): void {
    }
    static getEntryName(): string {
        return "EditPage";
    }
}
registerNamedRoute(() => new EditPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/EditPage", pageFullPath: "entry/src/main/ets/pages/EditPage", integratedHsp: "false", moduleType: "followWithHap" });
