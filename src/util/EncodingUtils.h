#pragma once

#include <string>

namespace svnwalker::util {

struct DecodedText {
  bool binary = false;
  std::string encoding;  // "utf-8", "cp932", "utf-16le", "utf-16be" など
  std::string utf8;
};

// 取得したバイト列をプレビュー表示用の UTF-8 テキストに変換する。
// converted は false になり得る (バイナリ判定時)。
DecodedText DecodeText(const std::string& raw, bool truncated);

}  // namespace svnwalker::util
