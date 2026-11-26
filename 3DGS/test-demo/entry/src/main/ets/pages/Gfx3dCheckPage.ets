import { hilog } from '@kit.PerformanceAnalysisKit';
import { Scene, Node } from '@kit.ArkGraphics3D';

// ArkGraphics 3D 渲染环境自检：不加载 Spatial Recon 插件，仅用标准 glTF 立方体验证 Component3D 显示链路
@Entry
@Component
struct Gfx3dCheckPage {
  @State logs: string[] = [];
  @State modeLabel: string = '未创建';
  @State shown: Scene | undefined = undefined;
  @State surfaceMode: boolean = false;

  log(msg: string): void {
    const time = new Date();
    this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
    hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
    if (this.logs.length > 60) {
      this.logs.pop();
    }
  }

  describe(scene: Scene): string {
    const root: Node | null = scene.root;
    const names: string[] = [];
    for (let i = 0; root !== null && i < root.children.count(); i++) {
      const child = root.children.get(i);
      names.push(`${child === null ? 'null' : child.name}(type=${child === null ? -1 : child.nodeType},path=${child === null ? '-' : child.path})`);
    }
    return `root.path=${root === null ? 'null' : root.path}, 子节点: ${names.join(' | ')}`;
  }

  // 自动场景模式：直接加载 glTF，由框架自动创建相机、光源
  async loadAuto(label: string, useRawfile: boolean): Promise<void> {
    try {
      const scene: Scene = useRawfile ? await Scene.load($rawfile('cube.glb')) : await Scene.load('OhosRawFile://cube.glb');
      this.shown = scene;
      this.modeLabel = label;
      this.log(`自动场景 ${label} 加载成功: ${this.describe(scene)}`);
    } catch (reason) {
      this.log(`自动场景 ${label} 加载失败: ${JSON.stringify(reason)}`);
    }
  }

  // 自定义场景模式：空场景后导入 glTF 场景（不手动创建相机）
  async loadCustom(): Promise<void> {
    try {
      const scene: Scene = await Scene.load();
      const src: Scene = await Scene.load($rawfile('cube.glb'));
      const root: Node | null = scene.root;
      if (root !== null) {
        scene.importScene('cubeImport', src, root);
      }
      this.shown = scene;
      this.modeLabel = '自定义场景+导入cube';
      this.log(`自定义场景创建成功: ${this.describe(scene)}`);
    } catch (reason) {
      this.log(`自定义场景创建失败: ${JSON.stringify(reason)}`);
    }
  }

  build() {
    Column() {
      Text(`ArkGraphics 3D 渲染自检（不加载 Spatial Recon 插件）· ${this.modeLabel}`)
        .fontSize(15)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 10, bottom: 6 })
      Row({ space: 6 }) {
        Button(this.surfaceMode ? '模式:SURFACE' : '模式:TEXTURE')
          .fontSize(12).height(34).backgroundColor('#8A8A8A')
          .onClick(() => {
            this.surfaceMode = !this.surfaceMode;
            this.log(`Component3D modelType 切换为 ${this.surfaceMode ? 'SURFACE' : 'TEXTURE'}（需重新选择场景生效）`);
          })
        Button('自动场景(rawfile)')
          .fontSize(12).height(34).backgroundColor('#0A5EB0')
          .onClick(() => {
            this.loadAuto('rawfile', true);
          })
        Button('自动场景(uri字符串)')
          .fontSize(12).height(34).backgroundColor('#0A5EB0')
          .onClick(() => {
            this.loadAuto('uri字符串', false);
          })
        Button('自定义场景+导入cube')
          .fontSize(12).height(34).backgroundColor('#0A5EB0')
          .onClick(() => {
            this.loadCustom();
          })
      }
      .width('100%')
      .padding({ left: 10, right: 10 })
      Column() {
        if (this.shown !== undefined) {
          Component3D({ scene: this.shown, modelType: this.surfaceMode ? ModelType.SURFACE : ModelType.TEXTURE })
            .width('100%')
            .height(480)
            .renderWidth('100%')
            .renderHeight('100%')
        }
      }
      .width('100%')
      .height(500)
      .backgroundColor('#EEEEEE')
      .justifyContent(FlexAlign.Center)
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
