#include "repo/WebDavClient.h"

#include "repo/HttpSession.h"
#include "repo/PropfindParser.h"
#include "util/EncodingUtils.h"
#include "util/UrlUtils.h"
#include "util/Utf8.h"

#include <algorithm>
#include <string>
#include <utility>
#include <vector>

namespace svnwalker::repo {

namespace {

constexpr char kPropfindBody[] =
    "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
    "<D:propfind xmlns:D=\"DAV:\">"
    "<D:prop>"
    "<D:resourcetype/>"
    "<D:getcontentlength/>"
    "<D:getlastmodified/>"
    "<D:version-name/>"
    "<D:creator-displayname/>"
    "<D:creationdate/>"
    "<D:getetag/>"
    "<D:md5-checksum/>"
    "</D:prop>"
    "</D:propfind>";

RepoError MapHttpStatus(DWORD status, bool listing) {
  const std::string suffix = " (HTTP " + std::to_string(status) + ")";
  switch (status) {
    case 401:
      return RepoError::Make(ErrorCode::Auth,
                             "Authentication failed. Check the username and password" + suffix);
    case 403:
      return RepoError::Make(ErrorCode::Forbidden, "Access was denied" + suffix);
    case 404:
      return RepoError::Make(ErrorCode::NotFound, "Resource was not found" + suffix);
    case 405:
    case 501:
      if (listing) {
        return RepoError::Make(ErrorCode::Unsupported,
                               "This server does not support PROPFIND" + suffix);
      }
      return RepoError::Make(ErrorCode::Unsupported, "This HTTP method is not supported" + suffix);
    default:
      if (status >= 500) {
        return RepoError::Make(ErrorCode::Server, "A server error occurred" + suffix);
      }
      return RepoError::Make(ErrorCode::Server, "Received an unexpected HTTP response" + suffix);
  }
}

}  // namespace

WebDavClient::WebDavClient(std::string username, std::string password)
    : username_(std::move(username)), password_(std::move(password)) {}

Result<std::vector<RepoNode>> WebDavClient::ListDirectory(const std::string& url, CancelToken& cancel) {
  std::string normalizedUrl;
  std::string urlError;
  if (!urlutil::NormalizeDirectoryUrl(url, normalizedUrl, urlError)) {
    return Result<std::vector<RepoNode>>::Failure(RepoError::Make(ErrorCode::InvalidUrl, urlError));
  }

  HttpRequest request;
  request.method = L"PROPFIND";
  request.url = normalizedUrl;
  request.headers = L"Content-Type: text/xml; charset=utf-8\r\nDepth: 1\r\n";
  request.body = kPropfindBody;
  request.username = username_;
  request.password = password_;
  request.maxResponseBytes = 32u * 1024u * 1024u;

  HttpResult httpResult = HttpSession::Send(request, cancel);
  if (!httpResult.ok) {
    return Result<std::vector<RepoNode>>::Failure(httpResult.error);
  }
  if (httpResult.status != 207) {
    return Result<std::vector<RepoNode>>::Failure(MapHttpStatus(httpResult.status, true));
  }
  if (httpResult.truncated) {
    return Result<std::vector<RepoNode>>::Failure(
        RepoError::Make(ErrorCode::InvalidResponse, "The listing response is too large"));
  }

  std::vector<DavEntry> entries;
  std::string parseError;
  if (!ParsePropfindXml(httpResult.body.data(), httpResult.body.size(), entries, parseError)) {
    return Result<std::vector<RepoNode>>::Failure(RepoError::Make(ErrorCode::InvalidResponse, parseError));
  }

  const std::string selfPath = urlutil::NormalizePathForCompare(normalizedUrl);
  std::vector<RepoNode> nodes;
  nodes.reserve(entries.size());

  for (const DavEntry& entry : entries) {
    if (entry.href.empty()) {
      continue;
    }
    if (urlutil::NormalizePathForCompare(entry.href) == selfPath) {
      continue;
    }
    const std::string name = urlutil::ExtractNameFromHref(entry.href);
    if (name.empty()) {
      continue;
    }
    const bool isDir = entry.isDir;
    const std::string childUrl = urlutil::ResolveHref(normalizedUrl, entry.href, isDir);
    if (childUrl.empty()) {
      continue;
    }

    RepoNode node;
    node.name = util::SanitizeUtf8(name);
    node.url = childUrl;
    node.isDir = isDir;
    node.rev = util::SanitizeUtf8(entry.versionName);
    node.author = util::SanitizeUtf8(entry.creatorDisplayName);
    node.date = util::SanitizeUtf8(entry.creationDate);
    node.modified = util::SanitizeUtf8(entry.lastModified);
    node.size = entry.contentLength;
    nodes.push_back(std::move(node));
  }

  return Result<std::vector<RepoNode>>::Success(std::move(nodes));
}

Result<FileContent> WebDavClient::GetFileContent(const std::string& url, size_t maxBytes, CancelToken& cancel) {
  std::string normalizedUrl;
  std::string urlError;
  if (!urlutil::NormalizeFileUrl(url, normalizedUrl, urlError)) {
    return Result<FileContent>::Failure(RepoError::Make(ErrorCode::InvalidUrl, urlError));
  }

  const size_t limit = std::clamp<size_t>(maxBytes, 1, 128u * 1024u * 1024u);

  HttpRequest request;
  request.method = L"GET";
  request.url = normalizedUrl;
  request.username = username_;
  request.password = password_;
  request.maxResponseBytes = limit;

  HttpResult httpResult = HttpSession::Send(request, cancel);
  if (!httpResult.ok) {
    return Result<FileContent>::Failure(httpResult.error);
  }
  if (httpResult.status != 200) {
    return Result<FileContent>::Failure(MapHttpStatus(httpResult.status, false));
  }

  util::DecodedText decoded = util::DecodeText(httpResult.body, httpResult.truncated);

  FileContent content;
  content.utf8 = std::move(decoded.utf8);
  content.binary = decoded.binary;
  content.truncated = httpResult.truncated;
  content.encoding = std::move(decoded.encoding);
  content.contentType = util::SanitizeUtf8(httpResult.contentType);
  if (httpResult.contentLength >= 0) {
    content.size = httpResult.contentLength;
  } else if (!httpResult.truncated) {
    content.size = static_cast<long long>(httpResult.body.size());
  } else {
    content.size = -1;
  }
  return Result<FileContent>::Success(std::move(content));
}

}  // namespace svnwalker::repo
