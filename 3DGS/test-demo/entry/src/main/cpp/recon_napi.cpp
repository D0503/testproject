/*
 * Spatial Recon Kit（3DGS端侧重建）C/C++ 流水线 NAPI 封装。
 * 依据本次冻结官网快照实现：
 * - 管理Spatial Recon会话：IsSupport / CreateSession / DestroySession
 * - 重建三维场景（C/C++）：DataFrame 组装推帧 / StartSession / SetRunningMode / GetProgress / Pause / Resume
 * - AR Engine 数据帧接入：ARSession_Update 先于 PushARFrame
 * - 保存重建结果：ModelWriteInfo / SaveResultToFile / StartSession(writeInfo) 自动保存 / NG回调(26.0.0)
 */
#include "napi/native_api.h"
#include "spatial/spatial_recon_interface.h"
#include "ar/ar_engine_core.h"
#include <hilog/log.h>
#include <dlfcn.h>
#include <unistd.h>
#include <cmath>
#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

#ifndef LOG_DOMAIN
#define LOG_DOMAIN 0xF811
#endif
#ifndef LOG_TAG
#define LOG_TAG "SR3DGSDemo"
#endif
#define LOGI(...) ((void)OH_LOG_Print(LOG_APP, LOG_INFO, LOG_DOMAIN, LOG_TAG, __VA_ARGS__))
#define LOGE(...) ((void)OH_LOG_Print(LOG_APP, LOG_ERROR, LOG_DOMAIN, LOG_TAG, __VA_ARGS__))

namespace {
HMS_SpatialRecon_Session *g_session = nullptr;
std::mutex g_mutex;
std::mutex g_pushMutex;
volatile int64_t g_lastCallbackStatus = -1;
volatile int64_t g_lastNgCallbackStatus = -1;
constexpr int32_t FRAME_WIDTH = 1080;
constexpr int32_t FRAME_HEIGHT = 1440;

void OnReconFinished(HMS_SpatialReconStatus status)
{
    g_lastCallbackStatus = static_cast<int64_t>(status);
    LOGI("OnReconFinished status=%{public}d", static_cast<int>(status));
}

void OnNgCallback(HMS_SpatialReconStatus status, void *data)
{
    if (data != nullptr) {
        auto *statusPtr = reinterpret_cast<HMS_SpatialReconStatus *>(data);
        *statusPtr = status;
    }
    g_lastNgCallbackStatus = static_cast<int64_t>(status);
    LOGI("OnNgCallback status=%{public}d", static_cast<int>(status));
}

HMS_SpatialReconOutputFormat ParseFormat(const std::string &format)
{
    return format == "ply" ? SPATIAL_RECON_OUTPUT_FORMAT_PLY : SPATIAL_RECON_OUTPUT_FORMAT_MP4;
}

napi_value CreateNumber(napi_env env, double value)
{
    napi_value result = nullptr;
    napi_create_double(env, value, &result);
    return result;
}

void SetNumberProp(napi_env env, napi_value obj, const char *key, double value)
{
    napi_set_named_property(env, obj, key, CreateNumber(env, value));
}

void SetStringProp(napi_env env, napi_value obj, const char *key, const std::string &value)
{
    napi_value str = nullptr;
    napi_create_string_utf8(env, value.c_str(), value.size(), &str);
    napi_set_named_property(env, obj, key, str);
}
}

// SR-S001：HMS_SpatialRecon_IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) 查询设备支持
static napi_value IsSupportGs(napi_env env, napi_callback_info info)
{
    (void)info;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_IsSupport(SPATIAL_RECON_MODEL_TYPE_GS);
    LOGI("IsSupportGs ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S001：创建会话，workPath 必须是已存在且为应用文件目录子目录
static napi_value CreateSession(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    char workPathBuf[512] = {0};
    size_t pathLen = 0;
    napi_get_value_string_utf8(env, args[0], workPathBuf, sizeof(workPathBuf) - 1, &pathLen);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session != nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_BUILDING));
    }
    HMS_SpatialRecon_Session *session = nullptr;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_CreateSession(SPATIAL_RECON_MODEL_TYPE_GS, workPathBuf, &session);
    LOGI("CreateSession ret=%{public}d", static_cast<int>(ret));
    if (ret == SPATIAL_RECON_STATUS_SUCCESS) {
        g_session = session;
    }
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S002：按 HMS_SpatialRecon_DataFrame 组装 1080x1440 RGB 合成帧并推帧（StartSession 前）。
// 单帧同步处理耗时秒级，采用 napi async worker 在工作线程执行推帧循环，Promise 返回结果，
// 避免阻塞JS线程导致ANR（与官网“相机回调中推帧”的异步使用方式一致）。
struct PushWorkCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    int32_t frameCount = 0;
    int32_t pushed = 0;
    HMS_SpatialReconStatus last = SPATIAL_RECON_STATUS_SUCCESS;
};

