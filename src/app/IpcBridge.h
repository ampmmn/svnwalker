#pragma once

#include "app/WorkerPool.h"
#include "config/SettingsStore.h"
#include "repo/CancelToken.h"

#include <windows.h>

#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>

#include <nlohmann/json.hpp>

namespace svnwalker::app {

// WebView2 のフロントエンドと C++ バックエンドをつなぐ JSON-RPC 風ブリッジ。
class IpcBridge {
 public:
  using PostFn = std::function<void(std::string)>;

  IpcBridge(HWND hwnd, config::SettingsStore* store, PostFn post);
  ~IpcBridge();

  IpcBridge(const IpcBridge&) = delete;
  IpcBridge& operator=(const IpcBridge&) = delete;

  // UI スレッドから呼ばれる。JSON 文字列を解釈して処理する。
  void HandleMessage(const std::string& text);

  // 実行中のリクエストをキャンセルしてワーカーを停止する。
  void Shutdown();

 private:
  void Respond(const nlohmann::json& id, const nlohmann::json& result);
  void RespondError(const nlohmann::json& id, const std::string& code, const std::string& message);

  void StartListDirectory(const nlohmann::json& id, const nlohmann::json& params);
  void StartReadFile(const nlohmann::json& id, const nlohmann::json& params);

  HWND hwnd_ = nullptr;
  config::SettingsStore* store_ = nullptr;
  PostFn post_;
  WorkerPool pool_{4};
  std::mutex activeMutex_;
  std::unordered_map<std::string, std::shared_ptr<repo::CancelToken>> active_;
  bool shutdown_ = false;
};

}  // namespace svnwalker::app
