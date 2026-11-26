import { hilog } from '@kit.PerformanceAnalysisKit';
import { Effect } from '@kit.ArkGraphics3D';
import { spatialRender } from '@kit.SpatialReconKit';
import { GsView, GsSceneHost } from '../viewer/GsViewer';

const EFFECT_LABELS: Record<string, string> = {
  'retro': 'retro（复古滤镜）',
  'comic': 'comic（漫画风格）',
  'obraDinn': 'obraDinn（黑白bit效果）',
  'colorEditing': 'colorEditing（颜色编辑）'
};

@Entry
@Component
struct FilterPage {
  @State logs: string[] = [];
  @State currentEffect: string = 'none（无滤镜基线）';
  @State paramSummary: string = '';
  @State sceneReady: boolean = false;
  private host: GsSceneHost = new GsSceneHost();
  private effects: Map<string, Effect> = new Map<string, Effect>();
  private paramLines: Map<string, string> = new Map<string, string>();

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
      const node: spatialRender.GSNode = await this.host.loadGs('OhosRawFile://model.ply', 0,
        this.host.scene === undefined || this.host.scene.root === null ? undefined : this.host.scene.root);
      node.visible = true;
      this.sceneReady = true;
      this.log('基线 3DGS 模型加载完成（OhosRawFile://model.ply）');
      return true;
    } catch (reason) {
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
    } else if (key === 'comic') {
      const comic = await rf.createEffect({ effectId: spatialRender.GSPlugin.COMIC_EFFECT_ID }) as spatialRender.ComicEffect;
      effect = comic;
      line = `lineThreshold=${this.value(comic, spatialRender.ComicEffectParams.LINE_THRESHOLD)}(官网默认0.2,[0,1]) ` +
        `lineColor=${this.value(comic, spatialRender.ComicEffectParams.LINE_COLOR)}`;
      const setOk: boolean = comic.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.5);
      const readBack: string = this.value(comic, spatialRender.ComicEffectParams.LINE_THRESHOLD);
      const restore: boolean = comic.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.2);
      line += `; set(LINE_THRESHOLD,0.5)=${setOk} 读回=${readBack} 恢复0.2=${restore}`;
    } else if (key === 'obraDinn') {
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
    } else if (key === 'colorEditing') {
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
    } else {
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
    } catch (reason) {
      this.log(`滤镜 ${key} 失败: ${JSON.stringify(reason)}`);
    }
  }

  build() {
    Column() {
      Text('SR-S006 3DGS 渲染滤镜效果')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 10, bottom: 2 })
      Text(`当前变体: ${this.currentEffect}`)
        .fontSize(13)
        .fontColor('#0A5EB0')
        .margin({ bottom: 2 })
      if (this.paramSummary !== '') {
        Text(this.paramSummary)
          .fontSize(10)
          .fontColor('#333333')
          .margin({ bottom: 4 })
          .maxLines(4)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      GsView({ sceneReady: this.sceneReady, host: this.host })
        .width('100%')
        .height('46%')
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start }) {
        Button('无滤镜基线')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.applyEffect('none');
          })
        Button('复古滤镜')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.applyEffect('retro');
          })
        Button('漫画风格')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.applyEffect('comic');
          })
        Button('黑白bit')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.applyEffect('obraDinn');
          })
        Button('颜色编辑')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.applyEffect('colorEditing');
          })
        Button('视角复位')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.host.resetRig();
          })
      }
      .width('100%')
      .padding({ left: 10, right: 10 })
      Scroll() {
        Column() {
          ForEach(this.logs, (line: string, index: number) => {
            Text(line)
              .fontSize(11)
              .fontColor('#333333')
              .alignSelf(ItemAlign.Start)
              .padding({ left: 6, right: 6 })
          }, (line: string, index: number) => `${index}_${line}`)
        }
        .width('100%')
      }
      .layoutWeight(1)
      .scrollBar(BarState.On)
    }
    .width('100%')
    .height('100%')
  }
}
