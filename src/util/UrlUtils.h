#pragma once

#include <string>
#include <string_view>

namespace svnwalker::urlutil {

struct ParsedUrl {
  std::string scheme;     // 小文字化されたスキーム
  std::string authority;  // ホスト[:ポート]
  std::string path;       // '/' で始まるパス (存在しない場合は空)
  std::string query;      // '?' を除いたクエリ
};

// http/https を含む一般的な URL を分解する。
bool ParseUrl(const std::string& url, ParsedUrl& out);

// http:// または https:// で始まる URL かどうかを返す。
bool IsHttpUrl(const std::string& url);

// 起点 URL などをディレクトリ URL として正規化する。
// パス末尾に '/' を補い、フラグメントを除去し、安全でない文字をエンコードする。
bool NormalizeDirectoryUrl(const std::string& url, std::string& normalized, std::string& error);

// ファイル URL として正規化する ('/' の補完は行わない)。
bool NormalizeFileUrl(const std::string& url, std::string& normalized, std::string& error);

// パース済み URL のオリジン (scheme://authority) を返す。
std::string OriginOf(const ParsedUrl& parsed);

// baseUrl (ディレクトリ) を基準に href を解決し、子 URL を作る。
std::string ResolveHref(const std::string& baseUrl, const std::string& href, bool isDir);

// パーセントエンコードされた文字列をデコードする ('+' はそのまま)。
std::string PercentDecode(std::string_view input);

// パスセグメント 1 つをパーセントエンコードする。
std::string PercentEncodeSegment(std::string_view input);

// href (パスまたは完全 URL) の末尾セグメントを表示名として取り出す。
std::string ExtractNameFromHref(std::string_view href);

// 自分自身のエントリを除外するための比較用パスを作る。
// パーセントデコード済み、末尾 '/' なし、クエリ・フラグメントなし。
std::string NormalizePathForCompare(const std::string& urlOrPath);

}  // namespace svnwalker::urlutil
