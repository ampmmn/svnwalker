#include "util/Base64.h"

namespace svnwalker::util {

namespace {

constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

int DecodeChar(char c) {
  if (c >= 'A' && c <= 'Z') {
    return c - 'A';
  }
  if (c >= 'a' && c <= 'z') {
    return c - 'a' + 26;
  }
  if (c >= '0' && c <= '9') {
    return c - '0' + 52;
  }
  if (c == '+') {
    return 62;
  }
  if (c == '/') {
    return 63;
  }
  return -1;
}

}  // namespace

std::string Base64Encode(const std::vector<uint8_t>& data) {
  std::string out;
  out.reserve(((data.size() + 2) / 3) * 4);

  size_t i = 0;
  while (i + 3 <= data.size()) {
    const uint32_t n = (static_cast<uint32_t>(data[i]) << 16) |
                       (static_cast<uint32_t>(data[i + 1]) << 8) |
                       static_cast<uint32_t>(data[i + 2]);
    out.push_back(kAlphabet[(n >> 18) & 0x3F]);
    out.push_back(kAlphabet[(n >> 12) & 0x3F]);
    out.push_back(kAlphabet[(n >> 6) & 0x3F]);
    out.push_back(kAlphabet[n & 0x3F]);
    i += 3;
  }

  const size_t remaining = data.size() - i;
  if (remaining == 1) {
    const uint32_t n = static_cast<uint32_t>(data[i]) << 16;
    out.push_back(kAlphabet[(n >> 18) & 0x3F]);
    out.push_back(kAlphabet[(n >> 12) & 0x3F]);
    out.push_back('=');
    out.push_back('=');
  } else if (remaining == 2) {
    const uint32_t n = (static_cast<uint32_t>(data[i]) << 16) |
                       (static_cast<uint32_t>(data[i + 1]) << 8);
    out.push_back(kAlphabet[(n >> 18) & 0x3F]);
    out.push_back(kAlphabet[(n >> 12) & 0x3F]);
    out.push_back(kAlphabet[(n >> 6) & 0x3F]);
    out.push_back('=');
  }
  return out;
}

bool Base64Decode(std::string_view text, std::vector<uint8_t>& out) {
  out.clear();
  if (text.empty()) {
    return true;
  }
  if (text.size() % 4 != 0) {
    return false;
  }

  out.reserve((text.size() / 4) * 3);
  for (size_t i = 0; i < text.size(); i += 4) {
    const int v0 = DecodeChar(text[i]);
    const int v1 = DecodeChar(text[i + 1]);
    if (v0 < 0 || v1 < 0) {
      return false;
    }
    const bool pad2 = text[i + 2] == '=';
    const bool pad3 = text[i + 3] == '=';
    if (pad2 && !pad3) {
      return false;
    }

    int v2 = 0;
    int v3 = 0;
    if (!pad2) {
      v2 = DecodeChar(text[i + 2]);
      if (v2 < 0) {
        return false;
      }
    }
    if (!pad3) {
      v3 = DecodeChar(text[i + 3]);
      if (v3 < 0) {
        return false;
      }
    }

    out.push_back(static_cast<uint8_t>((v0 << 2) | (v1 >> 4)));
    if (!pad2) {
      out.push_back(static_cast<uint8_t>(((v1 & 0x0F) << 4) | (v2 >> 2)));
    }
    if (!pad3) {
      out.push_back(static_cast<uint8_t>(((v2 & 0x03) << 6) | v3));
    }
  }
  return true;
}

}  // namespace svnwalker::util
