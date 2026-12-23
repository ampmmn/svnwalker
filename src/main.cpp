#include <windows.h>
#include <objbase.h>

#include "app/MainWindow.h"

namespace {

constexpr wchar_t kSingleInstanceMutexName[] = L"Local\\svnwalker.single-instance";
constexpr int kActivateRetryCount = 40;
constexpr DWORD kActivateRetryDelayMs = 50;

class ScopedHandle {
 public:
  explicit ScopedHandle(HANDLE handle) : handle_(handle) {}
  ~ScopedHandle() {
    if (handle_ != nullptr && handle_ != INVALID_HANDLE_VALUE) {
      CloseHandle(handle_);
    }
  }

  ScopedHandle(const ScopedHandle&) = delete;
  ScopedHandle& operator=(const ScopedHandle&) = delete;

 private:
  HANDLE handle_ = nullptr;
};

bool ActivateExistingInstance() {
  HWND existing = nullptr;
  for (int attempt = 0; attempt < kActivateRetryCount; ++attempt) {
    existing = svnwalker::app::FindExistingInstanceWindow();
    if (existing != nullptr) {
      break;
    }
    Sleep(kActivateRetryDelayMs);
  }
  if (existing == nullptr) {
    return false;
  }

  DWORD processId = 0;
  GetWindowThreadProcessId(existing, &processId);
  if (processId != 0) {
    AllowSetForegroundWindow(processId);
  }

  const UINT activateMessage = RegisterWindowMessageW(svnwalker::app::kActivateWindowMessageName);
  if (activateMessage != 0 && PostMessageW(existing, activateMessage, 0, 0)) {
    return true;
  }
  if (IsWindow(existing)) {
    svnwalker::app::ActivateInstanceWindow(existing);
    return true;
  }
  return false;
}

}  // namespace

int APIENTRY wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int showCmd) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  const HANDLE mutexHandle = CreateMutexW(nullptr, FALSE, kSingleInstanceMutexName);
  const DWORD mutexError = GetLastError();
  ScopedHandle singleInstanceMutex(mutexHandle);
  if (mutexHandle != nullptr && mutexError == ERROR_ALREADY_EXISTS) {
    if (!ActivateExistingInstance()) {
      MessageBoxW(nullptr, L"svnwalker is already running, but its window could not be activated.",
                  L"svnwalker", MB_ICONWARNING | MB_OK);
    }
    return 0;
  }

  const HRESULT comResult = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  int exitCode = 0;
  {
    svnwalker::app::MainWindow window;
    if (!window.Create(instance, showCmd)) {
      MessageBoxW(nullptr, L"Failed to create the window", L"svnwalker", MB_ICONERROR | MB_OK);
      if (SUCCEEDED(comResult)) {
        CoUninitialize();
      }
      return 1;
    }

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
      TranslateMessage(&message);
      DispatchMessageW(&message);
    }
    exitCode = static_cast<int>(message.wParam);
  }
  if (SUCCEEDED(comResult)) {
    CoUninitialize();
  }
  return exitCode;
}
