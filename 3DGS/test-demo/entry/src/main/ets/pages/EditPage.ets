import { Scene, Rect, Color, Mat4x4, Aabb, Vec3, Vec2 } from '@kit.ArkGraphics3D';
import { spatialRender, spatialEdit } from '@kit.SpatialReconKit';
import { common } from '@kit.AbilityKit';

@Entry
@Component
struct EditPage {
  @State logs: string[] = [];
  @State editState: string = '未创建编辑句柄';
  private editor: spatialEdit.GSEdit | null = null;
  private filesDir: string = '';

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

  // SR-S008 GSNode获取前置：loadPlugin → Scene.load → SceneResourceFactory.createNode 获取 GSNode
  async createEditor(): Promise<void> {
    Scene.getDefaultRenderContext()?.loadPlugin(spatialRender.GSPlugin.PLUGIN_ID);
    this.log('loadPlugin(GSPlugin.PLUGIN_ID) 已调用');
    try {
      let scene: Scene = await Scene.load();
      let rf = scene.getResourceFactory();
      let gsNode: spatialRender.GSNode = await rf.createNode({ name: 'gs', path: '//gs' });
      this.log('createNode({name:"gs", path:"//gs"}) 获取 GSNode 完成');
      let editor: spatialEdit.GSEdit | undefined = spatialEdit.GSEdit.editGSNode(gsNode);
      if (editor === undefined) {
        this.editState = 'editGSNode 返回 undefined（节点不满足编辑要求，按判据降级）';
        this.log(this.editState);
        this.editor = null;
        return;
      }
      this.editor = editor;
      this.editState = '编辑句柄已创建（GSEdit）';
      this.log('editGSNode 成功创建编辑句柄');
    } catch (reason) {
      this.log(`编辑句柄创建异常: ${JSON.stringify(reason)}`);
    }
  }

  // SR-S008：2D矩形选区
  select2DBox(): void {
    if (this.checkEditor()) {
      let rect: Rect = { x: 0.25, y: 0.25, height: 0.5, width: 0.5 };
      this.editor!.selectBy2DBox(rect);
      this.log('selectBy2DBox({0.25,0.25,0.5,0.5}) 已调用（区域内高斯点进入当前选区）');
    }
  }

  // SR-S008：PaintMode.MULTIPLY 为当前选区上色
  paintSelection(): void {
    if (this.checkEditor()) {
      let color: Color = { r: 1.0, g: 1.0, b: 0.0, a: 1.0 };
      this.editor!.paint(color, spatialEdit.PaintMode.MULTIPLY);
      this.log('paint(黄色, PaintMode.MULTIPLY) 已调用（REPLACE/MULTIPLY/ADD 三种混合模式之一）');
    }
  }

  // SR-S008：删除当前选区高斯点
  removeSelection(): void {
    if (this.checkEditor()) {
      this.editor!.remove();
      this.log('remove() 已调用（删除当前选区中的高斯点）');
    }
  }

  // SR-S008：连续撤销两次
  undoTwice(): void {
    if (this.checkEditor()) {
      this.editor!.undo();
      this.editor!.undo();
      this.log('undo() x2 已调用（支持多次调用连续撤销）');
    }
  }

  // SR-S008：反选与清空
  invertAndClear(): void {
    if (this.checkEditor()) {
      this.editor!.invertSelection();
      this.log('invertSelection() 已调用（反选当前选区）');
      this.editor!.clearSelection();
      this.log('clearSelection() 已调用（清除当前选区）');
    }
  }

  // SR-S008：对当前选区应用变换矩阵
  transformSelection(): void {
    if (this.checkEditor()) {
      let matrix: Mat4x4 = {
        x: { x: 0.8, y: 0, z: 0, w: 0 },
        y: { x: 0, y: 0.8, z: 0, w: 0 },
        z: { x: 0, y: 0, z: 0.8, w: 0 },
        w: { x: 0, y: 0, z: 0, w: 1 }
      };
      this.editor!.transform(matrix);
      this.log('transform(0.8缩放矩阵) 已调用');
    }
  }

  // SR-S008：射线检测推荐包围盒
  recommendedBox(): void {
    if (this.checkEditor()) {
      let rayOrigin: Vec3 = { x: 0, y: 0, z: 0 };
      let rayDirection: Vec3 = { x: 1, y: 1, z: 1 };
      let aabb: Aabb = this.editor!.getRecommended3DBox(rayOrigin, rayDirection);
      this.log(`getRecommended3DBox 返回 aabbMin=${JSON.stringify(aabb.aabbMin)}, aabbMax=${JSON.stringify(aabb.aabbMax)}`);
    }
  }

  // SR-S008：saveToPLY 写入应用沙盒路径
  async savePly(): Promise<void> {
    if (this.checkEditor()) {
      let filePath: string = `${this.filesDir}/edited_model.ply`;
      let result: boolean = await this.editor!.saveToPLY(filePath);
      if (result) {
        this.log(`saveToPLY 成功: ${filePath}`);
      } else {
        this.log('saveToPLY 返回 false（保存失败，记录为观察项）');
      }
    }
  }

  // SR-S008：主体提取（抽取结果会覆盖内存中的GSNode数据，破坏性语义）
  async extractMainBody(): Promise<void> {
    if (this.checkEditor()) {
      this.log('extract3DMainBody 调用前提示：抽取结果会覆盖内存中的GSNode数据');
      let pressPoint: Vec2 = { x: 0.5, y: 0.5 };
      let result: boolean = await this.editor!.extract3DMainBody(pressPoint);
      this.log(`extract3DMainBody({0.5,0.5}) => ${result}（覆盖后不再使用旧内存数据）`);
    }
  }

  checkEditor(): boolean {
    if (this.editor === null) {
      this.log('编辑句柄未创建（editGSNode 返回 undefined 或未初始化），不执行编辑操作');
      return false;
    }
    return true;
  }

  build() {
    Column() {
      Text('SR-S008 3DGS 模型编辑与导出（spatialEdit）')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .margin({ top: 10, bottom: 2 })
      Text(`状态: ${this.editState}`)
        .fontSize(13)
        .fontColor('#0A5EB0')
        .margin({ bottom: 4 })
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start }) {
        Button('创建编辑句柄')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.createEditor();
          })
        Button('2D矩形选区')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.select2DBox();
          })
        Button('选区上色(MULTIPLY)')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.paintSelection();
          })
        Button('选区删除')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.removeSelection();
          })
        Button('连续撤销x2')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.undoTwice();
          })
        Button('反选+清空')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.invertAndClear();
          })
        Button('变换矩阵')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.transformSelection();
          })
        Button('射线推荐包围盒')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.recommendedBox();
          })
        Button('saveToPLY(沙盒)')
          .fontSize(12).height(34).backgroundColor('#0A5EB0').margin(3)
          .onClick(() => {
            this.savePly();
          })
        Button('extract3DMainBody')
          .fontSize(12).height(34).backgroundColor('#8A8A8A').margin(3)
          .onClick(() => {
            this.extractMainBody();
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
