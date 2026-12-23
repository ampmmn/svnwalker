# svnwalker

A tool for browsing an svn repository published over http/https in a tree view and previewing text files.
It runs on Windows.

![](images/screenshot.png)

A tool built for the author's own specific personal use.

## Overview

- Runs with a preconfigured URL (a Subversion repository) as its starting point.
  (This tool is designed for a specific repository.)
- You can traverse the repository's folder hierarchy in the tree view on the left.
  - Items can be filtered incrementally with a specified keyword
- You can preview the selected item in the pane on the right.
- The preview pane can also filter lines with a specified keyword.
- Filter conditions in the preview pane can be saved as presets.

- Filtering supports AND/OR search.
  - Spaces separate AND conditions, and `|` separates OR conditions.

## Usage

- On first launch, a screen for configuring the repository appears. Enter the Subversion repository URL (only http/https is supported).
- You can also set a username/password if needed.

- Most features can be operated with a mouse, but the tool is mainly designed for keyboard operation.
  - Press `?` to show the list of key bindings.

## Build

Prerequisites: Visual Studio 2022 (MSVC, Windows SDK), CMake 3.20 or later. Only x64 is supported.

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

### Tests

```
ctest --test-dir build -C Release --output-on-failure
```

### Frontend Tests

With Node.js 22 or later, frontend tests can be run locally without downloading additional packages.

```
node --test tests/frontend/focus.test.js
```

If Node.js is installed, the frontend tests are run alongside the backend tests by the `ctest` command above. Without Node.js, only the backend tests are run.