static void PushSyntheticFramesExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<PushWorkCtx *>(data);
    std::lock_guard<std::mutex> lock(g_pushMutex);
    if (g_session == nullptr) {
        ctx->last = SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED;
        return;
    }
    const int32_t FRAME_W = FRAME_WIDTH;
    const int32_t FRAME_H = FRAME_HEIGHT;
    const size_t bufSize = static_cast<size_t>(FRAME_W) * FRAME_H * 3;
    // 渐变图只生成一次（内容对API契约验证不敏感，系统自动选关键帧），逐帧仅变更时间戳与位姿
    std::vector<uint8_t> rgb(bufSize, 0);
    for (int32_t y = 0; y < FRAME_H; y++) {
        for (int32_t x = 0; x < FRAME_W; x++) {
            size_t idx = (static_cast<size_t>(y) * FRAME_W + x) * 3;
            rgb[idx] = static_cast<uint8_t>(x % 256);          // R
            rgb[idx + 1] = static_cast<uint8_t>(y % 256);      // G
            rgb[idx + 2] = static_cast<uint8_t>((x / 4 + y / 4) % 256); // B
        }
    }
    for (int32_t f = 0; f < ctx->frameCount; f++) {
        HMS_SpatialRecon_DataFrame frame;
        frame.focalX = 1000.0f;
        frame.focalY = 1000.0f;
        frame.principalX = FRAME_W / 2.0f;
        frame.principalY = FRAME_H / 2.0f;
        for (size_t i = 0; i < 8; i++) {
            frame.distortionCoef[i] = 0.0f; // [k1, k2, p1, p2, k3, k4, k5, k6]
        }
        frame.imageWidth = FRAME_W;
        frame.imageHeight = FRAME_H;
        frame.position[0] = f * 0.05f;
        frame.position[1] = 0.0f;
        frame.position[2] = 0.0f;
        frame.rotation[0] = 0.0f;
        frame.rotation[1] = 0.0f;
        frame.rotation[2] = 0.0f;
        frame.rotation[3] = 1.0f;
        frame.timestamp = static_cast<int64_t>(f) * 33333333LL;
        frame.imageData = rgb.data();
        frame.format = SPATIAL_RECON_IMAGEDATA_FORMAT_RGB;
        ctx->last = HMS_SpatialRecon_PushFrame(g_session, &frame);
        LOGI("PushFrame #%{public}d ret=%{public}d", f, static_cast<int>(ctx->last));
        if (ctx->last != SPATIAL_RECON_STATUS_SUCCESS) {
            break;
        }
        ctx->pushed++;
    }
}

