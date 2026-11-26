if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface GsView_Params {
    sceneReady?: boolean;
    dragMode?: boolean;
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
    renderTimer?: number;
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
// 解析二进制 PLY 头并抽样读取顶点坐标，用于把相机自动对准模型范围
export class PlyProbe {
    static read(path: string): PlyInfo | null {
        let fd: number = -1;
        try {
            fd = fileIo.openSync(path, fileIo.OpenMode.READ_ONLY).fd;
            const headBuf: ArrayBuffer = new ArrayBuffer(8192);
            const headLen: number = fileIo.readSync(fd, headBuf, { offset: 0, length: 8192 });
            const decoder: util.TextDecoder = util.TextDecoder.create('utf-8', { fatal: false });
            const head: string = decoder.decodeToString(new Uint8Array(headBuf, 0, headLen));
            const endTag: number = head.indexOf('end_header');
            if (endTag < 0 || !head.startsWith('ply')) {
                return null;
            }
            const lines: string[] = head.slice(0, endTag).split('\n');
            let vertexCount = 0;
            let inVertex = false;
            let stride = 0;
            let xOffset = -1;
            let yOffset = -1;
            let zOffset = -1;
            for (const rawLine of lines) {
                const parts: string[] = rawLine.trim().split(/\s+/);
                if (parts[0] === 'element') {
                    inVertex = parts[1] === 'vertex';
                    if (inVertex) {
                        vertexCount = Number.parseInt(parts[2], 10);
                    }
                }
                else if (parts[0] === 'property' && inVertex) {
                    const width: number = parts[1] === 'float' || parts[1] === 'int32' || parts[1] === 'uint32' ? 4 :
                        (parts[1] === 'double' || parts[1] === 'int64' || parts[1] === 'uint64' ? 8 :
                            (parts[1] === 'uchar' || parts[1] === 'uint8' || parts[1] === 'char' || parts[1] === 'int8' ? 1 : 2));
                    if (parts[2] === 'x') {
                        xOffset = stride;
                    }
                    else if (parts[2] === 'y') {
                        yOffset = stride;
                    }
                    else if (parts[2] === 'z') {
                        zOffset = stride;
                    }
                    stride += width;
                }
            }
            const dataOffset: number = head.indexOf('\n', endTag) + 1;
            if (vertexCount <= 0 || stride <= 0 || xOffset < 0 || yOffset < 0 || zOffset < 0) {
                return null;
            }
            const samples: number = Math.min(1500, vertexCount);
            const step: number = Math.max(1, Math.floor(vertexCount / samples));
            const row: ArrayBuffer = new ArrayBuffer(stride);
            const view: DataView = new DataView(row);
            let minX: number = Number.MAX_VALUE;
            let minY: number = Number.MAX_VALUE;
            let minZ: number = Number.MAX_VALUE;
            let maxX: number = -Number.MAX_VALUE;
            let maxY: number = -Number.MAX_VALUE;
            let maxZ: number = -Number.MAX_VALUE;
            for (let i = 0; i < vertexCount; i += step) {
                fileIo.readSync(fd, row, { offset: dataOffset + i * stride, length: stride });
                const x: number = view.getFloat32(xOffset, true);
                const y: number = view.getFloat32(yOffset, true);
                const z: number = view.getFloat32(zOffset, true);
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
                    continue;
                }
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                minZ = Math.min(minZ, z);
                maxX = Math.max(maxX, x);
                maxY = Math.max(maxY, y);
                maxZ = Math.max(maxZ, z);
            }
            const info: PlyInfo = {
                vertexCount: vertexCount,
                centerX: (minX + maxX) / 2,
                centerY: (minY + maxY) / 2,
                centerZ: (minZ + maxZ) / 2,
                radius: Math.max(0.1, Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2)
            };
            return info;
        }
        catch (e) {
            return null;
        }
        finally {
            if (fd >= 0) {
                try {
                    fileIo.closeSync(fd);
                }
                catch (e) {
                    // 忽略关闭异常
                }
            }
        }
    }
}
// 轨道相机：绕目标点旋转与缩放，相机始终朝向目标点
export class GsCameraRig {
    target: Vec3 = { x: 0, y: 0.34, z: 0 };
    yaw: number = 35 * DEG;
    pitch: number = 18 * DEG;
    distance: number = 3.4;
    lookSign: number = 1;
    rotate(dYaw: number, dPitch: number): void {
        this.yaw += dYaw;
        this.pitch = Math.min(85 * DEG, Math.max(-85 * DEG, this.pitch + dPitch));
    }
    zoom(factor: number): void {
        this.distance = Math.min(2000, Math.max(0.15, this.distance * factor));
    }
    fit(info: PlyInfo, fovRad: number): void {
        this.target = { x: info.centerX, y: info.centerY, z: info.centerZ };
        this.distance = Math.max(0.3, info.radius / Math.tan(fovRad / 2) * 1.15);
    }
    position(): Position3 {
        const cp: number = Math.cos(this.pitch);
        return {
            x: this.target.x + this.distance * cp * Math.sin(this.yaw),
            y: this.target.y + this.distance * Math.sin(this.pitch),
            z: this.target.z + this.distance * cp * Math.cos(this.yaw)
        };
    }
    // 由相机位置与目标点计算朝向四元数（相机局部 -Z 轴指向目标）
    rotation(): Quaternion {
        const p: Position3 = this.position();
        let fx: number = (this.target.x - p.x) * this.lookSign;
        let fy: number = (this.target.y - p.y) * this.lookSign;
        let fz: number = (this.target.z - p.z) * this.lookSign;
        let fl: number = Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (fl < 1e-6) {
            return { x: 0, y: 0, z: 0, w: 1 };
        }
        fx /= fl;
        fy /= fl;
        fz /= fl;
        let ux: number = 0;
        let uy: number = 1;
        let uz: number = 0;
        if (Math.abs(fy) > 0.999) {
            ux = 0;
            uy = 0;
            uz = 1;
        }
        // right = normalize(cross(forward, up))，up' = cross(right, forward)
        let rx: number = fy * uz - fz * uy;
        let ry: number = fz * ux - fx * uz;
        let rz: number = fx * uy - fy * ux;
        const rl: number = Math.sqrt(rx * rx + ry * ry + rz * rz);
        rx /= rl;
        ry /= rl;
        rz /= rl;
        const upx: number = ry * fz - rz * fy;
        const upy: number = rz * fx - rx * fz;
        const upz: number = rx * fy - ry * fx;
        // 旋转矩阵列向量为相机局部轴在世界系中的方向：X=right，Y=up'，Z=-forward
        const m00: number = rx;
        const m01: number = upx;
        const m02: number = -fx;
        const m10: number = ry;
        const m11: number = upy;
        const m12: number = -fy;
        const m20: number = rz;
        const m21: number = upz;
        const m22: number = -fz;
        const trace: number = m00 + m11 + m22;
        const q: Quaternion = { x: 0, y: 0, z: 0, w: 1 };
        if (trace > 0) {
            const s: number = Math.sqrt(trace + 1.0) * 2;
            q.w = 0.25 * s;
            q.x = (m21 - m12) / s;
            q.y = (m02 - m20) / s;
            q.z = (m10 - m01) / s;
        }
        else if (m00 > m11 && m00 > m22) {
            const s: number = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
            q.w = (m21 - m12) / s;
            q.x = 0.25 * s;
            q.y = (m01 + m10) / s;
            q.z = (m02 + m20) / s;
        }
        else if (m11 > m22) {
            const s: number = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
            q.w = (m02 - m20) / s;
            q.x = (m01 + m10) / s;
            q.y = 0.25 * s;
            q.z = (m12 + m21) / s;
        }
        else {
            const s: number = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
            q.w = (m10 - m01) / s;
            q.x = (m02 + m20) / s;
            q.y = (m12 + m21) / s;
            q.z = 0.25 * s;
        }
        return q;
    }
}
// ArkGraphics 3D 场景宿主：插件加载、空场景、相机与光源、GSNode 加载
export class GsSceneHost {
    scene: Scene | undefined = undefined;
    camera: Camera | undefined = undefined;
    light: Light | undefined = undefined;
    rig: GsCameraRig = new GsCameraRig();
    clearColor: Color = { r: 0.12, g: 0.12, b: 0.14, a: 1.0 };
    async loadPlugin(log: (msg: string) => void): Promise<boolean> {
        const rc: RenderContext | null = Scene.getDefaultRenderContext();
        if (rc == null) {
            log('Scene.getDefaultRenderContext() 为空');
            return false;
        }
        const ok: boolean = await rc.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
        log(`loadPlugin(GSPlugin.PLUGIN_ID) => ${ok}`);
        return ok;
    }
    registerSandboxProtocol(protocol: string, dir: string, log: (msg: string) => void): void {
        const rc: RenderContext | null = Scene.getDefaultRenderContext();
        if (rc == null) {
            return;
        }
        try {
            const registered: boolean = rc.registerResourcePath(protocol, dir);
            log(`registerResourcePath(${protocol}, 沙箱目录) => ${registered}`);
        }
        catch (e) {
            log(`registerResourcePath 异常: ${JSON.stringify(e)}`);
        }
    }
    // Scene.load() 不带资源时返回空场景，相机、光源与环境需由应用创建（ArkGraphics 3D 联合使用）
    async createScene(log: (msg: string) => void): Promise<boolean> {
        const scene: Scene = await Scene.load();
        this.scene = scene;
        const rf = scene.getResourceFactory();
        this.camera = await rf.createCamera({ name: 'gsCam', path: '//gsCam' }, { renderingPipeline: RenderingPipelineType.FORWARD });
        this.camera.nearPlane = 0.05;
        this.camera.farPlane = 5000;
        this.camera.fov = 50 * DEG;
        this.camera.enabled = true;
        this.camera.clearColor = this.clearColor;
        this.light = await rf.createLight({ name: 'gsLight', path: '//gsLight' }, LightType.DIRECTIONAL);
        this.light.enabled = true;
        this.light.intensity = 8000;
        this.light.rotation = { x: -0.5, y: 0.3, z: 0, w: 0.81 };
        try {
            scene.environment.backgroundType = EnvironmentBackgroundType.BACKGROUND_NONE;
        }
        catch (e) {
            log(`environment 设置异常: ${JSON.stringify(e)}`);
        }
        this.applyCamera();
        log(`Scene.load() 空场景完成: root.path=${scene.root === null ? 'null' : scene.root.path}, camera.path=${this.camera.path}, ` +
            `light.path=${this.light.path}, root子节点数=${scene.root === null ? -1 : scene.root.children.count()}`);
        return true;
    }
    // 重建场景：本机实测同一场景内第二次 loadGSNode 得到的节点不渲染，切换模型前销毁旧场景并新建
    async recreateScene(log: (msg: string) => void): Promise<void> {
        const old: Scene | undefined = this.scene;
        this.scene = undefined;
        this.camera = undefined;
        this.light = undefined;
        if (old !== undefined) {
            try {
                old.destroy();
            }
            catch (e) {
                log(`旧场景 destroy 异常: ${JSON.stringify(e)}`);
            }
        }
        await this.createScene(log);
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
    async loadGs(uri: string, offset: number, parent: Node | undefined): Promise<spatialRender.GSNode> {
        if (this.scene === undefined) {
            throw new Error('scene not created');
        }
        if (parent === undefined) {
            return spatialRender.GSPlugin.loadGSNode(this.scene, { uri: uri, offset: offset });
        }
        return spatialRender.GSPlugin.loadGSNode(this.scene, { uri: uri, offset: offset }, parent);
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
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__sceneReady = new SynchedPropertySimpleOneWayPU(params.sceneReady, this, "sceneReady");
        this.__dragMode = new SynchedPropertySimpleOneWayPU(params.dragMode, this, "dragMode");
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
        this.renderTimer = -1;
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: GsView_Params) {
        if (params.dragMode === undefined) {
            this.__dragMode.set(false);
        }
        if (params.host !== undefined) {
            this.host = params.host;
        }
        if (params.onDragRect !== undefined) {
            this.onDragRect = params.onDragRect;
        }
        if (params.dragRect !== undefined) {
            this.dragRect = params.dragRect;
        }
        if (params.lastX !== undefined) {
            this.lastX = params.lastX;
        }
        if (params.lastY !== undefined) {
            this.lastY = params.lastY;
        }
        if (params.lastScale !== undefined) {
            this.lastScale = params.lastScale;
        }
        if (params.dragStartX !== undefined) {
            this.dragStartX = params.dragStartX;
        }
        if (params.dragStartY !== undefined) {
            this.dragStartY = params.dragStartY;
        }
        if (params.viewW !== undefined) {
            this.viewW = params.viewW;
        }
        if (params.viewH !== undefined) {
            this.viewH = params.viewH;
        }
        if (params.renderTimer !== undefined) {
            this.renderTimer = params.renderTimer;
        }
    }
    updateStateVars(params: GsView_Params) {
        this.__sceneReady.reset(params.sceneReady);
        this.__dragMode.reset(params.dragMode);
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__sceneReady.purgeDependencyOnElmtId(rmElmtId);
        this.__dragMode.purgeDependencyOnElmtId(rmElmtId);
        this.__dragRect.purgeDependencyOnElmtId(rmElmtId);
    }
    aboutToBeDeleted() {
        this.__sceneReady.aboutToBeDeleted();
        this.__dragMode.aboutToBeDeleted();
        this.__dragRect.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __sceneReady: SynchedPropertySimpleOneWayPU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(newValue: boolean) {
        this.__sceneReady.set(newValue);
    }
    private __dragMode: SynchedPropertySimpleOneWayPU<boolean>;
    get dragMode() {
        return this.__dragMode.get();
    }
    set dragMode(newValue: boolean) {
        this.__dragMode.set(newValue);
    }
    private host: GsSceneHost;
    private onDragRect: ((x: number, y: number, w: number, h: number) => void) | null;
    private __dragRect: ObservedPropertyObjectPU<Rect | null>;
    get dragRect() {
        return this.__dragRect.get();
    }
    set dragRect(newValue: Rect | null) {
        this.__dragRect.set(newValue);
    }
    private lastX: number;
    private lastY: number;
    private lastScale: number;
    private dragStartX: number;
    private dragStartY: number;
    private viewW: number;
    private viewH: number;
    private renderTimer: number;
    aboutToAppear(): void {
        // 持续请求渲染帧：SURFACE 模式下场景变化后需主动触发重绘，截图才能反映当前状态
        this.renderTimer = setInterval((): void => {
            if (this.host.scene !== undefined) {
                this.host.scene.renderFrame({ alwaysRender: true });
            }
        }, 500);
    }
    aboutToDisappear(): void {
        if (this.renderTimer >= 0) {
            clearInterval(this.renderTimer);
            this.renderTimer = -1;
        }
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Stack.create({ alignContent: Alignment.TopStart });
            Stack.width('100%');
            Stack.height('100%');
            Stack.backgroundColor('#1F1F23');
            Stack.onAreaChange((oldValue: Area, newValue: Area) => {
                this.viewW = Math.max(1, Number(newValue.width));
                this.viewH = Math.max(1, Number(newValue.height));
            });
            globalThis.Gesture.create(GesturePriority.Low);
            GestureGroup.create(GestureMode.Exclusive);
            PanGesture.create({ fingers: 1, distance: 1 });
            PanGesture.onActionStart((event: GestureEvent) => {
                const finger: FingerInfo = event.fingerList[0];
                if (this.dragMode && finger !== undefined) {
                    this.dragStartX = finger.localX;
                    this.dragStartY = finger.localY;
                    this.dragRect = { x: finger.localX, y: finger.localY, width: 0, height: 0 };
                }
                else {
                    this.lastX = event.offsetX;
                    this.lastY = event.offsetY;
                }
            });
            PanGesture.onActionUpdate((event: GestureEvent) => {
                const finger: FingerInfo = event.fingerList[0];
                if (this.dragMode && finger !== undefined) {
                    this.dragRect = {
                        x: Math.min(this.dragStartX, finger.localX),
                        y: Math.min(this.dragStartY, finger.localY),
                        width: Math.abs(finger.localX - this.dragStartX),
                        height: Math.abs(finger.localY - this.dragStartY)
                    };
                }
                else {
                    const dx: number = event.offsetX - this.lastX;
                    const dy: number = event.offsetY - this.lastY;
                    this.lastX = event.offsetX;
                    this.lastY = event.offsetY;
                    this.host.rig.rotate(dx * 0.8 * DEG, dy * 0.8 * DEG);
                    this.host.applyCamera();
                }
            });
            PanGesture.onActionEnd((event: GestureEvent) => {
                if (this.dragMode && this.dragRect !== null && this.onDragRect !== null) {
                    const rect: Rect = this.dragRect;
                    this.onDragRect(rect.x / this.viewW, rect.y / this.viewH, rect.width / this.viewW, rect.height / this.viewH);
                    this.dragRect = null;
                }
            });
            PanGesture.pop();
            PinchGesture.create({ fingers: 2, distance: 1 });
            PinchGesture.onActionStart((event: GestureEvent) => {
                this.lastScale = event.scale;
            });
            PinchGesture.onActionUpdate((event: GestureEvent) => {
                if (event.scale > 0) {
                    this.host.rig.zoom(this.lastScale / event.scale);
                    this.lastScale = event.scale;
                    this.host.applyCamera();
                }
            });
            PinchGesture.pop();
            GestureGroup.pop();
            globalThis.Gesture.pop();
        }, Stack);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.sceneReady && this.host.scene !== undefined) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        Component3D.create({ scene: this.host.scene, modelType: ModelType.SURFACE });
                        Component3D.renderWidth('100%');
                        Component3D.renderHeight('100%');
                    }, Component3D);
                });
            }
            else {
                this.ifElseBranchUpdateFunction(1, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
                        Column.create();
                        Column.width('100%');
                        Column.height('100%');
                        Column.justifyContent(FlexAlign.Center);
                    }, Column);
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.dragRect !== null) {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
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
    public __resetStateVarsOnReuse__Internal(params: Object): void {
    }
}
