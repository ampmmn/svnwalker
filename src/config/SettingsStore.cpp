#include "config/SettingsStore.h"

#include "util/Base64.h"
#include "util/Utf8.h"

#include <windows.h>
#include <dpapi.h>
#include <sqlite3.h>

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <iterator>
#include <vector>

namespace svnwalker::config {

namespace {

constexpr long long kMinPreviewBytes = 1024;
constexpr long long kMaxPreviewBytes = 64LL * 1024 * 1024;
constexpr char kPasswordEntropy[] = "svnwalker.settings.v1";

std::string TrimAscii(const std::string& s) {
  size_t begin = 0;
  size_t end = s.size();
  while (begin < end && static_cast<unsigned char>(s[begin]) <= 0x20) {
    ++begin;
  }
  while (end > begin && static_cast<unsigned char>(s[end - 1]) <= 0x20) {
    --end;
  }
  return s.substr(begin, end - begin);
}

std::vector<std::string> NormalizeExtensions(const std::vector<std::string>& input) {
  std::vector<std::string> result;
  for (const std::string& raw : input) {
    std::string ext = TrimAscii(raw);
    if (ext.empty()) {
      continue;
    }
    std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) {
      return static_cast<char>(std::tolower(c));
    });
    if (ext.front() != '.') {
      ext.insert(ext.begin(), '.');
    }
    if (ext.size() < 2) {
      continue;
    }
    if (std::find(result.begin(), result.end(), ext) == result.end()) {
      result.push_back(std::move(ext));
    }
  }
  return result;
}

bool IsSupportedLanguage(const std::string& language) {
  return language == "en" || language == "ja";
}

// 名前とキーワードが両方入力されたプリセットだけを順序を保って残す
std::vector<PreviewFilterPreset> NormalizePresets(const std::vector<PreviewFilterPreset>& input) {
  std::vector<PreviewFilterPreset> result;
  for (const PreviewFilterPreset& raw : input) {
    PreviewFilterPreset preset;
    preset.name = TrimAscii(raw.name);
    preset.keyword = TrimAscii(raw.keyword);
    if (preset.name.empty() || preset.keyword.empty()) {
      continue;
    }
    result.push_back(std::move(preset));
  }
  return result;
}

bool EncryptPassword(const std::string& plain, std::string& base64Out, std::string& error) {
  if (plain.empty()) {
    base64Out.clear();
    return true;
  }
  std::vector<BYTE> input(plain.begin(), plain.end());
  DATA_BLOB inBlob{};
  inBlob.pbData = input.data();
  inBlob.cbData = static_cast<DWORD>(input.size());
  DATA_BLOB entropy{};
  entropy.pbData = reinterpret_cast<BYTE*>(const_cast<char*>(kPasswordEntropy));
  entropy.cbData = static_cast<DWORD>(sizeof(kPasswordEntropy) - 1);
  DATA_BLOB outBlob{};
  if (!CryptProtectData(&inBlob, L"svnwalker", &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &outBlob)) {
    error = "Failed to encrypt password (code " + std::to_string(GetLastError()) + ")";
    return false;
  }
  std::vector<uint8_t> encrypted(outBlob.pbData, outBlob.pbData + outBlob.cbData);
  LocalFree(outBlob.pbData);
  base64Out = util::Base64Encode(encrypted);
  return true;
}

std::string DecryptPassword(const std::string& stored, std::string& error) {
  if (stored.empty()) {
    return {};
  }
  std::vector<uint8_t> encrypted;
  if (!util::Base64Decode(stored, encrypted)) {
    error = "Cannot decode the stored password";
    return {};
  }
  DATA_BLOB inBlob{};
  inBlob.pbData = encrypted.data();
  inBlob.cbData = static_cast<DWORD>(encrypted.size());
  DATA_BLOB entropy{};
  entropy.pbData = reinterpret_cast<BYTE*>(const_cast<char*>(kPasswordEntropy));
  entropy.cbData = static_cast<DWORD>(sizeof(kPasswordEntropy) - 1);
  DATA_BLOB outBlob{};
  if (!CryptUnprotectData(&inBlob, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &outBlob)) {
    error = "Cannot decrypt the stored password (code " + std::to_string(GetLastError()) + ")";
    return {};
  }
  std::string plain(reinterpret_cast<const char*>(outBlob.pbData), outBlob.cbData);
  LocalFree(outBlob.pbData);
  return plain;
}

}  // namespace

SettingsStore::~SettingsStore() {
  Close();
}

std::filesystem::path SettingsStore::DefaultPath() {
  wchar_t buffer[32768] = {};
  const DWORD length = GetEnvironmentVariableW(L"USERPROFILE", buffer, static_cast<DWORD>(std::size(buffer)));
  std::wstring profile = L".";
  if (length > 0 && length < std::size(buffer)) {
    profile.assign(buffer, length);
  }
  return std::filesystem::path(profile) / L".config" / L"svnwalker" / L"settings.sqlite3";
}

