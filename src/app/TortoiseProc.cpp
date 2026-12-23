#include "app/TortoiseProc.h"

#include "util/UrlUtils.h"
#include "util/Utf8.h"

#include <windows.h>

#include <string>

namespace svnwalker::app::tortoise {

namespace {

bool ContainsUnsafeUrlCharacter(const std::string& url) {
  for (const unsigned char ch : url) {
    if (ch == '"' || ch < 0x20 || ch == 0x7F) {
      return true;
    }
  }
  return false;
}

}  // namespace

bool IsTortoiseProcAvailable(const std::wstring& exePath) {
  if (exePath.empty()) {
    return false;
  }
  const DWORD attributes = GetFileAttributesW(exePath.c_str());
  if (attributes == INVALID_FILE_ATTRIBUTES) {
    return false;
  }
  return (attributes & FILE_ATTRIBUTE_DIRECTORY) == 0;
}

bool BuildLogCommandLine(const std::wstring& exePath, const std::string& url, std::wstring& commandLine,
                         std::string& error) {
  commandLine.clear();
  error.clear();
  if (exePath.empty() || exePath.find(L'"') != std::wstring::npos) {
    error = "Invalid TortoiseProc.exe path";
    return false;
  }
  if (!urlutil::IsHttpUrl(url) || ContainsUnsafeUrlCharacter(url)) {
    error = "Only http:// or https:// URLs can show logs";
    return false;
  }
  const std::wstring wideUrl = util::Utf8ToWide(url);
  commandLine = L"\"" + exePath + L"\" /command:log /path:\"" + wideUrl + L"\"";
  return true;
}

bool LaunchLogWithExecutable(const std::wstring& exePath, const std::string& url, std::string& error) {
  error.clear();
  if (!IsTortoiseProcAvailable(exePath)) {
    error = "TortoiseProc.exe was not found";
    return false;
  }
  std::wstring commandLine;
  if (!BuildLogCommandLine(exePath, url, commandLine, error)) {
    return false;
  }
  std::wstring mutableCommandLine = commandLine;
  STARTUPINFOW startupInfo{};
  startupInfo.cb = sizeof(startupInfo);
  PROCESS_INFORMATION processInfo{};
  const BOOL created = CreateProcessW(exePath.c_str(), mutableCommandLine.data(), nullptr, nullptr, FALSE, 0,
                                      nullptr, nullptr, &startupInfo, &processInfo);
  if (!created) {
    const DWORD lastError = GetLastError();
    error = "Failed to launch TortoiseProc.exe (error code: " + std::to_string(lastError) + ")";
    return false;
  }
  CloseHandle(processInfo.hThread);
  CloseHandle(processInfo.hProcess);
  return true;
}

bool LaunchLog(const std::string& url, std::string& error) {
  return LaunchLogWithExecutable(kDefaultTortoiseProcPath, url, error);
}

}  // namespace svnwalker::app::tortoise
