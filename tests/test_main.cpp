#include "app/ActivationFocusGate.h"
#include "app/NavigationFocusGate.h"
#include "app/TortoiseProc.h"
#include "config/SettingsStore.h"
#include "repo/CancelToken.h"
#include "repo/PropfindParser.h"
#include "repo/WebDavClient.h"
#include "util/Base64.h"
#include "util/EncodingUtils.h"
#include "util/UrlUtils.h"

#include <windows.h>

#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace {

int g_checks = 0;
int g_failures = 0;

void ReportCheck(bool ok, const char* expression, const char* file, int line) {
  ++g_checks;
  if (!ok) {
    ++g_failures;
    std::cerr << file << ":" << line << ": CHECK failed: " << expression << "\n";
  }
}

#define CHECK(expr) ReportCheck((expr), #expr, __FILE__, __LINE__)

#define CHECK_EQ(actual, expected)                                                                  \
  do {                                                                                              \
    const auto& actualValue = (actual);                                                             \
    const auto& expectedValue = (expected);                                                         \
    ++g_checks;                                                                                     \
    if (!(actualValue == expectedValue)) {                                                          \
      ++g_failures;                                                                                 \
      std::cerr << __FILE__ << ":" << __LINE__ << ": CHECK_EQ failed: " #actual " != " #expected     \
                << "\n";                                                                            \
    }                                                                                               \
  } while (false)

void TestNavigationFocusGate() {
  svnwalker::app::NavigationFocusGate gate;
  CHECK(!gate.focused());
  CHECK(gate.ShouldFocus());
  CHECK(gate.focused());
  CHECK(!gate.ShouldFocus());
  CHECK(!gate.ShouldFocus());
}

void TestActivationFocusGate() {
  svnwalker::app::ActivationFocusGate gate;
  CHECK(!gate.active());
  CHECK(!gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_INACTIVE));
  CHECK(gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_ACTIVE));
  CHECK(gate.active());
  CHECK(!gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_ACTIVE));
  CHECK(!gate.ShouldRestoreOnActivate(WM_SETFOCUS, 0));
  CHECK(!gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_CLICKACTIVE));
  CHECK(!gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_INACTIVE));
  CHECK(!gate.active());
  CHECK(gate.ShouldRestoreOnActivate(WM_SETFOCUS, 0));
  CHECK(gate.active());
  CHECK(!gate.ShouldRestoreOnActivate(WM_SETFOCUS, 0));
  CHECK(!gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_INACTIVE));
  CHECK(gate.ShouldRestoreOnActivate(WM_ACTIVATE, WA_CLICKACTIVE));
  CHECK(!gate.ShouldRestoreOnActivate(WM_SIZE, 0));
}

void TestTortoiseProc() {
  using namespace svnwalker::app::tortoise;
  namespace fs = std::filesystem;

  CHECK_EQ(std::wstring(kDefaultTortoiseProcPath),
           std::wstring(L"C:\\Program Files\\TortoiseSVN\\bin\\TortoiseProc.exe"));
  CHECK(!IsTortoiseProcAvailable(L""));

  wchar_t tempBuffer[32768] = {};
  const DWORD length = GetTempPathW(static_cast<DWORD>(std::size(tempBuffer)), tempBuffer);
  CHECK(length > 0 && length < std::size(tempBuffer));
  const fs::path baseDir = fs::path(std::wstring(tempBuffer, length)) / L"svnwalker_test_tortoise";
  std::error_code ec;
  fs::remove_all(baseDir, ec);
  fs::create_directories(baseDir, ec);
  const fs::path exePath = baseDir / L"TortoiseProc.exe";
  {
    std::ofstream out(exePath, std::ios::binary);
    out << "dummy";
  }

  CHECK(!IsTortoiseProcAvailable(baseDir.wstring()));
  CHECK(IsTortoiseProcAvailable(exePath.wstring()));
  CHECK(!IsTortoiseProcAvailable((baseDir / L"missing.exe").wstring()));

  std::wstring commandLine;
  std::string error;
  const std::wstring defaultExe = kDefaultTortoiseProcPath;
  CHECK(BuildLogCommandLine(defaultExe, "https://example.com/repo/dir/", commandLine, error));
  CHECK(error.empty());
  CHECK_EQ(commandLine,
           std::wstring(
               L"\"C:\\Program Files\\TortoiseSVN\\bin\\TortoiseProc.exe\" /command:log "
               L"/path:\"https://example.com/repo/dir/\""));
  CHECK(commandLine.find(L"/command:log") != std::wstring::npos);

  const std::string japaneseUrl = "https://example.com/\xE6\x97\xA5\xE6\x9C\xAC/";
  CHECK(BuildLogCommandLine(defaultExe, japaneseUrl, commandLine, error));
  CHECK_EQ(commandLine, std::wstring(L"\"C:\\Program Files\\TortoiseSVN\\bin\\TortoiseProc.exe\" /command:log "
                                     L"/path:\"https://example.com/\u65E5\u672C/\""));
  CHECK(BuildLogCommandLine(defaultExe, "ftp://example.com/repo/", commandLine, error) == false);
  CHECK(!error.empty());
  CHECK(commandLine.empty());
  CHECK(BuildLogCommandLine(defaultExe, "https://example.com/a\"b", commandLine, error) == false);
  CHECK(!error.empty());
  CHECK(BuildLogCommandLine(L"C:\\bad\"path\\TortoiseProc.exe", "https://example.com/repo/", commandLine, error) ==
        false);
  CHECK(!error.empty());

  CHECK(!LaunchLogWithExecutable((baseDir / L"missing.exe").wstring(), "https://example.com/repo/", error));
  CHECK(!error.empty());

  fs::remove_all(baseDir, ec);
}

