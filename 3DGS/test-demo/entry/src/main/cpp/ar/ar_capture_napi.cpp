/*
 * Spatial Recon Kit（3DGS端侧重建）AR Engine 数据帧接入验证库（SR-S003）。
 * 依据本轮冻结官网快照《重建三维场景（C/C++）》与《spatial_recon_interface.h》实现：
 * - AR 会话按示例创建与配置：ARSession_Create → ARConfig_Create → SetPreviewSize(1080,1440)
 *   → SetUpdateMode(LATEST) → SetFocusMode(AUTO) → ARSession_Configure → ARConfig_Destroy → ARFrame_Create
 * - 每帧先 HMS_AREngine_ARSession_Update 更新 AR 引擎计算结果，再 HMS_SpatialRecon_PushARFrame 推入
 * - 逐帧记录相机图像尺寸、跟踪状态与推帧返回码，用于定位推帧失败原因
 * - 不再推帧后 ARFrame_Destroy / ARSession_Destroy 释放 AR Engine 资源
 */
#include "napi/native_api.h"
#include "spatial/spatial_recon_interface.h"
#include "ar/ar_engine_core.h"
#include <hilog/log.h>
#include <sys/stat.h>
#include <unistd.h>
#include <atomic>
#include <chrono>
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

namespace {
constexpr uint32_t FRAME_WIDTH = 1080;
constexpr uint32_t FRAME_HEIGHT = 1440;

HMS_SpatialRecon_Session *g_session = nullptr;
std::mutex g_mutex;
std::atomic<bool> g_stop(false);
std::atomic<int32_t> g_finishedCount(0);
std::atomic<int32_t> g_lastStatus(-1);

void OnTaskFinished(HMS_SpatialReconStatus status)
{
    g_lastStatus = static_cast<int32_t>(status);
    g_finishedCount++;
    LOGI("OnTaskFinished status=%{public}d count=%{public}d", static_cast<int>(status),
        g_finishedCount.load());
}

std::string ReconStatusName(HMS_SpatialReconStatus s)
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

std::string ArStatusName(AREngine_ARStatus s)
{
    switch (s) {
        case ARENGINE_SUCCESS: return "SUCCESS(0)";
        case ARENGINE_ERROR_PERMISSION_NOT_GRANTED: return "PERMISSION_NOT_GRANTED(201)";
        case ARENGINE_ERROR_INVALID_ARGUMENT: return "INVALID_ARGUMENT(401)";
        case ARENGINE_ERROR_DEVICE_NOT_SUPPORTED: return "DEVICE_NOT_SUPPORTED(801)";
        case ARENGINE_ERROR_FATAL: return "FATAL(1009200001)";
        case ARENGINE_ERROR_SESSION_PAUSED: return "SESSION_PAUSED(1009200002)";
        case ARENGINE_ERROR_NOT_TRACKING: return "NOT_TRACKING(1009200004)";
        case ARENGINE_ERROR_UNSUPPORTED_CONFIGURATION: return "UNSUPPORTED_CONFIGURATION(1009200007)";
        case ARENGINE_ERROR_NOT_AVAILABLE: return "NOT_AVAILABLE(1009200009)";
        case ARENGINE_ERROR_CAMERA_NOT_AVAILABLE: return "CAMERA_NOT_AVAILABLE(1009200010)";
        default: return "code(" + std::to_string(static_cast<int>(s)) + ")";
    }
}

std::string TrackingName(AREngine_ARTrackingState t)
{
    switch (t) {
        case ARENGINE_TRACKING_STATE_TRACKING: return "TRACKING(0)";
        case ARENGINE_TRACKING_STATE_PAUSED: return "PAUSED(1)";
        case ARENGINE_TRACKING_STATE_STOPPED: return "STOPPED(2)";
        default: return "code(" + std::to_string(static_cast<int>(t)) + ")";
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

std::string ReadString(napi_env env, napi_value value)
{
    char buf[512] = {0};
    size_t len = 0;
    if (value != nullptr) {
        napi_get_value_string_utf8(env, value, buf, sizeof(buf) - 1, &len);
    }
    return std::string(buf);
}

int32_t ReadInt32(napi_env env, napi_value value, int32_t fallback)
{
    int32_t out = fallback;
    if (value != nullptr) {
        napi_get_value_int32(env, value, &out);
    }
    return out;
}

bool ReadBool(napi_env env, napi_value value, bool fallback)
{
    bool out = fallback;
    if (value != nullptr) {
        napi_get_value_bool(env, value, &out);
    }
    return out;
}

int32_t ReadPropInt32(napi_env env, napi_value obj, const char *key, int32_t fallback)
{
    napi_value value = nullptr;
    bool has = false;
    napi_has_named_property(env, obj, key, &has);
    if (!has) {
        return fallback;
    }
    napi_get_named_property(env, obj, key, &value);
    return ReadInt32(env, value, fallback);
}

bool ReadPropBool(napi_env env, napi_value obj, const char *key, bool fallback)
{
    napi_value value = nullptr;
    bool has = false;
    napi_has_named_property(env, obj, key, &has);
    if (!has) {
        return fallback;
    }
    napi_get_named_property(env, obj, key, &value);
    return ReadBool(env, value, fallback);
}

HMS_SpatialReconOutputFormat ParseFormat(const std::string &format)
{
    return format == "ply" ? SPATIAL_RECON_OUTPUT_FORMAT_PLY : SPATIAL_RECON_OUTPUT_FORMAT_MP4;
}

void BuildWriteInfo(HMS_SpatialRecon_ModelWriteInfo &info, const std::string &modelFile,
    const std::string &format)
{
    info.longitude = 116.4f;
    info.latitude = 39.9f;
    info.audioFile = nullptr;
    info.modelFile = modelFile.c_str();
    info.modelFormat = ParseFormat(format);
}
}

// SR-S003 前置：先用 HMS_SpatialRecon_IsSupport(SPATIAL_RECON_MODEL_TYPE_GS) 确认设备支持
static napi_value IsSupportGs(napi_env env, napi_callback_info info)
{
    (void)info;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_IsSupport(SPATIAL_RECON_MODEL_TYPE_GS);
    LOGI("[arcap] IsSupport ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

static napi_value CreateSession(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const std::string workPath = ReadString(env, args[0]);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session != nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_BUILDING));
    }
    HMS_SpatialRecon_Session *session = nullptr;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_CreateSession(SPATIAL_RECON_MODEL_TYPE_GS, workPath.c_str(),
        &session);
    LOGI("[arcap] CreateSession ret=%{public}d", static_cast<int>(ret));
    if (ret == SPATIAL_RECON_STATUS_SUCCESS && session != nullptr) {
        g_session = session;
        g_finishedCount = 0;
        g_lastStatus = -1;
    }
    return CreateNumber(env, static_cast<double>(ret));
}

static napi_value DestroySession(napi_env env, napi_callback_info info)
{
    (void)info;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_DestroySession(g_session);
    g_session = nullptr;
    LOGI("[arcap] DestroySession ret=%{public}d", static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

// SR-S003：AR Engine 帧采集与推帧。policy: 0=全部非重复更新帧都推入；1=仅推入 1080x1440 图像帧；
// 2=仅推入 1080x1440 且跟踪状态为 TRACKING 的帧。
struct CaptureCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    int32_t frameCount = 30;
    uint32_t previewW = FRAME_WIDTH;
    uint32_t previewH = FRAME_HEIGHT;
    bool push = true;
    int32_t intervalMs = 100;
    int32_t policy = 0;
    double arCreate = -1.0;
    double arPreviewSize = -1.0;
    double arConfigure = -1.0;
    double arResume = -1.0;
    double arFrameCreate = -1.0;
    int32_t camImageW = -1;
    int32_t camImageH = -1;
    int32_t camTextureW = -1;
    int32_t camTextureH = -1;
    int32_t updated = 0;
    int32_t pushAttempts = 0;
    int32_t pushed = 0;
    int32_t pushFailed = 0;
    int32_t duplicates = 0;
    int32_t skipped = 0;
    int32_t lastPushStatus = -1;
    int32_t firstPushOkIndex = -1;
    int32_t lastImageW = -1;
    int32_t lastImageH = -1;
    int32_t lastTracking = -1;
    int32_t lastFormat = -1;
    int64_t updateMs = 0;
    int64_t pushMs = 0;
    std::string report;
};

static void CaptureExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<CaptureCtx *>(data);
    g_stop = false;
    auto line = [ctx](const std::string &s) {
        ctx->report += s + "\n";
        LOGI("%{public}s", s.c_str());
    };
    if (ctx->push && g_session == nullptr) {
        line("[AR] 会话未创建，无法推帧（先创建会话）");
        return;
    }
    AREngine_ARSession *arSession = nullptr;
    AREngine_ARFrame *arFrame = nullptr;
    AREngine_ARStatus st = HMS_AREngine_ARSession_Create(nullptr, nullptr, &arSession);
    ctx->arCreate = static_cast<double>(st);
    line("[AR] ARSession_Create => " + ArStatusName(st));
    if (st != ARENGINE_SUCCESS || arSession == nullptr) {
        return;
    }
    AREngine_ARConfig *arConfig = nullptr;
    st = HMS_AREngine_ARConfig_Create(arSession, &arConfig);
    line("[AR] ARConfig_Create => " + ArStatusName(st));
    st = HMS_AREngine_ARConfig_SetPreviewSize(arSession, arConfig, ctx->previewW, ctx->previewH);
    ctx->arPreviewSize = static_cast<double>(st);
    line("[AR] SetPreviewSize(" + std::to_string(ctx->previewW) + "," + std::to_string(ctx->previewH) +
        ") => " + ArStatusName(st));
    st = HMS_AREngine_ARConfig_SetUpdateMode(arSession, arConfig, ARENGINE_UPDATE_MODE_LATEST);
    line("[AR] SetUpdateMode(LATEST) => " + ArStatusName(st));
    st = HMS_AREngine_ARConfig_SetFocusMode(arSession, arConfig, ARENGINE_FOCUS_MODE_AUTO);
    line("[AR] SetFocusMode(AUTO) => " + ArStatusName(st));
    st = HMS_AREngine_ARSession_Configure(arSession, arConfig);
    ctx->arConfigure = static_cast<double>(st);
    line("[AR] ARSession_Configure => " + ArStatusName(st));
    HMS_AREngine_ARConfig_Destroy(arConfig);
    // 新会话处于暂停态，Resume 后 ARSession_Update 才返回成功
    st = HMS_AREngine_ARSession_Resume(arSession);
    ctx->arResume = static_cast<double>(st);
    line("[AR] ARSession_Resume => " + ArStatusName(st));
    st = HMS_AREngine_ARFrame_Create(arSession, &arFrame);
    ctx->arFrameCreate = static_cast<double>(st);
    line("[AR] ARFrame_Create => " + ArStatusName(st));
    if (st != ARENGINE_SUCCESS || arFrame == nullptr) {
        HMS_AREngine_ARSession_Destroy(arSession);
        return;
    }
    int64_t lastTs = -1;
    bool camConfigLogged = false;
    int32_t imageOk = 0;
    for (int32_t i = 0; i < ctx->frameCount && !g_stop.load(); i++) {
        auto t0 = std::chrono::steady_clock::now();
        st = HMS_AREngine_ARSession_Update(arSession, arFrame);
        ctx->updateMs += std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0)
            .count();
        if (st != ARENGINE_SUCCESS) {
            if (i < 5) {
                line("[AR] F#" + std::to_string(i) + " ARSession_Update => " + ArStatusName(st));
            }
            usleep(33 * 1000);
            continue;
        }
        ctx->updated++;
        int32_t w = -1;
        int32_t h = -1;
        int32_t fmt = -1;
        int32_t trk = -1;
        int64_t ts = -1;
        AREngine_ARImage *image = nullptr;
        AREngine_ARStatus ist = HMS_AREngine_ARFrame_AcquireCameraImage(arSession, arFrame, &image);
        if (ist == ARENGINE_SUCCESS && image != nullptr) {
            AREngine_ARImageFormat format = ARENGINE_IMAGE_UNKNOWN;
            HMS_AREngine_ARImage_GetWidth(arSession, image, &w);
            HMS_AREngine_ARImage_GetHeight(arSession, image, &h);
            HMS_AREngine_ARImage_GetFormat(arSession, image, &format);
            HMS_AREngine_ARImage_GetTimestamp(arSession, image, &ts);
            fmt = static_cast<int32_t>(format);
            HMS_AREngine_ARImage_Release(image);
        }
        AREngine_ARCamera *camera = nullptr;
        AREngine_ARStatus cst = HMS_AREngine_ARFrame_AcquireCamera(arSession, arFrame, &camera);
        if (cst == ARENGINE_SUCCESS && camera != nullptr) {
            AREngine_ARTrackingState state = ARENGINE_TRACKING_STATE_PAUSED;
            HMS_AREngine_ARCamera_GetTrackingState(arSession, camera, &state);
            trk = static_cast<int32_t>(state);
            HMS_AREngine_ARCamera_Release(camera);
        }
        if (!camConfigLogged) {
            camConfigLogged = true;
            AREngine_ARCameraConfig *camConfig = nullptr;
            if (HMS_AREngine_ARCameraConfig_Create(arSession, &camConfig) == ARENGINE_SUCCESS &&
                camConfig != nullptr) {
                cst = HMS_AREngine_ARSession_GetCameraConfig(arSession, camConfig);
                if (cst == ARENGINE_SUCCESS) {
                    HMS_AREngine_ARCameraConfig_GetImageDimensions(arSession, camConfig, &ctx->camImageW,
                        &ctx->camImageH);
                    HMS_AREngine_ARCameraConfig_GetTextureDimensions(arSession, camConfig, &ctx->camTextureW,
                        &ctx->camTextureH);
                }
                line("[AR] GetCameraConfig => " + ArStatusName(cst) + " image=" +
                    std::to_string(ctx->camImageW) + "x" + std::to_string(ctx->camImageH) + " texture=" +
                    std::to_string(ctx->camTextureW) + "x" + std::to_string(ctx->camTextureH));
                HMS_AREngine_ARCameraConfig_Destroy(camConfig);
            }
        }
        const bool imageValid = (w == static_cast<int32_t>(FRAME_WIDTH) && h == static_cast<int32_t>(FRAME_HEIGHT));
        if (imageValid) {
            imageOk++;
        }
        const bool duplicate = (ts == lastTs);
        if (!duplicate) {
            lastTs = ts;
        }
        ctx->lastImageW = w;
        ctx->lastImageH = h;
        ctx->lastTracking = trk;
        ctx->lastFormat = fmt;
        std::string frameLine = "[AR] F#" + std::to_string(i) + " Update=OK img=" + std::to_string(w) + "x" +
            std::to_string(h) + " fmt=" + std::to_string(fmt) + " trk=" + std::to_string(trk) + " imgRet=" +
            std::to_string(static_cast<int>(ist));
        bool doPush = ctx->push && !duplicate;
        if (ctx->push && duplicate) {
            ctx->duplicates++;
        }
        if (doPush && ctx->policy >= 1 && !imageValid) {
            doPush = false;
            ctx->skipped++;
        }
        if (doPush && ctx->policy >= 2 && trk != static_cast<int32_t>(ARENGINE_TRACKING_STATE_TRACKING)) {
            doPush = false;
            ctx->skipped++;
        }
        if (doPush) {
            auto p0 = std::chrono::steady_clock::now();
            HMS_SpatialReconStatus pr = HMS_SpatialRecon_PushARFrame(g_session, arSession, arFrame);
            int64_t cost = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now() - p0).count();
            ctx->pushMs += cost;
            ctx->pushAttempts++;
            ctx->lastPushStatus = static_cast<int32_t>(pr);
            if (pr == SPATIAL_RECON_STATUS_SUCCESS) {
                ctx->pushed++;
                if (ctx->firstPushOkIndex < 0) {
                    ctx->firstPushOkIndex = i;
                }
            } else {
                ctx->pushFailed++;
            }
            frameLine += " PushARFrame=" + ReconStatusName(pr) + "(" + std::to_string(cost) + "ms)";
            if (ctx->pushed <= 5 || pr != SPATIAL_RECON_STATUS_SUCCESS || (i % 30) == 0) {
                line(frameLine);
            }
        } else if (i < 8 || (i % 30) == 0) {
            line(frameLine + (duplicate ? " (重复时间戳，跳过)" : " (不推帧)"));
        }
        if (ctx->intervalMs > 0) {
            usleep(static_cast<useconds_t>(ctx->intervalMs) * 1000);
        }
    }
    // 不再需要推入数据帧后，释放 AR Engine 资源
    HMS_AREngine_ARFrame_Destroy(arFrame);
    HMS_AREngine_ARSession_Destroy(arSession);
    line("[AR] 汇总: 更新成功=" + std::to_string(ctx->updated) + " 图像1080x1440帧=" + std::to_string(imageOk) +
        " 重复=" + std::to_string(ctx->duplicates) + " 推帧尝试=" + std::to_string(ctx->pushAttempts) +
        " 推帧成功=" + std::to_string(ctx->pushed) + " 推帧失败=" + std::to_string(ctx->pushFailed) +
        " 策略跳过=" + std::to_string(ctx->skipped) + " Update耗时=" + std::to_string(ctx->updateMs) +
        "ms Push耗时=" + std::to_string(ctx->pushMs) + "ms" + (g_stop.load() ? " (已手动停止)" : ""));
}

