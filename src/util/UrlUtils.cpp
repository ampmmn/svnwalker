#include "util/UrlUtils.h"

#include "util/Utf8.h"

#include <algorithm>
#include <cctype>

namespace svnwalker::urlutil {

namespace {

bool IsHexDigit(char c) {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

int HexValue(char c) {
  if (c >= '0' && c <= '9') {
    return c - '0';
  }
  if (c >= 'a' && c <= 'f') {
    return c - 'a' + 10;
  }
  if (c >= 'A' && c <= 'F') {
    return c - 'A' + 10;
  }
  return 0;
}

std::string TrimAscii(std::string_view s) {
  size_t begin = 0;
  size_t end = s.size();
  while (begin < end && static_cast<unsigned char>(s[begin]) <= 0x20) {
    ++begin;
  }
  while (end > begin && static_cast<unsigned char>(s[end - 1]) <= 0x20) {
    --end;
  }
  return std::string(s.substr(begin, end - begin));
}

std::string ToLowerAscii(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
    return static_cast<char>(std::tolower(c));
  });
  return s;
}

bool IsUnreserved(char c) {
  const unsigned char u = static_cast<unsigned char>(c);
  return (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z') || (u >= '0' && u <= '9') || u == '-' ||
         u == '.' || u == '_' || u == '~';
}

bool NeedsEncoding(unsigned char u) {
  if (u <= 0x20 || u >= 0x7F) {
    return true;
  }
  switch (u) {
    case '"':
    case '<':
    case '>':
    case '\\':
    case '^':
    case '`':
    case '{':
    case '|':
    case '}':
      return true;
    default:
      return false;
  }
}

// URL のパス・クエリ部分に含まれる安全でない文字 (空白・制御文字・非 ASCII 等) をエンコードする。
std::string EncodeUnsafeChars(std::string_view input) {
  std::string out;
  out.reserve(input.size());
  static constexpr char kHex[] = "0123456789ABCDEF";
  for (const char ch : input) {
    const unsigned char u = static_cast<unsigned char>(ch);
    if (NeedsEncoding(u)) {
      out.push_back('%');
      out.push_back(kHex[(u >> 4) & 0x0F]);
      out.push_back(kHex[u & 0x0F]);
    } else {
      out.push_back(ch);
    }
  }
  return out;
}

std::string StripFragment(std::string s) {
  const size_t hash = s.find('#');
  if (hash != std::string::npos) {
    s.resize(hash);
  }
  return s;
}

std::string EnsureDirectorySlash(std::string url) {
  url = StripFragment(std::move(url));
  const size_t query = url.find('?');
  std::string pathPart = query == std::string::npos ? url : url.substr(0, query);
  std::string queryPart = query == std::string::npos ? std::string() : url.substr(query);
  if (pathPart.empty() || pathPart.back() != '/') {
    pathPart.push_back('/');
  }
  return pathPart + queryPart;
}

std::string DirectoryPathOf(const std::string& path) {
  if (path.empty()) {
    return "/";
  }
  if (path.back() == '/') {
    return path;
  }
  const size_t slash = path.rfind('/');
  if (slash == std::string::npos) {
    return "/";
  }
  return path.substr(0, slash + 1);
}

}  // namespace

bool ParseUrl(const std::string& url, ParsedUrl& out) {
  out = ParsedUrl{};
  const std::string s = TrimAscii(url);
  if (s.empty()) {
    return false;
  }
  const size_t schemeEnd = s.find("://");
  if (schemeEnd == std::string::npos || schemeEnd == 0) {
    return false;
  }
  out.scheme = ToLowerAscii(s.substr(0, schemeEnd));
  for (const char c : out.scheme) {
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.')) {
      return false;
    }
  }

  const size_t authStart = schemeEnd + 3;
  const size_t authEnd = s.find_first_of("/?#", authStart);
  const size_t authLen = (authEnd == std::string::npos ? s.size() : authEnd) - authStart;
  if (authLen == 0) {
    return false;
  }
  out.authority = s.substr(authStart, authLen);
  for (const char c : out.authority) {
    if (static_cast<unsigned char>(c) <= 0x20 || static_cast<unsigned char>(c) == 0x7F) {
      return false;
    }
  }

  size_t pos = authStart + authLen;
  if (pos < s.size() && s[pos] == '/') {
    const size_t pathEnd = s.find_first_of("?#", pos);
    out.path = s.substr(pos, (pathEnd == std::string::npos ? s.size() : pathEnd) - pos);
    pos = pathEnd == std::string::npos ? s.size() : pathEnd;
  }
  if (pos < s.size() && s[pos] == '?') {
    const size_t queryEnd = s.find('#', pos + 1);
    out.query = s.substr(pos + 1, (queryEnd == std::string::npos ? s.size() : queryEnd) - (pos + 1));
  }
  return true;
}

bool IsHttpUrl(const std::string& url) {
  ParsedUrl parsed;
  if (!ParseUrl(url, parsed)) {
    return false;
  }
  return parsed.scheme == "http" || parsed.scheme == "https";
}

bool NormalizeDirectoryUrl(const std::string& url, std::string& normalized, std::string& error) {
  ParsedUrl parsed;
  if (!ParseUrl(url, parsed)) {
    error = "Invalid URL format";
    return false;
  }
  if (parsed.scheme != "http" && parsed.scheme != "https") {
    error = "Specify a URL starting with http:// or https://";
    return false;
  }
  std::string path = parsed.path.empty() ? "/" : parsed.path;
  if (path.front() != '/') {
    path.insert(path.begin(), '/');
  }
  if (path.back() != '/') {
    path.push_back('/');
  }
  normalized = parsed.scheme + "://" + parsed.authority + EncodeUnsafeChars(path);
  if (!parsed.query.empty()) {
    normalized += "?" + EncodeUnsafeChars(parsed.query);
  }
  error.clear();
  return true;
}

