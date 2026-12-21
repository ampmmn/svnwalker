#pragma once

namespace svnwalker::app {

// 起動直後の WebView2 へのフォーカス移動を最初のナビゲーション完了時だけに限定するためのゲート
class NavigationFocusGate {
 public:
  // 最初の呼び出しだけ true を返し、以降は false を返す
  bool ShouldFocus() {
    if (focused_) {
      return false;
    }
    focused_ = true;
    return true;
  }

  bool focused() const { return focused_; }

 private:
  bool focused_ = false;
};

}  // namespace svnwalker::app