static void CaptureComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<CaptureCtx *>(data);
    napi_value result = nullptr;
    napi_create_object(env, &result);
    SetNumberProp(env, result, "arCreate", ctx->arCreate);
    SetNumberProp(env, result, "arPreviewSize", ctx->arPreviewSize);
    SetNumberProp(env, result, "arConfigure", ctx->arConfigure);
    SetNumberProp(env, result, "arResume", ctx->arResume);
    SetNumberProp(env, result, "arFrameCreate", ctx->arFrameCreate);
    SetNumberProp(env, result, "camImageW", ctx->camImageW);
    SetNumberProp(env, result, "camImageH", ctx->camImageH);
    SetNumberProp(env, result, "camTextureW", ctx->camTextureW);
    SetNumberProp(env, result, "camTextureH", ctx->camTextureH);
    SetNumberProp(env, result, "updated", ctx->updated);
    SetNumberProp(env, result, "pushAttempts", ctx->pushAttempts);
    SetNumberProp(env, result, "pushed", ctx->pushed);
    SetNumberProp(env, result, "pushFailed", ctx->pushFailed);
    SetNumberProp(env, result, "duplicates", ctx->duplicates);
    SetNumberProp(env, result, "skipped", ctx->skipped);
    SetNumberProp(env, result, "lastPushStatus", ctx->lastPushStatus);
    SetNumberProp(env, result, "firstPushOkIndex", ctx->firstPushOkIndex);
    SetNumberProp(env, result, "lastImageW", ctx->lastImageW);
    SetNumberProp(env, result, "lastImageH", ctx->lastImageH);
    SetNumberProp(env, result, "lastTracking", ctx->lastTracking);
    SetStringProp(env, result, "report", ctx->report);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value Capture(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    napi_value opts = (argc > 0) ? args[0] : nullptr;
    auto *ctx = new CaptureCtx();
    ctx->frameCount = ReadPropInt32(env, opts, "frameCount", ctx->frameCount);
    ctx->previewW = static_cast<uint32_t>(ReadPropInt32(env, opts, "previewW", static_cast<int32_t>(ctx->previewW)));
    ctx->previewH = static_cast<uint32_t>(ReadPropInt32(env, opts, "previewH", static_cast<int32_t>(ctx->previewH)));
    ctx->push = ReadPropBool(env, opts, "push", ctx->push);
    ctx->intervalMs = ReadPropInt32(env, opts, "intervalMs", ctx->intervalMs);
    ctx->policy = ReadPropInt32(env, opts, "policy", ctx->policy);
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "arCapture", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, CaptureExecute, CaptureComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

static napi_value StopCapture(napi_env env, napi_callback_info info)
{
    (void)info;
    g_stop = true;
    return CreateNumber(env, 1);
}

// StartSession：modelFile 非空时 writeInfo 非空，重建结束后按配置自动保存；为空时不自动保存
static napi_value StartRecon(napi_env env, napi_callback_info info)
{
    size_t argc = 2;
    napi_value args[2] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const std::string modelFile = ReadString(env, args[0]);
    const std::string format = argc > 1 ? ReadString(env, args[1]) : "ply";
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = SPATIAL_RECON_STATUS_SUCCESS;
    g_finishedCount = 0;
    g_lastStatus = -1;
    if (modelFile.empty()) {
        ret = HMS_SpatialRecon_StartSession(g_session, nullptr, OnTaskFinished);
        LOGI("[arcap] StartSession(writeInfo=null) ret=%{public}d", static_cast<int>(ret));
    } else {
        HMS_SpatialRecon_ModelWriteInfo writeInfo;
        BuildWriteInfo(writeInfo, modelFile, format);
        ret = HMS_SpatialRecon_StartSession(g_session, &writeInfo, OnTaskFinished);
        LOGI("[arcap] StartSession(writeInfo=%{public}s,%{public}s) ret=%{public}d", modelFile.c_str(),
            format.c_str(), static_cast<int>(ret));
    }
    return CreateNumber(env, static_cast<double>(ret));
}

static napi_value SetRunningMode(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const int32_t mode = ReadInt32(env, args[0], 0);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_SetRunningMode(g_session,
        mode == 1 ? SPATIAL_RECON_RUNNING_BACKGROUND_MODE : SPATIAL_RECON_RUNNING_FOREGROUND_MODE);
    LOGI("[arcap] SetRunningMode(%{public}d) ret=%{public}d", mode, static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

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

static napi_value SaveResultToFile(napi_env env, napi_callback_info info)
{
    size_t argc = 2;
    napi_value args[2] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const std::string modelFile = ReadString(env, args[0]);
    const std::string format = argc > 1 ? ReadString(env, args[1]) : "ply";
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        return CreateNumber(env, static_cast<double>(SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED));
    }
    HMS_SpatialRecon_ModelWriteInfo writeInfo;
    BuildWriteInfo(writeInfo, modelFile, format);
    g_finishedCount = 0;
    g_lastStatus = -1;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_SaveResultToFile(g_session, &writeInfo, OnTaskFinished);
    LOGI("[arcap] SaveResultToFile(%{public}s) ret=%{public}d", modelFile.c_str(), static_cast<int>(ret));
    return CreateNumber(env, static_cast<double>(ret));
}

static napi_value GetTaskState(napi_env env, napi_callback_info info)
{
    (void)info;
    napi_value result = nullptr;
    napi_create_object(env, &result);
    SetNumberProp(env, result, "finishedCount", static_cast<double>(g_finishedCount.load()));
    SetNumberProp(env, result, "lastStatus", static_cast<double>(g_lastStatus.load()));
    return result;
}

// 轮询 GetProgress 直到任务结束回调或超时，返回进度时间线
struct WaitCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    int32_t timeoutMs = 60000;
    std::string report;
};

static void WaitExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<WaitCtx *>(data);
    const int32_t baseline = g_finishedCount.load();
    int32_t waited = 0;
    bool finished = false;
    while (waited < ctx->timeoutMs && !g_stop.load()) {
        float progress = 0.0f;
        HMS_SpatialReconStage stage = SPATIAL_RECON_STAGE_UNKNOWN;
        HMS_SpatialReconStatus ret = SPATIAL_RECON_STATUS_STAGE_NOT_INITIALIZED;
        {
            std::lock_guard<std::mutex> lock(g_mutex);
            if (g_session != nullptr) {
                ret = HMS_SpatialRecon_GetProgress(g_session, &progress, &stage);
            }
        }
        if (waited % 2000 == 0) {
            std::string l = "[WAIT] +" + std::to_string(waited / 1000) + "s GetProgress => " +
                ReconStatusName(ret) + " progress=" + std::to_string(progress) + " stage=" + StageName(stage);
            ctx->report += l + "\n";
            LOGI("%{public}s", l.c_str());
        }
        if (g_finishedCount.load() != baseline) {
            finished = true;
            break;
        }
        usleep(500 * 1000);
        waited += 500;
    }
    std::string tail = finished ? "[WAIT] 任务结束回调触发: " +
        ReconStatusName(static_cast<HMS_SpatialReconStatus>(g_lastStatus.load())) : "[WAIT] 等待" +
        std::to_string(ctx->timeoutMs) + "ms 无结束回调";
    ctx->report += tail + "\n";
    LOGI("%{public}s", tail.c_str());
}

