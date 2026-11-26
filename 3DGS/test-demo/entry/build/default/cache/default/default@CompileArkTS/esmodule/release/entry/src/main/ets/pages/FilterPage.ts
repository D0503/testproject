if (!("finalizeConstruction" in ViewPU.prototype)) {
    Reflect.set(ViewPU.prototype, "finalizeConstruction", () => { });
}
interface FilterPage_Params {
    logs?: string[];
    currentEffect?: string;
    paramSummary?: string;
    sceneReady?: boolean;
    host?: GsSceneHost;
    effects?: Map<string, Effect>;
    paramLines?: Map<string, string>;
}
import type { Effect } from "@ohos:graphics.scene";
import spatialRender from "@hms:graphics.spatialRender";
import { GsView, GsSceneHost } from "@normalized:N&&&entry/src/main/ets/viewer/GsViewer&";
const EFFECT_LABELS: Record<string, string> = {
    'retro': 'retro（复古滤镜）',
    'comic': 'comic（漫画风格）',
    'obraDinn': 'obraDinn（黑白bit效果）',
    'colorEditing': 'colorEditing（颜色编辑）'
};
class FilterPage extends ViewPU {
    constructor(l12, m12, n12, o12 = -1, p12 = undefined, q12) {
        super(l12, n12, o12, q12);
        if (typeof p12 === "function") {
            this.paramsGenerator_ = p12;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__currentEffect = new ObservedPropertySimplePU('none（无滤镜基线）', this, "currentEffect");
        this.__paramSummary = new ObservedPropertySimplePU('', this, "paramSummary");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.host = new GsSceneHost();
        this.effects = new Map<string, Effect>();
        this.paramLines = new Map<string, string>();
        this.setInitiallyProvidedValue(m12);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(k12: FilterPage_Params) {
        if (k12.logs !== undefined) {
            this.logs = k12.logs;
        }
        if (k12.currentEffect !== undefined) {
            this.currentEffect = k12.currentEffect;
        }
        if (k12.paramSummary !== undefined) {
            this.paramSummary = k12.paramSummary;
        }
        if (k12.sceneReady !== undefined) {
            this.sceneReady = k12.sceneReady;
        }
        if (k12.host !== undefined) {
            this.host = k12.host;
        }
        if (k12.effects !== undefined) {
            this.effects = k12.effects;
        }
        if (k12.paramLines !== undefined) {
            this.paramLines = k12.paramLines;
        }
    }
    updateStateVars(j12: FilterPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(i12) {
        this.__logs.purgeDependencyOnElmtId(i12);
        this.__currentEffect.purgeDependencyOnElmtId(i12);
        this.__paramSummary.purgeDependencyOnElmtId(i12);
        this.__sceneReady.purgeDependencyOnElmtId(i12);
    }
    aboutToBeDeleted() {
        this.__logs.aboutToBeDeleted();
        this.__currentEffect.aboutToBeDeleted();
        this.__paramSummary.aboutToBeDeleted();
        this.__sceneReady.aboutToBeDeleted();
        SubscriberManager.Get().delete(this.id__());
        this.aboutToBeDeletedInternal();
    }
    private __logs: ObservedPropertyObjectPU<string[]>;
    get logs() {
        return this.__logs.get();
    }
    set logs(h12: string[]) {
        this.__logs.set(h12);
    }
    private __currentEffect: ObservedPropertySimplePU<string>;
    get currentEffect() {
        return this.__currentEffect.get();
    }
    set currentEffect(g12: string) {
        this.__currentEffect.set(g12);
    }
    private __paramSummary: ObservedPropertySimplePU<string>;
    get paramSummary() {
        return this.__paramSummary.get();
    }
    set paramSummary(f12: string) {
        this.__paramSummary.set(f12);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(e12: boolean) {
        this.__sceneReady.set(e12);
    }
    private host: GsSceneHost;
    private effects: Map<string, Effect>;
    private paramLines: Map<string, string>;
    aboutToAppear(): void {
        this.prepare();
    }
    log(c12: string): void {
        const d12 = new Date();
        this.logs.unshift(`[${d12.getHours()}:${d12.getMinutes()}:${d12.getSeconds()}] ${c12}`);
        if (this.logs.length > 160) {
            this.logs.pop();
        }
    }
    value(a12: Effect, b12: string): string {
        return JSON.stringify(a12.getPropertyValue(b12));
    }
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((z11: string): void => this.log(z11)))) {
            return false;
        }
        try {
            await this.host.createScene((y11: string): void => this.log(y11));
            const x11: spatialRender.GSNode = await this.host.loadGs('OhosRawFile://model.ply', 0, this.host.scene === undefined || this.host.scene.root === null ? undefined : this.host.scene.root);
            x11.visible = true;
            this.sceneReady = true;
            this.log('基线 3DGS 模型加载完成（OhosRawFile://model.ply）');
            return true;
        }
        catch (w11) {
            this.log(`基线场景/模型加载失败: ${JSON.stringify(w11)}`);
            return false;
        }
    }
    async createEffect(c11: string): Promise<Effect | null> {
        const d11 = this.host.scene;
        if (d11 === undefined) {
            return null;
        }
        const e11 = d11.getResourceFactory();
        let f11: string = '';
        let g11: Effect;
        if (c11 === 'retro') {
            const s11 = await e11.createEffect({ effectId: spatialRender.GSPlugin.RETRO_EFFECT_ID }) as spatialRender.RetroEffect;
            g11 = s11;
            f11 = `colorNum=${this.value(s11, spatialRender.RetroEffectParams.COLOR_NUM)}(官网默认8,>0) ` +
                `pixelSize=${this.value(s11, spatialRender.RetroEffectParams.PIXEL_SIZE)}(默认4,>=1) ` +
                `blendEnabled=${this.value(s11, spatialRender.RetroEffectParams.BLEND_ENABLED)}(默认true) ` +
                `curve=${this.value(s11, spatialRender.RetroEffectParams.CURVE)}(默认0.25,[0,1])`;
            const t11: boolean = s11.setPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM, 4);
            const u11: string = this.value(s11, spatialRender.RetroEffectParams.COLOR_NUM);
            const v11: boolean = s11.setPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM, 8);
            f11 += `; set(COLOR_NUM,4)=${t11} 读回=${u11} 恢复8=${v11}`;
        }
        else if (c11 === 'comic') {
            const o11 = await e11.createEffect({ effectId: spatialRender.GSPlugin.COMIC_EFFECT_ID }) as spatialRender.ComicEffect;
            g11 = o11;
            f11 = `lineThreshold=${this.value(o11, spatialRender.ComicEffectParams.LINE_THRESHOLD)}(官网默认0.2,[0,1]) ` +
                `lineColor=${this.value(o11, spatialRender.ComicEffectParams.LINE_COLOR)}`;
            const p11: boolean = o11.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.5);
            const q11: string = this.value(o11, spatialRender.ComicEffectParams.LINE_THRESHOLD);
            const r11: boolean = o11.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.2);
            f11 += `; set(LINE_THRESHOLD,0.5)=${p11} 读回=${q11} 恢复0.2=${r11}`;
        }
        else if (c11 === 'obraDinn') {
            const k11 = await e11.createEffect({ effectId: spatialRender.GSPlugin.OBRA_DINN_EFFECT_ID }) as spatialRender.ObraDinnEffect;
            g11 = k11;
            f11 = `noiseStrength=${this.value(k11, spatialRender.ObraDinnEffectParams.NOISE_STRENGTH)}(官网默认0.3,[0,1]) ` +
                `threshold=${this.value(k11, spatialRender.ObraDinnEffectParams.THRESHOLD)}(默认0.4,[0,1]) ` +
                `foregroundColor=${this.value(k11, spatialRender.ObraDinnEffectParams.FOREGROUND_COLOR)} ` +
                `backgroundColor=${this.value(k11, spatialRender.ObraDinnEffectParams.BACKGROUND_COLOR)}`;
            const l11: boolean = k11.setPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH, 0.5);
            const m11: string = this.value(k11, spatialRender.ObraDinnEffectParams.NOISE_STRENGTH);
            const n11: boolean = k11.setPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH, 0.3);
            f11 += `; set(NOISE_STRENGTH,0.5)=${l11} 读回=${m11} 恢复0.3=${n11}`;
        }
        else if (c11 === 'colorEditing') {
            const h11 = await e11.createEffect({ effectId: spatialRender.GSPlugin.COLOR_EDITING_EFFECT_ID }) as spatialRender.ColorEditingEffect;
            g11 = h11;
            f11 = `exposure=${this.value(h11, spatialRender.ColorEditingEffectParams.EXPOSURE)}(官网默认0.0,[-5,5]) ` +
                `contrast=${this.value(h11, spatialRender.ColorEditingEffectParams.CONTRAST)}(默认1.0,[0,2]) ` +
                `temperature=${this.value(h11, spatialRender.ColorEditingEffectParams.TEMPERATURE)}(默认0.0,[-2,2]) ` +
                `tint=${this.value(h11, spatialRender.ColorEditingEffectParams.TINT)}(默认0.0,[-1,1]) ` +
                `saturation=${this.value(h11, spatialRender.ColorEditingEffectParams.SATURATION)}(默认1.0,[0,2]) ` +
                `vibrance=${this.value(h11, spatialRender.ColorEditingEffectParams.VIBRANCE)}(默认0.0,[-1,1])`;
            const i11: boolean = h11.setPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE, 0.5);
            const j11: string = this.value(h11, spatialRender.ColorEditingEffectParams.EXPOSURE);
            h11.setPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE, 1.5);
            h11.setPropertyValue(spatialRender.ColorEditingEffectParams.SATURATION, 0.2);
            f11 += `; set(EXPOSURE,0.5)=${i11} 读回=${j11}; 展示用: exposure=1.5 saturation=0.2`;
        }
        else {
            return null;
        }
        this.paramLines.set(c11, f11);
        this.log(`createEffect(${c11}) 成功: effectId=${g11.effectId}, enabled=${g11.enabled}`);
        this.log(f11);
        return g11;
    }
    async applyEffect(x10: string): Promise<void> {
        if (!(await this.prepare()) || this.host.camera === undefined) {
            return;
        }
        const y10 = this.host.camera;
        try {
            if (x10 === 'none') {
                y10.effects.clear();
                this.currentEffect = 'none（无滤镜基线）';
                this.paramSummary = `相机效果链数量=${y10.effects.count()}`;
                this.log('已清空相机效果链（无滤镜基线）');
                return;
            }
            let a11: Effect | undefined = this.effects.get(x10);
            if (a11 === undefined) {
                const b11: Effect | null = await this.createEffect(x10);
                if (b11 === null) {
                    return;
                }
                a11 = b11;
                this.effects.set(x10, a11);
            }
            y10.effects.clear();
            y10.effects.append(a11);
            a11.enabled = true;
            this.currentEffect = EFFECT_LABELS[x10] ?? x10;
            this.paramSummary = this.paramLines.get(x10) ?? '';
            this.log(`camera.effects.append(${x10}) 完成，效果链数量=${y10.effects.count()}`);
            if (this.host.scene !== undefined) {
                this.host.scene.renderFrame({ alwaysRender: true });
            }
        }
        catch (z10) {
            this.log(`滤镜 ${x10} 失败: ${JSON.stringify(z10)}`);
        }
    }
    initialRender() {
        this.observeComponentCreation2((v10, w10) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((t10, u10) => {
            Text.create('SR-S006 3DGS 渲染滤镜效果');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((r10, s10) => {
            Text.create(`当前变体: ${this.currentEffect}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((n10, o10) => {
            If.create();
            if (this.paramSummary !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((p10, q10) => {
                        Text.create(this.paramSummary);
                        Text.fontSize(10);
                        Text.fontColor('#333333');
                        Text.margin({ bottom: 4 });
                        Text.maxLines(4);
                        Text.textOverflow({ overflow: TextOverflow.Ellipsis });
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
        this.observeComponentCreation2((l10, m10) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('46%');
        }, __Common__);
        {
            this.observeComponentCreation2((h10, i10) => {
                if (i10) {
                    let j10 = new GsView(this, { sceneReady: this.sceneReady, host: this.host }, undefined, h10, () => { }, { page: "entry/src/main/ets/pages/FilterPage.ets", line: 180, col: 7 });
                    ViewPU.create(j10);
                    let k10 = () => {
                        return {
                            sceneReady: this.sceneReady,
                            host: this.host
                        };
                    };
                    j10.paramsGenerator_ = k10;
                }
                else {
                    this.updateStateVarsOfChildByElmtId(h10, {
                        sceneReady: this.sceneReady
                    });
                }
            }, { name: "GsView" });
        }
        __Common__.pop();
        this.observeComponentCreation2((f10, g10) => {
            Flex.create({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start });
            Flex.width('100%');
            Flex.padding({ left: 10, right: 10 });
        }, Flex);
        this.observeComponentCreation2((d10, e10) => {
            Button.createWithLabel('无滤镜基线');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.applyEffect('none');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((b10, c10) => {
            Button.createWithLabel('复古滤镜');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.applyEffect('retro');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((z9, a10) => {
            Button.createWithLabel('漫画风格');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.applyEffect('comic');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((x9, y9) => {
            Button.createWithLabel('黑白bit');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.applyEffect('obraDinn');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((v9, w9) => {
            Button.createWithLabel('颜色编辑');
            Button.fontSize(12);
            Button.height(34);
            Button.backgroundColor('#0A5EB0');
            Button.margin(3);
            Button.onClick(() => {
                this.applyEffect('colorEditing');
            });
        }, Button);
        Button.pop();
        this.observeComponentCreation2((t9, u9) => {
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
        this.observeComponentCreation2((r9, s9) => {
            Scroll.create();
            Scroll.layoutWeight(1);
            Scroll.scrollBar(BarState.On);
        }, Scroll);
        this.observeComponentCreation2((p9, q9) => {
            Column.create();
            Column.width('100%');
        }, Column);
        this.observeComponentCreation2((f9, g9) => {
            ForEach.create();
            const h9 = (k9, l9: number) => {
                const m9 = k9;
                this.observeComponentCreation2((n9, o9) => {
                    Text.create(m9);
                    Text.fontSize(11);
                    Text.fontColor('#333333');
                    Text.alignSelf(ItemAlign.Start);
                    Text.padding({ left: 6, right: 6 });
                }, Text);
                Text.pop();
            };
            this.forEachUpdateFunction(f9, this.logs, h9, (i9: string, j9: number) => `${j9}_${i9}`, true, true);
        }, ForEach);
        ForEach.pop();
        Column.pop();
        Scroll.pop();
        Column.pop();
    }
    rerender() {
        this.updateDirtyElements();
    }
    public __resetStateVarsOnReuse__Internal(e9: Object): void {
    }
    static getEntryName(): string {
        return "FilterPage";
    }
}
registerNamedRoute(() => new FilterPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/FilterPage", pageFullPath: "entry/src/main/ets/pages/FilterPage", integratedHsp: "false", moduleType: "followWithHap" });
