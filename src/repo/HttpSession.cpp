#include "repo/HttpSession.h"

#include "util/Utf8.h"

#include <winhttp.h>

#include <algorithm>
#include <atomic>
#include <cwchar>
#include <iterator>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace svnwalker::repo {

namespace {

// キャンセル時に実行中のハンドルを閉じるための入れ物。
class HttpOp {
 public:
  void SetSession(HINTERNET handle) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (aborted_.load()) {
      if (handle) {
        WinHttpCloseHandle(handle);
      }
      return;
    }
    session_ = handle;
  }

  void SetConnect(HINTERNET handle) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (aborted_.load()) {
      if (handle) {
        WinHttpCloseHandle(handle);
      }
      return;
    }
    connect_ = handle;
  }

  void SetRequest(HINTERNET handle) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (aborted_.load()) {
      if (handle) {
        WinHttpCloseHandle(handle);
      }
      return;
    }
    request_ = handle;
  }

  HINTERNET Session() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return session_;
  }

  HINTERNET Connect() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return connect_;
  }

  HINTERNET Request() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return request_;
  }

  bool IsAborted() const { return aborted_.load(); }

  void Abort() {
    std::lock_guard<std::mutex> lock(mutex_);
    aborted_.store(true);
    CloseLocked();
  }

  void CloseAll() {
    std::lock_guard<std::mutex> lock(mutex_);
    CloseLocked();
  }

 private:
  void CloseLocked() {
    if (request_) {
      WinHttpCloseHandle(request_);
      request_ = nullptr;
    }
    if (connect_) {
      WinHttpCloseHandle(connect_);
      connect_ = nullptr;
    }
    if (session_) {
      WinHttpCloseHandle(session_);
      session_ = nullptr;
    }
  }

  mutable std::mutex mutex_;
  HINTERNET session_ = nullptr;
  HINTERNET connect_ = nullptr;
  HINTERNET request_ = nullptr;
  std::atomic<bool> aborted_{false};
};

// Send 終了時にキャンセルトークンのフックを確実に外す。
class HookGuard {
 public:
  explicit HookGuard(CancelToken& token) : token_(token) {}
  ~HookGuard() { token_.ClearHook(); }
  HookGuard(const HookGuard&) = delete;
  HookGuard& operator=(const HookGuard&) = delete;

 private:
  CancelToken& token_;
};

std::string FormatSystemError(DWORD code) {
  HMODULE module = GetModuleHandleW(L"winhttp.dll");
  LPWSTR buffer = nullptr;
  const DWORD flags = FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_HMODULE | FORMAT_MESSAGE_IGNORE_INSERTS;
  const DWORD length =
      FormatMessageW(flags, module, code, 0, reinterpret_cast<LPWSTR>(&buffer), 0, nullptr);
  std::string message;
  if (length > 0 && buffer != nullptr) {
    std::wstring wide(buffer, length);
    while (!wide.empty() && (wide.back() == L'\r' || wide.back() == L'\n' || wide.back() == L' ')) {
      wide.pop_back();
    }
    message = util::WideToUtf8(wide);
    LocalFree(buffer);
  }
  if (message.empty()) {
    message = "WinHTTP error " + std::to_string(code);
  }
  return message;
}

RepoError MapWinHttpError(DWORD code, const CancelToken& cancel, const std::shared_ptr<HttpOp>& op) {
  if (cancel.IsCancelled() || op->IsAborted()) {
    return RepoError::Make(ErrorCode::Cancelled, "The request was cancelled");
  }
  switch (code) {
    case ERROR_WINHTTP_TIMEOUT:
      return RepoError::Make(ErrorCode::Timeout, "The connection timed out: " + FormatSystemError(code));
    case ERROR_WINHTTP_SECURE_FAILURE:
    case ERROR_WINHTTP_SECURE_CHANNEL_ERROR:
      return RepoError::Make(ErrorCode::Tls,
                             "TLS communication failed. Check the server certificate and protocol: " +
                                 FormatSystemError(code));
    case ERROR_WINHTTP_NAME_NOT_RESOLVED:
    case ERROR_WINHTTP_CANNOT_CONNECT:
    case ERROR_WINHTTP_CONNECTION_ERROR:
    case ERROR_WINHTTP_OPERATION_CANCELLED:
      return RepoError::Make(ErrorCode::Network, "Cannot connect to the server: " + FormatSystemError(code));
    default:
      return RepoError::Make(ErrorCode::Network, "Communication error: " + FormatSystemError(code));
  }
}

