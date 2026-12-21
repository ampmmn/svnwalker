# svnwalker

http/httpsで公開されているsvnリポジトリをツリービュー形式で表示し、テキストファイルをプレビューできるツール。  
Windows環境で動作する。

![](images/screenshot.png)

個人的な特定用途で使うためのツール。

## ツール概要

- あらかじめ指定したURL(Subversionリポジトリ)を起点として動作する。  
- 左側のツリービューでリポジトリのフォルダ階層をたどることができる。
- 指定したキーワードで要素をインクリメンタルにフィルタリングできる

- 選択した項目を右側の画面でプレビューできる
- 右側も指定したキーワードで行単位フィルタリングできる



## ビルド方法

前提: Visual Studio 2022（MSVC、Windows SDK）、CMake 3.20 以上。x64 のみ対応です。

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

Node.js 22 以上があれば、追加パッケージのダウンロードなしでローカル実行できます。

```
node --test tests/frontend/focus.test.js
```

Node.js がインストールされている環境では、上記の `ctest` からバックエンドテストと合わせて実行されます。Node.js がない環境ではバックエンドテストのみ実行されます。

