#include "util/Utf8.h"

#include <windows.h>

#include <limits>

namespace svnwalker::util {

std::wstring Utf8ToWide(std::string_view utf8) {
  if (utf8.empty()) {
    return {};
  }
  const int srcLen = static_cast<int>(utf8.size());
  const int needed = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), srcLen, nullptr, 0);
  if (needed <= 0) {
    return {};
  }
  std::wstring result(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), srcLen, result.data(), needed);
  return result;
}

std::string WideToUtf8(std::wstring_view wide) {
  if (wide.empty()) {
    return {};
  }
  const int srcLen = static_cast<int>(wide.size());
  const int needed = WideCharToMultiByte(CP_UTF8, 0, wide.data(), srcLen, nullptr, 0, nullptr, nullptr);
  if (needed <= 0) {
    return {};
  }
  std::string result(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.data(), srcLen, result.data(), needed, nullptr, nullptr);
  return result;
}

std::string SanitizeUtf8(std::string_view input) {
  if (input.empty()) {
    return {};
  }
  const int srcLen = static_cast<int>(input.size());
  const int wideNeeded = MultiByteToWideChar(CP_UTF8, 0, input.data(), srcLen, nullptr, 0);
  if (wideNeeded <= 0) {
    return {};
  }
  std::wstring wide(static_cast<size_t>(wideNeeded), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, input.data(), srcLen, wide.data(), wideNeeded);
  return WideToUtf8(wide);
}

}  // namespace svnwalker::util
