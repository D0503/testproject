import { runPipelineLifecycle, runDestroyConstraints, runPipelineLimit, runSpaceRenderParams, runHoaDemo } from 'libspatialdemo.so';
import { audio } from '@kit.AudioKit';

@Entry
@Component
struct Index {
  @State logs: string[] = [];
  @State running: boolean = false;
  private audioManager: audio.AudioManager | null = null;

  aboutToAppear(): void {
    this.audioManager = audio.getAudioManager();
    this.appendLog('Demo 就绪：spatial-audio 官网验证 D01');
  }

  appendLog(line: string): void {
    console.info(`[SpatialAudioDemo] ${line}`);
    this.logs.push(line);
    if (this.logs.length > 600) {
      this.logs = this.logs.slice(this.logs.length - 600);
    }
  }

  appendLogs(lines: string[]): void {
    for (const line of lines) {
      this.appendLog(line);
    }
  }

  async runLifecycle(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    this.appendLog('[D01-01 run-complete] 开始端到端运行（约 6 秒，建议佩戴耳机）');
    try {
      const lines: string[] = await runPipelineLifecycle(6000);
      this.appendLogs(lines);
    } catch (e) {
      this.appendLog(`[D01-01] 异常: ${JSON.stringify(e)}`);
    }
    this.running = false;
  }

  runDestroy(): void {
    const lines: string[] = runDestroyConstraints();
    this.appendLogs(lines);
  }

  runLimit(): void {
    const lines: string[] = runPipelineLimit(11);
    this.appendLogs(lines);
  }

  runParams(label: string, mode: string, x: number, y: number, z: number,
    surroundTime: number, surroundDirection: number, extRadius: number, extAngle: number): void {
    this.appendLog(`[D01-04/05 ${label}]`);
    const lines: string[] = runSpaceRenderParams(mode, x, y, z, surroundTime,
      surroundDirection, extRadius, extAngle);
    this.appendLogs(lines);
  }

  runMixerNegative(): void {
    this.appendLog('[D01-06 mixer-node-set-params]');
    const lines: string[] = runSpaceRenderParams('mixer-negative', 0, 0, 0, 0, 0, 0, 0);
    this.appendLogs(lines);
  }

  runHoa(valid: boolean): void {
    this.appendLog(valid ? '[D01-07 hoa-order1-acn-n3d]' : '[D01-08 non-hoa-preceding]');
    const lines: string[] = runHoaDemo(valid);
    this.appendLogs(lines);
  }

  runSpatializationQuery(): void {
    this.appendLog('[D01-09 query-current] 设备空间音频能力与开关状态查询');
    try {
      if (this.audioManager === null) {
        this.audioManager = audio.getAudioManager();
      }
      const manager: audio.AudioSpatializationManager = this.audioManager.getSpatializationManager();
      this.appendLog('getSpatializationManager() -> 实例获取成功');
      const routingManager: audio.AudioRoutingManager = this.audioManager.getRoutingManager();
      const descriptors: audio.AudioDeviceDescriptor[] =
        routingManager.getDevicesSync(audio.DeviceFlag.OUTPUT_DEVICES_FLAG);
      this.appendLog(`getDevicesSync(OUTPUT_DEVICES_FLAG) -> ${descriptors.length} 个输出设备`);
      for (const descriptor of descriptors) {
        this.appendLog(`设备 ${descriptor.name ?? String(descriptor.deviceType)}(type=${descriptor.deviceType}) ` +
          `spatializationSupported=${descriptor.spatializationSupported}`);
      }
      const enabled: boolean = manager.isSpatializationEnabledForCurrentDevice();
      this.appendLog(`isSpatializationEnabledForCurrentDevice() = ${enabled}`);
      this.appendLog(`开关状态与设备能力分开呈现：开关=${enabled}；能力以 spatializationSupported 查询为准，开关 true 不等于渲染已生效`);
    } catch (e) {
      this.appendLog(`[D01-09] 异常: ${JSON.stringify(e)}`);
    }
  }

  runSubscription(): void {
    this.appendLog('[D01-10 on-off-pair] 开关状态订阅与成对取消');
    try {
      if (this.audioManager === null) {
        this.audioManager = audio.getAudioManager();
      }
      const manager: audio.AudioSpatializationManager = this.audioManager.getSpatializationManager();
      let firstCallbackCount = 0;
      const firstCallback = (isSpatializationEnabledForCurrentDevice: boolean) => {
        firstCallbackCount += 1;
        this.appendLog(`回调1: spatializationEnabledChangeForCurrentDevice=${isSpatializationEnabledForCurrentDevice}`);
      };
      const secondCallback = (isSpatializationEnabledForCurrentDevice: boolean) => {
        this.appendLog(`回调2: spatializationEnabledChangeForCurrentDevice=${isSpatializationEnabledForCurrentDevice}`);
      };
      manager.on('spatializationEnabledChangeForCurrentDevice', firstCallback);
      this.appendLog('on(firstCallback) 注册完成');
      manager.on('spatializationEnabledChangeForCurrentDevice', secondCallback);
      this.appendLog('on(secondCallback) 注册完成');
      manager.off('spatializationEnabledChangeForCurrentDevice', firstCallback);
      this.appendLog('off(同一 firstCallback) -> 仅取消该回调对应的监听');
      manager.off('spatializationEnabledChangeForCurrentDevice');
      this.appendLog('off(不传 callback) -> 取消此事件类型下所有已订阅的监听事件');
      this.appendLog(`订阅期间 firstCallback 触发 ${firstCallbackCount} 次（设备开关未变化时为 0 属正常）`);
    } catch (e) {
      this.appendLog(`[D01-10] 异常: ${JSON.stringify(e)}`);
    }
  }

