#include "napi/native_api.h"

#include <ohaudiosuite/native_audio_suite_base.h>
#include <ohaudiosuite/native_audio_suite_engine.h>
#include <ohaudio/native_audiorenderer.h>
#include <ohaudio/native_audiostreambuilder.h>
#include <multimedia/native_audio_channel_layout.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

namespace {

const int32_t SAMPLE_RATE = 48000;
const int32_t CHANNEL_COUNT = 2;
const int32_t SAMPLE_S16LE_BYTES = 2;
const int32_t MS_PER_SECOND = 1000;
const int32_t RENDER_FRAME_DURATION_MS = 10;
const float SPACE_RENDER_RADIUS = 2.0f;
const float POSITION_ORIGIN = 0.0f;

void FillSinePcm(std::vector<uint8_t> &buffer, int32_t durationMs, double freqHz);

struct AudioDataInfo {
    std::vector<uint8_t> storage;
    uint8_t *buffer = nullptr;
    int32_t bufferSize = 0;
    int32_t totalWriteSize = 0;
    int32_t totalReadSize = 0;

    void LoadSine(int32_t durationMs, double freqHz)
    {
        FillSinePcm(storage, durationMs, freqHz);
        buffer = storage.data();
        bufferSize = static_cast<int32_t>(storage.size());
    }
};

struct RendererContext {
    OH_AudioSuitePipeline *pipeline = nullptr;
    std::atomic<bool> finishedFlag{false};
    std::atomic<int32_t> renderErrorCount{0};
    std::atomic<int32_t> renderFrameCount{0};
};

std::vector<std::string> g_logs;

void Log(const std::string &line)
{
    g_logs.push_back(line);
}

std::string ResultName(OH_AudioSuite_Result result)
{
    switch (result) {
        case AUDIOSUITE_SUCCESS:
            return "0 AUDIOSUITE_SUCCESS";
        case AUDIOSUITE_ERROR_INVALID_PARAM:
            return "1 AUDIOSUITE_ERROR_INVALID_PARAM";
        case AUDIOSUITE_ERROR_INVALID_STATE:
            return "2 AUDIOSUITE_ERROR_INVALID_STATE";
        case AUDIOSUITE_ERROR_SYSTEM:
            return "3 AUDIOSUITE_ERROR_SYSTEM";
        case AUDIOSUITE_ERROR_UNSUPPORTED_FORMAT:
            return "4 AUDIOSUITE_ERROR_UNSUPPORTED_FORMAT";
        case AUDIOSUITE_ERROR_ENGINE_NOT_EXIST:
            return "5 AUDIOSUITE_ERROR_ENGINE_NOT_EXIST";
        case AUDIOSUITE_ERROR_PIPELINE_NOT_EXIST:
            return "6 AUDIOSUITE_ERROR_PIPELINE_NOT_EXIST";
        case AUDIOSUITE_ERROR_NODE_NOT_EXIST:
            return "7 AUDIOSUITE_ERROR_NODE_NOT_EXIST";
        case AUDIOSUITE_ERROR_UNSUPPORTED_CONNECT:
            return "8 AUDIOSUITE_ERROR_UNSUPPORTED_CONNECT";
        case AUDIOSUITE_ERROR_UNSUPPORTED_OPERATION:
            return "9 AUDIOSUITE_ERROR_UNSUPPORTED_OPERATION";
        case AUDIOSUITE_ERROR_CREATED_EXCEED_SYSTEM_LIMITS:
            return "10 AUDIOSUITE_ERROR_CREATED_EXCEED_SYSTEM_LIMITS";
        case AUDIOSUITE_ERROR_REQUIRED_PARAMETERS_MISSING:
            return "11 AUDIOSUITE_ERROR_REQUIRED_PARAMETERS_MISSING";
        case AUDIOSUITE_ERROR_TIMEOUT:
            return "12 AUDIOSUITE_ERROR_TIMEOUT";
        case AUDIOSUITE_ERROR_MEMORY_ALLOC_FAILED:
            return "13 AUDIOSUITE_ERROR_MEMORY_ALLOC_FAILED";
        default:
            return std::to_string(static_cast<int32_t>(result));
    }
}

void FillSinePcm(std::vector<uint8_t> &buffer, int32_t durationMs, double freqHz)
{
    const int32_t totalSamples = SAMPLE_RATE * durationMs / MS_PER_SECOND;
    buffer.resize(static_cast<size_t>(totalSamples) * CHANNEL_COUNT * SAMPLE_S16LE_BYTES);
    int16_t *samples = reinterpret_cast<int16_t *>(buffer.data());
    const int32_t samplesPerChannel = totalSamples;
    for (int32_t i = 0; i < samplesPerChannel; i += 1) {
        double t = static_cast<double>(i) / SAMPLE_RATE;
        double value = 0.28 * std::sin(2.0 * M_PI * freqHz * t);
        int16_t pcm = static_cast<int16_t>(value * 32767.0);
        samples[i * CHANNEL_COUNT] = pcm;
        samples[i * CHANNEL_COUNT + 1] = pcm;
    }
}

int32_t InputNodeWriteDataCallBack(OH_AudioNode *audioNode, void *userData, void *audioData,
                                    int32_t audioDataSize, bool *finished)
{
    (void)audioNode;
    if ((userData == nullptr) || (audioData == nullptr) || (audioDataSize <= 0) || (finished == nullptr)) {
        return -1;
    }
    struct AudioDataInfo *info = static_cast<struct AudioDataInfo *>(userData);
    int32_t actualDataSize = std::min(audioDataSize, info->bufferSize - info->totalWriteSize);
    if (actualDataSize > 0) {
        std::copy(info->buffer + info->totalWriteSize, info->buffer + info->totalWriteSize + actualDataSize,
                  static_cast<uint8_t *>(audioData));
    }
    info->totalWriteSize += actualDataSize;
    if (info->totalWriteSize >= info->bufferSize) {
        *finished = true;
    }
    return actualDataSize;
}

int32_t SilenceInputCallback(OH_AudioNode *audioNode, void *userData, void *audioData,
                             int32_t audioDataSize, bool *finished)
{
    (void)audioNode;
    (void)userData;
    if ((audioData == nullptr) || (audioDataSize <= 0) || (finished == nullptr)) {
        return -1;
    }
    std::memset(audioData, 0, static_cast<size_t>(audioDataSize));
    *finished = false;
    return audioDataSize;
}

OH_AudioData_Callback_Result AudioRendererOnWriteData(OH_AudioRenderer *renderer, void *userData,
                                                      void *audioData, int32_t audioDataSize)
{
    (void)renderer;
    RendererContext *context = static_cast<RendererContext *>(userData);
    bool finishedFlag = false;
    int32_t writeSize = 0;
    OH_AudioSuite_Result result = OH_AudioSuiteEngine_RenderFrame(context->pipeline, audioData,
                                                                  audioDataSize, &writeSize, &finishedFlag);
    context->renderFrameCount.fetch_add(1);
    if (result != OH_AudioSuite_Result::AUDIOSUITE_SUCCESS) {
        context->renderErrorCount.fetch_add(1);
        return AUDIO_DATA_CALLBACK_RESULT_INVALID;
    }
    if (finishedFlag) {
        context->finishedFlag.store(true);
    }
    return AUDIO_DATA_CALLBACK_RESULT_VALID;
}

OH_AudioFormat MakeFormat(OH_AudioChannelLayout layout, uint32_t channelCount, OH_Audio_SampleFormat sampleFormat)
{
    OH_AudioFormat format;
    format.samplingRate = OH_Audio_SampleRate::SAMPLE_RATE_48000;
    format.channelLayout = layout;
    format.channelCount = channelCount;
    format.encodingType = OH_Audio_EncodingType::AUDIO_ENCODING_TYPE_RAW;
    format.sampleFormat = sampleFormat;
    return format;
}

struct SimpleChain {
    OH_AudioSuiteEngine *engine = nullptr;
    OH_AudioSuitePipeline *pipeline = nullptr;
    OH_AudioNodeBuilder *builder = nullptr;
    OH_AudioNode *inputNode = nullptr;
    OH_AudioNode *spaceNode = nullptr;
    OH_AudioNode *outputNode = nullptr;
    AudioDataInfo *inputInfo = nullptr;
    std::vector<uint8_t> inputBuffer;
};

bool BuildSimpleChain(SimpleChain &chain, OH_AudioSuite_PipelineWorkMode mode, OH_AudioFormat inputFormat,
                      AudioDataInfo *inputInfo, OH_InputNode_RequestDataCallback callback, OH_AudioFormat outputFormat,
                      const std::string &tag)
{
    OH_AudioSuite_Result result = OH_AudioSuiteEngine_Create(&chain.engine);
    Log("[" + tag + "] OH_AudioSuiteEngine_Create -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    result = OH_AudioSuiteEngine_CreatePipeline(chain.engine, &chain.pipeline, mode);
    Log("[" + tag + "] OH_AudioSuiteEngine_CreatePipeline -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    result = OH_AudioSuiteNodeBuilder_Create(&chain.builder);
    Log("[" + tag + "] OH_AudioSuiteNodeBuilder_Create -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    result = OH_AudioSuiteNodeBuilder_SetNodeType(chain.builder, OH_AudioNode_Type::INPUT_NODE_TYPE_DEFAULT);
    result = OH_AudioSuiteNodeBuilder_SetFormat(chain.builder, inputFormat);
    result = OH_AudioSuiteNodeBuilder_SetRequestDataCallback(chain.builder, callback,
                                                             inputInfo == nullptr ? nullptr : static_cast<void *>(inputInfo));
    result = OH_AudioSuiteEngine_CreateNode(chain.pipeline, chain.builder, &chain.inputNode);
    Log("[" + tag + "] CreateNode(input) -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    OH_AudioSuiteNodeBuilder_Reset(chain.builder);
    result = OH_AudioSuiteNodeBuilder_SetNodeType(chain.builder, OH_AudioNode_Type::EFFECT_NODE_TYPE_SPACE_RENDER);
    result = OH_AudioSuiteEngine_CreateNode(chain.pipeline, chain.builder, &chain.spaceNode);
    Log("[" + tag + "] CreateNode(EFFECT_NODE_TYPE_SPACE_RENDER) -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    OH_AudioSuiteNodeBuilder_Reset(chain.builder);
    result = OH_AudioSuiteNodeBuilder_SetNodeType(chain.builder, OH_AudioNode_Type::OUTPUT_NODE_TYPE_DEFAULT);
    result = OH_AudioSuiteNodeBuilder_SetFormat(chain.builder, outputFormat);
    result = OH_AudioSuiteEngine_CreateNode(chain.pipeline, chain.builder, &chain.outputNode);
    Log("[" + tag + "] CreateNode(output) -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return false;
    }
    result = OH_AudioSuiteNodeBuilder_Destroy(chain.builder);
    chain.builder = nullptr;
    Log("[" + tag + "] OH_AudioSuiteNodeBuilder_Destroy -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(chain.inputNode, chain.spaceNode);
    Log("[" + tag + "] ConnectNodes(input -> spaceRender) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(chain.spaceNode, chain.outputNode);
    Log("[" + tag + "] ConnectNodes(spaceRender -> output) -> " + ResultName(result));
    return true;
}

void DestroySimpleChain(SimpleChain &chain, const std::string &tag)
{
    if (chain.inputNode != nullptr) {
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_DestroyNode(chain.inputNode);
        Log("[" + tag + "] DestroyNode(input) -> " + ResultName(result));
        chain.inputNode = nullptr;
    }
    if (chain.spaceNode != nullptr) {
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_DestroyNode(chain.spaceNode);
        Log("[" + tag + "] DestroyNode(spaceRender) -> " + ResultName(result));
        chain.spaceNode = nullptr;
    }
    if (chain.outputNode != nullptr) {
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_DestroyNode(chain.outputNode);
        Log("[" + tag + "] DestroyNode(output) -> " + ResultName(result));
        chain.outputNode = nullptr;
    }
    if (chain.pipeline != nullptr) {
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_DestroyPipeline(chain.pipeline);
        Log("[" + tag + "] DestroyPipeline -> " + ResultName(result));
        chain.pipeline = nullptr;
    }
    if (chain.engine != nullptr) {
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_Destroy(chain.engine);
        Log("[" + tag + "] Destroy(engine) -> " + ResultName(result));
        chain.engine = nullptr;
    }
    if (chain.inputInfo != nullptr) {
        delete chain.inputInfo;
        chain.inputInfo = nullptr;
    }
}

std::vector<std::string> RunPipelineLifecycleInner(int32_t durationMs)
{
    g_logs.clear();
    Log("=== SA-S001 D01-01 REALTIME 空间渲染管线端到端运行 ===");
    OH_AudioSuiteEngine *engine = nullptr;
    OH_AudioSuitePipeline *pipeline = nullptr;
    OH_AudioNodeBuilder *nodeBuilder = nullptr;
    OH_AudioNode *inputNodeForVocals = nullptr;
    OH_AudioNode *inputNodeForAccompaniment = nullptr;
    OH_AudioNode *spaceNodeForVocals = nullptr;
    OH_AudioNode *spaceNodeForAccompaniment = nullptr;
    OH_AudioNode *mixerNode = nullptr;
    OH_AudioNode *outputNode = nullptr;
    OH_AudioStreamBuilder *rendererBuilder = nullptr;
    OH_AudioRenderer *audioRenderer = nullptr;
    AudioDataInfo vocalsInfo;
    AudioDataInfo accompanimentInfo;
    RendererContext rendererContext;

    OH_AudioSuite_Result result = OH_AudioSuiteEngine_Create(&engine);
    Log("OH_AudioSuiteEngine_Create -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        return g_logs;
    }
    result = OH_AudioSuiteEngine_CreatePipeline(engine, &pipeline,
        OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_REALTIME_MODE);
    Log("OH_AudioSuiteEngine_CreatePipeline(REALTIME) -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        OH_AudioSuiteEngine_Destroy(engine);
        return g_logs;
    }
    result = OH_AudioSuiteNodeBuilder_Create(&nodeBuilder);
    Log("OH_AudioSuiteNodeBuilder_Create -> " + ResultName(result));
    if (result != AUDIOSUITE_SUCCESS) {
        OH_AudioSuiteEngine_DestroyPipeline(pipeline);
        OH_AudioSuiteEngine_Destroy(engine);
        return g_logs;
    }

    OH_AudioFormat inputFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                            OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
    OH_AudioFormat outputFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                             OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);

    vocalsInfo.LoadSine(durationMs + 500, 440.0);
    accompanimentInfo.LoadSine(durationMs + 500, 660.0);

    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::INPUT_NODE_TYPE_DEFAULT);
    OH_AudioSuiteNodeBuilder_SetFormat(nodeBuilder, inputFormat);
    OH_AudioSuiteNodeBuilder_SetRequestDataCallback(nodeBuilder, InputNodeWriteDataCallBack, &vocalsInfo);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &inputNodeForVocals);
    Log("CreateNode(input/vocals) -> " + ResultName(result));

    OH_AudioSuiteNodeBuilder_Reset(nodeBuilder);
    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::INPUT_NODE_TYPE_DEFAULT);
    OH_AudioSuiteNodeBuilder_SetFormat(nodeBuilder, inputFormat);
    OH_AudioSuiteNodeBuilder_SetRequestDataCallback(nodeBuilder, InputNodeWriteDataCallBack, &accompanimentInfo);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &inputNodeForAccompaniment);
    Log("CreateNode(input/accompaniment) -> " + ResultName(result));

    OH_AudioSuiteNodeBuilder_Reset(nodeBuilder);
    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::EFFECT_NODE_TYPE_SPACE_RENDER);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &spaceNodeForVocals);
    Log("CreateNode(spaceRender/vocals) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_SetSpaceRenderPositionParams(spaceNodeForVocals,
        OH_AudioSuite_SpaceRenderPositionParams{-SPACE_RENDER_RADIUS, POSITION_ORIGIN, -SPACE_RENDER_RADIUS});
    Log("SetSpaceRenderPositionParams(vocals, {-R,0,-R}) -> " + ResultName(result));

    OH_AudioSuiteNodeBuilder_Reset(nodeBuilder);
    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::EFFECT_NODE_TYPE_SPACE_RENDER);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &spaceNodeForAccompaniment);
    Log("CreateNode(spaceRender/accompaniment) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_SetSpaceRenderPositionParams(spaceNodeForAccompaniment,
        OH_AudioSuite_SpaceRenderPositionParams{SPACE_RENDER_RADIUS, POSITION_ORIGIN, SPACE_RENDER_RADIUS});
    Log("SetSpaceRenderPositionParams(accompaniment, {R,0,R}) -> " + ResultName(result));

    OH_AudioSuiteNodeBuilder_Reset(nodeBuilder);
    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::EFFECT_NODE_TYPE_AUDIO_MIXER);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &mixerNode);
    Log("CreateNode(EFFECT_NODE_TYPE_AUDIO_MIXER) -> " + ResultName(result));

    OH_AudioSuiteNodeBuilder_Reset(nodeBuilder);
    OH_AudioSuiteNodeBuilder_SetNodeType(nodeBuilder, OH_AudioNode_Type::OUTPUT_NODE_TYPE_DEFAULT);
    OH_AudioSuiteNodeBuilder_SetFormat(nodeBuilder, outputFormat);
    result = OH_AudioSuiteEngine_CreateNode(pipeline, nodeBuilder, &outputNode);
    Log("CreateNode(output) -> " + ResultName(result));

    result = OH_AudioSuiteNodeBuilder_Destroy(nodeBuilder);
    nodeBuilder = nullptr;
    Log("OH_AudioSuiteNodeBuilder_Destroy -> " + ResultName(result));

    result = OH_AudioSuiteEngine_ConnectNodes(inputNodeForVocals, spaceNodeForVocals);
    Log("ConnectNodes(vocals -> spaceVocals) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(spaceNodeForVocals, mixerNode);
    Log("ConnectNodes(spaceVocals -> mixer) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(inputNodeForAccompaniment, spaceNodeForAccompaniment);
    Log("ConnectNodes(accompaniment -> spaceAccompaniment) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(spaceNodeForAccompaniment, mixerNode);
    Log("ConnectNodes(spaceAccompaniment -> mixer) -> " + ResultName(result));
    result = OH_AudioSuiteEngine_ConnectNodes(mixerNode, outputNode);
    Log("ConnectNodes(mixer -> output) -> " + ResultName(result));

    rendererContext.pipeline = pipeline;
    OH_AudioStream_Result streamResult = OH_AudioStreamBuilder_Create(&rendererBuilder,
        OH_AudioStream_Type::AUDIOSTREAM_TYPE_RENDERER);
    Log(std::string("OH_AudioStreamBuilder_Create -> ") + (streamResult == AUDIOSTREAM_SUCCESS ? "SUCCESS" : std::to_string(static_cast<int32_t>(streamResult))));
    OH_AudioStreamBuilder_SetSamplingRate(rendererBuilder, OH_Audio_SampleRate::SAMPLE_RATE_48000);
    OH_AudioStreamBuilder_SetChannelCount(rendererBuilder, CHANNEL_COUNT);
    OH_AudioStreamBuilder_SetSampleFormat(rendererBuilder, AUDIOSTREAM_SAMPLE_S16LE);
    OH_AudioStreamBuilder_SetEncodingType(rendererBuilder, AUDIOSTREAM_ENCODING_TYPE_RAW);
    OH_AudioStreamBuilder_SetRendererInfo(rendererBuilder, AUDIOSTREAM_USAGE_MUSIC);
    int32_t frameSize = RENDER_FRAME_DURATION_MS * SAMPLE_RATE * CHANNEL_COUNT * SAMPLE_S16LE_BYTES / MS_PER_SECOND;
    OH_AudioStreamBuilder_SetFrameSizeInCallback(rendererBuilder, frameSize);
    Log("SetFrameSizeInCallback(frameSize=" + std::to_string(frameSize) + " 字节)");
    OH_AudioStreamBuilder_SetRendererWriteDataCallback(rendererBuilder, AudioRendererOnWriteData,
                                                       static_cast<void *>(&rendererContext));

    streamResult = OH_AudioStreamBuilder_GenerateRenderer(rendererBuilder, &audioRenderer);
    Log(std::string("OH_AudioStreamBuilder_GenerateRenderer -> ") + (streamResult == AUDIOSTREAM_SUCCESS ? "SUCCESS" : std::to_string(static_cast<int32_t>(streamResult))));
    if (audioRenderer != nullptr) {
        streamResult = OH_AudioRenderer_Start(audioRenderer);
        Log(std::string("OH_AudioRenderer_Start -> ") + (streamResult == AUDIOSTREAM_SUCCESS ? "SUCCESS" : std::to_string(static_cast<int32_t>(streamResult))));
    }

    result = OH_AudioSuiteEngine_StartPipeline(pipeline);
    Log("OH_AudioSuiteEngine_StartPipeline -> " + ResultName(result));

    std::this_thread::sleep_for(std::chrono::milliseconds(durationMs));

    result = OH_AudioSuiteEngine_StopPipeline(pipeline);
    Log("OH_AudioSuiteEngine_StopPipeline -> " + ResultName(result));
    if (audioRenderer != nullptr) {
        streamResult = OH_AudioRenderer_Stop(audioRenderer);
        Log(std::string("OH_AudioRenderer_Stop -> ") + (streamResult == AUDIOSTREAM_SUCCESS ? "SUCCESS" : std::to_string(static_cast<int32_t>(streamResult))));
    }
    Log("RenderFrame 统计: 调用 " + std::to_string(rendererContext.renderFrameCount.load()) +
        " 次, 失败 " + std::to_string(rendererContext.renderErrorCount.load()) +
        " 次, finishedFlag=" + (rendererContext.finishedFlag.load() ? "true" : "false"));

    if (audioRenderer != nullptr) {
        OH_AudioRenderer_Release(audioRenderer);
        Log("OH_AudioRenderer_Release -> done");
    }
    if (rendererBuilder != nullptr) {
        OH_AudioStreamBuilder_Destroy(rendererBuilder);
        Log("OH_AudioStreamBuilder_Destroy -> done");
    }
    OH_AudioSuiteEngine_DestroyNode(inputNodeForVocals);
    Log("DestroyNode(vocals) -> done");
    OH_AudioSuiteEngine_DestroyNode(inputNodeForAccompaniment);
    Log("DestroyNode(accompaniment) -> done");
    OH_AudioSuiteEngine_DestroyNode(spaceNodeForVocals);
    Log("DestroyNode(spaceVocals) -> done");
    OH_AudioSuiteEngine_DestroyNode(spaceNodeForAccompaniment);
    Log("DestroyNode(spaceAccompaniment) -> done");
    OH_AudioSuiteEngine_DestroyNode(mixerNode);
    Log("DestroyNode(mixer) -> done");
    OH_AudioSuiteEngine_DestroyNode(outputNode);
    Log("DestroyNode(output) -> done");
    OH_AudioSuiteEngine_DestroyPipeline(pipeline);
    Log("DestroyPipeline -> done");
    OH_AudioSuiteEngine_Destroy(engine);
    Log("Destroy(engine) -> done");
    Log("=== SA-S001 D01-01 结束 ===");
    return g_logs;
}

struct TsfnResolveContext {
    napi_deferred deferred;
};

napi_value RunPipelineLifecycle(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    int32_t durationMs = 6000;
    if (argc >= 1) {
        napi_get_value_int32(env, args[0], &durationMs);
        if (durationMs <= 0 || durationMs > 30000) {
            durationMs = 6000;
        }
    }
    napi_deferred deferred;
    napi_value promise;
    napi_create_promise(env, &deferred, &promise);
    auto *resolveContext = new TsfnResolveContext{deferred};
    napi_threadsafe_function tsfn = nullptr;
    napi_value resourceName;
    napi_create_string_utf8(env, "spatialLifecycle", NAPI_AUTO_LENGTH, &resourceName);
    napi_create_threadsafe_function(env, nullptr, nullptr, resourceName, 1, 1,
        nullptr, nullptr, resolveContext,
        [](napi_env cbEnv, napi_value jsCallback, void *context, void *data) {
            (void)jsCallback;
            auto *ctx = static_cast<TsfnResolveContext *>(context);
            auto *logs = static_cast<std::vector<std::string> *>(data);
            napi_value array;
            napi_create_array(cbEnv, &array);
            for (size_t i = 0; i < logs->size(); i += 1) {
                napi_value item;
                napi_create_string_utf8(cbEnv, (*logs)[i].c_str(), NAPI_AUTO_LENGTH, &item);
                napi_set_element(cbEnv, array, static_cast<uint32_t>(i), item);
            }
            napi_resolve_deferred(cbEnv, ctx->deferred, array);
            delete logs;
            delete ctx;
        }, &tsfn);
    std::thread worker([tsfn, durationMs]() {
        std::vector<std::string> logs = RunPipelineLifecycleInner(durationMs);
        auto *heapLogs = new std::vector<std::string>(std::move(logs));
        napi_call_threadsafe_function(tsfn, heapLogs, napi_tsfn_nonblocking);
        napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    });
    worker.detach();
    return promise;
}

napi_value RunDestroyConstraints(napi_env env, napi_callback_info info)
{
    (void)info;
    g_logs.clear();
    Log("=== SA-S001 D01-02 停止态销毁顺序与停止后渲染约束 ===");
    {
        SimpleChain chain;
        AudioDataInfo *info2 = new AudioDataInfo();
        info2->LoadSine(1000, 440.0);
        chain.inputInfo = info2;
        OH_AudioFormat inFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                             OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
        OH_AudioFormat outFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                              OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
        if (BuildSimpleChain(chain, OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE,
                             inFormat, info2, InputNodeWriteDataCallBack, outFormat, "destroy-order")) {
            OH_AudioSuite_Result result = OH_AudioSuiteEngine_StartPipeline(chain.pipeline);
            Log("[destroy-order] StartPipeline -> " + ResultName(result));
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
            result = OH_AudioSuiteEngine_StopPipeline(chain.pipeline);
            Log("[destroy-order] StopPipeline -> " + ResultName(result));
        }
        DestroySimpleChain(chain, "destroy-order");
    }
    {
        SimpleChain chain;
        AudioDataInfo *info2 = new AudioDataInfo();
        info2->LoadSine(1000, 440.0);
        chain.inputInfo = info2;
        OH_AudioFormat inFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                             OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
        OH_AudioFormat outFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                              OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
        if (BuildSimpleChain(chain, OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE,
                             inFormat, info2, InputNodeWriteDataCallBack, outFormat, "render-after-stop")) {
            OH_AudioSuite_Result result = OH_AudioSuiteEngine_StartPipeline(chain.pipeline);
            Log("[render-after-stop] StartPipeline -> " + ResultName(result));
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
            result = OH_AudioSuiteEngine_StopPipeline(chain.pipeline);
            Log("[render-after-stop] StopPipeline -> " + ResultName(result));
            std::vector<uint8_t> buffer(1920, 0);
            bool finishedFlag = false;
            int32_t writeSize = 0;
            result = OH_AudioSuiteEngine_RenderFrame(chain.pipeline, buffer.data(),
                static_cast<int32_t>(buffer.size()), &writeSize, &finishedFlag);
            Log("[render-after-stop] RenderFrame(停止后) -> " + ResultName(result) +
                "（期望 AUDIOSUITE_ERROR_INVALID_STATE=2）");
        }
        DestroySimpleChain(chain, "render-after-stop");
    }
    Log("=== SA-S001 D01-02 结束 ===");
    napi_value array;
    napi_create_array(env, &array);
    for (size_t i = 0; i < g_logs.size(); i += 1) {
        napi_value item;
        napi_create_string_utf8(env, g_logs[i].c_str(), NAPI_AUTO_LENGTH, &item);
        napi_set_element(env, array, static_cast<uint32_t>(i), item);
    }
    return array;
}

napi_value RunPipelineLimit(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    int32_t count = 11;
    if (argc >= 1) {
        napi_get_value_int32(env, args[0], &count);
        if (count <= 0 || count > 20) {
            count = 11;
        }
    }
    g_logs.clear();
    Log("=== SA-S001 D01-03 管线数量上限探测（连续创建 " + std::to_string(count) + " 条） ===");
    OH_AudioSuiteEngine *engine = nullptr;
    OH_AudioSuite_Result result = OH_AudioSuiteEngine_Create(&engine);
    Log("OH_AudioSuiteEngine_Create -> " + ResultName(result));
    std::vector<OH_AudioSuitePipeline *> pipelines;
    if (result == AUDIOSUITE_SUCCESS) {
        for (int32_t i = 1; i <= count; i += 1) {
            OH_AudioSuitePipeline *pipeline = nullptr;
            OH_AudioSuite_Result createResult = OH_AudioSuiteEngine_CreatePipeline(engine, &pipeline,
                OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE);
            Log("CreatePipeline #" + std::to_string(i) + " -> " + ResultName(createResult));
            if (createResult == AUDIOSUITE_SUCCESS) {
                pipelines.push_back(pipeline);
            }
        }
        for (size_t i = 0; i < pipelines.size(); i += 1) {
            OH_AudioSuite_Result destroyResult = OH_AudioSuiteEngine_DestroyPipeline(pipelines[i]);
            Log("DestroyPipeline #" + std::to_string(i + 1) + " -> " + ResultName(destroyResult));
        }
        OH_AudioSuiteEngine_Destroy(engine);
        Log("Destroy(engine) -> done");
    }
    Log("=== SA-S001 D01-03 结束 ===");
    napi_value array;
    napi_create_array(env, &array);
    for (size_t i = 0; i < g_logs.size(); i += 1) {
        napi_value item;
        napi_create_string_utf8(env, g_logs[i].c_str(), NAPI_AUTO_LENGTH, &item);
        napi_set_element(env, array, static_cast<uint32_t>(i), item);
    }
    return array;
}

napi_value RunSpaceRenderParams(napi_env env, napi_callback_info callInfo)
{
    size_t argc = 8;
    napi_value args[8];
    napi_get_cb_info(env, callInfo, &argc, args, nullptr, nullptr);
    char modeBuffer[32] = {0};
    size_t modeLength = 0;
    if (argc >= 1) {
        napi_get_value_string_utf8(env, args[0], modeBuffer, sizeof(modeBuffer), &modeLength);
    }
    double x = 0.0, y = 0.0, z = 0.0, extRadius = 0.0;
    int32_t surroundTime = 0, surroundDirection = 0, extAngle = 0;
    if (argc >= 2) napi_get_value_double(env, args[1], &x);
    if (argc >= 3) napi_get_value_double(env, args[2], &y);
    if (argc >= 4) napi_get_value_double(env, args[3], &z);
    if (argc >= 5) napi_get_value_int32(env, args[4], &surroundTime);
    if (argc >= 6) napi_get_value_int32(env, args[5], &surroundDirection);
    if (argc >= 7) napi_get_value_double(env, args[6], &extRadius);
    if (argc >= 8) napi_get_value_int32(env, args[7], &extAngle);
    std::string mode(modeBuffer);

    g_logs.clear();
    Log("=== SA-S002 空间渲染参数测试 mode=" + mode + " ===");
    SimpleChain chain;
    AudioDataInfo *inputInfo = new AudioDataInfo();
    inputInfo->LoadSine(500, 440.0);
    chain.inputInfo = inputInfo;
    OH_AudioFormat inFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                         OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
    OH_AudioFormat outFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                          OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
    if (mode == "mixer-negative") {
        Log("混音节点负例使用专用链（见下方日志）");
        DestroySimpleChain(chain, "params");
    } else if (!BuildSimpleChain(chain, OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE,
                          inFormat, inputInfo, InputNodeWriteDataCallBack, outFormat, "params")) {
        DestroySimpleChain(chain, "params");
    } else {
        if (mode == "position") {
            OH_AudioSuite_SpaceRenderPositionParams params{
                static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
            OH_AudioSuite_Result result = OH_AudioSuiteEngine_SetSpaceRenderPositionParams(chain.spaceNode, params);
            Log("SetSpaceRenderPositionParams({" + std::to_string(params.x) + "," + std::to_string(params.y) +
                "," + std::to_string(params.z) + "}) -> " + ResultName(result));
            OH_AudioSuite_SpaceRenderPositionParams got{0.0f, 0.0f, 0.0f};
            result = OH_AudioSuiteEngine_GetSpaceRenderPositionParams(chain.spaceNode, &got);
            Log("GetSpaceRenderPositionParams -> " + ResultName(result) + " {x=" + std::to_string(got.x) +
                ", y=" + std::to_string(got.y) + ", z=" + std::to_string(got.z) + "}");
        } else if (mode == "rotation") {
            OH_AudioSuite_SpaceRenderRotationParams params{
                static_cast<float>(x), static_cast<float>(y), static_cast<float>(z),
                surroundTime, static_cast<OH_AudioSuite_SurroundDirection>(surroundDirection)};
            OH_AudioSuite_Result result = OH_AudioSuiteEngine_SetSpaceRenderRotationParams(chain.spaceNode, params);
            Log("SetSpaceRenderRotationParams -> " + ResultName(result));
            OH_AudioSuite_SpaceRenderRotationParams got{0.0f, 0.0f, 0.0f, 0,
                OH_AudioSuite_SurroundDirection::SPACE_RENDER_CCW};
            result = OH_AudioSuiteEngine_GetSpaceRenderRotationParams(chain.spaceNode, &got);
            Log("GetSpaceRenderRotationParams -> " + ResultName(result) + " {x=" + std::to_string(got.x) +
                ", y=" + std::to_string(got.y) + ", z=" + std::to_string(got.z) +
                ", surroundTime=" + std::to_string(got.surroundTime) +
                ", surroundDirection=" + std::to_string(static_cast<int32_t>(got.surroundDirection)) + "}");
        } else if (mode == "extension") {
            OH_AudioSuite_SpaceRenderExtensionParams params{
                static_cast<float>(extRadius), extAngle};
            OH_AudioSuite_Result result = OH_AudioSuiteEngine_SetSpaceRenderExtensionParams(chain.spaceNode, params);
            Log("SetSpaceRenderExtensionParams{extRadius=" + std::to_string(params.extRadius) +
                ", extAngle=" + std::to_string(params.extAngle) + "} -> " + ResultName(result));
            OH_AudioSuite_SpaceRenderExtensionParams got{0.0f, 0};
            result = OH_AudioSuiteEngine_GetSpaceRenderExtensionParams(chain.spaceNode, &got);
            Log("GetSpaceRenderExtensionParams -> " + ResultName(result) + " {extRadius=" +
                std::to_string(got.extRadius) + ", extAngle=" + std::to_string(got.extAngle) + "}");
        }
        DestroySimpleChain(chain, "params");
    }
    if (mode == "mixer-negative") {
        Log("=== SA-S002 D01-06 非空间渲染节点调用参数接口 ===");
        OH_AudioSuiteEngine *engine = nullptr;
        OH_AudioSuitePipeline *pipeline = nullptr;
        OH_AudioNodeBuilder *builder = nullptr;
        OH_AudioNode *inputNode = nullptr;
        OH_AudioNode *mixerNode = nullptr;
        OH_AudioNode *outputNode = nullptr;
        OH_AudioSuite_Result result = OH_AudioSuiteEngine_Create(&engine);
        Log("[mixer-negative] OH_AudioSuiteEngine_Create -> " + ResultName(result));
        result = OH_AudioSuiteEngine_CreatePipeline(engine, &pipeline,
            OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE);
        Log("[mixer-negative] CreatePipeline(EDIT) -> " + ResultName(result));
        result = OH_AudioSuiteNodeBuilder_Create(&builder);
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::INPUT_NODE_TYPE_DEFAULT);
        OH_AudioSuiteNodeBuilder_SetFormat(builder, inFormat);
        OH_AudioSuiteNodeBuilder_SetRequestDataCallback(builder, SilenceInputCallback, nullptr);
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &inputNode);
        Log("[mixer-negative] CreateNode(input) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Reset(builder);
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::EFFECT_NODE_TYPE_AUDIO_MIXER);
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &mixerNode);
        Log("[mixer-negative] CreateNode(EFFECT_NODE_TYPE_AUDIO_MIXER) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Reset(builder);
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::OUTPUT_NODE_TYPE_DEFAULT);
        OH_AudioSuiteNodeBuilder_SetFormat(builder, outFormat);
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &outputNode);
        Log("[mixer-negative] CreateNode(output) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Destroy(builder);
        result = OH_AudioSuiteEngine_SetSpaceRenderPositionParams(mixerNode,
            OH_AudioSuite_SpaceRenderPositionParams{1.0f, 0.0f, 1.0f});
        Log("[mixer-negative] SetSpaceRenderPositionParams(mixer) -> " + ResultName(result) +
            "（期望 AUDIOSUITE_ERROR_UNSUPPORTED_OPERATION=9）");
        result = OH_AudioSuiteEngine_GetSpaceRenderPositionParams(mixerNode, nullptr);
        Log("[mixer-negative] GetSpaceRenderPositionParams(mixer, null) -> " + ResultName(result));
        OH_AudioSuiteEngine_DestroyNode(inputNode);
        OH_AudioSuiteEngine_DestroyNode(mixerNode);
        OH_AudioSuiteEngine_DestroyNode(outputNode);
        OH_AudioSuiteEngine_DestroyPipeline(pipeline);
        OH_AudioSuiteEngine_Destroy(engine);
        Log("[mixer-negative] 清理完成");
    }
    Log("=== SA-S002 结束 ===");
    napi_value array;
    napi_create_array(env, &array);
    for (size_t i = 0; i < g_logs.size(); i += 1) {
        napi_value item;
        napi_create_string_utf8(env, g_logs[i].c_str(), NAPI_AUTO_LENGTH, &item);
        napi_set_element(env, array, static_cast<uint32_t>(i), item);
    }
    return array;
}

