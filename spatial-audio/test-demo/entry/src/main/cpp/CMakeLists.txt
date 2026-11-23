cmake_minimum_required(VERSION 3.5.0)
project(spatialaudiodemo)

add_library(spatialdemo SHARED
    ./spatial_audio_demo.cpp
)

target_include_directories(spatialdemo PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
)

target_link_libraries(spatialdemo PUBLIC
    libohaudio.so
    libohaudiosuite.so
    libace_napi.z.so
)
