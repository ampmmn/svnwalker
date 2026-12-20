#pragma once

#include <atomic>
#include <functional>
#include <mutex>
#include <utility>

namespace svnwalker::repo {

// 非同期リクエストのキャンセルを伝えるトークン。
// 実行中の WinHTTP ハンドルを閉じるフックを登録できる。
class CancelToken {
 public:
  void Cancel() {
    bool expected = false;
    if (!cancelled_.compare_exchange_strong(expected, true)) {
      return;
    }
    std::function<void()> hook;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      hook = std::move(hook_);
      hook_ = nullptr;
    }
    if (hook) {
      hook();
    }
  }

  bool IsCancelled() const { return cancelled_.load(); }

  void SetHook(std::function<void()> hook) {
    std::function<void()> callNow;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (cancelled_.load()) {
        callNow = std::move(hook);
      } else {
        hook_ = std::move(hook);
      }
    }
    if (callNow) {
      callNow();
    }
  }

  void ClearHook() {
    std::lock_guard<std::mutex> lock(mutex_);
    hook_ = nullptr;
  }

 private:
  std::atomic<bool> cancelled_{false};
  std::mutex mutex_;
  std::function<void()> hook_;
};

}  // namespace svnwalker::repo
