# svnwalker

http/httpsで公開されているsvnリポジトリをツリービュー形式で表示し、テキストファイルをプレビューするためのツール。  
Windows環境で動作する。

![](images/screenshot.png)

作者本人の個人的な特定用途で使うためのツール。

## ツール概要

- あらかじめ指定したURL(Subversionリポジトリ)を起点として動作する。  
(特定リポジトリを想定したツール)
- 左側のツリービューでリポジトリのフォルダ階層をたどることができる。
  - 指定したキーワードで要素をインクリメンタルにフィルタリングできる
- 選択した項目を右側の画面でプレビューできる
- プレビュー欄も指定したキーワードで行単位のフィルタリングできる
- プレビュー欄のフィルタリングは条件をプリセットできる

- フィルタリングはAND/OR検索サポートする
  - 空白区切りはAND、`|`区切りはOR

## 使い方

- 初回起動時にリポジトリを設定する画面がでる。SubversionリポジトリのURL(http/httpsのみサポート)を入力する
- 必要に応じてuser/passwordも設定できる

- マウスでもほとんどの機能を操作できるが基本的にはキーボード操作を主体とすることを想定としている
  - `?`でキー一覧を表示可能

## ビルド方法

前提: Visual Studio 2022（MSVC、Windows SDK）、CMake 3.20 以上。x64 のみ対応する。

### Release

```
cmake --preset vs2022-x64
cmake --build --preset release
```


### Debug

```
cmake --preset vs2022-x64-debug
cmake --build --preset debug
```

### テスト

```
ctest --test-dir build -C Release --output-on-failure
```

### フロントエンドのテスト

Node.js 22 以上があれば、追加パッケージのダウンロードなしでローカル実行が可能

```
node --test tests/frontend/focus.test.js
```

Node.js がインストールされている環境では、上記の `ctest` からバックエンドテストと合わせて実行される。Node.js がない環境ではバックエンドテストのみ実行される。


