import { Scene, RenderContext, Camera, Effect, RenderingPipelineType } from '@kit.ArkGraphics3D';
import { spatialRender } from '@kit.SpatialReconKit';

let renderContext: RenderContext | null = Scene.getDefaultRenderContext();

@Entry
@Component
struct FilterPage {
  @State logs: string[] = [];
  @State currentEffect: string = 'none（无滤镜基线）';
  @State paramSummary: string = '';
  private scene: Scene | null = null;
  private modelLoaded: boolean = false;
  private cameraCount: number = 0;

  log(msg: string): void {
    const time = new Date();
    this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
    if (this.logs.length > 120) {
      this.logs.pop();
    }
  }

  // 搭建前提：先完成插件加载、场景加载并渲染一个 3DGS 模型，作为滤镜作用基线
  async ensureModel(): Promise<boolean> {
    if (this.modelLoaded) {
      return true;
    }
    if (renderContext == null) {
      this.log('getDefaultRenderContext 为空');
      return false;
    }
    renderContext.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
    this.log('loadPlugin(GSPlugin.PLUGIN_ID) 已调用');
    try {
      let scene: Scene = await Scene.load();
      this.scene = scene;
      let gsNode: spatialRender.GSNode =
        await spatialRender.GSPlugin.loadGSNode(scene, { uri: 'OhosRawFile://model.ply', offset: 0 }, scene.root);
      gsNode.visible = true;
      this.modelLoaded = true;
      this.log('基线 3DGS 模型加载完成（OhosRawFile://model.ply）');
      return true;
    } catch (reason) {
      this.log(`基线模型加载失败: ${JSON.stringify(reason)}（继续验证滤镜 API 行为）`);
      return false;
    }
  }

  // SR-S006：按效果ID创建滤镜对象，创建 FORWARD 管线相机并追加到相机效果链
  async applyEffect(effectKey: string): Promise<void> {
    await this.ensureModel();
    if (this.scene == null) {
      return;
    }
    let rf = this.scene.getResourceFactory();
    try {
      let effect: Effect | null = null;
      let paramLine = '';
      if (effectKey === 'retro') {
        let retro: spatialRender.RetroEffect =
          await rf.createEffect({ effectId: spatialRender.GSPlugin.RETRO_EFFECT_ID }) as spatialRender.RetroEffect;
        effect = retro;
        let colNum = retro.getPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM);
        retro.setPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM, 4);
        let after = retro.getPropertyValue(spatialRender.RetroEffectParams.COLOR_NUM);
        paramLine = `colorNum 默认=${JSON.stringify(colNum)} 设为4后=${JSON.stringify(after)}（官网默认8，范围>0）`;
      } else if (effectKey === 'comic') {
        let comic: spatialRender.ComicEffect =
          await rf.createEffect({ effectId: spatialRender.GSPlugin.COMIC_EFFECT_ID }) as spatialRender.ComicEffect;
        effect = comic;
        let threshold = comic.getPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD);
        comic.setPropertyValue(spatialRender.ComicEffectParams.LINE_THRESHOLD, 0.5);
        paramLine = `lineThreshold 默认=${JSON.stringify(threshold)} 设为0.5（官网默认0.2，范围[0,1]）`;
      } else if (effectKey === 'obraDinn') {
        let obra: spatialRender.ObraDinnEffect =
          await rf.createEffect({ effectId: spatialRender.GSPlugin.OBRA_DINN_EFFECT_ID }) as spatialRender.ObraDinnEffect;
        effect = obra;
        let noise = obra.getPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH);
        obra.setPropertyValue(spatialRender.ObraDinnEffectParams.NOISE_STRENGTH, 0.5);
        paramLine = `noiseStrength 默认=${JSON.stringify(noise)} 设为0.5（官网默认0.3，范围[0,1]）`;
      } else if (effectKey === 'colorEditing') {
        let colorEdit: spatialRender.ColorEditingEffect =
          await rf.createEffect({ effectId: spatialRender.GSPlugin.COLOR_EDITING_EFFECT_ID }) as spatialRender.ColorEditingEffect;
        effect = colorEdit;
        let exposure = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE);
        let contrast = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.CONTRAST);
        let temperature = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.TEMPERATURE);
        let tint = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.TINT);
        let saturation = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.SATURATION);
        let vibrance = colorEdit.getPropertyValue(spatialRender.ColorEditingEffectParams.VIBRANCE);
        colorEdit.setPropertyValue(spatialRender.ColorEditingEffectParams.EXPOSURE, 0.5);
        paramLine = `exposure=${JSON.stringify(exposure)} contrast=${JSON.stringify(contrast)} ` +
          `temperature=${JSON.stringify(temperature)} tint=${JSON.stringify(tint)} ` +
          `saturation=${JSON.stringify(saturation)} vibrance=${JSON.stringify(vibrance)}（官网默认 0/1/0/0/1/0）`;
      }
      if (effect != null) {
        this.cameraCount += 1;
        let camera: Camera = await rf.createCamera(
          { name: `gsCam_${effectKey}_${this.cameraCount}`, path: `//gsCam_${effectKey}_${this.cameraCount}` },
          { renderingPipeline: RenderingPipelineType.FORWARD });
        camera.effects.append(effect);
        const labels: Record<string, string> = {
          'retro': 'retro（复古滤镜）', 'comic': 'comic（漫画风格）',
          'obraDinn': 'obraDinn（黑白bit效果）', 'colorEditing': 'colorEditing（颜色编辑）'
        };
        this.currentEffect = labels[effectKey];
        this.paramSummary = paramLine;
        this.log(`createEffect(${effectKey}) + FORWARD相机追加效果链成功`);
        this.log(paramLine);
      }
    } catch (reason) {
      this.log(`滤镜 ${effectKey} 失败: ${JSON.stringify(reason)}`);
    }
  }

  setBaseline(): void {
    this.currentEffect = 'none（无滤镜基线）';
    this.paramSummary = '';
    this.log('切换为无滤镜基线展示');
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
          .fontSize(11)
          .fontColor('#333333')
          .margin({ bottom: 4 })
          .maxLines(3)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start }) {
        Button('无滤镜基线')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.setBaseline();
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
      }
      .width('100%')
      .padding({ left: 10, right: 10 })
      Scroll() {
        Column() {
          ForEach(this.logs, (line: string) => {
            Text(line)
              .fontSize(11)
              .fontColor('#333333')
              .alignSelf(ItemAlign.Start)
              .padding({ left: 6, right: 6 })
          }, (line: string) => line)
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
