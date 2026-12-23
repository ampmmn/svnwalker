#pragma once

#include <windows.h>

namespace svnwalker::app {

// ウィンドウのアクティブ化時に WebView2 へフォーカスを戻す必要があるかを判定するゲート
class ActivationFocusGate {
 public:
  // WM_ACTIVATE / WM_SETFOCUS からアクティブ化を検出し、非アクティブから復帰した最初の 1 回だけ true を返す
  bool ShouldRestoreOnActivate(UINT message, WPARAM wparam) {
    if (message == WM_ACTIVATE) {
      if (LOWORD(wparam) == WA_INACTIVE) {
        active_ = false;
        return false;
      }
      if (active_) {
        return false;
      }
      active_ = true;
      return true;
    }
    if (message == WM_SETFOCUS) {
      if (active_) {
        return false;
      }
      active_ = true;
      return true;
    }
    return false;
  }

  bool active() const { return active_; }

 private:
  bool active_ = false;
};

}  // namespace svnwalker::app