napi_value RunHoaDemo(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    bool validTopology = true;
    if (argc >= 1) {
        napi_get_value_bool(env, args[0], &validTopology);
    }
    g_logs.clear();
    Log(validTopology ? "=== SA-S003 D01-07 HOA 支持预检与合法拓扑运行 ===" :
                        "=== SA-S003 D01-08 无效前置节点启动失败 ===");
    bool supported = false;
    OH_AudioSuite_Result result = OH_AudioSuiteEngine_IsNodeTypeSupported(
        OH_AudioNode_Type::EFFECT_NODE_TYPE_HOA_SPACE_RENDER, &supported);
    Log("IsNodeTypeSupported(EFFECT_NODE_TYPE_HOA_SPACE_RENDER) -> " + ResultName(result) +
        ", isSupported=" + (supported ? "true" : "false"));
    if (result == AUDIOSUITE_SUCCESS && supported) {
        OH_AudioSuiteEngine *engine = nullptr;
        OH_AudioSuitePipeline *pipeline = nullptr;
        OH_AudioNodeBuilder *builder = nullptr;
        OH_AudioNode *inputNode = nullptr;
        OH_AudioNode *hoaNode = nullptr;
        OH_AudioNode *outputNode = nullptr;
        result = OH_AudioSuiteEngine_Create(&engine);
        Log("[hoa] OH_AudioSuiteEngine_Create -> " + ResultName(result));
        result = OH_AudioSuiteEngine_CreatePipeline(engine, &pipeline,
            OH_AudioSuite_PipelineWorkMode::AUDIOSUITE_PIPELINE_EDIT_MODE);
        Log("[hoa] CreatePipeline(EDIT) -> " + ResultName(result));
        result = OH_AudioSuiteNodeBuilder_Create(&builder);
        OH_AudioFormat inputFormat;
        if (validTopology) {
            inputFormat = MakeFormat(CH_LAYOUT_AMB_ORDER1_ACN_N3D, 4,
                                     OH_Audio_SampleFormat::AUDIO_SAMPLE_S32LE);
            Log("[hoa] 输入节点格式: 48000Hz / CH_LAYOUT_AMB_ORDER1_ACN_N3D / 4声道 / S32LE");
        } else {
            inputFormat = MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
                                     OH_Audio_SampleFormat::AUDIO_SAMPLE_S16LE);
            Log("[hoa] 输入节点格式: 48000Hz / CH_LAYOUT_STEREO / 2声道 / S16LE（非 HOA）");
        }
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::INPUT_NODE_TYPE_DEFAULT);
        OH_AudioSuiteNodeBuilder_SetFormat(builder, inputFormat);
        OH_AudioSuiteNodeBuilder_SetRequestDataCallback(builder, SilenceInputCallback, nullptr);
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &inputNode);
        Log("[hoa] CreateNode(input) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Reset(builder);
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::EFFECT_NODE_TYPE_HOA_SPACE_RENDER);
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &hoaNode);
        Log("[hoa] CreateNode(EFFECT_NODE_TYPE_HOA_SPACE_RENDER) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Reset(builder);
        OH_AudioSuiteNodeBuilder_SetNodeType(builder, OH_AudioNode_Type::OUTPUT_NODE_TYPE_DEFAULT);
        OH_AudioSuiteNodeBuilder_SetFormat(builder, MakeFormat(CH_LAYOUT_STEREO, CHANNEL_COUNT,
            OH_Audio_SampleFormat::AUDIO_SAMPLE_S32LE));
        result = OH_AudioSuiteEngine_CreateNode(pipeline, builder, &outputNode);
        Log("[hoa] CreateNode(output, 48000/S32LE/2ch) -> " + ResultName(result));
        OH_AudioSuiteNodeBuilder_Destroy(builder);
        OH_AudioSuiteEngine_ConnectNodes(inputNode, hoaNode);
        Log("[hoa] ConnectNodes(input -> hoa) -> done");
        OH_AudioSuiteEngine_ConnectNodes(hoaNode, outputNode);
        Log("[hoa] ConnectNodes(hoa -> output) -> done");
        result = OH_AudioSuiteEngine_StartPipeline(pipeline);
        Log("[hoa] StartPipeline -> " + ResultName(result) +
            (validTopology ? "（合法拓扑期望 SUCCESS=0）" : "（无效前置期望报错 INVALID_STATE=2）"));
        if (result == AUDIOSUITE_SUCCESS) {
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
            OH_AudioSuite_Result stopResult = OH_AudioSuiteEngine_StopPipeline(pipeline);
            Log("[hoa] StopPipeline -> " + ResultName(stopResult));
        }
        OH_AudioSuiteEngine_DestroyNode(inputNode);
        OH_AudioSuiteEngine_DestroyNode(hoaNode);
        OH_AudioSuiteEngine_DestroyNode(outputNode);
        OH_AudioSuiteEngine_DestroyPipeline(pipeline);
        OH_AudioSuiteEngine_Destroy(engine);
        Log("[hoa] 清理完成");
    } else {
        Log("设备不支持 HOA 节点或预检失败，跳过拓扑验证（该验证点在本设备记为 blocked）");
    }
    Log("=== SA-S003 结束 ===");
    napi_value array;
    napi_create_array(env, &array);
    for (size_t i = 0; i < g_logs.size(); i += 1) {
        napi_value item;
        napi_create_string_utf8(env, g_logs[i].c_str(), NAPI_AUTO_LENGTH, &item);
        napi_set_element(env, array, static_cast<uint32_t>(i), item);
    }
    return array;
}

} // namespace

EXTERN_C_START
static napi_value Init(napi_env env, napi_value exports)
{
    napi_property_descriptor desc[] = {
        {"runPipelineLifecycle", nullptr, RunPipelineLifecycle, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"runDestroyConstraints", nullptr, RunDestroyConstraints, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"runPipelineLimit", nullptr, RunPipelineLimit, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"runSpaceRenderParams", nullptr, RunSpaceRenderParams, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"runHoaDemo", nullptr, RunHoaDemo, nullptr, nullptr, nullptr, napi_default, nullptr},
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
    .nm_modname = "spatialdemo",
    .nm_priv = ((void *)0),
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterSpatialDemoModule(void)
{
    napi_module_register(&demoModule);
}
