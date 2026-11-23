import { Scene, RenderContext, Camera, Node } from '@kit.ArkGraphics3D';
import { spatialRender } from '@kit.SpatialReconKit';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';

let renderContext: RenderContext | null = Scene.getDefaultRenderContext();

@Entry
@Component
struct TiledPage {
  @State logs: string[] = [];
  @State loadState: string = '未启用瓦片（基线）';
  @State tileSummary: string = '';
  private filesDir: string = '';
  private tiledNode: spatialRender.TiledGSNode | null = null;
  private requestedTiles: number = 0;
  private notifiedTiles: number = 0;

  aboutToAppear(): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    this.filesDir = context.filesDir;
  }

  log(msg: string): void {
    const time = new Date();
    this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
    if (this.logs.length > 120) {
      this.logs.pop();
    }
  }

  // 搭建前提：把 rawfile 中的清单JSON与.sog瓦片复制到应用沙箱（file:// uri 可访问路径）
  prepareAssets(): string {
    const destDir = `${this.filesDir}/uav-lod/`;
    try {
      if (!fileIo.accessSync(destDir)) {
        fileIo.mkdirSync(destDir, true);
      }
      const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const sceneJson: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/scene.json');
      const fileOut = fileIo.openSync(`${destDir}scene.json`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
      fileIo.writeSync(fileOut.fd, sceneJson.buffer);
      fileIo.closeSync(fileOut);
      const tileData: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/tile_0.sog');
      const tileOut = fileIo.openSync(`${destDir}tile_0.sog`, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
      fileIo.writeSync(tileOut.fd, tileData.buffer);
      fileIo.closeSync(tileOut);
      this.log(`清单与瓦片已持久化到 ${destDir}`);
      return `file://${destDir}scene.json`;
    } catch (e) {
      this.log(`素材准备失败: ${JSON.stringify(e)}`);
      return '';
    }
  }

  // SR-S007：loadPlugin → Scene.load → loadTiledGSNode → setCamera → setTileRequestCallback → notifyTileReady
  async loadTiled(): Promise<void> {
    if (renderContext == null) {
      this.log('getDefaultRenderContext 为空');
      return;
    }
    renderContext.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
    this.log('loadPlugin(GSPlugin.PLUGIN_ID) 已调用');
    const manifestUri = this.prepareAssets();
    if (manifestUri === '') {
      return;
    }
    try {
      let scene: Scene = await Scene.load();
      if (!scene.root) {
        this.log('scene.root 为空');
        return;
      }
      let root: Node = scene.root as Node;
      let srf = scene.getResourceFactory();
      // 创建驱动分块选择的相机
      let camera: Camera = await srf.createCamera({ name: 'Camera1', path: root.path });
      camera.clearColor = { r: 202 / 255.0, g: 233 / 255.0, b: 246 / 255.0, a: 1.0 };
      camera.nearPlane = 0.5;
      camera.farPlane = 10000.0;
      let PI = 3.141592653;
      let DEG2RAD = PI * 2.0 / 360.0;
      camera.fov = 60.0 * DEG2RAD;
      camera.enabled = true;
      // 配置分块3DGS导入参数（清单JSON；renderPreference为26.0.1接口，本机SDK 26.0.0.105未含，按官网默认BALANCED档位口径执行）
      let params: spatialRender.TiledGSImportSettings = {
        uri: manifestUri
      };
      this.log('TiledGSImportSettings.renderPreference 默认BALANCED（26.0.1接口，本机SDK 26.0.0.105未提供，未显式设置）');
      let promise = spatialRender.GSPlugin.loadTiledGSNode(scene, params, root);
      promise.then((tiledGSNode: spatialRender.TiledGSNode) => {
        this.tiledNode = tiledGSNode;
        tiledGSNode.setCamera(camera);
        tiledGSNode.position = { x: 0, y: 0, z: 0 };
        tiledGSNode.scale = { x: 1, y: 1, z: 1 };
        tiledGSNode.visible = true;
        this.log('loadTiledGSNode 成功，setCamera 已设置驱动相机');
        // 向渲染器注册瓦片请求回调；瓦片就绪后 notifyTileReady
        tiledGSNode.setTileRequestCallback((tiles: spatialRender.GSTile[]) => {
          if (!tiles || tiles.length <= 0) {
            return;
          }
          for (const tile of tiles) {
            this.requestedTiles += 1;
            this.log(`瓦片请求回调: tile.uri=${tile.uri}（本轮素材已预置到该相对路径）`);
            // 瓦片数据已持久化至 tile.uri 相对路径后，通知渲染器可加载
            tiledGSNode.notifyTileReady(tile);
            this.notifiedTiles += 1;
          }
          this.tileSummary = `请求瓦片=${this.requestedTiles}, notifyTileReady=${this.notifiedTiles}`;
        });
      }).catch((reason: object) => {
        this.log(`loadTiledGSNode 失败: ${JSON.stringify(reason)}`);
      });
      this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
    } catch (reason) {
      this.loadState = '分块加载失败';
      this.log(`分块加载异常: ${JSON.stringify(reason)}`);
    }
  }

  setBaseline(): void {
    this.tiledNode = null;
    this.loadState = '未启用瓦片（基线）';
    this.tileSummary = '';
    this.log('切换为未启用瓦片基线');
  }

  build() {
    Column() {
      Text('SR-S007 大规模分块 3DGS 模型加载')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 10, bottom: 2 })
      Text(`当前变体: ${this.loadState}`)
        .fontSize(13)
        .fontColor('#0A5EB0')
        .margin({ bottom: 2 })
      if (this.tileSummary !== '') {
        Text(this.tileSummary)
          .fontSize(12)
          .fontColor('#333333')
          .margin({ bottom: 4 })
      }
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start }) {
        Button('分块加载渲染')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.loadTiled();
          })
        Button('未启用瓦片基线')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.setBaseline();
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
