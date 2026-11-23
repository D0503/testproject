import { Scene, RenderContext, Node } from '@kit.ArkGraphics3D';
import { spatialRender } from '@kit.SpatialReconKit';

// 官网示例顺序：先获取默认渲染上下文 → loadPlugin(GSPlugin.PLUGIN_ID) → Scene.load → loadGSNode
let renderContext: RenderContext | null = Scene.getDefaultRenderContext();

@Entry
@Component
struct RenderPage {
  @State logs: string[] = [];
  @State loadState: string = '未加载（基线）';
  @State nodeInfo: string = '';
  private gsNode: spatialRender.GSNode | null = null;
  private scene: Scene | null = null;

  log(msg: string): void {
    const time = new Date();
    this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
    if (this.logs.length > 100) {
      this.logs.pop();
    }
  }

  // SR-S005：按官网顺序加载 3DGS 模型（uri 使用 OhosRawFile:// 协议指向 rawfile 中的合成 PLY）
  async loadModel(): Promise<void> {
    this.log('获取默认渲染上下文: ' + (renderContext != null ? '成功' : '失败'));
    if (renderContext == null) {
      return;
    }
    // 插件加载与初始化顺序：必须先 loadPlugin(GSPlugin.PLUGIN_ID)
    renderContext.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
    this.log('loadPlugin(GSPlugin.PLUGIN_ID) 已调用');
    try {
      let scene: Scene = await Scene.load();
      this.scene = scene;
      this.log('Scene.load() 完成');
      let uri = 'OhosRawFile://model.ply'; // 3DGS模型的uri，本轮判据认可格式为 MP4/PLY/GLB
      let offset = 0; // 偏移量默认值0
      let gsNode: spatialRender.GSNode =
        await spatialRender.GSPlugin.loadGSNode(scene, { uri, offset }, scene.root);
      this.gsNode = gsNode;
      // GSNode 可设置节点属性（位置/缩放/可见性）
      gsNode.position = { x: 0, y: 0, z: 0 };
      gsNode.scale = { x: 1, y: 1, z: 1 };
      gsNode.visible = true;
      this.loadState = '已加载并渲染 3DGS 模型';
      this.nodeInfo = `GSNode(path=${gsNode.path ?? '-'}, visible=${gsNode.visible})`;
      this.log(`loadGSNode 成功: ${this.nodeInfo}`);
    } catch (reason) {
      this.loadState = '加载失败';
      this.log(`loadGSNode 失败: ${JSON.stringify(reason)}`);
    }
  }

  // SR-S005 变体：未加载基线（重置状态展示）
  resetUnloaded(): void {
    this.gsNode = null;
    this.loadState = '未加载（基线）';
    this.nodeInfo = '';
    this.log('已重置为未加载基线');
  }

  // SR-S005 负例：uri 为空字符串，官网口径“传入空字符串将导致加载失败”
  async loadEmptyUri(): Promise<void> {
    if (renderContext == null) {
      return;
    }
    renderContext.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
    try {
      let scene: Scene = await Scene.load();
      let uri = '';
      let gsNode: spatialRender.GSNode | null = null;
      gsNode = await spatialRender.GSPlugin.loadGSNode(scene, { uri, offset: 0 }, scene.root);
      this.log(`空uri loadGSNode 意外成功: ${gsNode != null}（与官网“加载失败”口径不符，记录为观察项）`);
    } catch (reason) {
      this.log(`空uri loadGSNode 失败（符合官网口径）: ${JSON.stringify(reason)}`);
    }
  }

  build() {
    Column() {
      Text('SR-S005 加载与渲染 3DGS 模型')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 10, bottom: 2 })
      Text(`状态: ${this.loadState}`)
        .fontSize(13)
        .fontColor('#0A5EB0')
        .margin({ bottom: 2 })
      if (this.nodeInfo !== '') {
        Text(this.nodeInfo)
          .fontSize(12)
          .fontColor('#333333')
          .margin({ bottom: 4 })
      }
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start }) {
        Button('加载3DGS模型(PLY)')
          .fontSize(12)
          .height(34)
          .backgroundColor('#0A5EB0')
          .margin(3)
          .onClick(() => {
            this.loadModel();
          })
        Button('未加载基线')
          .fontSize(12)
          .height(34)
          .backgroundColor('#0A5EB0')
          .margin(3)
          .onClick(() => {
            this.resetUnloaded();
          })
        Button('负例:空uri')
          .fontSize(12)
          .height(34)
          .backgroundColor('#8A8A8A')
          .margin(3)
          .onClick(() => {
            this.loadEmptyUri();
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
