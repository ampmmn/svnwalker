#pragma once

#include "repo/CancelToken.h"
#include "repo/RepoModels.h"

#include <cstddef>
#include <string>
#include <vector>

namespace svnwalker::repo {

// リポジトリ取得の抽象インターフェース。
// 現在は HTTP/HTTPS (WebDAV PROPFIND + GET) 実装のみ。
class IRepositoryClient {
 public:
  virtual ~IRepositoryClient() = default;

  // 指定ディレクトリ直下の項目一覧を取得する。
  virtual Result<std::vector<RepoNode>> ListDirectory(const std::string& url, CancelToken& cancel) = 0;

  // 指定ファイルの内容を取得する。maxBytes を超えた場合は先頭のみ返す。
  virtual Result<FileContent> GetFileContent(const std::string& url, size_t maxBytes, CancelToken& cancel) = 0;
};

}  // namespace svnwalker::repo