void TestUrlUtils() {
  std::string out;
  std::string error;

  CHECK(svnwalker::urlutil::NormalizeDirectoryUrl("https://svn.apache.org/repos/asf", out, error));
  CHECK_EQ(out, std::string("https://svn.apache.org/repos/asf/"));
  CHECK(error.empty());

  CHECK(svnwalker::urlutil::NormalizeDirectoryUrl(" https://example.com ", out, error));
  CHECK_EQ(out, std::string("https://example.com/"));

  CHECK(!svnwalker::urlutil::NormalizeDirectoryUrl("ftp://example.com/repo", out, error));
  CHECK(!error.empty());
  CHECK(!svnwalker::urlutil::NormalizeDirectoryUrl("not a url", out, error));

  CHECK(svnwalker::urlutil::NormalizeFileUrl("https://svn.apache.org/repos/asf/apr/README", out, error));
  CHECK_EQ(out, std::string("https://svn.apache.org/repos/asf/apr/README"));

  const std::string base = "https://svn.apache.org/repos/asf/apr/";
  CHECK_EQ(svnwalker::urlutil::ResolveHref(base, "/repos/asf/apr/apr/", true),
           std::string("https://svn.apache.org/repos/asf/apr/apr/"));
  CHECK_EQ(svnwalker::urlutil::ResolveHref(base, "apr-iconv/", true),
           std::string("https://svn.apache.org/repos/asf/apr/apr-iconv/"));
  CHECK_EQ(svnwalker::urlutil::ResolveHref(base, "/repos/asf/apr/README", false),
           std::string("https://svn.apache.org/repos/asf/apr/README"));
  CHECK_EQ(svnwalker::urlutil::ResolveHref(base, "https://other.example/x/y/", true),
           std::string("https://other.example/x/y/"));

  CHECK_EQ(svnwalker::urlutil::ExtractNameFromHref("/repos/asf/apr/apr/"), std::string("apr"));
  CHECK_EQ(svnwalker::urlutil::ExtractNameFromHref("/repos/asf/a%20b/"), std::string("a b"));
  CHECK_EQ(svnwalker::urlutil::ExtractNameFromHref("/repos/%E6%97%A5%E6%9C%AC.txt"),
           std::string("\xE6\x97\xA5\xE6\x9C\xAC.txt"));
  CHECK_EQ(svnwalker::urlutil::ExtractNameFromHref("/repos/dir/file.txt?rev=1"), std::string("file.txt"));

  const std::string segment = "a b/\xE6\x97\xA5\xE6\x9C\xAC.txt";
  CHECK_EQ(svnwalker::urlutil::PercentDecode(svnwalker::urlutil::PercentEncodeSegment(segment)), segment);
  CHECK_EQ(svnwalker::urlutil::PercentDecode("a+b%20c"), std::string("a+b c"));

  CHECK_EQ(svnwalker::urlutil::NormalizePathForCompare("https://svn.apache.org/repos/asf/apr/"),
           std::string("/repos/asf/apr"));
  CHECK_EQ(svnwalker::urlutil::NormalizePathForCompare("/repos/asf/apr"), std::string("/repos/asf/apr"));
  CHECK_EQ(svnwalker::urlutil::NormalizePathForCompare("/repos/asf/a%20b/"), std::string("/repos/asf/a b"));
  CHECK(svnwalker::urlutil::IsHttpUrl("https://svn.apache.org/repos/asf/"));
  CHECK(!svnwalker::urlutil::IsHttpUrl("file:///C:/repo/"));
}

