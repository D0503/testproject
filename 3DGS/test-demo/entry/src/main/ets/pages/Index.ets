import { router } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';

@Entry
@Component
struct Index {
  @State deviceSummary: string = '';

  aboutToAppear(): void {
    this.deviceSummary = `${deviceInfo.marketName} · ${deviceInfo.productModel} · API ${deviceInfo.sdkApiVersion} · ${deviceInfo.osReleaseType}`;
  }

  @Builder
  navButton(label: string, sub: string, path: string)
  {
    Button(label)
      .width('90%')
      .height(56)
      .fontSize(16)
      .backgroundColor('#0A5EB0')
      .onClick(() => {
        router.pushUrl({ url: path });
      })
    Text(sub)
      .fontSize(12)
      .fontColor('#666666')
      .margin({ bottom: 8 })
  }

  build() {
    Scroll() {
    Column({ space: 6 }) {
      Text('Spatial Recon Kit 3DGS 验证 Demo')
        .fontSize(20)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 24, bottom: 4 })
      Text(this.deviceSummary)
        .fontSize(12)
        .fontColor('#666666')
        .margin({ bottom: 12 })
      this.navButton('SR-S001~S004 C/C++ 端侧重建流水线', '设备支持 / 会话全流程 / AR推帧 / 保存导出', 'pages/ReconPage')
      this.navButton('SR-S003 AR Engine 数据帧接入（逐帧诊断）', 'ARSession_Update → PushARFrame → 重建 → 保存', 'pages/ArReconPage')
      this.navButton('ArkGraphics 3D 渲染自检', '不加载 Spatial Recon 插件，仅验证 3D 视图显示链路', 'pages/Gfx3dCheckPage')
      this.navButton('SR-S005 加载与渲染3DGS模型', 'loadPlugin → Scene.load → loadGSNode', 'pages/RenderPage')
      this.navButton('SR-S006 3DGS渲染滤镜效果', '复古 / 漫画 / 黑白bit / 颜色编辑', 'pages/FilterPage')
      this.navButton('SR-S007 大规模分块3DGS模型加载', 'loadTiledGSNode / 瓦片回调', 'pages/TiledPage')
      this.navButton('SR-S008 3DGS模型编辑与导出', 'spatialEdit 选区 / 编辑 / saveToPLY', 'pages/EditPage')
    }
    .width('100%')
    .alignItems(HorizontalAlign.Center)
    .padding({ bottom: 24 })
    }
    .width('100%')
    .height('100%')
    .scrollBar(BarState.Auto)
  }
}
