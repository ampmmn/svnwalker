cmake_minimum_required(VERSION 3.20)

project(svnwalker VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# 単一 exe 配布のため CRT を静的リンクする
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

if(NOT MSVC)
  message(FATAL_ERROR "svnwalker は MSVC (Windows) 専用です")
endif()

add_compile_definitions(
  UNICODE
  _UNICODE
  NOMINMAX
  WIN32_LEAN_AND_MEAN
  _WIN32_WINNT=0x0A00
  WINVER=0x0A00
)

# ---- Web フロントエンド資産の埋め込み ----
set(WEB_DIR "${CMAKE_SOURCE_DIR}/web")
set(WEB_FILES index.html styles.css i18n.js app.js)
set(GEN_DIR "${CMAKE_BINARY_DIR}/generated")
file(MAKE_DIRECTORY "${GEN_DIR}")

set(WEB_ASSET_SOURCES "")
foreach(name IN LISTS WEB_FILES)
  list(APPEND WEB_ASSET_SOURCES "${WEB_DIR}/${name}")
endforeach()

add_custom_command(
  OUTPUT "${GEN_DIR}/WebAssets.cpp" "${GEN_DIR}/WebAssets.h"
  COMMAND "${CMAKE_COMMAND}"
    "-DWEB_DIR=${WEB_DIR}"
    "-DOUT_CPP=${GEN_DIR}/WebAssets.cpp"
    "-DOUT_H=${GEN_DIR}/WebAssets.h"
    "-DWEB_FILES=${WEB_FILES}"
    -P "${CMAKE_SOURCE_DIR}/cmake/embed_assets.cmake"
  DEPENDS "${CMAKE_SOURCE_DIR}/cmake/embed_assets.cmake" ${WEB_ASSET_SOURCES}
  COMMENT "Embedding web assets"
  VERBATIM
)

# ---- コアライブラリ (リポジトリ取得・設定・ユーティリティ) ----
add_library(svnwalker_core STATIC
  src/repo/WebDavClient.cpp
  src/repo/PropfindParser.cpp
  src/repo/HttpSession.cpp
  src/config/SettingsStore.cpp
  src/util/EncodingUtils.cpp
  src/util/UrlUtils.cpp
  src/util/Utf8.cpp
  src/util/Base64.cpp
  third_party/pugixml/pugixml.cpp
  third_party/sqlite/sqlite3.c
)

target_include_directories(svnwalker_core PUBLIC
  "${CMAKE_SOURCE_DIR}/src"
  "${CMAKE_SOURCE_DIR}/third_party"
  "${CMAKE_SOURCE_DIR}/third_party/pugixml"
  "${CMAKE_SOURCE_DIR}/third_party/sqlite"
)

target_compile_options(svnwalker_core PRIVATE
  /utf-8
  /W4
  /permissive-
  /Zc:__cplusplus
)

# サードパーティコードは警告を抑制する
set_source_files_properties(
  third_party/sqlite/sqlite3.c
  third_party/pugixml/pugixml.cpp
  PROPERTIES COMPILE_OPTIONS "/w"
)

target_compile_definitions(svnwalker_core PUBLIC
  SQLITE_THREADSAFE=1
  SQLITE_OMIT_LOAD_EXTENSION=1
  SQLITE_DQS=0
)

target_link_libraries(svnwalker_core PUBLIC
  winhttp
  crypt32
  advapi32
)

# ---- アプリケーション ----
add_executable(svnwalker WIN32
  src/main.cpp
  src/app/MainWindow.cpp
  src/app/IpcBridge.cpp
  src/app/TortoiseProc.cpp
  "${GEN_DIR}/WebAssets.cpp"
)

target_include_directories(svnwalker PRIVATE
  "${CMAKE_SOURCE_DIR}/src"
  "${GEN_DIR}"
  "${CMAKE_SOURCE_DIR}/third_party/webview2/include"
)

target_compile_options(svnwalker PRIVATE
  /utf-8
  /W4
  /permissive-
  /Zc:__cplusplus
  /bigobj
)

target_link_libraries(svnwalker PRIVATE
  svnwalker_core
  "${CMAKE_SOURCE_DIR}/third_party/webview2/x64/WebView2LoaderStatic.lib"
  ole32
  oleaut32
  shlwapi
  shell32
  user32
  gdi32
  imm32
  version
)

set_target_properties(svnwalker PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_SOURCE_DIR}/dist/$<CONFIG>"
  VS_DEBUGGER_WORKING_DIRECTORY "${CMAKE_SOURCE_DIR}"
)

# ---- テスト ----
enable_testing()
add_executable(svnwalker_tests
  tests/test_main.cpp
  src/app/TortoiseProc.cpp
)
target_include_directories(svnwalker_tests PRIVATE
  "${CMAKE_SOURCE_DIR}/src"
  "${CMAKE_SOURCE_DIR}/third_party"
)
target_compile_options(svnwalker_tests PRIVATE
  /utf-8
  /W4
  /permissive-
  /Zc:__cplusplus
)
target_link_libraries(svnwalker_tests PRIVATE svnwalker_core)
add_test(NAME svnwalker_tests COMMAND svnwalker_tests)

# Node.js が利用できる場合は、外部パッケージなしでフロントエンドテストも CTest に登録する
find_program(NODE_EXECUTABLE NAMES node node.exe)
if(NODE_EXECUTABLE)
  file(GLOB SVNWALKER_FRONTEND_TESTS CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/tests/frontend/*.test.js")
  add_test(
    NAME svnwalker_frontend_tests
    COMMAND "${NODE_EXECUTABLE}" --test ${SVNWALKER_FRONTEND_TESTS}
    WORKING_DIRECTORY "${CMAKE_SOURCE_DIR}"
  )
else()
  message(STATUS "Node.js が見つからないためフロントエンドテストは CTest に登録しません")
endif()

set_property(DIRECTORY PROPERTY VS_STARTUP_PROJECT svnwalker)
