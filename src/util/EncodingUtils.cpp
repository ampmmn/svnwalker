#include "util/EncodingUtils.h"

#include "util/Utf8.h"

#include <windows.h>

#include <algorithm>
#include <cstddef>

namespace svnwalker::util {

namespace {

bool ContainsNul(const std::string& data, size_t checkLength) {
  const size_t limit = std::min(data.size(), checkLength);
  for (size_t i = 0; i < limit; ++i) {
    if (data[i] == '\0') {
      return true;
    }
  }
  return false;
}

bool LooksLikeBinaryText(const std::string& utf8) {
  if (utf8.empty()) {
    return false;
  }
  const size_t check = std::min<size_t>(utf8.size(), 8192);
  size_t controls = 0;
  for (size_t i = 0; i < check; ++i) {
    const unsigned char c = static_cast<unsigned char>(utf8[i]);
    if (c < 0x20 && c != '\t' && c != '\n' && c != '\r' && c != '\f' && c != '\v') {
      ++controls;
    }
  }
  return controls > 0 && controls * 20 > check;
}

// UTF-8 として妥当なら out にコピーする。truncated の場合は末尾の不完全シーケンスを落とす。
bool TryUtf8(const char* data, int length, bool truncated, std::string& out) {
  if (length <= 0) {
    out.clear();
    return true;
  }
  const int maxDrop = truncated ? std::min(3, length) : 0;
  for (int drop = 0; drop <= maxDrop; ++drop) {
    const int n = length - drop;
    if (n <= 0) {
      out.clear();
      return true;
    }
    const int needed = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, data, n, nullptr, 0);
    if (needed > 0) {
      out.assign(data, static_cast<size_t>(n));
      return true;
    }
  }
  return false;
}

bool ConvertCodePage(const char* data, int length, UINT codePage, bool truncated, std::string& out) {
  if (length <= 0) {
    out.clear();
    return true;
  }
  const int maxDrop = truncated ? std::min(3, length) : 0;
  for (int drop = 0; drop <= maxDrop; ++drop) {
    const int n = length - drop;
    if (n <= 0) {
      out.clear();
      return true;
    }
    const int wideNeeded = MultiByteToWideChar(codePage, MB_ERR_INVALID_CHARS, data, n, nullptr, 0);
    if (wideNeeded <= 0) {
      continue;
    }
    std::wstring wide(static_cast<size_t>(wideNeeded), L'\0');
    if (MultiByteToWideChar(codePage, MB_ERR_INVALID_CHARS, data, n, wide.data(), wideNeeded) <= 0) {
      continue;
    }
    const int utf8Needed = WideCharToMultiByte(CP_UTF8, 0, wide.data(), wideNeeded, nullptr, 0, nullptr, nullptr);
    if (utf8Needed <= 0) {
      continue;
    }
    out.assign(static_cast<size_t>(utf8Needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wide.data(), wideNeeded, out.data(), utf8Needed, nullptr, nullptr);
    return true;
  }
  return false;
}

bool DecodeUtf16(const std::string& raw, bool bigEndian, bool truncated, std::string& out) {
  if (raw.size() <= 2) {
    out.clear();
    return true;
  }
  const char* data = raw.data() + 2;
  size_t bytes = raw.size() - 2;
  if (bigEndian) {
    // UTF-16BE を LE に変換してからデコードする
    std::string swapped(bytes - (bytes % 2), '\0');
    for (size_t i = 0; i + 1 < bytes; i += 2) {
      swapped[i] = data[i + 1];
      swapped[i + 1] = data[i];
    }
    // BOM は不要なので先頭からデコードする (swapped は UTF-16LE バイト列)
    std::wstring wide(swapped.size() / 2, L'\0');
    const int count = MultiByteToWideChar(1200, 0, swapped.data(), static_cast<int>(swapped.size()), wide.data(),
                                          static_cast<int>(wide.size()));
    if (count <= 0) {
      return false;
    }
    out = WideToUtf8(std::wstring_view(wide.data(), static_cast<size_t>(count)));
    return true;
  }
  if (truncated && bytes % 2 != 0) {
    --bytes;
  }
  const int chars = static_cast<int>(bytes / 2);
  if (chars <= 0) {
    out.clear();
    return true;
  }
  std::wstring wide(static_cast<size_t>(chars), L'\0');
  const int count = MultiByteToWideChar(1200, 0, data, chars * 2, wide.data(), chars);
  if (count <= 0) {
    return false;
  }
  out = WideToUtf8(std::wstring_view(wide.data(), static_cast<size_t>(count)));
  return true;
}

}  // namespace

DecodedText DecodeText(const std::string& raw, bool truncated) {
  DecodedText result;
  if (raw.empty()) {
    result.encoding = "utf-8";
    return result;
  }

  // BOM による判定を優先する
  if (raw.size() >= 3 && static_cast<unsigned char>(raw[0]) == 0xEF &&
      static_cast<unsigned char>(raw[1]) == 0xBB && static_cast<unsigned char>(raw[2]) == 0xBF) {
    if (TryUtf8(raw.data() + 3, static_cast<int>(raw.size() - 3), truncated, result.utf8)) {
      result.encoding = "utf-8";
      if (LooksLikeBinaryText(result.utf8)) {
        result.binary = true;
      }
      return result;
    }
    result.binary = true;
    result.encoding = "utf-8";
    return result;
  }

  if (raw.size() >= 2 && static_cast<unsigned char>(raw[0]) == 0xFF &&
      static_cast<unsigned char>(raw[1]) == 0xFE) {
    if (DecodeUtf16(raw, false, truncated, result.utf8)) {
      result.encoding = "utf-16le";
      if (LooksLikeBinaryText(result.utf8)) {
        result.binary = true;
      }
      return result;
    }
    result.binary = true;
    result.encoding = "utf-16le";
    return result;
  }
  if (raw.size() >= 2 && static_cast<unsigned char>(raw[0]) == 0xFE &&
      static_cast<unsigned char>(raw[1]) == 0xFF) {
    if (DecodeUtf16(raw, true, truncated, result.utf8)) {
      result.encoding = "utf-16be";
      if (LooksLikeBinaryText(result.utf8)) {
        result.binary = true;
      }
      return result;
    }
    result.binary = true;
    result.encoding = "utf-16be";
    return result;
  }

  if (ContainsNul(raw, 8192)) {
    result.binary = true;
    return result;
  }

  if (TryUtf8(raw.data(), static_cast<int>(raw.size()), truncated, result.utf8)) {
    result.encoding = "utf-8";
    if (LooksLikeBinaryText(result.utf8)) {
      result.binary = true;
    }
    return result;
  }

  if (ConvertCodePage(raw.data(), static_cast<int>(raw.size()), 932, truncated, result.utf8)) {
    result.encoding = "cp932";
    if (LooksLikeBinaryText(result.utf8)) {
      result.binary = true;
    }
    return result;
  }

  result.binary = true;
  return result;
}

}  // namespace svnwalker::util