bool SettingsStore::Open(const std::filesystem::path& path, std::string& error) {
  Close();
  error.clear();

  if (path.empty()) {
    error = "Settings file path is empty";
    return false;
  }
  const std::filesystem::path parent = path.parent_path();
  if (!parent.empty()) {
    std::error_code ec;
    std::filesystem::create_directories(parent, ec);
    if (ec) {
      error = "Cannot create settings directory: " + util::WideToUtf8(parent.wstring());
      return false;
    }
  }

  pathUtf8_ = util::WideToUtf8(path.wstring());
  const int rc = sqlite3_open_v2(pathUtf8_.c_str(), &db_,
                                  SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nullptr);
  if (rc != SQLITE_OK) {
    error = std::string("Cannot open settings database: ") + (db_ ? sqlite3_errmsg(db_) : "unknown error");
    if (db_) {
      sqlite3_close(db_);
      db_ = nullptr;
    }
    return false;
  }

  char* execError = nullptr;
  const int createRc = sqlite3_exec(db_,
                                    "CREATE TABLE IF NOT EXISTS settings ("
                                    "key TEXT PRIMARY KEY, value TEXT NOT NULL);",
                                    nullptr, nullptr, &execError);
  if (createRc != SQLITE_OK) {
    error = std::string("Cannot create settings table: ") + (execError ? execError : "unknown error");
    if (execError) {
      sqlite3_free(execError);
    }
    Close();
    return false;
  }
  return true;
}

void SettingsStore::Close() {
  if (db_) {
    sqlite3_close(db_);
    db_ = nullptr;
  }
}

std::optional<std::string> SettingsStore::GetRaw(const std::string& key) {
  if (!db_) {
    return std::nullopt;
  }
  sqlite3_stmt* stmt = nullptr;
  if (sqlite3_prepare_v2(db_, "SELECT value FROM settings WHERE key = ?1", -1, &stmt, nullptr) != SQLITE_OK) {
    return std::nullopt;
  }
  sqlite3_bind_text(stmt, 1, key.c_str(), static_cast<int>(key.size()), SQLITE_TRANSIENT);
  std::optional<std::string> result;
  if (sqlite3_step(stmt) == SQLITE_ROW) {
    const unsigned char* text = sqlite3_column_text(stmt, 0);
    const int bytes = sqlite3_column_bytes(stmt, 0);
    if (text != nullptr && bytes > 0) {
      result = std::string(reinterpret_cast<const char*>(text), static_cast<size_t>(bytes));
    } else {
      result = std::string();
    }
  }
  sqlite3_finalize(stmt);
  return result;
}

bool SettingsStore::SetRaw(const std::string& key, const std::string& value, std::string& error) {
  error.clear();
  if (!db_) {
    error = "Settings database is not open";
    return false;
  }
  sqlite3_stmt* stmt = nullptr;
  const char* sql =
      "INSERT INTO settings(key, value) VALUES(?1, ?2) "
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value";
  if (sqlite3_prepare_v2(db_, sql, -1, &stmt, nullptr) != SQLITE_OK) {
    error = std::string("Failed to save settings: ") + sqlite3_errmsg(db_);
    return false;
  }
  sqlite3_bind_text(stmt, 1, key.c_str(), static_cast<int>(key.size()), SQLITE_TRANSIENT);
  sqlite3_bind_text(stmt, 2, value.c_str(), static_cast<int>(value.size()), SQLITE_TRANSIENT);
  const int rc = sqlite3_step(stmt);
  sqlite3_finalize(stmt);
  if (rc != SQLITE_DONE) {
    error = std::string("Failed to save settings: ") + sqlite3_errmsg(db_);
    return false;
  }
  return true;
}

