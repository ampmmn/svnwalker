#include "app/IpcBridge.h"

#include "app/TortoiseProc.h"
#include "repo/WebDavClient.h"
#include "util/UrlUtils.h"
#include "util/Utf8.h"

#include <imm.h>
#include <shellapi.h>

#include <algorithm>
#include <cstring>
#include <utility>
#include <vector>

namespace svnwalker::app {

namespace {

using nlohmann::json;

json SettingsToJson(const config::AppSettings& settings) {
  json result;
  result["startUrl"] = settings.startUrl;
  result["username"] = settings.username;
  result["password"] = settings.password;
  result["language"] = settings.language;
  result["previewExtensions"] = settings.previewExtensions;
  result["previewMaxBytes"] = settings.previewMaxBytes;
  json presets = json::array();
  for (const config::PreviewFilterPreset& preset : settings.previewFilterPresets) {
    json item;
    item["name"] = preset.name;
    item["keyword"] = preset.keyword;
    presets.push_back(std::move(item));
  }
  result["previewFilterPresets"] = std::move(presets);
  return result;
}

json NodesToJson(const std::vector<repo::RepoNode>& nodes) {
  json array = json::array();
  for (const repo::RepoNode& node : nodes) {
    json item;
    item["name"] = node.name;
    item["url"] = node.url;
    item["isDir"] = node.isDir;
    item["rev"] = node.rev;
    item["author"] = node.author;
    item["date"] = node.date;
    item["modified"] = node.modified;
    item["size"] = node.size;
    array.push_back(std::move(item));
  }
  return array;
}

json FileContentToJson(const repo::FileContent& content) {
  json result;
  result["content"] = content.utf8;
  result["binary"] = content.binary;
  result["truncated"] = content.truncated;
  result["encoding"] = content.encoding;
  result["contentType"] = content.contentType;
  result["size"] = content.size;
  return result;
}

bool SetClipboardText(HWND hwnd, const std::string& utf8) {
  const std::wstring wide = util::Utf8ToWide(utf8);
  if (!OpenClipboard(hwnd)) {
    return false;
  }
  EmptyClipboard();
  const size_t bytes = (wide.size() + 1) * sizeof(wchar_t);
  HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes);
  if (memory == nullptr) {
    CloseClipboard();
    return false;
  }
  void* pointer = GlobalLock(memory);
  if (pointer == nullptr) {
    GlobalFree(memory);
    CloseClipboard();
    return false;
  }
  std::memcpy(pointer, wide.c_str(), bytes);
  GlobalUnlock(memory);
  if (SetClipboardData(CF_UNICODETEXT, memory) == nullptr) {
    GlobalFree(memory);
    CloseClipboard();
    return false;
  }
  CloseClipboard();
  return true;
}

void TurnOffImeForFocusedWindow() {
  GUITHREADINFO info{};
  info.cbSize = sizeof(info);
  HWND focused = nullptr;
  if (GetGUIThreadInfo(GetCurrentThreadId(), &info)) {
    focused = info.hwndFocus;
  }
  if (focused == nullptr) {
    focused = GetFocus();
  }
  if (focused == nullptr) {
    return;
  }
  HIMC context = ImmGetContext(focused);
  if (context == nullptr) {
    return;
  }
  ImmNotifyIME(context, NI_COMPOSITIONSTR, CPS_CANCEL, 0);
  ImmSetOpenStatus(context, FALSE);
  ImmSetConversionStatus(context, IME_CMODE_ALPHANUMERIC, IME_SMODE_NONE);
  ImmReleaseContext(focused, context);
}

}  // namespace

IpcBridge::IpcBridge(HWND hwnd, config::SettingsStore* store, PostFn post)
    : hwnd_(hwnd), store_(store), post_(std::move(post)) {}

IpcBridge::~IpcBridge() {
  Shutdown();
}

void IpcBridge::Shutdown() {
  std::vector<std::shared_ptr<repo::CancelToken>> tokens;
  {
    std::lock_guard<std::mutex> lock(activeMutex_);
    shutdown_ = true;
    for (auto& entry : active_) {
      tokens.push_back(entry.second);
    }
    active_.clear();
  }
  for (auto& token : tokens) {
    if (token) {
      token->Cancel();
    }
  }
  pool_.Stop();
}

void IpcBridge::Respond(const json& id, const json& result) {
  json message;
  message["id"] = id;
  message["result"] = result;
  if (post_) {
    post_(message.dump());
  }
}

void IpcBridge::RespondError(const json& id, const std::string& code, const std::string& message) {
  json error;
  error["code"] = code;
  error["message"] = util::SanitizeUtf8(message);
  json response;
  response["id"] = id;
  response["error"] = std::move(error);
  if (post_) {
    post_(response.dump());
  }
}

