#pragma once

#include <string>

namespace svnwalker::app::tortoise {

// TortoiseSVN の TortoiseProc.exe の既定パス
inline constexpr wchar_t kDefaultTortoiseProcPath[] =
    L"C:\\Program Files\\TortoiseSVN\\bin\\TortoiseProc.exe";

// TortoiseProc.exe が利用可能か判定する
bool IsTortoiseProcAvailable(const std::wstring& exePath);

// TortoiseProc.exe に渡すログ表示用のコマンドラインを組み立てる
bool BuildLogCommandLine(const std::wstring& exePath, const std::string& url, std::wstring& commandLine,
                         std::string& error);

// 指定した実行ファイルで TortoiseSVN のログを表示する
bool LaunchLogWithExecutable(const std::wstring& exePath, const std::string& url, std::string& error);

// 既定の TortoiseProc.exe で TortoiseSVN のログを表示する
bool LaunchLog(const std::string& url, std::string& error);

}  // namespace svnwalker::app::tortoise