void TestPropfindParser() {
  const std::string xml = R"XML(<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:ns0="DAV:">
<D:response xmlns:lp1="DAV:" xmlns:lp3="http://subversion.tigris.org/xmlns/dav/" xmlns:g0="DAV:">
<D:href>/repos/asf/apr/</D:href>
<D:propstat>
<D:prop>
<lp1:resourcetype><D:collection/></lp1:resourcetype>
<lp1:getlastmodified>Sat, 19 Dec 2026 23:53:23 GMT</lp1:getlastmodified>
<lp1:version-name>1942310</lp1:version-name>
<lp1:creator-displayname>ylavic</lp1:creator-displayname>
<lp1:creationdate>2026-12-19T23:53:23.361885Z</lp1:creationdate>
<lp1:getetag>W/"1942310//apr"</lp1:getetag>
</D:prop>
<D:status>HTTP/1.1 200 OK</D:status>
</D:propstat>
<D:propstat>
<D:prop>
<g0:getcontentlength/>
<g0:md5-checksum/>
</D:prop>
<D:status>HTTP/1.1 404 Not Found</D:status>
</D:propstat>
</D:response>
<D:response xmlns:lp1="DAV:">
<D:href>/repos/asf/apr/README</D:href>
<D:propstat>
<D:prop>
<lp1:resourcetype/>
<lp1:getcontentlength>7685</lp1:getcontentlength>
<lp1:getlastmodified>Sun, 13 Dec 2026 17:21:50 GMT</lp1:getlastmodified>
<lp1:version-name>1942006</lp1:version-name>
<lp1:creator-displayname>ivan</lp1:creator-displayname>
<lp1:creationdate>2026-12-13T17:21:50.706872Z</lp1:creationdate>
</D:prop>
<D:status>HTTP/1.1 200 OK</D:status>
</D:propstat>
</D:response>
</D:multistatus>)XML";

  std::vector<svnwalker::repo::DavEntry> entries;
  std::string error;
  CHECK(svnwalker::repo::ParsePropfindXml(xml.data(), xml.size(), entries, error));
  CHECK(error.empty());
  CHECK_EQ(entries.size(), size_t{2});
  if (entries.size() == 2) {
    CHECK(entries[0].isDir);
    CHECK_EQ(entries[0].href, std::string("/repos/asf/apr/"));
    CHECK_EQ(entries[0].versionName, std::string("1942310"));
    CHECK_EQ(entries[0].creatorDisplayName, std::string("ylavic"));
    CHECK_EQ(entries[0].creationDate, std::string("2026-12-19T23:53:23.361885Z"));
    CHECK_EQ(entries[0].lastModified, std::string("Sat, 19 Dec 2026 23:53:23 GMT"));
    CHECK_EQ(entries[0].contentLength, -1LL);

    CHECK(!entries[1].isDir);
    CHECK_EQ(entries[1].href, std::string("/repos/asf/apr/README"));
    CHECK_EQ(entries[1].contentLength, 7685LL);
    CHECK_EQ(entries[1].versionName, std::string("1942006"));
    CHECK_EQ(entries[1].creatorDisplayName, std::string("ivan"));
  }

  std::vector<svnwalker::repo::DavEntry> badEntries;
  const std::string broken = "<D:multistatus><D:response>";
  CHECK(!svnwalker::repo::ParsePropfindXml(broken.data(), broken.size(), badEntries, error));
  CHECK(!error.empty());
  CHECK(!svnwalker::repo::ParsePropfindXml("", 0, badEntries, error));
}