bool NormalizeFileUrl(const std::string& url, std::string& normalized, std::string& error) {
  ParsedUrl parsed;
  if (!ParseUrl(url, parsed)) {
    error = "Invalid URL format";
    return false;
  }
  if (parsed.scheme != "http" && parsed.scheme != "https") {
    error = "Specify a URL starting with http:// or https://";
    return false;
  }
  normalized = parsed.scheme + "://" + parsed.authority + EncodeUnsafeChars(parsed.path);
  if (!parsed.query.empty()) {
    normalized += "?" + EncodeUnsafeChars(parsed.query);
  }
  error.clear();
  return true;
}

std::string OriginOf(const ParsedUrl& parsed) {
  return parsed.scheme + "://" + parsed.authority;
}

std::string ResolveHref(const std::string& baseUrl, const std::string& rawHref, bool isDir) {
  const std::string href = TrimAscii(rawHref);
  if (href.empty()) {
    return {};
  }
  ParsedUrl base;
  if (!ParseUrl(baseUrl, base)) {
    return {};
  }

  std::string absoluteFree = StripFragment(href);
  std::string resolved;
  const std::string lowerPrefix = ToLowerAscii(absoluteFree);
  if (lowerPrefix.rfind("http://", 0) == 0 || lowerPrefix.rfind("https://", 0) == 0) {
    resolved = absoluteFree;
  } else if (absoluteFree.rfind("//", 0) == 0) {
    resolved = base.scheme + ":" + absoluteFree;
  } else if (absoluteFree.rfind('/', 0) == 0) {
    resolved = OriginOf(base) + absoluteFree;
  } else {
    resolved = OriginOf(base) + DirectoryPathOf(base.path) + absoluteFree;
  }

  resolved = EnsureDirectorySlash(resolved);
  if (!isDir) {
    // ファイルの場合は末尾スラッシュを付けない
    const size_t query = resolved.find('?');
    std::string pathPart = query == std::string::npos ? resolved : resolved.substr(0, query);
    std::string queryPart = query == std::string::npos ? std::string() : resolved.substr(query);
    while (pathPart.size() > 1 && pathPart.back() == '/') {
      pathPart.pop_back();
    }
    resolved = pathPart + queryPart;
  }

  // スキーム・オーソリティ部分はそのまま、パス以降の安全でない文字のみエンコードする
  ParsedUrl parsed;
  if (!ParseUrl(resolved, parsed)) {
    return {};
  }
  std::string normalized = OriginOf(parsed) + EncodeUnsafeChars(parsed.path);
  if (!parsed.query.empty()) {
    normalized += "?" + EncodeUnsafeChars(parsed.query);
  }
  return normalized;
}

std::string PercentDecode(std::string_view input) {
  std::string out;
  out.reserve(input.size());
  for (size_t i = 0; i < input.size(); ++i) {
    if (input[i] == '%' && i + 2 < input.size() && IsHexDigit(input[i + 1]) && IsHexDigit(input[i + 2])) {
      const int value = (HexValue(input[i + 1]) << 4) | HexValue(input[i + 2]);
      out.push_back(static_cast<char>(value));
      i += 2;
    } else {
      out.push_back(input[i]);
    }
  }
  return out;
}

std::string PercentEncodeSegment(std::string_view input) {
  std::string out;
  out.reserve(input.size());
  static constexpr char kHex[] = "0123456789ABCDEF";
  for (const char ch : input) {
    const unsigned char u = static_cast<unsigned char>(ch);
    if (IsUnreserved(ch)) {
      out.push_back(ch);
    } else {
      out.push_back('%');
      out.push_back(kHex[(u >> 4) & 0x0F]);
      out.push_back(kHex[u & 0x0F]);
    }
  }
  return out;
}

std::string ExtractNameFromHref(std::string_view href) {
  std::string s = StripFragment(std::string(href));
  const size_t query = s.find('?');
  if (query != std::string::npos) {
    s.resize(query);
  }
  while (!s.empty() && s.back() == '/') {
    s.pop_back();
  }
  const size_t slash = s.rfind('/');
  const std::string_view segment = slash == std::string::npos ? std::string_view(s) : std::string_view(s).substr(slash + 1);
  // RFC 3986 のパスセグメントとして、'%' で始まらない '+' 等はそのまま扱う
  return util::SanitizeUtf8(PercentDecode(segment));
}

std::string NormalizePathForCompare(const std::string& urlOrPath) {
  std::string s = urlOrPath;
  const size_t hash = s.find('#');
  if (hash != std::string::npos) {
    s.resize(hash);
  }
  const size_t query = s.find('?');
  if (query != std::string::npos) {
    s.resize(query);
  }

  std::string path = s;
  if (path.rfind("//", 0) == 0) {
    const size_t slash = path.find('/', 2);
    path = slash == std::string::npos ? "/" : path.substr(slash);
  } else {
    const size_t schemeEnd = path.find("://");
    if (schemeEnd != std::string::npos) {
      const size_t slash = path.find('/', schemeEnd + 3);
      path = slash == std::string::npos ? "/" : path.substr(slash);
    }
  }

  std::string decoded = PercentDecode(path);
  if (decoded.empty()) {
    return "/";
  }
  while (decoded.size() > 1 && decoded.back() == '/') {
    decoded.pop_back();
  }
  return decoded;
}

}  // namespace svnwalker::urlutil
