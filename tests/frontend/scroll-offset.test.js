'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness } = require('./app-harness.js');

const START_URL = 'https://example.com/repo/';
const ROW_H = 26;
const LINE_H = 20;

function makeNode(name, isDir, baseUrl = START_URL) {
  return {
    url: `${baseUrl}${name}`,
    name,
    isDir: Boolean(isDir),
    rev: '1',
    author: 'alice',
    date: '2026-12-20T10:00:00Z',
  };
}

function dispatchKey(harness, key, options) {
  let defaultPrevented = false;
  const event = Object.assign(
    {
      type: 'keydown',
      key,
      target: harness.document.activeElement,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      isComposing: false,
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {},
    },
    options || {}
  );
  harness.document.dispatchEvent(event);
  event.defaultPrevented = defaultPrevented;
  return event;
}

function selectedTreeUrl(harness) {
  const selected = harness
    .getElement('tree-content')
    .children.find((row) => row.classList && row.classList.contains('selected'));
  return selected ? selected.dataset.url : null;
}

function selectedResultIndex(harness) {
  const selected = harness
    .getElement('tree-search-results')
    .children.find((row) => row.classList && row.classList.contains('selected'));
  return selected ? Number(selected.dataset.index) : -1;
}

function currentPreviewIndex(harness) {
  const current = harness
    .getElement('preview-content')
    .children.find((row) => row.classList && row.classList.contains('current'));
  return current ? Number(current.dataset.filteredIndex) : -1;
}

test('ツリービューで上下移動すると選択行の上下に5行の余裕を確保してスクロールする', async () => {
  const harness = createAppHarness();
  harness.getElement('tree-viewport').clientHeight = ROW_H * 11;
  await harness.start();
  const nodes = Array.from({ length: 30 }, (_, i) => makeNode(`file-${String(i).padStart(2, '0')}.txt`, false));
  await harness.respondTo('listDirectory', { result: nodes });
  const viewport = harness.getElement('tree-viewport');

  for (let i = 0; i < 5; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(selectedTreeUrl(harness), nodes[5].url);
  assert.equal(viewport.scrollTop, 0);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedTreeUrl(harness), nodes[6].url);
  assert.equal(viewport.scrollTop, ROW_H);

  for (let i = 0; i < 4; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(selectedTreeUrl(harness), nodes[10].url);
  assert.equal(viewport.scrollTop, ROW_H * 5);

  dispatchKey(harness, 'ArrowUp');
  assert.equal(selectedTreeUrl(harness), nodes[9].url);
  assert.equal(viewport.scrollTop, ROW_H * 4);

  dispatchKey(harness, 'End');
  assert.equal(selectedTreeUrl(harness), nodes[29].url);
  assert.equal(viewport.scrollTop, ROW_H * 19);
});

test('ツリービューの表示行数が少ない場合は余裕の行数を縮小する', async () => {
  const harness = createAppHarness();
  harness.getElement('tree-viewport').clientHeight = ROW_H * 3;
  await harness.start();
  const nodes = Array.from({ length: 6 }, (_, i) => makeNode(`file-${i}.txt`, false));
  await harness.respondTo('listDirectory', { result: nodes });
  const viewport = harness.getElement('tree-viewport');

  dispatchKey(harness, 'ArrowDown');
  assert.equal(viewport.scrollTop, 0);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedTreeUrl(harness), nodes[2].url);
  assert.equal(viewport.scrollTop, ROW_H);

  dispatchKey(harness, 'End');
  assert.equal(selectedTreeUrl(harness), nodes[5].url);
  assert.equal(viewport.scrollTop, ROW_H * 3);
});

