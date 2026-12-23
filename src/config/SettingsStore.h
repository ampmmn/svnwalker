#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

struct sqlite3;

namespace svnwalker::config {

struct PreviewFilterPreset {
  std::string name;
  std::string keyword;
};

struct AppSettings {
  std::string startUrl;
  std::string username;
  std::string password;
  std::string language = "en";
  std::vector<std::string> previewExtensions{".txt"};
  long long previewMaxBytes = 2LL * 1024 * 1024;
  std::vector<PreviewFilterPreset> previewFilterPresets;
};

// SQLite の key-value テーブルで設定を保持する。
// パスワードは DPAPI で暗号化して保存する。
class SettingsStore {
 public:
  SettingsStore() = default;
  ~SettingsStore();

  SettingsStore(const SettingsStore&) = delete;
  SettingsStore& operator=(const SettingsStore&) = delete;

  static std::filesystem::path DefaultPath();

  bool Open(const std::filesystem::path& path, std::string& error);
  void Close();
  bool IsOpen() const { return db_ != nullptr; }

  AppSettings Load();

  // camelCase のキーで 1 項目を即時保存する。
  bool SetSetting(const std::string& key, const nlohmann::json& value, std::string& error);

  // 生の key-value 操作 (テスト用にも公開)
  std::optional<std::string> GetRaw(const std::string& key);
  bool SetRaw(const std::string& key, const std::string& value, std::string& error);

 private:
  sqlite3* db_ = nullptr;
  std::string pathUtf8_;
};

}  // namespace svnwalker::config