  build(): void {
    Column({ space: 8 }) {
      Text('空间音频官网验证 Demo (D01)')
        .fontSize(18)
        .fontWeight(FontWeight.Bold)
        .padding({ top: 12 })
      Scroll() {
        Column({ space: 6 }) {
          Text('SA-S001 管线与实时预览').fontSize(15).fontWeight(FontWeight.Bold).alignSelf(ItemAlign.Start)
          Button('D01-01 run-complete 端到端运行(6s)')
            .width('100%')
            .enabled(!this.running)
            .onClick(() => {
              this.runLifecycle();
            })
          Button('D01-02 销毁顺序 + 停止后渲染')
            .width('100%')
            .onClick(() => {
              this.runDestroy();
            })
          Button('D01-03 pipelines-over-limit(11)')
            .width('100%')
            .onClick(() => {
              this.runLimit();
            })
          Divider()
          Text('SA-S002 三模式参数').fontSize(15).fontWeight(FontWeight.Bold).alignSelf(ItemAlign.Start)
          Button('D01-04 position-set-get {-2,0,2}')
            .width('100%')
            .onClick(() => {
              this.runParams('position-set-get', 'position', -2.0, 0.0, 2.0, 0, 0, 0, 0);
            })
          Button('D01-04 rotation-set-get {1,1,0,10s,CCW}')
            .width('100%')
            .onClick(() => {
              this.runParams('rotation-set-get', 'rotation', 1.0, 1.0, 0.0, 10, 0, 0, 0);
            })
          Button('D01-04 extension-set-get {2.0m,180°}')
            .width('100%')
            .onClick(() => {
              this.runParams('extension-set-get', 'extension', 0, 0, 0, 0, 0, 2.0, 180);
            })
          Button('D01-05 position x=6.0 越界')
            .width('100%')
            .onClick(() => {
              this.runParams('position-out-of-range', 'position', 6.0, 0.0, 0.0, 0, 0, 0, 0);
            })
          Button('D01-05 surroundTime=60 越界')
            .width('100%')
            .onClick(() => {
              this.runParams('surround-time-out-of-range', 'rotation', 0.0, 0.0, 1.0, 60, 1, 0, 0);
            })
          Button('D01-05 extRadius=0.5 越界')
            .width('100%')
            .onClick(() => {
              this.runParams('ext-radius-out-of-range', 'extension', 0, 0, 0, 0, 0, 0.5, 90);
            })
          Button('D01-05 extAngle=0 边界')
            .width('100%')
            .onClick(() => {
              this.runParams('ext-angle-boundary-0', 'extension', 0, 0, 0, 0, 0, 2.0, 0);
            })
          Button('D01-05 extAngle=360 边界')
            .width('100%')
            .onClick(() => {
              this.runParams('ext-angle-boundary-360', 'extension', 0, 0, 0, 0, 0, 2.0, 360);
            })
          Button('D01-06 mixer-node-set-params')
            .width('100%')
            .onClick(() => {
              this.runMixerNegative();
            })
          Divider()
          Text('SA-S003 HOA 节点约束').fontSize(15).fontWeight(FontWeight.Bold).alignSelf(ItemAlign.Start)
          Button('D01-07 HOA 合法拓扑')
            .width('100%')
            .onClick(() => {
              this.runHoa(true);
            })
          Button('D01-08 non-hoa-preceding 启动失败')
            .width('100%')
            .onClick(() => {
              this.runHoa(false);
            })
          Divider()
          Text('SA-S004 ArkTS 查询订阅').fontSize(15).fontWeight(FontWeight.Bold).alignSelf(ItemAlign.Start)
          Button('D01-09 query-current')
            .width('100%')
            .onClick(() => {
              this.runSpatializationQuery();
            })
          Button('D01-10 on-off-pair')
            .width('100%')
            .onClick(() => {
              this.runSubscription();
            })
          Button('清空日志')
            .width('100%')
            .onClick(() => {
              this.logs = [];
            })
        }
        .padding(12)
        .width('100%')
      }
      .layoutWeight(1)
      Divider()
      Text('运行日志').fontSize(15).fontWeight(FontWeight.Bold).alignSelf(ItemAlign.Start).padding({ left: 12 })
      Scroll() {
        Column({ space: 2 }) {
          ForEach(this.logs, (line: string, index?: number) => {
            Text(line)
              .fontSize(11)
              .fontFamily('monospace')
              .width('100%')
              .padding({ left: 12, right: 12 })
          }, (line: string, index?: number) => `${index ?? 0}-${line}`)
        }
        .alignItems(HorizontalAlign.Start)
      }
      .layoutWeight(1)
      .padding({ bottom: 12 })
    }
    .width('100%')
    .height('100%')
  }
}
