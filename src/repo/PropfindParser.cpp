#include "repo/PropfindParser.h"

#include <pugixml.hpp>

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <string_view>

namespace svnwalker::repo {

namespace {

std::string_view LocalName(std::string_view qualified) {
  const size_t colon = qualified.rfind(':');
  if (colon == std::string_view::npos) {
    return qualified;
  }
  return qualified.substr(colon + 1);
}

bool NameIs(const pugi::xml_node& node, std::string_view expected) {
  if (!node || node.type() != pugi::node_element) {
    return false;
  }
  return LocalName(std::string_view(node.name())) == expected;
}

std::string Trim(std::string_view s) {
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

std::string ChildText(const pugi::xml_node& parent, std::string_view name) {
  for (const pugi::xml_node& child : parent.children()) {
    if (NameIs(child, name)) {
      return Trim(child.child_value());
    }
  }
  return {};
}

bool HasChild(const pugi::xml_node& parent, std::string_view name) {
  for (const pugi::xml_node& child : parent.children()) {
    if (NameIs(child, name)) {
      return true;
    }
  }
  return false;
}

// "HTTP/1.1 200 OK" のようなステータス行から数値部分を取り出す。
int ParseStatusLine(std::string_view status) {
  const std::string trimmed = Trim(status);
  const size_t space = trimmed.find(' ');
  if (space == std::string::npos) {
    return 0;
  }
  size_t pos = space + 1;
  while (pos < trimmed.size() && trimmed[pos] == ' ') {
    ++pos;
  }
  int code = 0;
  while (pos < trimmed.size() && trimmed[pos] >= '0' && trimmed[pos] <= '9') {
    code = code * 10 + (trimmed[pos] - '0');
    ++pos;
  }
  return code;
}

pugi::xml_node FindFirstLocal(const pugi::xml_node& node, std::string_view name) {
  for (const pugi::xml_node& child : node.children()) {
    if (NameIs(child, name)) {
      return child;
    }
    const pugi::xml_node found = FindFirstLocal(child, name);
    if (found) {
      return found;
    }
  }
  return {};
}

bool ParseEntry(const pugi::xml_node& responseNode, DavEntry& entry) {
  entry = DavEntry{};
  bool hasHref = false;
  for (const pugi::xml_node& child : responseNode.children()) {
    if (!NameIs(child, "href")) {
      continue;
    }
    entry.href = Trim(child.child_value());
    hasHref = true;
    break;
  }
  if (!hasHref || entry.href.empty()) {
    return false;
  }

  for (const pugi::xml_node& propstat : responseNode.children()) {
    if (!NameIs(propstat, "propstat")) {
      continue;
    }
    const std::string statusText = ChildText(propstat, "status");
    if (ParseStatusLine(statusText) != 200) {
      continue;
    }
    pugi::xml_node prop;
    for (const pugi::xml_node& child : propstat.children()) {
      if (NameIs(child, "prop")) {
        prop = child;
        break;
      }
    }
    if (!prop) {
      continue;
    }
    for (const pugi::xml_node& child : prop.children()) {
      if (child.type() != pugi::node_element) {
        continue;
      }
      const std::string_view name = LocalName(std::string_view(child.name()));
      if (name == "resourcetype") {
        if (HasChild(child, "collection")) {
          entry.isDir = true;
        }
      } else if (name == "getcontentlength") {
        const std::string text = Trim(child.child_value());
        if (!text.empty()) {
          char* end = nullptr;
          const long long value = std::strtoll(text.c_str(), &end, 10);
          if (end != text.c_str() && value >= 0) {
            entry.contentLength = value;
          }
        }
      } else if (name == "version-name") {
        entry.versionName = Trim(child.child_value());
      } else if (name == "creator-displayname") {
        entry.creatorDisplayName = Trim(child.child_value());
      } else if (name == "creationdate") {
        entry.creationDate = Trim(child.child_value());
      } else if (name == "getlastmodified") {
        entry.lastModified = Trim(child.child_value());
      } else if (name == "getetag") {
        entry.etag = Trim(child.child_value());
      }
    }
  }

  // href が '/' で終わる場合はフォルダとして扱う
  std::string pathOnly = entry.href;
  const size_t query = pathOnly.find_first_of("?#");
  if (query != std::string::npos) {
    pathOnly.resize(query);
  }
  if (!pathOnly.empty() && pathOnly.back() == '/') {
    entry.isDir = true;
  }
  return true;
}

}  // namespace

bool ParsePropfindXml(const char* data, size_t size, std::vector<DavEntry>& entries, std::string& error) {
  entries.clear();
  error.clear();
  if (data == nullptr || size == 0) {
    error = "PROPFIND response is empty";
    return false;
  }

  pugi::xml_document doc;
  const pugi::xml_parse_result parsed = doc.load_buffer(data, size, pugi::parse_default, pugi::encoding_auto);
  if (!parsed) {
    error = std::string("Failed to parse PROPFIND XML: ") + parsed.description();
    return false;
  }

  const pugi::xml_node root = doc.document_element();
  if (!root) {
    error = "PROPFIND XML has no root element";
    return false;
  }

  pugi::xml_node multistatus;
  if (NameIs(root, "multistatus")) {
    multistatus = root;
  } else {
    multistatus = FindFirstLocal(root, "multistatus");
  }
  if (!multistatus) {
    error = "multistatus element was not found";
    return false;
  }

  for (const pugi::xml_node& responseNode : multistatus.children()) {
    if (!NameIs(responseNode, "response")) {
      continue;
    }
    DavEntry entry;
    if (ParseEntry(responseNode, entry)) {
      entries.push_back(std::move(entry));
    }
  }
  return true;
}

}  // namespace svnwalker::repo