void IpcBridge::HandleMessage(const std::string& text) {
  json message;
  try {
    message = json::parse(text);
  } catch (const json::exception&) {
    return;
  }
  if (!message.is_object() || !message.contains("id") || !message.contains("method") || !message["method"].is_string()) {
    return;
  }
  const json id = message["id"];
  const std::string method = message["method"].get<std::string>();
  const json params = message.contains("params") && message["params"].is_object() ? message["params"] : json::object();

  try {
    if (method == "getSettings") {
      const config::AppSettings settings = store_ ? store_->Load() : config::AppSettings{};
      Respond(id, SettingsToJson(settings));
      return;
    }

    if (method == "setImeOff") {
      TurnOffImeForFocusedWindow();
      Respond(id, json::object());
      return;
    }

    if (method == "updateSetting") {
      if (!params.contains("key") || !params["key"].is_string() || !params.contains("value")) {
        RespondError(id, "invalid_params", "key and value must be specified");
        return;
      }
      std::string error;
      if (!store_ || !store_->SetSetting(params["key"].get<std::string>(), params["value"], error)) {
        RespondError(id, "invalid_params", error.empty() ? "Failed to save setting" : error);
        return;
      }
      Respond(id, json::object());
      return;
    }

    if (method == "getTortoiseProcAvailability") {
      json result;
      result["available"] = tortoise::IsTortoiseProcAvailable(tortoise::kDefaultTortoiseProcPath);
      Respond(id, result);
      return;
    }

    if (method == "showLog") {
      const std::string url = params.value("url", std::string());
      if (!urlutil::IsHttpUrl(url)) {
        RespondError(id, "invalid_params", "Only http:// or https:// URLs can show logs");
        return;
      }
      if (!tortoise::IsTortoiseProcAvailable(tortoise::kDefaultTortoiseProcPath)) {
        RespondError(id, "tortoise_unavailable", "TortoiseSVN is not available");
        return;
      }
      std::string error;
      if (!tortoise::LaunchLog(url, error)) {
        RespondError(id, "launch_error", error);
        return;
      }
      Respond(id, json::object());
      return;
    }

    if (method == "openExternal") {
      const std::string url = params.value("url", std::string());
      if (!urlutil::IsHttpUrl(url)) {
        RespondError(id, "invalid_params", "Only http:// or https:// URLs can be opened");
        return;
      }
      const std::wstring wide = util::Utf8ToWide(url);
      const HINSTANCE result = ShellExecuteW(hwnd_, L"open", wide.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
      if (reinterpret_cast<INT_PTR>(result) <= 32) {
        RespondError(id, "shell_error", "Failed to launch the browser");
        return;
      }
      Respond(id, json::object());
      return;
    }

    if (method == "copyText") {
      const std::string value = params.value("text", std::string());
      if (!SetClipboardText(hwnd_, value)) {
        RespondError(id, "clipboard_error", "Failed to copy to the clipboard");
        return;
      }
      Respond(id, json::object());
      return;
    }

    if (method == "cancel") {
      if (params.contains("id")) {
        const std::string key = params["id"].dump();
        std::shared_ptr<repo::CancelToken> token;
        {
          std::lock_guard<std::mutex> lock(activeMutex_);
          const auto it = active_.find(key);
          if (it != active_.end()) {
            token = it->second;
          }
        }
        if (token) {
          token->Cancel();
        }
      }
      Respond(id, json::object());
      return;
    }

    if (method == "listDirectory") {
      StartListDirectory(id, params);
      return;
    }

    if (method == "readFile") {
      StartReadFile(id, params);
      return;
    }

    RespondError(id, "unknown_method", "Unsupported method: " + method);
  } catch (const json::exception& error) {
    RespondError(id, "invalid_params", std::string("Failed to parse request: ") + error.what());
  }
}

void IpcBridge::StartListDirectory(const json& id, const json& params) {
  const std::string url = params.value("url", std::string());
  if (url.empty()) {
    RespondError(id, "invalid_params", "URL is not specified");
    return;
  }
  const config::AppSettings settings = store_ ? store_->Load() : config::AppSettings{};
  auto token = std::make_shared<repo::CancelToken>();
  const std::string key = id.dump();
  {
    std::lock_guard<std::mutex> lock(activeMutex_);
    if (shutdown_) {
      RespondError(id, "cancelled", "Cancelled because the application is shutting down");
      return;
    }
    active_[key] = token;
  }

  pool_.Post([this, id, key, url, settings, token]() {
    repo::WebDavClient client(settings.username, settings.password);
    const auto result = client.ListDirectory(url, *token);
    {
      std::lock_guard<std::mutex> lock(activeMutex_);
      const auto it = active_.find(key);
      if (it != active_.end() && it->second == token) {
        active_.erase(it);
      }
    }
    if (!result.ok) {
      RespondError(id, repo::ErrorCodeToString(result.error.code), result.error.message);
      return;
    }
    Respond(id, NodesToJson(result.value));
  });
}

void IpcBridge::StartReadFile(const json& id, const json& params) {
  const std::string url = params.value("url", std::string());
  if (url.empty()) {
    RespondError(id, "invalid_params", "URL is not specified");
    return;
  }
  const config::AppSettings settings = store_ ? store_->Load() : config::AppSettings{};
  const size_t maxBytes = static_cast<size_t>(std::max<long long>(settings.previewMaxBytes, 1));
  auto token = std::make_shared<repo::CancelToken>();
  const std::string key = id.dump();
  {
    std::lock_guard<std::mutex> lock(activeMutex_);
    if (shutdown_) {
      RespondError(id, "cancelled", "Cancelled because the application is shutting down");
      return;
    }
    active_[key] = token;
  }

  pool_.Post([this, id, key, url, settings, maxBytes, token]() {
    repo::WebDavClient client(settings.username, settings.password);
    const auto result = client.GetFileContent(url, maxBytes, *token);
    {
      std::lock_guard<std::mutex> lock(activeMutex_);
      const auto it = active_.find(key);
      if (it != active_.end() && it->second == token) {
        active_.erase(it);
      }
    }
    if (!result.ok) {
      RespondError(id, repo::ErrorCodeToString(result.error.code), result.error.message);
      return;
    }
    Respond(id, FileContentToJson(result.value));
  });
}

}  // namespace svnwalker::app