AppSettings SettingsStore::Load() {
  AppSettings settings;
  if (!db_) {
    return settings;
  }

  if (const auto startUrl = GetRaw("start_url")) {
    settings.startUrl = *startUrl;
  }
  if (const auto username = GetRaw("username")) {
    settings.username = *username;
  }
  if (const auto language = GetRaw("language")) {
    if (IsSupportedLanguage(*language)) {
      settings.language = *language;
    }
  }
  if (const auto encrypted = GetRaw("password_enc")) {
    std::string decryptError;
    settings.password = DecryptPassword(*encrypted, decryptError);
  }
  if (const auto extensionsRaw = GetRaw("preview_extensions")) {
    try {
      const nlohmann::json parsed = nlohmann::json::parse(*extensionsRaw);
      if (parsed.is_array()) {
        std::vector<std::string> values;
        bool allStrings = true;
        for (const auto& item : parsed) {
          if (!item.is_string()) {
            allStrings = false;
            break;
          }
          values.push_back(item.get<std::string>());
        }
        if (allStrings) {
          settings.previewExtensions = NormalizeExtensions(values);
        }
      }
    } catch (const nlohmann::json::exception&) {
      // 壊れた値は既定値のままにする
    }
  }
  if (const auto maxBytesRaw = GetRaw("preview_max_bytes")) {
    try {
      const long long parsed = std::stoll(*maxBytesRaw);
      if (parsed > 0) {
        settings.previewMaxBytes = std::clamp(parsed, kMinPreviewBytes, kMaxPreviewBytes);
      }
    } catch (const std::exception&) {
      // 壊れた値は既定値のままにする
    }
  }
  if (const auto presetsRaw = GetRaw("preview_filter_presets")) {
    try {
      const nlohmann::json parsed = nlohmann::json::parse(*presetsRaw);
      if (parsed.is_array()) {
        std::vector<PreviewFilterPreset> values;
        for (const auto& item : parsed) {
          if (!item.is_object() || !item.contains("name") || !item.contains("keyword") ||
              !item["name"].is_string() || !item["keyword"].is_string()) {
            continue;
          }
          values.push_back({item["name"].get<std::string>(), item["keyword"].get<std::string>()});
        }
        settings.previewFilterPresets = NormalizePresets(values);
      }
    } catch (const nlohmann::json::exception&) {
      // 壊れた値は既定値のままにする
    }
  }
  return settings;
}

bool SettingsStore::SetSetting(const std::string& key, const nlohmann::json& value, std::string& error) {
  error.clear();
  if (!db_) {
    error = "Settings database is not open";
    return false;
  }

  if (key == "startUrl" || key == "username") {
    if (!value.is_string()) {
      error = key + " must be a string";
      return false;
    }
    const std::string rawKey = key == "startUrl" ? "start_url" : "username";
    return SetRaw(rawKey, value.get<std::string>(), error);
  }

  if (key == "language") {
    if (!value.is_string()) {
      error = "language must be a string";
      return false;
    }
    const std::string language = value.get<std::string>();
    if (!IsSupportedLanguage(language)) {
      error = "language must be en or ja";
      return false;
    }
    return SetRaw("language", language, error);
  }

  if (key == "password") {
    if (!value.is_string()) {
      error = "password must be a string";
      return false;
    }
    std::string encrypted;
    if (!EncryptPassword(value.get<std::string>(), encrypted, error)) {
      return false;
    }
    return SetRaw("password_enc", encrypted, error);
  }

  if (key == "previewExtensions") {
    if (!value.is_array()) {
      error = "previewExtensions must be an array of strings";
      return false;
    }
    std::vector<std::string> values;
    for (const auto& item : value) {
      if (!item.is_string()) {
        error = "previewExtensions must be an array of strings";
        return false;
      }
      values.push_back(item.get<std::string>());
    }
    const std::vector<std::string> normalized = NormalizeExtensions(values);
    return SetRaw("preview_extensions", nlohmann::json(normalized).dump(), error);
  }

  if (key == "previewMaxBytes") {
    long long bytes = 0;
    if (value.is_number_unsigned()) {
      const uint64_t raw = value.get<uint64_t>();
      bytes = raw > static_cast<uint64_t>(kMaxPreviewBytes) ? kMaxPreviewBytes : static_cast<long long>(raw);
    } else if (value.is_number_integer()) {
      bytes = value.get<long long>();
    } else {
      error = "previewMaxBytes must be an integer";
      return false;
    }
    if (bytes <= 0) {
      error = "previewMaxBytes must be a positive integer";
      return false;
    }
    bytes = std::clamp<long long>(bytes, kMinPreviewBytes, kMaxPreviewBytes);
    return SetRaw("preview_max_bytes", std::to_string(bytes), error);
  }

  if (key == "previewFilterPresets") {
    if (!value.is_array()) {
      error = "previewFilterPresets must be an array of objects";
      return false;
    }
    std::vector<PreviewFilterPreset> values;
    for (const auto& item : value) {
      if (!item.is_object() || !item.contains("name") || !item.contains("keyword") ||
          !item["name"].is_string() || !item["keyword"].is_string()) {
        error = "Each previewFilterPresets item must be an object with string name and keyword";
        return false;
      }
      values.push_back({item["name"].get<std::string>(), item["keyword"].get<std::string>()});
    }
    const std::vector<PreviewFilterPreset> normalized = NormalizePresets(values);
    nlohmann::json array = nlohmann::json::array();
    for (const PreviewFilterPreset& preset : normalized) {
      nlohmann::json item;
      item["name"] = preset.name;
      item["keyword"] = preset.keyword;
      array.push_back(std::move(item));
    }
    return SetRaw("preview_filter_presets", array.dump(), error);
  }

  error = "Unknown setting key: " + key;
  return false;
}

}  // namespace svnwalker::config