RepoError CancelledError() {
  return RepoError::Make(ErrorCode::Cancelled, "The request was cancelled");
}

DWORD QueryStatusCode(HINTERNET request) {
  DWORD status = 0;
  DWORD length = sizeof(status);
  if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                           WINHTTP_HEADER_NAME_BY_INDEX, &status, &length, WINHTTP_NO_HEADER_INDEX)) {
    return 0;
  }
  return status;
}

std::wstring QueryHeaderString(HINTERNET request, DWORD info) {
  DWORD length = 0;
  WinHttpQueryHeaders(request, info, WINHTTP_HEADER_NAME_BY_INDEX, WINHTTP_NO_OUTPUT_BUFFER, &length,
                      WINHTTP_NO_HEADER_INDEX);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || length == 0) {
    return {};
  }
  std::wstring buffer(length / sizeof(wchar_t), L'\0');
  if (!WinHttpQueryHeaders(request, info, WINHTTP_HEADER_NAME_BY_INDEX, buffer.data(), &length,
                           WINHTTP_NO_HEADER_INDEX)) {
    return {};
  }
  buffer.resize(length / sizeof(wchar_t));
  while (!buffer.empty() && (buffer.back() == L'\0' || buffer.back() == L'\r' || buffer.back() == L'\n')) {
    buffer.pop_back();
  }
  return buffer;
}

HttpResult MakeTransportFailure(RepoError error) {
  HttpResult result;
  result.ok = false;
  result.error = std::move(error);
  return result;
}

}  // namespace

