import { hilog } from '@kit.PerformanceAnalysisKit';
import { Camera, Node } from '@kit.ArkGraphics3D';
import { spatialRender } from '@kit.SpatialReconKit';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { GsView, GsSceneHost } from '../viewer/GsViewer';

@Entry
@Component
struct TiledPage {
  @State logs: string[] = [];
  @State loadState: string = '未启用瓦片（基线）';
  @State tileSummary: string = '';
  @State sceneReady: boolean = false;
  private host: GsSceneHost = new GsSceneHost();
  private filesDir: string = '';
  private tiledNode: spatialRender.TiledGSNode | null = null;
  private requestedTiles: number = 0;
  private notifiedTiles: number = 0;
  private tileUris: string[] = [];

  aboutToAppear(): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    this.filesDir = context.filesDir;
  }

  log(msg: string): void {
    const time = new Date();
    this.logs.unshift(`[${time.getHours()}:${time.getMinutes()}:${time.getSeconds()}] ${msg}`);
    hilog.info(0x0000, 'SR3DGS_PAGE', '%{public}s', msg);
    if (this.logs.length > 120) {
      this.logs.pop();
    }
  }

  // 搭建前提：清单 JSON 与 .sog 瓦片复制到应用沙箱，供 file:// uri 访问
  prepareAssets(): string {
    const destDir = `${this.filesDir}/uav-lod/`;
    try {
      if (!fileIo.accessSync(destDir)) {
        fileIo.mkdirSync(destDir, true);
      }
      const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const sceneJson: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/scene.json');
      const fileOut = fileIo.openSync(`${destDir}scene.json`,
        fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
      fileIo.writeSync(fileOut.fd, sceneJson.buffer);
      fileIo.closeSync(fileOut);
      const tileData: Uint8Array = ctx.resourceManager.getRawFileContentSync('tiles/tile_0.sog');
      const tileOut = fileIo.openSync(`${destDir}tile_0.sog`,
        fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
      fileIo.writeSync(tileOut.fd, tileData.buffer);
      fileIo.closeSync(tileOut);
      this.log(`清单与瓦片已持久化到 ${destDir}`);
      return `file://${destDir}scene.json`;
    } catch (e) {
      this.log(`素材准备失败: ${JSON.stringify(e)}`);
      return '';
    }
  }

  sceneRoot(): Node | undefined {
    const scene = this.host.scene;
    if (scene === undefined || scene.root === null) {
      return undefined;
    }
    return scene.root;
  }

  // SR-S007 插件前置：loadPlugin(GSPlugin.PLUGIN_ID) → Scene.load，随后才可调用分块接口
  async prepare(): Promise<boolean> {
    if (this.sceneReady) {
      return true;
    }
    if (!(await this.host.loadPlugin((msg: string): void => this.log(msg)))) {
      return false;
    }
    try {
      await this.host.createScene((msg: string): void => this.log(msg));
    } catch (reason) {
      this.log(`Scene.load() 失败: ${JSON.stringify(reason)}`);
      return false;
    }
    this.sceneReady = true;
    return true;
  }

  // SR-S007：loadTiledGSNode → setCamera → setTileRequestCallback → notifyTileReady
  async loadTiled(): Promise<void> {
    if (this.tiledNode !== null) {
      this.tiledNode.visible = true;
      this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
      this.log('分块节点已存在，重新设为可见');
      return;
    }
    if (!(await this.prepare())) {
      return;
    }
    const root: Node | undefined = this.sceneRoot();
    if (root === undefined) {
      this.log('scene.root 为空');
      return;
    }
    const manifestUri: string = this.prepareAssets();
    if (manifestUri === '') {
      return;
    }
    const scene = this.host.scene;
    if (scene === undefined) {
      return;
    }
    try {
      const params: spatialRender.TiledGSImportSettings = {
        uri: manifestUri
      };
      this.log('TiledGSImportSettings.renderPreference 默认BALANCED（26.0.1接口，本机SDK 26.0.0.105未提供，未显式设置）');
      const started: number = Date.now();
      const tiled: spatialRender.TiledGSNode = await spatialRender.GSPlugin.loadTiledGSNode(scene, params, root);
      this.tiledNode = tiled;
      const camera: Camera | undefined = this.host.camera;
      if (camera !== undefined) {
        tiled.setCamera(camera);
      }
      tiled.position = { x: 0, y: 0, z: 0 };
      tiled.scale = { x: 1, y: 1, z: 1 };
      tiled.visible = true;
      this.log(`loadTiledGSNode 成功(${Date.now() - started}ms) path=${tiled.path} parent=${tiled.parent === null ? 'null' : tiled.parent.path}` +
        ` nodeType=${tiled.nodeType}，setCamera(//gsCam) 已设置驱动相机`);
      // 向渲染器注册瓦片请求回调；瓦片就绪后 notifyTileReady
      tiled.setTileRequestCallback((tiles: spatialRender.GSTile[]) => {
        if (!tiles || tiles.length <= 0) {
          return;
        }
        for (const tile of tiles) {
          this.requestedTiles += 1;
          if (this.tileUris.length < 10) {
            this.tileUris.push(tile.uri);
          }
          // 瓦片数据已持久化至 tile.uri 相对路径后，通知渲染器可加载
          tiled.notifyTileReady(tile);
          this.notifiedTiles += 1;
        }
        this.tileSummary = `请求瓦片=${this.requestedTiles}, notifyTileReady=${this.notifiedTiles}`;
        this.log(`瓦片请求回调: ${tiles.map((tile: spatialRender.GSTile): string => tile.uri).join(', ')}`);
      });
      this.loadState = '分块加载渲染（清单JSON+.sog 瓦片）';
      this.tileSummary = `请求瓦片=0, notifyTileReady=0`;
    } catch (reason) {
      this.loadState = '分块加载失败';
      this.log(`loadTiledGSNode 失败: ${JSON.stringify(reason)}`);
    }
  }

  // SR-S007 负例：清单 uri 为空字符串，官网口径“传入空字符串将导致加载失败”
  async loadEmptyUri(): Promise<void> {
    if (!(await this.prepare())) {
      return;
    }
    const root: Node | undefined = this.sceneRoot();
    const scene = this.host.scene;
    if (root === undefined || scene === undefined) {
      return;
    }
    try {
      const tiled: spatialRender.TiledGSNode =
        await spatialRender.GSPlugin.loadTiledGSNode(scene, { uri: '' }, root);
      this.log(`空uri loadTiledGSNode 意外成功: path=${tiled.path}（与官网“加载失败”口径不符）`);
    } catch (reason) {
      this.log(`空uri loadTiledGSNode 失败（符合官网口径）: ${JSON.stringify(reason)}`);
    }
  }

  setBaseline(): void {
    const node = this.tiledNode;
    if (node !== null) {
      node.visible = false;
    }
    this.loadState = '未启用瓦片（基线）';
    this.tileSummary = '';
    this.log('切换为未启用瓦片基线（分块节点 visible=false）');
  }

  orbit(deltaDeg: number): void {
    this.host.rig.rotate(deltaDeg * Math.PI / 180, 0);
    this.host.applyCamera();
    this.log(`相机水平旋转 ${deltaDeg}°（驱动相机移动，触发瓦片选择）`);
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
      GsView({ sceneReady: this.sceneReady, host: this.host })
        .width('100%')
        .height('46%')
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
        Button('负例:空uri')
          .fontSize(12).height(34).backgroundColor('#8A8A8A').margin(3)
          .onClick(() => {
            this.loadEmptyUri();
          })
        Button('相机右转30°')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.orbit(30);
          })
        Button('相机左转30°')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.orbit(-30);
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