void TestEncoding() {
  using svnwalker::util::DecodeText;

  {
    const std::string bom = "\xEF\xBB\xBFhello";
    const auto decoded = DecodeText(bom, false);
    CHECK(!decoded.binary);
    CHECK_EQ(decoded.encoding, std::string("utf-8"));
    CHECK_EQ(decoded.utf8, std::string("hello"));
  }
  {
    // CP932 の「あ」
    const std::string cp932 = "\x82\xA0";
    const auto decoded = DecodeText(cp932, false);
    CHECK(!decoded.binary);
    CHECK_EQ(decoded.encoding, std::string("cp932"));
    CHECK_EQ(decoded.utf8, std::string("\xE3\x81\x82"));
  }
  {
    // 途中で切れた UTF-8 (「a」+「あ」の先頭 2 バイト)
    const std::string truncated = std::string("a") + "\xE3\x81";
    const auto decoded = DecodeText(truncated, true);
    CHECK(!decoded.binary);
    CHECK_EQ(decoded.encoding, std::string("utf-8"));
    CHECK_EQ(decoded.utf8, std::string("a"));
  }
  {
    const std::string binary = std::string("abc\0def", 7);
    const auto decoded = DecodeText(binary, false);
    CHECK(decoded.binary);
  }
  {
    const auto decoded = DecodeText("", false);
    CHECK(!decoded.binary);
    CHECK(decoded.utf8.empty());
  }
}

void TestBase64() {
  const std::vector<uint8_t> bytes = {0, 1, 2, 250, 255};
  const std::string encoded = svnwalker::util::Base64Encode(bytes);
  std::vector<uint8_t> decoded;
  CHECK(svnwalker::util::Base64Decode(encoded, decoded));
  CHECK(decoded == bytes);

  CHECK_EQ(svnwalker::util::Base64Encode({'h', 'e', 'l', 'l', 'o'}), std::string("aGVsbG8="));
  CHECK(svnwalker::util::Base64Decode("aGVsbG8=", decoded));
  CHECK_EQ(std::string(decoded.begin(), decoded.end()), std::string("hello"));

  CHECK(!svnwalker::util::Base64Decode("aGVsbG8", decoded));
  CHECK(!svnwalker::util::Base64Decode("!!!!", decoded));
}

