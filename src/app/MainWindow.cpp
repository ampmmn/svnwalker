#include "app/MainWindow.h"

#include "WebAssets.h"
#include "util/Utf8.h"

#include <objbase.h>
#include <shlwapi.h>

#include <algorithm>
#include <cstdlib>
#include <deque>
#include <string>

namespace svnwalker::app {

namespace {

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

constexpr UINT kMessageWebPost = WM_APP + 1;
constexpr UINT kMessageRestoreWebViewFocus = WM_APP + 2;
constexpr wchar_t kVirtualHost[] = L"https://svnwalker.invalid";

std::wstring GetUserDataFolder() {
  wchar_t buffer[32768] = {};
  const DWORD length = GetEnvironmentVariableW(L"LOCALAPPDATA", buffer, static_cast<DWORD>(std::size(buffer)));
  std::wstring base = L".";
  if (length > 0 && length < std::size(buffer)) {
    base.assign(buffer, length);
  }
  return base + L"\\svnwalker\\WebView2";
}

}  // namespace

HWND FindExistingInstanceWindow() {
  return FindWindowW(kWindowClassName, nullptr);
}

void ActivateInstanceWindow(HWND hwnd) {
  if (hwnd == nullptr || !IsWindow(hwnd)) {
    return;
  }
  if (IsIconic(hwnd)) {
    WINDOWPLACEMENT placement{};
    placement.length = sizeof(placement);
    if (GetWindowPlacement(hwnd, &placement)) {
      const bool restoreToMaximized = (placement.flags & WPF_RESTORETOMAXIMIZED) != 0;
      ShowWindow(hwnd, restoreToMaximized ? SW_SHOWMAXIMIZED : SW_RESTORE);
    } else {
      ShowWindow(hwnd, SW_RESTORE);
    }
  } else if (!IsWindowVisible(hwnd)) {
    ShowWindow(hwnd, SW_SHOW);
  }
  SetForegroundWindow(hwnd);
}

MainWindow::MainWindow() : activateMessage_(RegisterWindowMessageW(kActivateWindowMessageName)) {}

MainWindow::~MainWindow() {
  // 先にワーカーを停止して、破棄中のメンバーへのアクセスを防ぐ
  if (ipc_) {
    ipc_.reset();
  }
  if (webview_ && navigationCompletedRegistered_) {
    webview_->remove_NavigationCompleted(navigationCompletedToken_);
    navigationCompletedRegistered_ = false;
  }
  if (controller_) {
    controller_->Close();
    controller_.Reset();
  }
  webview_.Reset();
  if (hwnd_ != nullptr && IsWindow(hwnd_)) {
    DestroyWindow(hwnd_);
  }
  postHwnd_.store(nullptr);
}

bool MainWindow::Create(HINSTANCE instance, int showCmd) {
  instance_ = instance;

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = &MainWindow::WndProc;
  wc.hInstance = instance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
  wc.lpszClassName = kWindowClassName;
  wc.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
  wc.hIconSm = wc.hIcon;
  RegisterClassExW(&wc);

  hwnd_ = CreateWindowExW(0, kWindowClassName, L"svnwalker", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                          1240, 820, nullptr, nullptr, instance, this);
  if (hwnd_ == nullptr) {
    return false;
  }
  postHwnd_.store(hwnd_);

  ShowWindow(hwnd_, showCmd);
  UpdateWindow(hwnd_);

  auto settings = std::make_unique<config::SettingsStore>();
  std::string openError;
  if (!settings->Open(config::SettingsStore::DefaultPath(), openError)) {
    const std::wstring message = L"Failed to open the settings file:\n" + util::Utf8ToWide(openError);
    MessageBoxW(hwnd_, message.c_str(), L"svnwalker", MB_ICONWARNING | MB_OK);
  }
  settings_ = std::move(settings);

  ipc_ = std::make_unique<IpcBridge>(hwnd_, settings_.get(), [this](std::string payload) {
    PostToWeb(std::move(payload));
  });

  InitializeWebView();
  return true;
}

LRESULT CALLBACK MainWindow::WndProc(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
  if (message == WM_NCCREATE) {
    const auto* createStruct = reinterpret_cast<const CREATESTRUCTW*>(lparam);
    auto* self = static_cast<MainWindow*>(createStruct->lpCreateParams);
    if (self != nullptr) {
      self->hwnd_ = hwnd;
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    }
  }
  auto* self = reinterpret_cast<MainWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (self != nullptr) {
    return self->HandleMessage(message, wparam, lparam);
  }
  return DefWindowProcW(hwnd, message, wparam, lparam);
}

LRESULT MainWindow::HandleMessage(UINT message, WPARAM wparam, LPARAM lparam) {
  switch (message) {
    case WM_SIZE:
      if (controller_) {
        ResizeWebView();
      }
      return 0;
    case WM_GETMINMAXINFO: {
      auto* info = reinterpret_cast<MINMAXINFO*>(lparam);
      info->ptMinTrackSize.x = 720;
      info->ptMinTrackSize.y = 480;
      return 0;
    }
    case kMessageWebPost:
      DrainWebQueue();
      return 0;
    case kMessageRestoreWebViewFocus:
      if (controller_) {
        controller_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
      }
      return 0;
    case WM_ACTIVATE:
    case WM_SETFOCUS:
      if (activationFocusGate_.ShouldRestoreOnActivate(message, wparam) && controller_ && hwnd_ != nullptr) {
        PostMessageW(hwnd_, kMessageRestoreWebViewFocus, 0, 0);
      }
      return DefWindowProcW(hwnd_, message, wparam, lparam);
    case WM_CLOSE:
      if (hwnd_ != nullptr) {
        DestroyWindow(hwnd_);
      }
      return 0;
    case WM_DESTROY:
      if (controller_) {
        controller_->Close();
        controller_.Reset();
      }
      webview_.Reset();
      PostQuitMessage(0);
      return 0;
    case WM_NCDESTROY: {
      HWND oldHwnd = hwnd_;
      hwnd_ = nullptr;
      postHwnd_.store(nullptr);
      SetWindowLongPtrW(oldHwnd, GWLP_USERDATA, 0);
      return DefWindowProcW(oldHwnd, message, wparam, lparam);
    }
    default:
      if (activateMessage_ != 0 && message == activateMessage_ && hwnd_ != nullptr) {
        ActivateInstanceWindow(hwnd_);
        return 0;
      }
      return DefWindowProcW(hwnd_, message, wparam, lparam);
  }
}

void MainWindow::PostToWeb(std::string json) {
  {
    std::lock_guard<std::mutex> lock(queueMutex_);
    webQueue_.push_back(std::move(json));
  }
  const HWND target = postHwnd_.load();
  if (target != nullptr) {
    PostMessageW(target, kMessageWebPost, 0, 0);
  }
}

void MainWindow::DrainWebQueue() {
  std::deque<std::string> batch;
  {
    std::lock_guard<std::mutex> lock(queueMutex_);
    batch.swap(webQueue_);
  }
  if (!webview_) {
    return;
  }
  for (const std::string& payload : batch) {
    const std::wstring wide = util::Utf8ToWide(payload);
    webview_->PostWebMessageAsJson(wide.c_str());
  }
}

void MainWindow::ResizeWebView() {
  if (!controller_ || hwnd_ == nullptr) {
    return;
  }
  RECT bounds{};
  GetClientRect(hwnd_, &bounds);
  controller_->put_Bounds(bounds);
}

void MainWindow::ShowWebViewInitError(HRESULT result) {
  wchar_t details[64] = {};
  swprintf_s(details, L"0x%08X", static_cast<unsigned int>(result));
  const std::wstring message =
      std::wstring(L"Failed to initialize WebView2.\n") +
      L"Check that the Microsoft Edge WebView2 Runtime (Evergreen) is installed.\n" +
      L"Details: " + details;
  MessageBoxW(hwnd_, message.c_str(), L"svnwalker", MB_ICONERROR | MB_OK);
  if (hwnd_ != nullptr) {
    PostMessageW(hwnd_, WM_CLOSE, 0, 0);
  }
}

void MainWindow::InitializeWebView() {
  const std::wstring userDataFolder = GetUserDataFolder();
  const HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
      nullptr, userDataFolder.c_str(), nullptr,
      Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          [this](HRESULT result, ICoreWebView2Environment* environment) -> HRESULT {
            if (FAILED(result) || environment == nullptr) {
              ShowWebViewInitError(result);
              return S_OK;
            }
            environment_ = environment;
            environment->CreateCoreWebView2Controller(
                hwnd_,
                Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [this](HRESULT controllerResult, ICoreWebView2Controller* controller) -> HRESULT {
                      if (FAILED(controllerResult) || controller == nullptr) {
                        ShowWebViewInitError(controllerResult);
                        return S_OK;
                      }
                      controller_ = controller;
                      controller_->get_CoreWebView2(&webview_);
                      if (!webview_) {
                        ShowWebViewInitError(E_FAIL);
                        return S_OK;
                      }
                      ConfigureWebView();
                      ResizeWebView();
                      controller_->put_IsVisible(TRUE);
                      webview_->Navigate(L"https://svnwalker.invalid/index.html");
                      return S_OK;
                    })
                    .Get());
            return S_OK;
          })
          .Get());
  if (FAILED(hr)) {
    ShowWebViewInitError(hr);
  }
}

