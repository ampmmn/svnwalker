#pragma once

#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

namespace svnwalker::app {

// 固定数のワーカースレッドでタスクを実行する簡易スレッドプール。
class WorkerPool {
 public:
  explicit WorkerPool(size_t threadCount) {
    if (threadCount == 0) {
      threadCount = 1;
    }
    threads_.reserve(threadCount);
    for (size_t i = 0; i < threadCount; ++i) {
      threads_.emplace_back([this]() { WorkerLoop(); });
    }
  }

  ~WorkerPool() { Stop(); }

  WorkerPool(const WorkerPool&) = delete;
  WorkerPool& operator=(const WorkerPool&) = delete;

  void Post(std::function<void()> task) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_) {
        return;
      }
      queue_.push_back(std::move(task));
    }
    condition_.notify_one();
  }

  void Stop() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_) {
        return;
      }
      stopping_ = true;
    }
    condition_.notify_all();
    for (std::thread& thread : threads_) {
      if (thread.joinable()) {
        thread.join();
      }
    }
    threads_.clear();
  }

 private:
  void WorkerLoop() {
    for (;;) {
      std::function<void()> task;
      {
        std::unique_lock<std::mutex> lock(mutex_);
        condition_.wait(lock, [this]() { return stopping_ || !queue_.empty(); });
        if (queue_.empty()) {
          if (stopping_) {
            return;
          }
          continue;
        }
        task = std::move(queue_.front());
        queue_.pop_front();
      }
      if (task) {
        task();
      }
    }
  }

  std::mutex mutex_;
  std::condition_variable condition_;
  std::deque<std::function<void()>> queue_;
  std::vector<std::thread> threads_;
  bool stopping_ = false;
};

}  // namespace svnwalker::app
