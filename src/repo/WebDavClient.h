#pragma once

#include "repo/IRepositoryClient.h"

#include <string>

namespace svnwalker::repo {

// HTTP/HTTPS 上の Subversion リポジトリ (mod_dav_svn) から
// WebDAV PROPFIND と GET で情報を取得するクライアント。
class WebDavClient final : public IRepositoryClient {
 public:
  WebDavClient(std::string username, std::string password);

  Result<std::vector<RepoNode>> ListDirectory(const std::string& url, CancelToken& cancel) override;
  Result<FileContent> GetFileContent(const std::string& url, size_t maxBytes, CancelToken& cancel) override;

 private:
  std::string username_;
  std::string password_;
};

}  // namespace svnwalker::repo
