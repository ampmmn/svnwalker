#pragma once

#include "repo/CancelToken.h"
#include "repo/RepoModels.h"

#include <cstddef>
#include <string>
#include <windows.h>

namespace svnwalker::repo {

struct HttpRequest {
  std::wstring method;   // L"GET", L"PROPFIND" など
  std::string url;       // UTF-8 の完全 URL
  std::wstring headers;  // "Name: value\r\n..." 形式の追加ヘッダ
  std::string body;      // リクエストボディ
  std::string username;  // Basic/Digest 認証用 (UTF-8)
  std::string password;
  size_t maxResponseBytes = 16 * 1024 * 1024;
};

struct HttpResult {
  bool ok = false;  // 通信自体に成功したか (HTTP ステータスは別途 status を参照)
  RepoError error;
  DWORD status = 0;
  std::string body;
  bool truncated = false;
  long long contentLength = -1;
  std::string contentType;
};

class HttpSession {
 public:
  // 同期で HTTP/HTTPS リクエストを送る。キャンセル時は error.code == Cancelled。
  static HttpResult Send(const HttpRequest& request, CancelToken& cancel);
};

}  // namespace svnwalker::repo