void MainWindow::ConfigureWebView() {
  ComPtr<ICoreWebView2Settings> settings;
  if (SUCCEEDED(webview_->get_Settings(&settings)) && settings) {
    settings->put_AreDefaultContextMenusEnabled(FALSE);
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_IsZoomControlEnabled(FALSE);
    ComPtr<ICoreWebView2Settings3> settings3;
    if (SUCCEEDED(settings.As(&settings3)) && settings3) {
      settings3->put_AreBrowserAcceleratorKeysEnabled(FALSE);
    }
  }

  webview_->AddWebResourceRequestedFilter((std::wstring(kVirtualHost) + L"/*").c_str(),
                                          COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
  webview_->add_WebResourceRequested(
      Callback<ICoreWebView2WebResourceRequestedEventHandler>(
          [this](ICoreWebView2* /*sender*/, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
            ComPtr<ICoreWebView2WebResourceRequest> request;
            args->get_Request(&request);
            if (!request) {
              return S_OK;
            }
            LPWSTR uriRaw = nullptr;
            request->get_Uri(&uriRaw);
            const std::wstring uri = uriRaw != nullptr ? uriRaw : L"";
            if (uriRaw != nullptr) {
              CoTaskMemFree(uriRaw);
            }

            const std::wstring prefix = kVirtualHost;
            std::wstring path = uri.rfind(prefix, 0) == 0 ? uri.substr(prefix.size()) : L"/";
            const size_t cut = path.find_first_of(L"?#");
            if (cut != std::wstring::npos) {
              path.resize(cut);
            }
            if (path.empty() || path == L"/") {
              path = L"/index.html";
            }

            const std::string assetPath = util::WideToUtf8(path);
            const web::EmbeddedAsset* asset = web::FindAsset(assetPath.c_str());

            ComPtr<ICoreWebView2WebResourceResponse> response;
            if (asset != nullptr) {
              IStream* stream = SHCreateMemStream(asset->data, static_cast<UINT>(asset->size));
              std::wstring headers = L"Content-Type: " + util::Utf8ToWide(asset->mime) + L"\r\n";
              headers += L"Cache-Control: no-store\r\n";
              if (assetPath == "/index.html") {
                headers +=
                    L"Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; "
                    L"img-src 'self' data:; script-src 'self'\r\n";
              }
              environment_->CreateWebResourceResponse(stream, 200, L"OK", headers.c_str(), &response);
              if (stream != nullptr) {
                stream->Release();
              }
            } else {
              environment_->CreateWebResourceResponse(nullptr, 404, L"Not Found",
                                                      L"Content-Type: text/plain\r\n", &response);
            }
            args->put_Response(response.Get());
            return S_OK;
          })
          .Get(),
      &resourceToken_);

  // 起動直後にキー操作を受け付けるため、最初のページ読み込み完了時に WebView2 へフォーカスを移す
  const HRESULT navigationCompletedResult = webview_->add_NavigationCompleted(
      Callback<ICoreWebView2NavigationCompletedEventHandler>(
          [this](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* /*args*/) -> HRESULT {
            if (navigationFocusGate_.ShouldFocus() && controller_) {
              controller_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            return S_OK;
          })
          .Get(),
      &navigationCompletedToken_);
  navigationCompletedRegistered_ = SUCCEEDED(navigationCompletedResult);

  webview_->add_WebMessageReceived(
      Callback<ICoreWebView2WebMessageReceivedEventHandler>(
          [this](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
            std::string rawText;
            LPWSTR raw = nullptr;
            if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw != nullptr) {
              rawText = util::WideToUtf8(raw);
              CoTaskMemFree(raw);
            } else if (SUCCEEDED(args->get_WebMessageAsJson(&raw)) && raw != nullptr) {
              rawText = util::WideToUtf8(raw);
              CoTaskMemFree(raw);
            }
            if (!rawText.empty() && ipc_) {
              ipc_->HandleMessage(rawText);
            }
            return S_OK;
          })
          .Get(),
      &webMessageToken_);
}

}  // namespace svnwalker::app
