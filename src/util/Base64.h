#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace svnwalker::util {

std::string Base64Encode(const std::vector<uint8_t>& data);
bool Base64Decode(std::string_view text, std::vector<uint8_t>& out);

}  // namespace svnwalker::util