void TestSettingsStore() {
  using svnwalker::config::SettingsStore;
  namespace fs = std::filesystem;

  wchar_t tempBuffer[32768] = {};
  const DWORD length = GetTempPathW(static_cast<DWORD>(std::size(tempBuffer)), tempBuffer);
  CHECK(length > 0 && length < std::size(tempBuffer));
  const fs::path baseDir = fs::path(std::wstring(tempBuffer, length)) / L"svnwalker_test_settings";
  std::error_code ec;
  fs::remove_all(baseDir, ec);
  const fs::path dbPath = baseDir / L"settings.sqlite3";

  SettingsStore store;
  std::string error;
  CHECK(store.Open(dbPath, error));
  CHECK(store.IsOpen());
  CHECK(fs::exists(dbPath));

  {
    const auto defaults = store.Load();
    CHECK(defaults.startUrl.empty());
    CHECK(defaults.username.empty());
    CHECK(defaults.password.empty());
    CHECK_EQ(defaults.language, std::string("en"));
    CHECK_EQ(defaults.previewExtensions.size(), size_t{1});
    CHECK_EQ(defaults.previewExtensions[0], std::string(".txt"));
    CHECK_EQ(defaults.previewMaxBytes, 2LL * 1024 * 1024);
    CHECK(defaults.previewFilterPresets.empty());
  }

  CHECK(store.SetSetting("startUrl", "https://svn.apache.org/repos/asf/", error));
  CHECK(store.SetSetting("username", "alice", error));
  CHECK(store.SetSetting("password", "secret-pass", error));
  CHECK(store.SetSetting("language", "ja", error));
  CHECK(store.SetSetting("previewExtensions", nlohmann::json::array({".TXT", "md", ".txt", "  "}), error));
  CHECK(store.SetSetting("previewMaxBytes", 102400, error));

  {
    std::string languageError;
    CHECK(!store.SetSetting("language", "fr", languageError));
    CHECK(!languageError.empty());
    languageError.clear();
    CHECK(!store.SetSetting("language", 1, languageError));
    CHECK(!languageError.empty());
  }

  {
    nlohmann::json presetsInput = nlohmann::json::array();
    presetsInput.push_back({{"name", "  Error  "}, {"keyword", " error "}});
    presetsInput.push_back({{"name", ""}, {"keyword", "skip-empty-name"}});
    presetsInput.push_back({{"name", "skip-empty-keyword"}, {"keyword", "   "}});
    presetsInput.push_back({{"name", "Failure"}, {"keyword", "warn | error"}});
    CHECK(store.SetSetting("previewFilterPresets", presetsInput, error));

    const auto savedPresets = store.GetRaw("preview_filter_presets");
    CHECK(savedPresets.has_value());
    if (savedPresets) {
      const nlohmann::json savedJson = nlohmann::json::parse(*savedPresets);
      CHECK(savedJson.is_array());
      CHECK_EQ(savedJson.size(), size_t{2});
      if (savedJson.size() == 2) {
        CHECK_EQ(savedJson[0]["name"].get<std::string>(), std::string("Error"));
        CHECK_EQ(savedJson[0]["keyword"].get<std::string>(), std::string("error"));
        CHECK_EQ(savedJson[1]["name"].get<std::string>(), std::string("Failure"));
        CHECK_EQ(savedJson[1]["keyword"].get<std::string>(), std::string("warn | error"));
      }
    }
  }

  {
    std::string presetsError;
    CHECK(!store.SetSetting("previewFilterPresets", nlohmann::json("not-array"), presetsError));
    CHECK(!presetsError.empty());
    presetsError.clear();
    nlohmann::json missingKeyword = nlohmann::json::array();
    missingKeyword.push_back({{"name", "only-name"}});
    CHECK(!store.SetSetting("previewFilterPresets", missingKeyword, presetsError));
    CHECK(!presetsError.empty());
    presetsError.clear();
    nlohmann::json wrongType = nlohmann::json::array();
    wrongType.push_back({{"name", 1}, {"keyword", "kw"}});
    CHECK(!store.SetSetting("previewFilterPresets", wrongType, presetsError));
    CHECK(!presetsError.empty());
  }

  const auto encrypted = store.GetRaw("password_enc");
  CHECK(encrypted.has_value());
  if (encrypted) {
    CHECK(!encrypted->empty());
    CHECK(encrypted->find("secret-pass") == std::string::npos);
  }

  {
    const auto loaded = store.Load();
    CHECK_EQ(loaded.startUrl, std::string("https://svn.apache.org/repos/asf/"));
    CHECK_EQ(loaded.username, std::string("alice"));
    CHECK_EQ(loaded.password, std::string("secret-pass"));
    CHECK_EQ(loaded.language, std::string("ja"));
    CHECK_EQ(loaded.previewExtensions.size(), size_t{2});
    if (loaded.previewExtensions.size() == 2) {
      CHECK_EQ(loaded.previewExtensions[0], std::string(".txt"));
      CHECK_EQ(loaded.previewExtensions[1], std::string(".md"));
    }
    CHECK_EQ(loaded.previewMaxBytes, 102400LL);
    CHECK_EQ(loaded.previewFilterPresets.size(), size_t{2});
    if (loaded.previewFilterPresets.size() == 2) {
      CHECK_EQ(loaded.previewFilterPresets[0].name, std::string("Error"));
      CHECK_EQ(loaded.previewFilterPresets[0].keyword, std::string("error"));
      CHECK_EQ(loaded.previewFilterPresets[1].name, std::string("Failure"));
      CHECK_EQ(loaded.previewFilterPresets[1].keyword, std::string("warn | error"));
    }
  }

  std::string unknownError;
  CHECK(!store.SetSetting("unknownKey", "value", unknownError));
  CHECK(!unknownError.empty());

  store.Close();

  SettingsStore reopened;
  CHECK(reopened.Open(dbPath, error));
  {
    const auto loaded = reopened.Load();
    CHECK_EQ(loaded.username, std::string("alice"));
    CHECK_EQ(loaded.password, std::string("secret-pass"));
    CHECK_EQ(loaded.language, std::string("ja"));
    CHECK_EQ(loaded.previewFilterPresets.size(), size_t{2});
    if (loaded.previewFilterPresets.size() == 2) {
      CHECK_EQ(loaded.previewFilterPresets[0].name, std::string("Error"));
      CHECK_EQ(loaded.previewFilterPresets[1].keyword, std::string("warn | error"));
    }
  }

  {
    std::string rawError;
    CHECK(reopened.SetRaw("preview_filter_presets", "not-json", rawError));
    CHECK(reopened.Load().previewFilterPresets.empty());
    CHECK(reopened.SetRaw("preview_filter_presets", R"({"name":"x","keyword":"y"})", rawError));
    CHECK(reopened.Load().previewFilterPresets.empty());
    // 壊れた要素は読み飛ばし、有効な要素だけを読み込む
    CHECK(reopened.SetRaw("preview_filter_presets",
                          R"([{"name":"ok","keyword":"kw"},{"name":""},{"name":"n","keyword":2}])", rawError));
    const auto partial = reopened.Load().previewFilterPresets;
    CHECK_EQ(partial.size(), size_t{1});
    if (partial.size() == 1) {
      CHECK_EQ(partial[0].name, std::string("ok"));
      CHECK_EQ(partial[0].keyword, std::string("kw"));
    }
  }

  CHECK(reopened.SetSetting("password", "", error));
  CHECK(reopened.Load().password.empty());
  {
    std::string languageRawError;
    CHECK(reopened.SetRaw("language", "fr", languageRawError));
    CHECK_EQ(reopened.Load().language, std::string("en"));
    CHECK(reopened.SetRaw("language", "en", languageRawError));
    CHECK_EQ(reopened.Load().language, std::string("en"));
    CHECK(reopened.SetSetting("language", "ja", error));
    CHECK_EQ(reopened.Load().language, std::string("ja"));
  }
  reopened.Close();

  fs::remove_all(baseDir, ec);
}

