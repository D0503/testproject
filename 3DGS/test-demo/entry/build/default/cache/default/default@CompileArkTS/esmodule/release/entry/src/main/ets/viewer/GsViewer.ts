if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface GsView_Params {
    sceneReady?: boolean;
    dragMode?: boolean;
    textureMode?: boolean;
    host?: GsSceneHost;
    onDragRect?: ((x: number, y: number, w: number, h: number) => void) | null;
    dragRect?: Rect | null;
    lastX?: number;
    lastY?: number;
    lastScale?: number;
    dragStartX?: number;
    dragStartY?: number;
    viewW?: number;
    viewH?: number;
}
import { Scene } from "@ohos:graphics.scene";
import type { RenderContext } from "@ohos:graphics.scene";
import type { Camera } from "@ohos:graphics.scene";
import type { Light } from "@ohos:graphics.scene";
import { LightType } from "@ohos:graphics.scene";
import type { Node } from "@ohos:graphics.scene";
import type { Vec3 } from "@ohos:graphics.scene";
import type { Quaternion } from "@ohos:graphics.scene";
import type { Position3 } from "@ohos:graphics.scene";
import type { Color } from "@ohos:graphics.scene";
import type { Rect } from "@ohos:graphics.scene";
import { EnvironmentBackgroundType } from "@ohos:graphics.scene";
import { RenderingPipelineType } from "@ohos:graphics.scene";
import spatialRender from "@hms:graphics.spatialRender";
import fileIo from "@ohos:file.fs";
import util from "@ohos:util";
const DEG: number = Math.PI / 180.0;
export interface PlyInfo {
    vertexCount: number;
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
}
export class PlyProbe {
    static read(q31: string): PlyInfo | null {
        let r31: number = -1;
        try {
            r31 = fileIo.openSync(q31, fileIo.OpenMode.READ_ONLY).fd;
            const u31: ArrayBuffer = new ArrayBuffer(8192);
            const v31: number = fileIo.readSync(r31, u31, { offset: 0, length: 8192 });
            const w31: util.TextDecoder = util.TextDecoder.create('utf-8', { fatal: false });
            const x31: string = w31.decodeToString(new Uint8Array(u31, 0, v31));
            const y31: number = x31.indexOf('end_header');
            if (y31 < 0 || !x31.startsWith('ply')) {
                return null;
            }
            const z31: string[] = x31.slice(0, y31).split('\n');
            let a32 = 0;
            let b32 = false;
            let c32 = 0;
            let d32 = -1;
            let e32 = -1;
            let f32 = -1;
            for (const w32 of z31) {
                const x32: string[] = w32.trim().split(/\s+/);
                if (x32[0] === 'element') {
                    b32 = x32[1] === 'vertex';
                    if (b32) {
                        a32 = Number.parseInt(x32[2], 10);
                    }
                }
                else if (x32[0] === 'property' && b32) {
                    const y32: number = x32[1] === 'float' || x32[1] === 'int32' || x32[1] === 'uint32' ? 4 :
                        (x32[1] === 'double' || x32[1] === 'int64' || x32[1] === 'uint64' ? 8 :
                            (x32[1] === 'uchar' || x32[1] === 'uint8' || x32[1] === 'char' || x32[1] === 'int8' ? 1 : 2));
                    if (x32[2] === 'x') {
                        d32 = c32;
                    }
                    else if (x32[2] === 'y') {
                        e32 = c32;
                    }
                    else if (x32[2] === 'z') {
                        f32 = c32;
                    }
                    c32 += y32;
                }
            }
            const g32: number = x31.indexOf('\n', y31) + 1;
            if (a32 <= 0 || c32 <= 0 || d32 < 0 || e32 < 0 || f32 < 0) {
                return null;
            }
            const h32: number = Math.min(1500, a32);
            const i32: number = Math.max(1, Math.floor(a32 / h32));
            const j32: ArrayBuffer = new ArrayBuffer(c32);
            const k32: DataView = new DataView(j32);
            let l32: number = Number.MAX_VALUE;
            let m32: number = Number.MAX_VALUE;
            let n32: number = Number.MAX_VALUE;
            let o32: number = -Number.MAX_VALUE;
            let p32: number = -Number.MAX_VALUE;
            let q32: number = -Number.MAX_VALUE;
            for (let s32 = 0; s32 < a32; s32 += i32) {
                fileIo.readSync(r31, j32, { offset: g32 + s32 * c32, length: c32 });
                const t32: number = k32.getFloat32(d32, true);
                const u32: number = k32.getFloat32(e32, true);
                const v32: number = k32.getFloat32(f32, true);
                if (!Number.isFinite(t32) || !Number.isFinite(u32) || !Number.isFinite(v32)) {
                    continue;
                }
                l32 = Math.min(l32, t32);
                m32 = Math.min(m32, u32);
                n32 = Math.min(n32, v32);
                o32 = Math.max(o32, t32);
                p32 = Math.max(p32, u32);
                q32 = Math.max(q32, v32);
            }
            const r32: PlyInfo = {
                vertexCount: a32,
                centerX: (l32 + o32) / 2,
                centerY: (m32 + p32) / 2,
                centerZ: (n32 + q32) / 2,
                radius: Math.max(0.1, Math.max(o32 - l32, p32 - m32, q32 - n32) / 2)
            };
            return r32;
        }
        catch (t31) {
            return null;
        }
        finally {
            if (r31 >= 0) {
                try {
                    fileIo.closeSync(r31);
                }
                catch (s31) {
                }
            }
        }
    }
}
export class GsCameraRig {
    target: Vec3 = { x: 0, y: 0.34, z: 0 };
    yaw: number = 35 * DEG;
    pitch: number = 18 * DEG;
    distance: number = 3.4;
    lookSign: number = 1;
    rotate(o31: number, p31: number): void {
        this.yaw += o31;
        this.pitch = Math.min(85 * DEG, Math.max(-85 * DEG, this.pitch + p31));
    }
    zoom(n31: number): void {
        this.distance = Math.min(2000, Math.max(0.15, this.distance * n31));
    }
    fit(l31: PlyInfo, m31: number): void {
        this.target = { x: l31.centerX, y: l31.centerY, z: l31.centerZ };
        this.distance = Math.max(0.3, l31.radius / Math.tan(m31 / 2) * 1.15);
    }
    position(): Position3 {
        const k31: number = Math.cos(this.pitch);
        return {
            x: this.target.x + this.distance * k31 * Math.sin(this.yaw),
            y: this.target.y + this.distance * Math.sin(this.pitch),
            z: this.target.z + this.distance * k31 * Math.cos(this.yaw)
        };
    }
    rotation(): Quaternion {
        const g30: Position3 = this.position();
        let h30: number = (this.target.x - g30.x) * this.lookSign;
        let i30: number = (this.target.y - g30.y) * this.lookSign;
        let j30: number = (this.target.z - g30.z) * this.lookSign;
        let k30: number = Math.sqrt(h30 * h30 + i30 * i30 + j30 * j30);
        if (k30 < 1e-6) {
            return { x: 0, y: 0, z: 0, w: 1 };
        }
        h30 /= k30;
        i30 /= k30;
        j30 /= k30;
        let l30: number = 0;
        let m30: number = 1;
        let n30: number = 0;
        if (Math.abs(i30) > 0.999) {
            l30 = 0;
            m30 = 0;
            n30 = 1;
        }
        let o30: number = i30 * n30 - j30 * m30;
        let p30: number = j30 * l30 - h30 * n30;
        let q30: number = h30 * m30 - i30 * l30;
        const r30: number = Math.sqrt(o30 * o30 + p30 * p30 + q30 * q30);
        o30 /= r30;
        p30 /= r30;
        q30 /= r30;
        const s30: number = p30 * j30 - q30 * i30;
        const t30: number = q30 * h30 - o30 * j30;
        const u30: number = o30 * i30 - p30 * h30;
        const v30: number = o30;
        const w30: number = s30;
        const x30: number = -h30;
        const y30: number = p30;
        const z30: number = t30;
        const a31: number = -i30;
        const b31: number = q30;
        const c31: number = u30;
        const d31: number = -j30;
        const e31: number = v30 + z30 + d31;
        const f31: Quaternion = { x: 0, y: 0, z: 0, w: 1 };
        if (e31 > 0) {
            const j31: number = Math.sqrt(e31 + 1.0) * 2;
            f31.w = 0.25 * j31;
            f31.x = (c31 - a31) / j31;
            f31.y = (x30 - b31) / j31;
            f31.z = (y30 - w30) / j31;
        }
        else if (v30 > z30 && v30 > d31) {
            const i31: number = Math.sqrt(1.0 + v30 - z30 - d31) * 2;
            f31.w = (c31 - a31) / i31;
            f31.x = 0.25 * i31;
            f31.y = (w30 + y30) / i31;
            f31.z = (x30 + b31) / i31;
        }
        else if (z30 > d31) {
            const h31: number = Math.sqrt(1.0 + z30 - v30 - d31) * 2;
            f31.w = (x30 - b31) / h31;
            f31.x = (w30 + y30) / h31;
            f31.y = 0.25 * h31;
            f31.z = (a31 + c31) / h31;
        }
        else {
            const g31: number = Math.sqrt(1.0 + d31 - v30 - z30) * 2;
            f31.w = (y30 - w30) / g31;
            f31.x = (x30 + b31) / g31;
            f31.y = (a31 + c31) / g31;
            f31.z = 0.25 * g31;
        }
        return f31;
    }
}
export class GsSceneHost {
    scene: Scene | undefined = undefined;
    camera: Camera | undefined = undefined;
    light: Light | undefined = undefined;
    rig: GsCameraRig = new GsCameraRig();
    clearColor: Color = { r: 0.12, g: 0.12, b: 0.14, a: 1.0 };
    async loadPlugin(d30: (msg: string) => void): Promise<boolean> {
        const e30: RenderContext | null = Scene.getDefaultRenderContext();
        if (e30 == null) {
            d30('Scene.getDefaultRenderContext() 为空');
            return false;
        }
        const f30: boolean = await e30.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
        d30(`loadPlugin(GSPlugin.PLUGIN_ID) => ${f30}`);
        return f30;
    }
    registerSandboxProtocol(x29: string, y29: string, z29: (msg: string) => void): void {
        const a30: RenderContext | null = Scene.getDefaultRenderContext();
        if (a30 == null) {
            return;
        }
        try {
            const c30: boolean = a30.registerResourcePath(x29, y29);
            z29(`registerResourcePath(${x29}, 沙箱目录) => ${c30}`);
        }
        catch (b30) {
            z29(`registerResourcePath 异常: ${JSON.stringify(b30)}`);
        }
    }
    async createScene(t29: (msg: string) => void): Promise<boolean> {
        const u29: Scene = await Scene.load();
        this.scene = u29;
        const v29 = u29.getResourceFactory();
        this.camera = await v29.createCamera({ name: 'gsCam', path: '//gsCam' }, { renderingPipeline: RenderingPipelineType.FORWARD });
        this.camera.nearPlane = 0.05;
        this.camera.farPlane = 5000;
        this.camera.fov = 50 * DEG;
        this.camera.enabled = true;
        this.camera.clearColor = this.clearColor;
        this.light = await v29.createLight({ name: 'gsLight', path: '//gsLight' }, LightType.DIRECTIONAL);
        this.light.enabled = true;
        this.light.intensity = 8000;
        this.light.rotation = { x: -0.5, y: 0.3, z: 0, w: 0.81 };
        try {
            u29.environment.backgroundType = EnvironmentBackgroundType.BACKGROUND_NONE;
        }
        catch (w29) {
            t29(`environment 设置异常: ${JSON.stringify(w29)}`);
        }
        this.applyCamera();
        t29(`Scene.load() 空场景完成: root.path=${u29.root === null ? 'null' : u29.root.path}, camera.path=${this.camera.path}, ` +
            `light.path=${this.light.path}, root子节点数=${u29.root === null ? -1 : u29.root.children.count()}`);
        return true;
    }
    applyCamera(): void {
        if (this.camera === undefined) {
            return;
        }
        this.camera.position = this.rig.position();
        this.camera.rotation = this.rig.rotation();
        if (this.scene !== undefined) {
            this.scene.renderFrame({ alwaysRender: true });
        }
    }
    async loadGs(q29: string, r29: number, s29: Node | undefined): Promise<spatialRender.GSNode> {
        if (this.scene === undefined) {
            throw new Error('scene not created');
        }
        if (s29 === undefined) {
            return spatialRender.GSPlugin.loadGSNode(this.scene, { uri: q29, offset: r29 });
        }
        return spatialRender.GSPlugin.loadGSNode(this.scene, { uri: q29, offset: r29 }, s29);
    }
    resetRig(): void {
        this.rig.target = { x: 0, y: 0.34, z: 0 };
        this.rig.yaw = 35 * DEG;
        this.rig.pitch = 18 * DEG;
        this.rig.distance = 3.4;
        this.applyCamera();
    }
}
export class GsView extends ViewPU {
    constructor(k29, l29, m29, n29 = -1, o29 = undefined, p29) {
        super(k29, m29, n29, p29);
        if (typeof o29 === "function") {
            this.paramsGenerator_ = o29;
        }
        this.__sceneReady = new SynchedPropertySimpleOneWayPU(l29.sceneReady, this, "sceneReady");
        this.__dragMode = new SynchedPropertySimpleOneWayPU(l29.dragMode, this, "dragMode");
        this.__textureMode = new SynchedPropertySimpleOneWayPU(l29.textureMode, this, "textureMode");
        this.host = new GsSceneHost();
        this.onDragRect = null;
        this.__dragRect = new ObservedPropertyObjectPU(null, this, "dragRect");
        this.lastX = 0;
        this.lastY = 0;
        this.lastScale = 1;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.viewW = 1;
        this.viewH = 1;
        this.setInitiallyProvidedValue(l29);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(j29: GsView_Params) {
        if (j29.dragMode === undefined) {
            this.__dragMode.set(false);
        }
        if (j29.textureMode === undefined) {
            this.__textureMode.set(false);
        }
        if (j29.host !== undefined) {
            this.host = j29.host;
        }
        if (j29.onDragRect !== undefined) {
            this.onDragRect = j29.onDragRect;
        }
        if (j29.dragRect !== undefined) {
            this.dragRect = j29.dragRect;
        }
        if (j29.lastX !== undefined) {
            this.lastX = j29.lastX;
        }
        if (j29.lastY !== undefined) {
            this.lastY = j29.lastY;
        }
        if (j29.lastScale !== undefined) {
            this.lastScale = j29.lastScale;
        }
        if (j29.dragStartX !== undefined) {
            this.dragStartX = j29.dragStartX;
        }
        if (j29.dragStartY !== undefined) {
            this.dragStartY = j29.dragStartY;
        }
        if (j29.viewW !== undefined) {
            this.viewW = j29.viewW;
        }
        if (j29.viewH !== undefined) {
            this.viewH = j29.viewH;
        }
    }
    updateStateVars(i29: GsView_Params) {
        this.__sceneReady.reset(i29.sceneReady);
        this.__dragMode.reset(i29.dragMode);
        this.__textureMode.reset(i29.textureMode);
    }
    purgeVariableDependenciesOnElmtId(h29) {
        this.__sceneReady.purgeDependencyOnElmtId(h29);
        this.__dragMode.purgeDependencyOnElmtId(h29);
        this.__textureMode.purgeDependencyOnElmtId(h29);
        this.__dragRect.purgeDependencyOnElmtId(h29);
    }
    aboutToBeDeleted() {
        this.__sceneReady.aboutToBeDeleted();
        this.__dragMode.aboutToBeDeleted();
        this.__textureMode.aboutToBeDeleted();
        this.__dragRect.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __sceneReady: SynchedPropertySimpleOneWayPU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(g29: boolean) {
        this.__sceneReady.set(g29);
    }
    private __dragMode: SynchedPropertySimpleOneWayPU<boolean>;
    get dragMode() {
        return this.__dragMode.get();
    }
    set dragMode(f29: boolean) {
        this.__dragMode.set(f29);
    }
    private __textureMode: SynchedPropertySimpleOneWayPU<boolean>;
    get textureMode() {
        return this.__textureMode.get();
    }
    set textureMode(e29: boolean) {
        this.__textureMode.set(e29);
    }
    private host: GsSceneHost;
    private onDragRect: ((x: number, y: number, w: number, h: number) => void) | null;
    private __dragRect: ObservedPropertyObjectPU<Rect | null>;
    get dragRect() {
        return this.__dragRect.get();
    }
    set dragRect(d29: Rect | null) {
        this.__dragRect.set(d29);
    }
    private lastX: number;
    private lastY: number;
    private lastScale: number;
    private dragStartX: number;
    private dragStartY: number;
    private viewW: number;
    private viewH: number;
    initialRender() {
        this.observeComponentCreation2((p28, q28) => {
            Stack.create({ alignContent: Alignment.TopStart });
            Stack.width('100%');
            Stack.height('100%');
            Stack.backgroundColor('#1F1F23');
            Stack.onAreaChange((b29: Area, c29: Area) => {
                this.viewW = Math.max(1, Number(c29.width));
                this.viewH = Math.max(1, Number(c29.height));
            });
            globalThis.Gesture.create(GesturePriority.Low);
            GestureGroup.create(GestureMode.Exclusive);
            PanGesture.create({ fingers: 1, distance: 1 });
            PanGesture.onActionStart((z28: GestureEvent) => {
                const a29: FingerInfo = z28.fingerList[0];
                if (this.dragMode && a29 !== undefined) {
                    this.dragStartX = a29.localX;
                    this.dragStartY = a29.localY;
                    this.dragRect = { x: a29.localX, y: a29.localY, width: 0, height: 0 };
                }
                else {
                    this.lastX = z28.offsetX;
                    this.lastY = z28.offsetY;
                }
            });
            PanGesture.onActionUpdate((v28: GestureEvent) => {
                const w28: FingerInfo = v28.fingerList[0];
                if (this.dragMode && w28 !== undefined) {
                    this.dragRect = {
                        x: Math.min(this.dragStartX, w28.localX),
                        y: Math.min(this.dragStartY, w28.localY),
                        width: Math.abs(w28.localX - this.dragStartX),
                        height: Math.abs(w28.localY - this.dragStartY)
                    };
                }
                else {
                    const x28: number = v28.offsetX - this.lastX;
                    const y28: number = v28.offsetY - this.lastY;
                    this.lastX = v28.offsetX;
                    this.lastY = v28.offsetY;
                    this.host.rig.rotate(x28 * 0.8 * DEG, y28 * 0.8 * DEG);
                    this.host.applyCamera();
                }
            });
            PanGesture.onActionEnd((t28: GestureEvent) => {
                if (this.dragMode && this.dragRect !== null && this.onDragRect !== null) {
                    const u28: Rect = this.dragRect;
                    this.onDragRect(u28.x / this.viewW, u28.y / this.viewH, u28.width / this.viewW, u28.height / this.viewH);
                    this.dragRect = null;
                }
            });
            PanGesture.pop();
            PinchGesture.create({ fingers: 2, distance: 1 });
            PinchGesture.onActionStart((s28: GestureEvent) => {
                this.lastScale = s28.scale;
            });
            PinchGesture.onActionUpdate((r28: GestureEvent) => {
                if (r28.scale > 0) {
                    this.host.rig.zoom(this.lastScale / r28.scale);
                    this.lastScale = r28.scale;
                    this.host.applyCamera();
                }
            });
            PinchGesture.pop();
            GestureGroup.pop();
            globalThis.Gesture.pop();
        }, Stack);
        this.observeComponentCreation2((h28, i28) => {
            If.create();
            if (this.sceneReady && this.host.scene !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((n28, o28) => {
                        Component3D.create({ scene: this.host.scene, modelType: this.textureMode ? ModelType.TEXTURE : ModelType.SURFACE });
                        Component3D.renderWidth('100%');
                        Component3D.renderHeight('100%');
                    }, Component3D);
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                    this.observeComponentCreation2((l28, m28) => {
                        Column.create();
                        Column.width('100%');
                        Column.height('100%');
                        Column.justifyContent(FlexAlign.Center);
                    }, Column);
                    this.observeComponentCreation2((j28, k28) => {
                        Text.create('3D 视图未就绪');
                        Text.fontSize(12);
                        Text.fontColor('#AAAAAA');
                    }, Text);
                    Text.pop();
                    Column.pop();
                });
            }
        }, If);
        If.pop();
        this.observeComponentCreation2((d28, e28) => {
            If.create();
            if (this.dragRect !== null) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((f28, g28) => {
                        Column.create();
                        Column.width(this.dragRect.width);
                        Column.height(this.dragRect.height);
                        Column.position({ x: this.dragRect.x, y: this.dragRect.y });
                        Column.border({ width: 2, color: '#00E676' });
                        Column.backgroundColor('#3300E676');
                        Column.hitTestBehavior(HitTestMode.None);
                    }, Column);
                    Column.pop();
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                });
            }
        }, If);
        If.pop();
        Stack.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(c28: Object): void {
    }
}