static void PushSyntheticFramesComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<PushWorkCtx *>(data);
    napi_value result = nullptr;
    napi_create_object(env, &result);
    SetNumberProp(env, result, "status", static_cast<double>(ctx->last));
    SetNumberProp(env, result, "pushed", ctx->pushed);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value PushSyntheticFrames(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto *ctx = new PushWorkCtx();
    napi_get_value_int32(env, args[0], &ctx->frameCount);
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "pushSyntheticFrames", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, PushSyntheticFramesExecute,
        PushSyntheticFramesComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

// SR-S002 负例：推送无效帧数据（imageData 为空），预期 SPATIAL_RECON_STATUS_FAILED
static napi_value PushInvalidFrame(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_pushMutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialRecon_DataFrame frame;
    frame.focalX = 1000.0f;
    frame.focalY = 1000.0f;
    frame.principalX = 540.0f;
    frame.principalY = 720.0f;
    for (size_t i = 0; i < 8; i++) {
        frame.distortionCoef[i] = 0.0f;
    }
    frame.imageWidth = FRAME_WIDTH;
    frame.imageHeight = FRAME_HEIGHT;
    frame.position[0] = 0.0f;
    frame.position[1] = 0.0f;
    frame.position[2] = 0.0f;
    frame.rotation[0] = 0.0f;
    frame.rotation[1] = 0.0f;
    frame.rotation[2] = 0.0f;
    frame.rotation[3] = 1.0f;
    frame.timestamp = 0;
    frame.imageData = nullptr;
    frame.format = SPATIAL_RECON_IMAGEDATA_FORMAT_RGB;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_PushFrame(g_session, &frame);
    LOGI("PushInvalidFrame ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S002 负例B：0x0 尺寸帧（有效指针但规格非法），观察文档承诺的错误码返回路径
static napi_value PushZeroSizeFrame(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_pushMutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    uint8_t tiny[3] = {0, 0, 0};
    HMS_SpatialRecon_DataFrame frame;
    frame.focalX = 1000.0f;
    frame.focalY = 1000.0f;
    frame.principalX = 0.0f;
    frame.principalY = 0.0f;
    for (size_t i = 0; i < 8; i++) {
        frame.distortionCoef[i] = 0.0f;
    }
    frame.imageWidth = 0;
    frame.imageHeight = 0;
    frame.position[0] = 0.0f;
    frame.position[1] = 0.0f;
    frame.position[2] = 0.0f;
    frame.rotation[0] = 0.0f;
    frame.rotation[1] = 0.0f;
    frame.rotation[2] = 0.0f;
    frame.rotation[3] = 1.0f;
    frame.timestamp = 0;
    frame.imageData = tiny;
    frame.format = SPATIAL_RECON_IMAGEDATA_FORMAT_RGB;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_PushFrame(g_session, &frame);
    LOGI("PushZeroSizeFrame ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S004：构造 ModelWriteInfo（经纬度校验/audioFile .mp3/modelFile 应用文件目录子目录/modelFormat）
static std::string ReadStringArg(napi_env env, napi_value *args, size_t index)
{
    char buf[512] = {0};
    size_t len = 0;
    napi_get_value_string_utf8(env, args[index], buf, sizeof(buf) - 1, &len);
    return std::string(buf);
}

static bool BuildWriteInfo(napi_env env, napi_value *args, HMS_SpatialRecon_ModelWriteInfo &info,
                           std::string &modelFile, std::string &audioFile)
{
    modelFile = ReadStringArg(env, args, 0);
    std::string format = ReadStringArg(env, args, 1);
    double longitude = 0.0;
    double latitude = 0.0;
    napi_get_value_double(env, args[2], &longitude);
    napi_get_value_double(env, args[3], &latitude);
    audioFile = ReadStringArg(env, args, 4);
    info.longitude = static_cast<float>(longitude);
    info.latitude = static_cast<float>(latitude);
    info.audioFile = audioFile.empty() ? nullptr : audioFile.c_str();
    info.modelFile = modelFile.c_str();
    info.modelFormat = ParseFormat(format);
    return true;
}

// SR-S002：启动重建，writeInfo 为空（不随启动自动保存），完成状态经回调报告
static napi_value StartSessionNoSave(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    g_lastCallbackStatus = -1;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_StartSession(g_session, nullptr, OnReconFinished);
    LOGI("StartSessionNoSave ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S004：writeInfo 非空时随 StartSession 自动保存
static napi_value StartSessionAutoSave(napi_env env, napi_callback_info info)
{
    size_t argc = 5;
    napi_value args[5] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialRecon_ModelWriteInfo writeInfo;
    std::string modelFile;
    std::string audioFile;
    BuildWriteInfo(env, args, writeInfo, modelFile, audioFile);
    g_lastCallbackStatus = -1;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_StartSession(g_session, &writeInfo, OnReconFinished);
    LOGI("StartSessionAutoSave ret=%{public}d model=%{public}s", static_cast<int>(ret), modelFile.c_str());
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S004：注册 NG 回调（HMS_SpatialRecon_RegisterNGCallbackFunc，26.0.0 起）。
// 本机 SDK(26.0.0.105) 头文件已声明该接口，但 libspatial_recon_ndk.z.so stub 未导出该符号，
// 静态链接不可解析；按官网 26.0.0 起始口径改为运行时 dlsym 探测，设备端真实库为准。
using NgRegisterFunc = HMS_SpatialReconStatus (*)(HMS_SpatialRecon_Session *,
    HMS_SpatialReconNGCallbackFunc, void *);

static NgRegisterFunc ResolveNgRegisterFunc()
{
    void *handle = dlopen("libspatial_recon_ndk.z.so", RTLD_LAZY | RTLD_NOLOAD);
    if (handle == nullptr) {
        handle = dlopen("libspatial_recon_ndk.z.so", RTLD_LAZY);
    }
    if (handle == nullptr) {
        LOGE("dlopen libspatial_recon_ndk.z.so failed: %{public}s", dlerror() != nullptr ? dlerror() : "unknown");
        return nullptr;
    }
    return reinterpret_cast<NgRegisterFunc>(dlsym(handle, "HMS_SpatialRecon_RegisterNGCallbackFunc"));
}

static napi_value RegisterNgCallback(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    NgRegisterFunc registerFn = ResolveNgRegisterFunc();
    if (registerFn == nullptr) {
        LOGE("NG callback symbol unavailable via dlsym");
        return CreateNumber(env, -1); // -1 表示运行时未解析到 NG 符号（设备库不支持或未导出）
    }
    static HMS_SpatialReconStatus ngStatusStorage = SPATIAL_RECON_STATUS_SUCCESS;
    HMS_SpatialReconStatus ret = registerFn(g_session, OnNgCallback, &ngStatusStorage);
    LOGI("RegisterNgCallback ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S004：取消 NG 回调（传入 nullptr，同样经运行时探测）
static napi_value UnregisterNgCallback(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    NgRegisterFunc registerFn = ResolveNgRegisterFunc();
    if (registerFn == nullptr) {
        return CreateNumber(env, -1);
    }
    HMS_SpatialReconStatus ret = registerFn(g_session, nullptr, nullptr);
    LOGI("UnregisterNgCallback ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S002：按前后台设置运行模式（0=前台默认，1=后台）
static napi_value SetRunningMode(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    int32_t mode = 0;
    napi_get_value_int32(env, args[0], &mode);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_SetRunningMode(g_session,
        mode == 1 ? SPATIAL_RECON_RUNNING_BACKGROUND_MODE : SPATIAL_RECON_RUNNING_FOREGROUND_MODE);
    LOGI("SetRunningMode(%{public}d) ret=%{public}d", mode, static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S002：进度查询（0.0-1.0），SaveResultToFile 后仅反映保存进度
static napi_value GetProgress(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_value result = nullptr;
    napi_create_object(env, &result);
    if (g_session == nullptr) {
        SetNumberProp(env, result, "status", static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
        SetNumberProp(env, result, "progress", -1.0);
        SetNumberProp(env, result, "stage", -1.0);
        return result;
    }
    float progress = 0.0f;
    HMS_SpatialReconStage stage = SPATIAL_RECON_STAGE_UNKNOWN;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_GetProgress(g_session, &progress, &stage);
    SetNumberProp(env, result, "status", static_cast<double>(ret));
    SetNumberProp(env, result, "progress", static_cast<double>(progress));
    SetNumberProp(env, result, "stage", static_cast<double>(stage));
    return result;
}

// SR-S002：暂停
static napi_value PauseSession(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_PauseSession(g_session);
    LOGI("PauseSession ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S002：恢复
static napi_value ResumeSession(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_ResumeSession(g_session);
    LOGI("ResumeSession ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S004：手动保存（返回值仅表示初始验证状态，实际导出结果经回调传递）
static napi_value SaveResultToFile(napi_env env, napi_callback_info info)
{
    size_t argc = 5;
    napi_value args[5] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialRecon_ModelWriteInfo writeInfo;
    std::string modelFile;
    std::string audioFile;
    BuildWriteInfo(env, args, writeInfo, modelFile, audioFile);
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_SaveResultToFile(g_session, &writeInfo, OnReconFinished);
    LOGI("SaveResultToFile ret=%{public}d model=%{public}s", static_cast<int>(ret), modelFile.c_str());
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S001/SR-S002：任务全部完成后销毁会话
static napi_value DestroySession(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_DestroySession(g_session);
    g_session = nullptr;
    LOGI("DestroySession ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S003：AR Engine 数据帧接入（先 HMS_AREngine_ARSession_Update 再 HMS_SpatialRecon_PushARFrame）。
// 推帧耗时秒级，采用 async worker 在工作线程执行，Promise 返回。
struct ArPushCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    int32_t frameCount = 0;
    double arCreate = -1.0;
    double arConfig = -1.0;
    double arResume = -999.0;
    double firstUpdate = -1.0;
    int32_t pushed = 0;
    HMS_SpatialReconStatus last = SPATIAL_RECON_STATUS_SUCCESS;
};

static void ArEnginePushFramesExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<ArPushCtx *>(data);
    std::lock_guard<std::mutex> lock(g_pushMutex);
    if (g_session == nullptr) {
        ctx->last = SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED;
        return;
    }
    AREngine_ARSession *arSession = nullptr;
    AREngine_ARFrame *arFrame = nullptr;
    AREngine_ARStatus arRet = HMS_AREngine_ARSession_Create(nullptr, nullptr, &arSession);
    LOGI("HMS_AREngine_ARSession_Create ret=%{public}d", static_cast<int>(arRet));
    ctx->arCreate = static_cast<double>(arRet);
    if (arRet != ARENGINE_SUCCESS || arSession == nullptr) {
        return;
    }
    AREngine_ARConfig *arConfig = nullptr;
    AREngine_ARStatus configRet = HMS_AREngine_ARConfig_Create(arSession, &arConfig);
    ctx->arConfig = static_cast<double>(configRet);
    // AR 预览尺寸推荐 1080x1440，与重建输入规格对应
    HMS_AREngine_ARConfig_SetPreviewSize(arSession, arConfig, FRAME_WIDTH, FRAME_HEIGHT);
    HMS_AREngine_ARConfig_SetUpdateMode(arSession, arConfig, ARENGINE_UPDATE_MODE_LATEST);
    HMS_AREngine_ARConfig_SetFocusMode(arSession, arConfig, ARENGINE_FOCUS_MODE_AUTO);
    HMS_AREngine_ARSession_Configure(arSession, arConfig);
    HMS_AREngine_ARConfig_Destroy(arConfig);
    // 指南示例未包含 Resume；按 AR Engine API 语义（新会话处于暂停态，Resume 启动运行）补齐，
    // 否则首次 Update 返回 ARENGINE_ERROR_SESSION_PAUSED(1009200002)（实测观察）
    AREngine_ARStatus resumeRet = HMS_AREngine_ARSession_Resume(arSession);
    LOGI("HMS_AREngine_ARSession_Resume ret=%{public}d", static_cast<int>(resumeRet));
    ctx->arResume = static_cast<double>(resumeRet);
    HMS_AREngine_ARFrame_Create(arSession, &arFrame);
    for (int32_t f = 0; f < ctx->frameCount; f++) {
        // 先更新 AR 引擎计算结果，再推入数据帧；相机预热期可能返回 SESSION_PAUSED 等，按次重试
        AREngine_ARStatus updateRet = ARENGINE_ERROR_SESSION_PAUSED;
        for (int32_t attempt = 0; attempt < 8; attempt++) {
            updateRet = HMS_AREngine_ARSession_Update(arSession, arFrame);
            if (updateRet == ARENGINE_SUCCESS) {
                break;
            }
            usleep(400 * 1000); // 工作线程内等待相机就绪
        }
        if (f == 0) {
            ctx->firstUpdate = static_cast<double>(updateRet);
        }
        if (updateRet != ARENGINE_SUCCESS) {
            LOGI("ARSession_Update #%{public}d ret=%{public}d (retries exhausted)", f, static_cast<int>(updateRet));
            break;
        }
        ctx->last = HMS_SpatialRecon_PushARFrame(g_session, arSession, arFrame);
        LOGI("PushARFrame #%{public}d ret=%{public}d", f, static_cast<int>(ctx->last));
        if (ctx->last != SPATIAL_RECON_STATUS_SUCCESS) {
            break;
        }
        ctx->pushed++;
    }
    // 不再需要推入数据帧后，释放 AR Engine 资源
    HMS_AREngine_ARFrame_Destroy(arFrame);
    HMS_AREngine_ARSession_Destroy(arSession);
}

static void ArEnginePushFramesComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<ArPushCtx *>(data);
    napi_value result = nullptr;
    napi_create_object(env, &result);
    SetNumberProp(env, result, "arCreate", ctx->arCreate);
    SetNumberProp(env, result, "arConfig", ctx->arConfig);
    SetNumberProp(env, result, "arResume", ctx->arResume);
    SetNumberProp(env, result, "firstUpdate", ctx->firstUpdate);
    SetNumberProp(env, result, "status", static_cast<double>(ctx->last));
    SetNumberProp(env, result, "pushed", ctx->pushed);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value ArEnginePushFrames(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto *ctx = new ArPushCtx();
    napi_get_value_int32(env, args[0], &ctx->frameCount);
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "arEnginePushFrames", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, ArEnginePushFramesExecute,
        ArEnginePushFramesComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

// 读取最近一次回调状态（普通回调与 NG 回调）
static napi_value GetLastCallbackStatus(napi_env env, napi_callback_info info)
{
    (void)info;
    napi_value result = nullptr;
    napi_create_object(env, &result);
    SetNumberProp(env, result, "callback", static_cast<double>(g_lastCallbackStatus));
    SetNumberProp(env, result, "ngCallback", static_cast<double>(g_lastNgCallbackStatus));
    return result;
}

// ==================== 复测控件（观察项受控重验） ====================

namespace {
std::string StatusName(HMS_SpatialReconStatus s)
{
    switch (s) {
        case SPATIAL_RECON_STATUS_SUCCESS: return "SUCCESS(0)";
        case SPATIAL_RECON_STATUS_EXCEEDS_MAXIMUM: return "EXCEEDS_MAXIMUM(1023700001)";
        case SPATIAL_RECON_STATUS_DEVICE_NOT_SUPPORT: return "DEVICE_NOT_SUPPORT(801)";
        case SPATIAL_RECON_STATUS_INVALID_WORK_PATH: return "INVALID_WORK_PATH(1023700002)";
        case SPATIAL_RECON_STATUS_INVALID_FRAME_DATA: return "INVALID_FRAME_DATA(1023700003)";
        case SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED: return "STAGE_NOT_INITIALIZED(1023700004)";
        case SPATIAL_RECON_STATUS_STAGE_BUILDING: return "STAGE_BUILDING(1023700005)";
        case SPATIAL_RECON_STATUS_STAGE_NOT_FINISHED: return "STAGE_NOT_FINISHED(1023700006)";
        case SPATIAL_RECON_STATUS_FAILED: return "FAILED(1023700007)";
        default: return "code(" + std::to_string(static_cast<int>(s)) + ")";
    }
}

std::vector<uint8_t> g_retestRgb;

void FillRetestFrame(HMS_SpatialRecon_DataFrame &frame, int32_t seq)
{
    frame.focalX = 1000.0f;
    frame.focalY = 1000.0f;
    frame.principalX = FRAME_WIDTH / 2.0f;
    frame.principalY = FRAME_HEIGHT / 2.0f;
    for (size_t i = 0; i < 8; i++) {
        frame.distortionCoef[i] = 0.0f;
    }
    frame.imageWidth = FRAME_WIDTH;
    frame.imageHeight = FRAME_HEIGHT;
    frame.position[0] = seq * 0.05f;
    frame.position[1] = 0.0f;
    frame.position[2] = 0.0f;
    frame.rotation[0] = 0.0f;
    frame.rotation[1] = 0.0f;
    frame.rotation[2] = 0.0f;
    frame.rotation[3] = 1.0f;
    frame.timestamp = static_cast<int64_t>(seq) * 33333333LL;
    frame.imageData = g_retestRgb.data();
    frame.format = SPATIAL_RECON_IMAGEDATA_FORMAT_RGB;
}

void EnsureRetestBuffer()
{
    if (g_retestRgb.empty()) {
        const size_t bufSize = static_cast<size_t>(FRAME_WIDTH) * FRAME_HEIGHT * 3;
        g_retestRgb.assign(bufSize, 0);
        for (int32_t y = 0; y < FRAME_HEIGHT; y++) {
            for (int32_t x = 0; x < FRAME_WIDTH; x++) {
                size_t idx = (static_cast<size_t>(y) * FRAME_WIDTH + x) * 3;
                g_retestRgb[idx] = static_cast<uint8_t>(x % 256);
                g_retestRgb[idx + 1] = static_cast<uint8_t>(y % 256);
                g_retestRgb[idx + 2] = static_cast<uint8_t>((x / 4 + y / 4) % 256);
            }
        }
    }
}

std::string StageName(HMS_SpatialReconStage st)
{
    switch (st) {
        case SPATIAL_RECON_STAGE_INIT: return "INIT";
        case SPATIAL_RECON_STAGE_BUILDING: return "BUILDING";
        case SPATIAL_RECON_STAGE_PAUSED: return "PAUSED";
        case SPATIAL_RECON_STAGE_FINISHED: return "FINISHED";
        case SPATIAL_RECON_STAGE_SAVING: return "SAVING";
        default: return "UNKNOWN";
    }
}
}

struct RetestCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    int mode = 0; // 1=启动后推帧时序 2=保存时机三状态 3=回调归属
    std::string workPath;
    std::string modelFile;
    std::string report;
};

static std::string WaitCallbackChange(int64_t timeoutMs)
{
    const int64_t cbBefore = g_lastCallbackStatus;
    const int64_t ngBefore = g_lastNgCallbackStatus;
    int64_t waited = 0;
    while (waited < timeoutMs) {
        usleep(300 * 1000);
        waited += 300;
        if (g_lastCallbackStatus != cbBefore || g_lastNgCallbackStatus != ngBefore) {
            break;
        }
    }
    char line[256];
    if (g_lastCallbackStatus != cbBefore || g_lastNgCallbackStatus != ngBefore) {
        snprintf(line, sizeof(line), "回调触发: 旧callback=%s ngCallback=%s",
                 StatusName(static_cast<HMS_SpatialReconStatus>(g_lastCallbackStatus)).c_str(),
                 StatusName(static_cast<HMS_SpatialReconStatus>(g_lastNgCallbackStatus)).c_str());
    } else {
        snprintf(line, sizeof(line), "等待%lldms无回调", static_cast<long long>(timeoutMs));
    }
    return std::string(line);
}

static void RetestExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<RetestCtx *>(data);
    std::string &R = ctx->report;
    std::lock_guard<std::mutex> lock(g_pushMutex);
    EnsureRetestBuffer();
    HMS_SpatialRecon_Session *session = nullptr;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_CreateSession(SPATIAL_RECON_MODEL_TYPE_GS,
        ctx->workPath.c_str(), &session);
    R += "[复测] CreateSession => " + StatusName(ret) + "\n";
    if (ret != SPATIAL_RECON_STATUS_SUCCESS || session == nullptr) {
        R += "[复测] 会话创建失败，中止\n";
        return;
    }
    g_session = session;
    g_lastCallbackStatus = -1;
    g_lastNgCallbackStatus = -1;

    if (ctx->mode == 1) {
        // 观察项#2/#3：启动后推帧时序 + GetProgress 返回码采样
        HMS_SpatialRecon_DataFrame frame;
        FillRetestFrame(frame, 0);
        ret = HMS_SpatialRecon_PushFrame(session, &frame);
        R += "[复测] 启动前推帧#0 => " + StatusName(ret) + "\n";
        ret = HMS_SpatialRecon_StartSession(session, nullptr, OnReconFinished);
        R += "[复测] StartSession => " + StatusName(ret) + "\n";
        float progress = -1.0f;
        HMS_SpatialReconStage stage = SPATIAL_RECON_STAGE_UNKNOWN;
        HMS_SpatialReconStatus gp = HMS_SpatialRecon_GetProgress(session, &progress, &stage);
        R += "[复测] 启动后立即 GetProgress => " + StatusName(gp) + " progress=" +
             std::to_string(progress) + " stage=" + StageName(stage) + "\n";
        FillRetestFrame(frame, 1);
        ret = HMS_SpatialRecon_PushFrame(session, &frame);
        R += "[复测] 启动后~0s推帧#1 => " + StatusName(ret) + "\n";
        sleep(3);
        gp = HMS_SpatialRecon_GetProgress(session, &progress, &stage);
        R += "[复测] +3s GetProgress => " + StatusName(gp) + " progress=" +
             std::to_string(progress) + " stage=" + StageName(stage) + "\n";
        FillRetestFrame(frame, 2);
        ret = HMS_SpatialRecon_PushFrame(session, &frame);
        R += "[复测] 启动后~3s推帧#2 => " + StatusName(ret) + "\n";
        sleep(10);
        gp = HMS_SpatialRecon_GetProgress(session, &progress, &stage);
        R += "[复测] +13s GetProgress => " + StatusName(gp) + " progress=" +
             std::to_string(progress) + " stage=" + StageName(stage) + "\n";
        FillRetestFrame(frame, 3);
        ret = HMS_SpatialRecon_PushFrame(session, &frame);
        R += "[复测] 启动后~13s推帧#3 => " + StatusName(ret) + "\n";
        R += "[复测] " + WaitCallbackChange(45000) + "\n";
        gp = HMS_SpatialRecon_GetProgress(session, &progress, &stage);
        R += "[复测] 回调后 GetProgress => " + StatusName(gp) + " progress=" +
             std::to_string(progress) + " stage=" + StageName(stage) + "\n";
    } else if (ctx->mode == 2) {
        // 观察项#7：三种会话状态下 SaveResultToFile 返回码
        HMS_SpatialRecon_ModelWriteInfo info;
        info.longitude = 116.4f;
        info.latitude = 39.9f;
        info.audioFile = nullptr;
        info.modelFile = ctx->modelFile.c_str();
        info.modelFormat = SPATIAL_RECON_OUTPUT_FORMAT_MP4;
        ret = HMS_SpatialRecon_SaveResultToFile(session, &info, nullptr);
        R += "[复测] 状态A(未StartSession) SaveResultToFile => " + StatusName(ret) + "\n";
        HMS_SpatialRecon_DataFrame frame;
        for (int i = 0; i < 3; i++) {
            FillRetestFrame(frame, i);
            ret = HMS_SpatialRecon_PushFrame(session, &frame);
            R += "[复测] 预推帧#" + std::to_string(i) + " => " + StatusName(ret) + "\n";
        }
        ret = HMS_SpatialRecon_StartSession(session, nullptr, OnReconFinished);
        R += "[复测] StartSession => " + StatusName(ret) + "\n";
        ret = HMS_SpatialRecon_SaveResultToFile(session, &info, nullptr);
        R += "[复测] 状态B(启动后构建中) SaveResultToFile => " + StatusName(ret) + "\n";
        R += "[复测] " + WaitCallbackChange(60000) + "\n";
        ret = HMS_SpatialRecon_SaveResultToFile(session, &info, nullptr);
        R += "[复测] 状态C(回调后) SaveResultToFile => " + StatusName(ret) + "\n";
        sleep(2);
        R += "[复测] " + WaitCallbackChange(3000) + "\n";
    } else if (ctx->mode == 3) {
        // 观察项#8：NG 注册后回调归属（StartSession 不传旧回调；保存显式传旧回调）
        NgRegisterFunc registerFn = ResolveNgRegisterFunc();
        if (registerFn == nullptr) {
            R += "[复测] dlsym 未解析到 NG 符号，中止\n";
        } else {
            ret = registerFn(session, OnNgCallback, nullptr);
            R += "[复测] RegisterNGCallbackFunc => " + StatusName(ret) + "\n";
            ret = HMS_SpatialRecon_StartSession(session, nullptr, nullptr); // 不传旧回调
            R += "[复测] StartSession(nullptr旧回调) => " + StatusName(ret) + "\n";
            R += "[复测] 等待重建结束: " + WaitCallbackChange(60000) + "\n";
            HMS_SpatialRecon_ModelWriteInfo info;
            info.longitude = 116.4f;
            info.latitude = 39.9f;
            info.audioFile = nullptr;
            info.modelFile = ctx->modelFile.c_str();
            info.modelFormat = SPATIAL_RECON_OUTPUT_FORMAT_PLY;
            ret = HMS_SpatialRecon_SaveResultToFile(session, &info, OnReconFinished); // 显式传旧回调
            R += "[复测] SaveResultToFile(显式旧回调) => " + StatusName(ret) + "\n";
            R += "[复测] 等待保存结束: " + WaitCallbackChange(60000) + "\n";
        }
    }
    ret = HMS_SpatialRecon_DestroySession(session);
    g_session = nullptr;
    R += "[复测] DestroySession => " + StatusName(ret) + "\n";
}

static void RetestComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<RetestCtx *>(data);
    napi_value result = nullptr;
    napi_create_string_utf8(env, ctx->report.c_str(), ctx->report.size(), &result);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value StartRetest(napi_env env, napi_callback_info info)
{
    size_t argc = 3;
    napi_value args[3] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto *ctx = new RetestCtx();
    napi_get_value_int32(env, args[0], &ctx->mode);
    char buf[512] = {0};
    size_t len = 0;
    napi_get_value_string_utf8(env, args[1], buf, sizeof(buf) - 1, &len);
    ctx->workPath = buf;
    char buf2[512] = {0};
    if (argc > 2) {
        napi_get_value_string_utf8(env, args[2], buf2, sizeof(buf2) - 1, &len);
        ctx->modelFile = buf2;
    }
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "retestWorker", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, RetestExecute, RetestComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

EXTERN_C_START
static napi_value Init(napi_env env, napi_value exports)
{
    napi_property_descriptor desc[] = {
        {"isSupportGs", nullptr, IsSupportGs, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"createSession", nullptr, CreateSession, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"pushSyntheticFrames", nullptr, PushSyntheticFrames, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"pushInvalidFrame", nullptr, PushInvalidFrame, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"pushZeroSizeFrame", nullptr, PushZeroSizeFrame, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"startSessionNoSave", nullptr, StartSessionNoSave, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"startSessionAutoSave", nullptr, StartSessionAutoSave, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"registerNgCallback", nullptr, RegisterNgCallback, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"unregisterNgCallback", nullptr, UnregisterNgCallback, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"setRunningMode", nullptr, SetRunningMode, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getProgress", nullptr, GetProgress, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"pauseSession", nullptr, PauseSession, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"resumeSession", nullptr, ResumeSession, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"saveResultToFile", nullptr, SaveResultToFile, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"destroySession", nullptr, DestroySession, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"arEnginePushFrames", nullptr, ArEnginePushFrames, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getLastCallbackStatus", nullptr, GetLastCallbackStatus, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"startRetest", nullptr, StartRetest, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
    return exports;
}
EXTERN_C_END

static napi_module demoModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "recon",
    .nm_priv = ((void *)0),
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterReconModule(void)
{
    napi_module_register(&demoModule);
}
