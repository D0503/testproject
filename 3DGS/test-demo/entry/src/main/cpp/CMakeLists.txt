cmake_minimum_required(VERSION 3.5.0)
project(SpatialReconDemo)

include_directories(${CMAKE_CURRENT_SOURCE_DIR})

# 管理Spatial Recon会话指南：find_library 定位 libspatial_recon_ndk.z.so 并链接
find_library(
    spatialrecon-lib
    libspatial_recon_ndk.z.so
)

# AR Engine 数据帧接入：链接 libarengine_ndk.z.so
find_library(
    arengine-lib
    libarengine_ndk.z.so
)

find_library(
    hilog-lib
    libhilog_ndk.z.so
)

add_library(recon SHARED recon_napi.cpp)

target_link_libraries(recon PUBLIC ${spatialrecon-lib} ${arengine-lib} ${hilog-lib} libace_napi.z.so)

# SR-S003 AR Engine 数据帧接入验证库：同样经 find_library 定位的 libspatial_recon_ndk.z.so 链接
add_library(arcap SHARED ar/ar_capture_napi.cpp)

target_link_libraries(arcap PUBLIC ${spatialrecon-lib} ${arengine-lib} ${hilog-lib} libace_napi.z.so)