static void WaitComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<WaitCtx *>(data);
    napi_value result = nullptr;
    napi_create_string_utf8(env, ctx->report.c_str(), ctx->report.size(), &result);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value WaitTask(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto *ctx = new WaitCtx();
    ctx->timeoutMs = ReadInt32(env, args[0], ctx->timeoutMs);
    g_stop = false;
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "waitTask", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, WaitExecute, WaitComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

// GetRefinedFrame：从索引 0 起递增遍历优化后的相机帧，直到无法获取
struct RefinedCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    std::string report;
};

static void RefinedExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<RefinedCtx *>(data);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_session == nullptr) {
        ctx->report = "[REFINED] 会话未创建";
        return;
    }
    int32_t count = 0;
    int64_t firstTs = 0;
    int64_t lastTs = 0;
    HMS_SpatialReconStatus firstRet = SPATIAL_RECON_STATUS_SUCCESS;
    bool imageNull = true;
    int32_t width = 0;
    int32_t height = 0;
    float focalX = 0.0f;
    while (count < 100000) {
        HMS_SpatialRecon_DataFrame frame = {};
        HMS_SpatialReconStatus ret = HMS_SpatialRecon_GetRefinedFrame(g_session, count, &frame);
        if (count == 0) {
            firstRet = ret;
        }
        if (ret != SPATIAL_RECON_STATUS_SUCCESS) {
            ctx->report += "[REFINED] GetRefinedFrame(#" + std::to_string(count) + ") => " + ReconStatusName(ret) + "\n";
            break;
        }
        if (count == 0) {
            firstTs = frame.timestamp;
            width = frame.imageWidth;
            height = frame.imageHeight;
            focalX = frame.focalX;
        }
        lastTs = frame.timestamp;
        imageNull = imageNull && (frame.imageData == nullptr);
        count++;
    }
    std::string l = "[REFINED] 优化帧数量=" + std::to_string(count) + " 首帧返回=" + ReconStatusName(firstRet) +
        " 首帧尺寸=" + std::to_string(width) + "x" + std::to_string(height) + " focalX=" + std::to_string(focalX) +
        " 时间戳=" + std::to_string(firstTs) + "~" + std::to_string(lastTs) + " imageData全为null=" +
        (imageNull ? "是" : "否");
    ctx->report += l + "\n";
    LOGI("%{public}s", l.c_str());
}