test('末尾のフォルダを展開すると読み込み中と子要素が見える位置までスクロールする', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory'] });
  harness.getElement('tree-viewport').clientHeight = ROW_H * 11;
  await harness.start();
  const folders = Array.from({ length: 12 }, (_, i) => makeNode(`dir-${String(i).padStart(2, '0')}/`, true));
  await harness.respondTo('listDirectory', { result: folders });
  const viewport = harness.getElement('tree-viewport');
  const folder = folders[11];

  dispatchKey(harness, 'End');
  assert.equal(selectedTreeUrl(harness), folder.url);
  assert.equal(viewport.scrollTop, ROW_H);

  dispatchKey(harness, 'ArrowRight');
  await harness.waitForPending('listDirectory');
  assert.equal(viewport.scrollTop, ROW_H * 2);
  const loadingRow = harness
    .getElement('tree-content')
    .children.find((row) => row.dataset && row.dataset.statusUrl === folder.url);
  assert.ok(loadingRow);
  assert.equal(loadingRow.dataset.statusKind, 'loading');

  const children = Array.from({ length: 5 }, (_, i) => makeNode(`child-${i}.txt`, false, folder.url));
  await harness.respondTo('listDirectory', { result: children });
  assert.equal(viewport.scrollTop, ROW_H * 6);
  const renderedUrls = harness.getElement('tree-content').children.map((row) => row.dataset && row.dataset.url);
  assert.ok(renderedUrls.includes(folder.url));
  for (const child of children) {
    assert.ok(renderedUrls.includes(child.url));
  }
});

test('ツリー検索結果の移動と検索結果からのツリー選択にも5行の余裕を適用する', async () => {
  const harness = createAppHarness();
  harness.getElement('tree-viewport').clientHeight = ROW_H * 11;
  await harness.start();
  const nodes = Array.from({ length: 20 }, (_, i) => makeNode(`file-${String(i).padStart(2, '0')}.txt`, false));
  await harness.respondTo('listDirectory', { result: nodes });
  const treeViewport = harness.getElement('tree-viewport');
  const resultsViewport = harness.getElement('tree-search-results');
  resultsViewport.clientHeight = ROW_H * 11;

  dispatchKey(harness, '/');
  for (let i = 0; i < 5; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(selectedResultIndex(harness), 5);
  assert.equal(resultsViewport.scrollTop, 0);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedResultIndex(harness), 6);
  assert.equal(resultsViewport.scrollTop, ROW_H);

  for (let i = 0; i < 2; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(selectedResultIndex(harness), 8);
  assert.equal(resultsViewport.scrollTop, ROW_H * 3);

  dispatchKey(harness, 'Enter');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);
  assert.equal(selectedTreeUrl(harness), nodes[7].url);
  assert.equal(treeViewport.scrollTop, ROW_H * 2);
});

test('プレビューのフィルター欄からの上下移動にも5行の余裕を適用する', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  harness.getElement('preview-viewport').clientHeight = LINE_H * 11;
  await harness.start();
  const file = makeNode('file.txt', false);
  await harness.respondTo('listDirectory', { result: [file] });

  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  const content = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
  await harness.respondTo('readFile', {
    result: { content, encoding: 'utf-8', truncated: false, size: content.length },
  });

  dispatchKey(harness, 'w', { ctrlKey: true });
  dispatchKey(harness, 'l');
  dispatchKey(harness, '/');
  assert.equal(harness.document.activeElement, harness.getElement('preview-filter'));
  const previewViewport = harness.getElement('preview-viewport');

  for (let i = 0; i < 5; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(currentPreviewIndex(harness), 5);
  assert.equal(previewViewport.scrollTop, 0);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(currentPreviewIndex(harness), 6);
  assert.equal(previewViewport.scrollTop, LINE_H);

  for (let i = 0; i < 4; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(currentPreviewIndex(harness), 10);
  assert.equal(previewViewport.scrollTop, LINE_H * 5);

  dispatchKey(harness, 'ArrowUp');
  assert.equal(currentPreviewIndex(harness), 9);
  assert.equal(previewViewport.scrollTop, LINE_H * 4);

  for (let i = 0; i < 30; i += 1) {
    dispatchKey(harness, 'ArrowDown');
  }
  assert.equal(currentPreviewIndex(harness), 29);
  assert.equal(previewViewport.scrollTop, LINE_H * 19);
});