HttpResult HttpSession::Send(const HttpRequest& request, CancelToken& cancel) {
  if (cancel.IsCancelled()) {
    return MakeTransportFailure(CancelledError());
  }

  auto op = std::make_shared<HttpOp>();
  cancel.SetHook([op]() { op->Abort(); });
  HookGuard hookGuard(cancel);

  // URL を分解する
  const std::wstring wideUrl = util::Utf8ToWide(request.url);
  URL_COMPONENTS components{};
  components.dwStructSize = sizeof(components);
  wchar_t hostBuffer[256] = {};
  wchar_t pathBuffer[4096] = {};
  wchar_t extraBuffer[4096] = {};
  wchar_t schemeBuffer[16] = {};
  components.lpszHostName = hostBuffer;
  components.dwHostNameLength = static_cast<DWORD>(std::size(hostBuffer));
  components.lpszUrlPath = pathBuffer;
  components.dwUrlPathLength = static_cast<DWORD>(std::size(pathBuffer));
  components.lpszExtraInfo = extraBuffer;
  components.dwExtraInfoLength = static_cast<DWORD>(std::size(extraBuffer));
  components.lpszScheme = schemeBuffer;
  components.dwSchemeLength = static_cast<DWORD>(std::size(schemeBuffer));

  if (!WinHttpCrackUrl(wideUrl.c_str(), static_cast<DWORD>(wideUrl.size()), 0, &components)) {
    return MakeTransportFailure(RepoError::Make(ErrorCode::InvalidUrl, "Failed to parse the URL"));
  }
  if (components.nScheme != INTERNET_SCHEME_HTTP && components.nScheme != INTERNET_SCHEME_HTTPS) {
    return MakeTransportFailure(
        RepoError::Make(ErrorCode::InvalidUrl, "Specify an http:// or https:// URL"));
  }

  std::wstring host(hostBuffer, components.dwHostNameLength);
  std::wstring urlPath(pathBuffer, components.dwUrlPathLength);
  if (components.dwExtraInfoLength > 0) {
    urlPath.append(extraBuffer, components.dwExtraInfoLength);
  }
  if (urlPath.empty()) {
    urlPath = L"/";
  }

  HINTERNET session = WinHttpOpen(L"svnwalker/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME,
                                  WINHTTP_NO_PROXY_BYPASS, 0);
  if (!session) {
    const DWORD firstError = GetLastError();
    // 古い Windows では AUTOMATIC_PROXY が未対応のため DEFAULT_PROXY にフォールバックする
    if (firstError == ERROR_INVALID_PARAMETER) {
      session = WinHttpOpen(L"svnwalker/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME,
                            WINHTTP_NO_PROXY_BYPASS, 0);
    }
  }
  if (!session) {
    return MakeTransportFailure(MapWinHttpError(GetLastError(), cancel, op));
  }
  op->SetSession(session);

  DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
  WinHttpSetOption(session, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));
  WinHttpSetTimeouts(session, 15000, 15000, 60000, 60000);

  if (cancel.IsCancelled() || op->IsAborted()) {
    op->CloseAll();
    return MakeTransportFailure(CancelledError());
  }

  HINTERNET latestSession = op->Session();
  if (!latestSession) {
    op->CloseAll();
    return MakeTransportFailure(CancelledError());
  }
  HINTERNET connect = WinHttpConnect(latestSession, host.c_str(), components.nPort, 0);
  if (!connect) {
    const DWORD error = GetLastError();
    op->CloseAll();
    return MakeTransportFailure(MapWinHttpError(error, cancel, op));
  }
  op->SetConnect(connect);

  if (cancel.IsCancelled() || op->IsAborted()) {
    op->CloseAll();
    return MakeTransportFailure(CancelledError());
  }

  const DWORD flags = components.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0;
  HINTERNET latestConnect = op->Connect();
  if (!latestConnect) {
    op->CloseAll();
    return MakeTransportFailure(CancelledError());
  }
  HINTERNET openedRequest = WinHttpOpenRequest(latestConnect, request.method.c_str(), urlPath.c_str(), nullptr,
                                               WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
  if (!openedRequest) {
    const DWORD error = GetLastError();
    op->CloseAll();
    return MakeTransportFailure(MapWinHttpError(error, cancel, op));
  }
  op->SetRequest(openedRequest);

  if (!request.headers.empty()) {
    HINTERNET currentRequest = op->Request();
    if (currentRequest) {
      WinHttpAddRequestHeaders(currentRequest, request.headers.c_str(), static_cast<DWORD>(-1),
                               WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE);
    }
  }

  DWORD status = 0;
  bool credentialsSet = false;
  for (int attempt = 0; attempt < 3; ++attempt) {
    if (cancel.IsCancelled() || op->IsAborted()) {
      op->CloseAll();
      return MakeTransportFailure(CancelledError());
    }
    HINTERNET active = op->Request();
    if (!active) {
      op->CloseAll();
      return MakeTransportFailure(CancelledError());
    }

    LPVOID bodyPtr = nullptr;
    DWORD bodyLength = 0;
    if (!request.body.empty()) {
      bodyPtr = const_cast<char*>(request.body.data());
      bodyLength = static_cast<DWORD>(request.body.size());
    }

    if (!WinHttpSendRequest(active, WINHTTP_NO_ADDITIONAL_HEADERS, 0, bodyPtr, bodyLength, bodyLength, 0)) {
      const DWORD error = GetLastError();
      op->CloseAll();
      return MakeTransportFailure(MapWinHttpError(error, cancel, op));
    }
    if (!WinHttpReceiveResponse(active, nullptr)) {
      const DWORD error = GetLastError();
      op->CloseAll();
      return MakeTransportFailure(MapWinHttpError(error, cancel, op));
    }

    status = QueryStatusCode(active);
    if (status == 401 && !credentialsSet && !request.username.empty()) {
      DWORD supportedSchemes = 0;
      DWORD firstScheme = 0;
      DWORD target = 0;
      if (WinHttpQueryAuthSchemes(active, &supportedSchemes, &firstScheme, &target)) {
        DWORD chosen = 0;
        if (supportedSchemes & WINHTTP_AUTH_SCHEME_DIGEST) {
          chosen = WINHTTP_AUTH_SCHEME_DIGEST;
        } else if (supportedSchemes & WINHTTP_AUTH_SCHEME_BASIC) {
          chosen = WINHTTP_AUTH_SCHEME_BASIC;
        }
        if (chosen != 0) {
          const std::wstring wideUser = util::Utf8ToWide(request.username);
          const std::wstring widePass = util::Utf8ToWide(request.password);
          const DWORD targetFlag = target != 0 ? target : WINHTTP_AUTH_TARGET_SERVER;
          if (WinHttpSetCredentials(active, targetFlag, chosen, wideUser.c_str(), widePass.c_str(), nullptr)) {
            credentialsSet = true;
            continue;
          }
        }
      }
    }
    break;
  }

  HttpResult result;
  result.ok = true;
  result.status = status;
  result.contentType = util::WideToUtf8(QueryHeaderString(op->Request(), WINHTTP_QUERY_CONTENT_TYPE));
  const std::wstring lengthText = QueryHeaderString(op->Request(), WINHTTP_QUERY_CONTENT_LENGTH);
  if (!lengthText.empty()) {
    wchar_t* end = nullptr;
    const long long parsed = std::wcstoll(lengthText.c_str(), &end, 10);
    if (end != lengthText.c_str() && parsed >= 0) {
      result.contentLength = parsed;
    }
  }

  // 2xx のときのみ本文を読む
  if (status >= 200 && status < 300) {
    const size_t limit = std::min<size_t>(std::max<size_t>(request.maxResponseBytes, 1), 256u * 1024u * 1024u);
    size_t reserveSize = 65536;
    if (result.contentLength > 0) {
      reserveSize = static_cast<size_t>(std::min<long long>(result.contentLength + 1, 4 * 1024 * 1024));
    }
    reserveSize = std::min(reserveSize, limit + 1);
    result.body.reserve(reserveSize);

    std::vector<char> buffer(16384);
    bool finished = false;
    while (!finished) {
      if (cancel.IsCancelled() || op->IsAborted()) {
        op->CloseAll();
        return MakeTransportFailure(CancelledError());
      }
      HINTERNET active = op->Request();
      if (!active) {
        op->CloseAll();
        return MakeTransportFailure(CancelledError());
      }
      DWORD available = 0;
      if (!WinHttpQueryDataAvailable(active, &available)) {
        const DWORD error = GetLastError();
        op->CloseAll();
        return MakeTransportFailure(MapWinHttpError(error, cancel, op));
      }
      if (available == 0) {
        break;
      }
      while (available > 0) {
        const size_t remaining = (limit + 1) - result.body.size();
        if (remaining == 0) {
          result.truncated = true;
          finished = true;
          break;
        }
        const DWORD want = static_cast<DWORD>(std::min<size_t>({static_cast<size_t>(available), buffer.size(), remaining}));
        DWORD received = 0;
        if (!WinHttpReadData(active, buffer.data(), want, &received)) {
          const DWORD error = GetLastError();
          op->CloseAll();
          return MakeTransportFailure(MapWinHttpError(error, cancel, op));
        }
        if (received == 0) {
          finished = true;
          break;
        }
        result.body.append(buffer.data(), received);
        if (available >= received) {
          available -= received;
        } else {
          available = 0;
        }
      }
    }
    if (result.body.size() > limit) {
      result.body.resize(limit);
      result.truncated = true;
    }
  }

  op->CloseAll();
  return result;
}

}  // namespace svnwalker::repo