void RunLiveTest(const std::string& url) {
  using namespace svnwalker;
  std::cout << "== Live test: " << url << " ==\n";
  repo::WebDavClient client("", "");
  repo::CancelToken cancel;
  const auto listResult = client.ListDirectory(url, cancel);
  if (!listResult.ok) {
    std::cerr << "ListDirectory failed: [" << repo::ErrorCodeToString(listResult.error.code)
              << "] " << listResult.error.message << "\n";
    ++g_failures;
    return;
  }
  std::cout << "Entries: " << listResult.value.size() << "\n";
  const std::string* firstFileUrl = nullptr;
  size_t shown = 0;
  for (const auto& node : listResult.value) {
    if (shown < 12) {
      std::cout << "  " << (node.isDir ? "[D]" : "[F]") << " " << node.name << " | rev=" << node.rev
                << " | author=" << node.author << " | date=" << node.date << " | size=" << node.size << "\n";
      ++shown;
    }
    if (firstFileUrl == nullptr && !node.isDir) {
      firstFileUrl = &node.url;
    }
  }
  if (firstFileUrl != nullptr) {
    const std::string fileUrl = *firstFileUrl;
    std::cout << "GetFileContent: " << fileUrl << "\n";
    const auto contentResult = client.GetFileContent(fileUrl, 2u * 1024u * 1024u, cancel);
    if (!contentResult.ok) {
      std::cerr << "GetFileContent failed: [" << repo::ErrorCodeToString(contentResult.error.code)
                << "] " << contentResult.error.message << "\n";
      ++g_failures;
      return;
    }
    const auto& content = contentResult.value;
    std::cout << "  binary=" << content.binary << " truncated=" << content.truncated
              << " encoding=" << content.encoding << " size=" << content.size
              << " contentType=" << content.contentType << "\n";
    std::string preview = content.utf8.substr(0, 120);
    for (char& ch : preview) {
      if (ch == '\n' || ch == '\r') {
        ch = ' ';
      }
    }
    std::cout << "  head: " << preview << "\n";
  }
}

}  // namespace

int main(int argc, char** argv) {
  TestNavigationFocusGate();
  TestActivationFocusGate();
  TestTortoiseProc();
  TestUrlUtils();
  TestPropfindParser();
  TestEncoding();
  TestBase64();
  TestSettingsStore();

  if (argc > 1) {
    RunLiveTest(argv[1]);
  }

  std::cout << "Checks: " << g_checks << ", Failures: " << g_failures << "\n";
  return g_failures == 0 ? 0 : 1;
}
