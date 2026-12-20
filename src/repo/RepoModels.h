#pragma once

#include <string>
#include <utility>
#include <vector>

namespace svnwalker::repo {

struct RepoNode {
  std::string name;
  std::string url;
  bool isDir = false;
  std::string rev;
  std::string author;
  std::string date;      // creationdate (ISO 8601)
  std::string modified;  // getlastmodified (RFC 1123)
  long long size = -1;
};

struct FileContent {
  std::string utf8;
  bool binary = false;
  bool truncated = false;
  std::string encoding;
  std::string contentType;
  long long size = -1;
};

enum class ErrorCode {
  None,
  Cancelled,
  Auth,
  Forbidden,
  NotFound,
  Unsupported,
  Server,
  Timeout,
  Tls,
  Network,
  InvalidUrl,
  InvalidResponse,
};

struct RepoError {
  ErrorCode code = ErrorCode::None;
  std::string message;

  bool ok() const { return code == ErrorCode::None; }

  static RepoError Make(ErrorCode code, std::string message) {
    return RepoError{code, std::move(message)};
  }
};

template <typename T>
struct Result {
  bool ok = false;
  T value{};
  RepoError error;

  static Result Success(T value) {
    Result result;
    result.ok = true;
    result.value = std::move(value);
    return result;
  }

  static Result Failure(RepoError error) {
    Result result;
    result.ok = false;
    result.error = std::move(error);
    return result;
  }
};

inline const char* ErrorCodeToString(ErrorCode code) {
  switch (code) {
    case ErrorCode::None:
      return "none";
    case ErrorCode::Cancelled:
      return "cancelled";
    case ErrorCode::Auth:
      return "auth";
    case ErrorCode::Forbidden:
      return "forbidden";
    case ErrorCode::NotFound:
      return "not_found";
    case ErrorCode::Unsupported:
      return "unsupported";
    case ErrorCode::Server:
      return "server";
    case ErrorCode::Timeout:
      return "timeout";
    case ErrorCode::Tls:
      return "tls";
    case ErrorCode::Network:
      return "network";
    case ErrorCode::InvalidUrl:
      return "invalid_url";
    case ErrorCode::InvalidResponse:
      return "invalid_response";
  }
  return "unknown";
}

}  // namespace svnwalker::repo
