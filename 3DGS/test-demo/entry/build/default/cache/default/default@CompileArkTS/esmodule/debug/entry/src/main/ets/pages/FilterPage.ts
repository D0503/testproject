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
import hilog from "@ohos:hilog";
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
    constructor(parent, params, __localStorage, elmtId = -1, paramsLambda = undefined, extraInfo) {
        super(parent, __localStorage, elmtId, extraInfo);
        if (typeof paramsLambda === "function") {
            this.paramsGenerator_ = paramsLambda;
        }
        this.__logs = new ObservedPropertyObjectPU([], this, "logs");
        this.__currentEffect = new ObservedPropertySimplePU('none（无滤镜基线）', this, "currentEffect");
        this.__paramSummary = new ObservedPropertySimplePU('', this, "paramSummary");
        this.__sceneReady = new ObservedPropertySimplePU(false, this, "sceneReady");
        this.host = new GsSceneHost();
        this.effects = new Map<string, Effect>();
        this.paramLines = new Map<string, string>();
        this.setInitiallyProvidedValue(params);
        this.finalizeConstruction();
    }
    setInitiallyProvidedValue(params: FilterPage_Params) {
        if (params.logs !== undefined) {
            this.logs = params.logs;
        }
        if (params.currentEffect !== undefined) {
            this.currentEffect = params.currentEffect;
        }
        if (params.paramSummary !== undefined) {
            this.paramSummary = params.paramSummary;
        }
        if (params.sceneReady !== undefined) {
            this.sceneReady = params.sceneReady;
        }
        if (params.host !== undefined) {
            this.host = params.host;
        }
        if (params.effects !== undefined) {
            this.effects = params.effects;
        }
        if (params.paramLines !== undefined) {
            this.paramLines = params.paramLines;
        }
    }
    updateStateVars(params: FilterPage_Params) {
    }
    purgeVariableDependenciesOnElmtId(rmElmtId) {
        this.__logs.purgeDependencyOnElmtId(rmElmtId);
        this.__currentEffect.purgeDependencyOnElmtId(rmElmtId);
        this.__paramSummary.purgeDependencyOnElmtId(rmElmtId);
        this.__sceneReady.purgeDependencyOnElmtId(rmElmtId);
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
    set logs(newValue: string[]) {
        this.__logs.set(newValue);
    }
    private __currentEffect: ObservedPropertySimplePU<string>;
    get currentEffect() {
        return this.__currentEffect.get();
    }
    set currentEffect(newValue: string) {
        this.__currentEffect.set(newValue);
    }
    private __paramSummary: ObservedPropertySimplePU<string>;
    get paramSummary() {
        return this.__paramSummary.get();
    }
    set paramSummary(newValue: string) {
        this.__paramSummary.set(newValue);
    }
    private __sceneReady: ObservedPropertySimplePU<boolean>;
    get sceneReady() {
        return this.__sceneReady.get();
    }
    set sceneReady(newValue: boolean) {
        this.__sceneReady.set(newValue);
    }
    private host: GsSceneHost;
    private effects: Map<string, Effect>;
    private paramLines: Map<string, string>;
    aboutToAppear(): void {
        this.prepare();
    }
    log(msg: string): void {
        const time = new Date();
        this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
        hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
        if (this.logs.length > 160) {
            this.logs.pop();
        }
    }
    value(effect: Effect, name: string): string {
        return JSON.stringify(effect.getPropertyValue(name));
    }
    // 搭建前提：loadPlugin → Scene.load → 创建 FORWARD 相机 → loadGSNode 渲染 3DGS 模型，作为滤镜作用基线
    async prepare(): Promise<boolean> {
        if (this.sceneReady) {
            return true;
        }
        if (!(await this.host.loadPlugin((msg: string): void => this.log(msg)))) {
            return false;
        }
        try {
            await this.host.createScene((msg: string): void => this.log(msg));
            const node: spatialRender.GSNode = await this.host.loadGs('OhosRawFile://model.ply', 0, this.host.scene === undefined || this.host.scene.root === null ? undefined : this.host.scene.root);
            node.visible = true;
            this.sceneReady = true;
            this.log('基线 3DGS 模型加载完成（OhosRawFile://model.ply）');
            return true;
        }
        catch (reason) {
            this.log(`基线场景/模型加载失败: ${JSON.stringify(reason)}`);
            return false;
        }
    }
    // SR-S006：按效果ID经资源工厂 createEffect 创建效果，读取官网列出的全部参数默认值
    async createEffect(key: string): Promise<Effect | null> {
        const scene = this.host.scene;
        if (scene === undefined) {
            return null;
        }
        const rf = scene.getResourceFactory();
        let line: string = '';
        let effect: Effect;
        if (key === 'retro') {
            const retro = await rf.createEffect({ effectId: spatialRender.GSPlugin.RETRO_EFFECT_ID }) as spatialRender.RetroEffect;
            effect = retro;
            line = `colorNum=${this.value(retro, spatialRender.RetroEffectParams.COLOR_NUM)}(官网默认8,>0) ` +
                `pixelSize=${this.value(retro, spatialRender.RetroEffectParams.PIXEL_SIZE)}(默认4,>=1) ` +
                `blendEnabled=${this.value(retro, spatialRender.RetroEffectParams.BLEND_ENABLED)}(默认true) ` +
                `curve=${this.value(retro, spatialRender.RetroEffectParams.CURVE)}(默认0.25,[0,1])`;
            const setOk: boolean = retro.setPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM, 4);
            const readBack: string = this.value(retro, spatialRender.RetroEffectParams.COLOR_NUM);
            const restore: boolean = retro.setPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM, 8);
            line += `; set(COLOR_NUM,4)=${setOk} 读回=${readBack} 恢复8=${restore}`;
        }
        else if (key === 'comic') {
            const comic = await rf.createEffect({ effectId: spatialRender.GSPlugin.COMIC_EFFECT_ID }) as spatialRender.ComicEffect;
            effect = comic;
            line = `lineThreshold=${this.value(comic, spatialRender.ComicEffectParams.LINE_THRESHOLD)}(官网默认0.2,[0,1]) ` +
                `lineColor=${this.value(comic, spatialRender.ComicEffectParams.LINE_COLOR)}`;
            const setOk: boolean = comic.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.5);
            const readBack: string = this.value(comic, spatialRender.ComicEffectParams.LINE_THRESHOLD);
            const restore: boolean = comic.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.2);
            line += `; set(LINE_THRESHOLD,0.5)=${setOk} 读回=${readBack} 恢复0.2=${restore}`;
        }
        else if (key === 'obraDinn') {
            const obra = await rf.createEffect({ effectId: spatialRender.GSPlugin.OBRA_DINN_EFFECT_ID }) as spatialRender.ObraDinnEffect;
            effect = obra;
            line = `noiseStrength=${this.value(obra, spatialRender.ObraDinnEffectParams.NOISE_STRENGTH)}(官网默认0.3,[0,1]) ` +
                `threshold=${this.value(obra, spatialRender.ObraDinnEffectParams.THRESHOLD)}(默认0.4,[0,1]) ` +
                `foregroundColor=${this.value(obra, spatialRender.ObraDinnEffectParams.FOREGROUND_COLOR)} ` +
                `backgroundColor=${this.value(obra, spatialRender.ObraDinnEffectParams.BACKGROUND_COLOR)}`;
            const setOk: boolean = obra.setPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH, 0.5);
            const readBack: string = this.value(obra, spatialRender.ObraDinnEffectParams.NOISE_STRENGTH);
            const restore: boolean = obra.setPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH, 0.3);
            line += `; set(NOISE_STRENGTH,0.5)=${setOk} 读回=${readBack} 恢复0.3=${restore}`;
        }
        else if (key === 'colorEditing') {
            const colorEdit = await rf.createEffect({ effectId: spatialRender.GSPlugin.COLOR_EDITING_EFFECT_ID }) as spatialRender.ColorEditingEffect;
            effect = colorEdit;
            line = `exposure=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.EXPOSURE)}(官网默认0.0,[-5,5]) ` +
                `contrast=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.CONTRAST)}(默认1.0,[0,2]) ` +
                `temperature=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.TEMPERATURE)}(默认0.0,[-2,2]) ` +
                `tint=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.TINT)}(默认0.0,[-1,1]) ` +
                `saturation=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.SATURATION)}(默认1.0,[0,2]) ` +
                `vibrance=${this.value(colorEdit, spatialRender.ColorEditingEffectParams.VIBRANCE)}(默认0.0,[-1,1])`;
            // 官网示例：读取曝光度后设置为 0.5；为使画面差异可见，另在推荐范围内设置曝光/饱和度
            const setOk: boolean = colorEdit.setPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE, 0.5);
            const readBack: string = this.value(colorEdit, spatialRender.ColorEditingEffectParams.EXPOSURE);
            colorEdit.setPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE, 1.5);
            colorEdit.setPropertyValue(spatialRender.ColorEditingEffectParams.SATURATION, 0.2);
            line += `; set(EXPOSURE,0.5)=${setOk} 读回=${readBack}; 展示用: exposure=1.5 saturation=0.2`;
        }
        else {
            return null;
        }
        this.paramLines.set(key, line);
        this.log(`createEffect(${key}) 成功: effectId=${effect.effectId}, enabled=${effect.enabled}`);
        this.log(line);
        return effect;
    }
    // SR-S006：效果追加到 FORWARD 管线相机的效果链；基线为清空效果链
    async applyEffect(key: string): Promise<void> {
        if (!(await this.prepare()) || this.host.camera === undefined) {
            return;
        }
        const camera = this.host.camera;
        try {
            if (key === 'none') {
                camera.effects.clear();
                this.currentEffect = 'none（无滤镜基线）';
                this.paramSummary = `相机效果链数量=${camera.effects.count()}`;
                this.log('已清空相机效果链（无滤镜基线）');
                return;
            }
            let effect: Effect | undefined = this.effects.get(key);
            if (effect === undefined) {
                const created: Effect | null = await this.createEffect(key);
                if (created === null) {
                    return;
                }
                effect = created;
                this.effects.set(key, effect);
            }
            camera.effects.clear();
            camera.effects.append(effect);
            effect.enabled = true;
            this.currentEffect = EFFECT_LABELS[key] ?? key;
            this.paramSummary = this.paramLines.get(key) ?? '';
            this.log(`camera.effects.append(${key}) 完成，效果链数量=${camera.effects.count()}`);
            if (this.host.scene !== undefined) {
                this.host.scene.renderFrame({ alwaysRender: true });
            }
        }
        catch (reason) {
            this.log(`滤镜 ${key} 失败: ${JSON.stringify(reason)}`);
        }
    }
    initialRender() {
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Column.create();
            Column.width('100%');
            Column.height('100%');
        }, Column);
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create('SR-S006 3DGS 渲染滤镜效果');
            Text.fontSize(16);
            Text.fontWeight(FontWeight.Bold);
            Text.margin({ top: 10, bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            Text.create(`当前变体: ${this.currentEffect}`);
            Text.fontSize(13);
            Text.fontColor('#0A5EB0');
            Text.margin({ bottom: 2 });
        }, Text);
        Text.pop();
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            If.create();
            if (this.paramSummary !== '') {
                this.ifElseBranchUpdateFunction(0, () => {
                    this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
            __Common__.create();
            __Common__.width('100%');
            __Common__.height('46%');
        }, __Common__);
        {
            this.observeComponentCreation2((elmtId, isInitialRender) => {
                if (isInitialRender) {
                    let componentCall = new GsView(this, { sceneReady: this.sceneReady, host: this.host }, undefined, elmtId, () => { }, { page: "entry/src/main/ets/pages/FilterPage.ets", line: 182, col: 7 });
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        this.observeComponentCreation2((elmtId, isInitialRender) => {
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
        return "FilterPage";
    }
}
registerNamedRoute(() => new FilterPage(undefined, {}), "", { bundleName: "com.example.sr3dgsdemo", moduleName: "entry", pagePath: "pages/FilterPage", pageFullPath: "entry/src/main/ets/pages/FilterPage", integratedHsp: "false", moduleType: "followWithHap" });
