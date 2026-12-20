#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace svnwalker::repo {

// PROPFIND (Depth: 1) のレスポンス XML から得られる 1 エントリ分の情報。
struct DavEntry {
  std::string href;
  bool isDir = false;
  std::string versionName;
  std::string creatorDisplayName;
  std::string creationDate;
  std::string lastModified;
  std::string etag;
  long long contentLength = -1;
};

// PROPFIND の 207 Multi-Status XML を解析する。
bool ParsePropfindXml(const char* data, size_t size, std::vector<DavEntry>& entries, std::string& error);

}  // namespace svnwalker::repo