static void RefinedComplete(napi_env env, napi_status status, void *data)
{
    (void)status;
    auto *ctx = static_cast<RefinedCtx *>(data);
    napi_value result = nullptr;
    napi_create_string_utf8(env, ctx->report.c_str(), ctx->report.size(), &result);
    napi_resolve_deferred(env, ctx->deferred, result);
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

static napi_value GetRefinedFrames(napi_env env, napi_callback_info info)
{
    (void)info;
    auto *ctx = new RefinedCtx();
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "getRefinedFrames", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_async_work(env, nullptr, resourceName, RefinedExecute, RefinedComplete, ctx, &ctx->work);
    napi_queue_async_work(env, ctx->work);
    return promise;
}

static napi_value FileSize(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const std::string path = ReadString(env, args[0]);
    struct stat st;
    if (stat(path.c_str(), &st) != 0) {
        return CreateNumber(env, -1);
    }
    return CreateNumber(env, static_cast<double>(st.st_size));
}

// 受控重验：按官网时序逐项采样返回码（未启动时暂停/恢复/运行模式、启动后运行模式、暂停恢复、启动后推帧、未完成保存）
struct RetestCtx {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    std::string workPath;
    std::string modelFile;
    std::string report;
};

void FillSyntheticFrame(HMS_SpatialRecon_DataFrame &frame, std::vector<uint8_t> &rgb, int32_t seq)
{
    frame.focalX = 1000.0f;
    frame.focalY = 1000.0f;
    frame.principalX = FRAME_WIDTH / 2.0f;
    frame.principalY = FRAME_HEIGHT / 2.0f;
    for (size_t i = 0; i < 8; i++) {
        frame.distortionCoef[i] = 0.0f;
    }
    frame.imageWidth = static_cast<int32_t>(FRAME_WIDTH);
    frame.imageHeight = static_cast<int32_t>(FRAME_HEIGHT);
    frame.position[0] = seq * 0.05f;
    frame.position[1] = 0.0f;
    frame.position[2] = 0.0f;
    frame.rotation[0] = 0.0f;
    frame.rotation[1] = 0.0f;
    frame.rotation[2] = 0.0f;
    frame.rotation[3] = 1.0f;
    frame.timestamp = static_cast<int64_t>(seq) * 33333333LL;
    frame.imageData = rgb.data();
    frame.format = SPATIAL_RECON_IMAGEDATA_FORMAT_RGB;
}

static void RetestExecute(napi_env env, void *data)
{
    (void)env;
    auto *ctx = static_cast<RetestCtx *>(data);
    std::string &R = ctx->report;
    auto line = [&R](const std::string &s) {
        R += s + "\n";
    };
    HMS_SpatialRecon_Session *session = nullptr;
    HMS_SpatialReconStatus ret = HMS_SpatialRecon_CreateSession(SPATIAL_RECON_MODEL_TYPE_GS,
        ctx->workPath.c_str(), &session);
    line("[R] CreateSession => " + ReconStatusName(ret));
    if (ret != SPATIAL_RECON_STATUS_SUCCESS || session == nullptr) {
        return;
    }
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        g_session = session;
    }
    g_finishedCount = 0;
    g_lastStatus = -1;
    const int32_t baselineCb = g_finishedCount.load();
    auto cbState = [baselineCb]() -> std::string {
        return g_finishedCount.load() != baselineCb ? " [结束回调已触发]" : "";
    };
    auto progressLine = [session, &line](const std::string &prefix) {
        float progress = 0.0f;
        HMS_SpatialReconStage stage = SPATIAL_RECON_STAGE_UNKNOWN;
        HMS_SpatialReconStatus gp = HMS_SpatialRecon_GetProgress(session, &progress, &stage);
        line(prefix + "GetProgress => " + ReconStatusName(gp) + " progress=" + std::to_string(progress) +
            " stage=" + StageName(stage));
    };
    line("[R] 未启动: PauseSession => " + ReconStatusName(HMS_SpatialRecon_PauseSession(session)));
    line("[R] 未启动: ResumeSession => " + ReconStatusName(HMS_SpatialRecon_ResumeSession(session)));
    line("[R] 未启动: SetRunningMode(前台) => " +
        ReconStatusName(HMS_SpatialRecon_SetRunningMode(session, SPATIAL_RECON_RUNNING_FOREGROUND_MODE)));
    const size_t bufSize = static_cast<size_t>(FRAME_WIDTH) * FRAME_HEIGHT * 3;
    std::vector<uint8_t> rgb(bufSize, 0);
    for (int32_t y = 0; y < static_cast<int32_t>(FRAME_HEIGHT); y++) {
        for (int32_t x = 0; x < static_cast<int32_t>(FRAME_WIDTH); x++) {
            const size_t idx = (static_cast<size_t>(y) * FRAME_WIDTH + x) * 3;
            rgb[idx] = static_cast<uint8_t>(x % 256);
            rgb[idx + 1] = static_cast<uint8_t>(y % 256);
            rgb[idx + 2] = static_cast<uint8_t>((x / 4 + y / 4) % 256);
        }
    }
    HMS_SpatialRecon_DataFrame frame = {};
    for (int32_t i = 0; i < 5; i++) {
        FillSyntheticFrame(frame, rgb, i);
        line("[R] 启动前 PushFrame#" + std::to_string(i) + " => " +
            ReconStatusName(HMS_SpatialRecon_PushFrame(session, &frame)));
    }
    auto t0 = std::chrono::steady_clock::now();
    auto elapsed = [t0]() -> int64_t {
        return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    };
    auto waitUntil = [elapsed](int64_t atMs) {
        while (elapsed() < atMs) {
            usleep(20 * 1000);
        }
    };
    ret = HMS_SpatialRecon_StartSession(session, nullptr, OnTaskFinished);
    line("[R] StartSession(writeInfo=null) => " + ReconStatusName(ret));
    waitUntil(0);
    line("[R] +0ms SetRunningMode(前台) => " +
        ReconStatusName(HMS_SpatialRecon_SetRunningMode(session, SPATIAL_RECON_RUNNING_FOREGROUND_MODE)) +
        cbState());
    progressLine("[R] +0ms ");
    waitUntil(500);
    line("[R] +500ms SetRunningMode(前台) => " +
        ReconStatusName(HMS_SpatialRecon_SetRunningMode(session, SPATIAL_RECON_RUNNING_FOREGROUND_MODE)) +
        cbState());
    waitUntil(1000);
    line("[R] +1000ms ResumeSession(未暂停) => " + ReconStatusName(HMS_SpatialRecon_ResumeSession(session)) +
        cbState());
    waitUntil(1500);
    line("[R] +1500ms PauseSession => " + ReconStatusName(HMS_SpatialRecon_PauseSession(session)) + cbState());
    progressLine("[R] +1500ms ");
    waitUntil(2000);
    line("[R] +2000ms PauseSession(已暂停) => " + ReconStatusName(HMS_SpatialRecon_PauseSession(session)) +
        cbState());
    waitUntil(2500);
    line("[R] +2500ms SetRunningMode(后台) => " +
        ReconStatusName(HMS_SpatialRecon_SetRunningMode(session, SPATIAL_RECON_RUNNING_BACKGROUND_MODE)) +
        cbState());
    progressLine("[R] +2500ms ");
    waitUntil(3000);
    line("[R] +3000ms ResumeSession => " + ReconStatusName(HMS_SpatialRecon_ResumeSession(session)) + cbState());
    progressLine("[R] +3000ms ");
    waitUntil(4000);
    line("[R] +4000ms SetRunningMode(前台) => " +
        ReconStatusName(HMS_SpatialRecon_SetRunningMode(session, SPATIAL_RECON_RUNNING_FOREGROUND_MODE)) +
        cbState());
    waitUntil(6000);
    FillSyntheticFrame(frame, rgb, 10);
    line("[R] +6000ms PushFrame(启动后) => " + ReconStatusName(HMS_SpatialRecon_PushFrame(session, &frame)) +
        cbState());
    waitUntil(8000);
    HMS_SpatialRecon_ModelWriteInfo early = {};
    BuildWriteInfo(early, ctx->modelFile, "mp4");
    line("[R] +8000ms SaveResultToFile(构建未完成) => " +
        ReconStatusName(HMS_SpatialRecon_SaveResultToFile(session, &early, OnTaskFinished)) + cbState());
    int64_t waited = 8000;
    while (waited < 120000 && g_finishedCount.load() == baselineCb) {
        usleep(500 * 1000);
        waited += 500;
        if (waited % 5000 == 0) {
            progressLine("[R] +" + std::to_string(waited) + "ms ");
        }
    }
    line("[R] " + (g_finishedCount.load() != baselineCb
        ? "结束回调: " + ReconStatusName(static_cast<HMS_SpatialReconStatus>(g_lastStatus.load()))
        : "等待120s无结束回调"));
    progressLine("[R] 结束后 ");
    HMS_SpatialRecon_ModelWriteInfo after = {};
    BuildWriteInfo(after, ctx->modelFile, "ply");
    line("[R] 结束后 SaveResultToFile(PLY) => " +
        ReconStatusName(HMS_SpatialRecon_SaveResultToFile(session, &after, OnTaskFinished)));
    const int32_t beforeSave = g_finishedCount.load();
    int64_t saveWait = 0;
    while (saveWait < 15000 && g_finishedCount.load() == beforeSave) {
        usleep(500 * 1000);
        saveWait += 500;
    }
    line("[R] " + (g_finishedCount.load() != beforeSave
        ? "保存结束回调: " + ReconStatusName(static_cast<HMS_SpatialReconStatus>(g_lastStatus.load()))
        : "等待15s无保存结束回调"));
    ret = HMS_SpatialRecon_DestroySession(session);
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        g_session = nullptr;
    }
    line("[R] DestroySession => " + ReconStatusName(ret));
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

static napi_value RetestSession(napi_env env, napi_callback_info info)
{
    size_t argc = 2;
    napi_value args[2] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto *ctx = new RetestCtx();
    ctx->workPath = ReadString(env, args[0]);
    ctx->modelFile = ReadString(env, args[1]);
    napi_value promise = nullptr;
    napi_create_promise(env, &ctx->deferred, &promise);
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "retestSession", NAPI_AUTO_LENGTH, &resourceName);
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
        {"destroySession", nullptr, DestroySession, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"capture", nullptr, Capture, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"stopCapture", nullptr, StopCapture, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"startRecon", nullptr, StartRecon, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"setRunningMode", nullptr, SetRunningMode, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getProgress", nullptr, GetProgress, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"saveResultToFile", nullptr, SaveResultToFile, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getTaskState", nullptr, GetTaskState, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"waitTask", nullptr, WaitTask, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getRefinedFrames", nullptr, GetRefinedFrames, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"fileSize", nullptr, FileSize, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"retestSession", nullptr, RetestSession, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
    return exports;
}
EXTERN_C_END

static napi_module arCapModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "arcap",
    .nm_priv = ((void *)0),
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterArCapModule(void)
{
    napi_module_register(&arCapModule);
}
