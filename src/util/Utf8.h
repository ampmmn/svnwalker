#pragma once

#include <string>
#include <string_view>

namespace svnwalker::util {

// UTF-8 文字列を UTF-16 (ワイド文字列) に変換する。不正なシーケンスは置換文字になる。
std::wstring Utf8ToWide(std::string_view utf8);

// UTF-16 文字列を UTF-8 に変換する。
std::string WideToUtf8(std::wstring_view wide);

// 不正な UTF-8 バイト列を U+FFFD に置き換えて有効な UTF-8 にする。
std::string SanitizeUtf8(std::string_view input);

}  // namespace svnwalker::util
