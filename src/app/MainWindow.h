#pragma once

#include <windows.h>
#include <objbase.h>

#include <WebView2.h>
#include <wrl.h>

#include <atomic>
#include <deque>
#include <memory>
#include <mutex>
#include <string>

#include "app/ActivationFocusGate.h"
#include "app/IpcBridge.h"
#include "app/NavigationFocusGate.h"
#include "config/SettingsStore.h"

namespace svnwalker::app {

inline constexpr wchar_t kWindowClassName[] = L"svnwalkerMainWindow";
inline constexpr wchar_t kActivateWindowMessageName[] = L"svnwalker.activate";

class MainWindow {
 public:
  MainWindow();
  ~MainWindow();

  MainWindow(const MainWindow&) = delete;
  MainWindow& operator=(const MainWindow&) = delete;

  bool Create(HINSTANCE instance, int showCmd);

  // 任意のスレッドから Web へ JSON メッセージを送る。
  void PostToWeb(std::string json);

 private:
  static LRESULT CALLBACK WndProc(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam);
  LRESULT HandleMessage(UINT message, WPARAM wparam, LPARAM lparam);

  void InitializeWebView();
  void ConfigureWebView();
  void ResizeWebView();
  void DrainWebQueue();
  void ShowWebViewInitError(HRESULT result);

  HINSTANCE instance_ = nullptr;
  HWND hwnd_ = nullptr;
  std::atomic<HWND> postHwnd_{nullptr};
  UINT activateMessage_ = 0;

  Microsoft::WRL::ComPtr<ICoreWebView2Environment> environment_;
  Microsoft::WRL::ComPtr<ICoreWebView2Controller> controller_;
  Microsoft::WRL::ComPtr<ICoreWebView2> webview_;
  EventRegistrationToken resourceToken_{};
  EventRegistrationToken webMessageToken_{};
  EventRegistrationToken navigationCompletedToken_{};
  bool navigationCompletedRegistered_ = false;
  NavigationFocusGate navigationFocusGate_;
  ActivationFocusGate activationFocusGate_;

  std::unique_ptr<config::SettingsStore> settings_;
  std::unique_ptr<IpcBridge> ipc_;

  std::mutex queueMutex_;
  std::deque<std::string> webQueue_;
};

HWND FindExistingInstanceWindow();
void ActivateInstanceWindow(HWND hwnd);

}  // namespace svnwalker::app
