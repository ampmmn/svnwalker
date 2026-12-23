'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

const INDEX_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'index.html'), 'utf8');
const SPEC_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'SPEC.md'), 'utf8');

const START_URL = 'https://example.com/repo/';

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

const FOLDER = makeNode('folder/', true);
const INSIDE = makeNode('inside.txt', false, FOLDER.url);
const FILE = makeNode('file.txt', false);

function findRow(harness, url) {
  const row = harness
    .getElement('tree-content')
    .children.find((child) => child.dataset.url === url);
  assert.ok(row, `行が見つかりません: ${url}`);
  return row;
}

function clickRow(harness, row, detail = 1) {
  dispatchElementEvent(harness.getElement('tree-viewport'), 'click', { target: row, detail });
}

function dblclickRow(harness, row) {
  dispatchElementEvent(harness.getElement('tree-viewport'), 'dblclick', { target: row });
}

function selectedTreeUrl(harness) {
  const selected = harness
    .getElement('tree-content')
    .children.find((row) => row.classList && row.classList.contains('selected'));
  return selected ? selected.dataset.url : null;
}

function openExternalRequests(harness) {
  return harness.requests.filter((request) => request.method === 'openExternal');
}

function dispatchKey(harness, key, options) {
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
      preventDefault() {},
      stopPropagation() {},
    },
    options || {}
  );
  harness.document.dispatchEvent(event);
  return event;
}

async function startWithTree(options) {
  const harness = createAppHarness(options);
  await harness.start();
  await harness.respondTo('listDirectory', { result: [FOLDER, FILE] });
  return harness;
}

test('フォルダをシングルクリックすると選択されて展開され、子要素が表示される', async () => {
  const harness = await startWithTree();

  clickRow(harness, findRow(harness, FOLDER.url));
  await harness.waitForPending('listDirectory');
  await harness.respondTo('listDirectory', { result: [INSIDE] });

  assert.equal(selectedTreeUrl(harness), FOLDER.url);
  const folderRow = findRow(harness, FOLDER.url);
  assert.equal(folderRow.getAttribute('aria-expanded'), 'true');
  assert.equal(findRow(harness, INSIDE.url).dataset.url, INSIDE.url);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});

test('展開済みフォルダをシングルクリックすると閉じて選択はフォルダに残る', async () => {
  const harness = await startWithTree();
  clickRow(harness, findRow(harness, FOLDER.url));
  await harness.waitForPending('listDirectory');
  await harness.respondTo('listDirectory', { result: [INSIDE] });

  clickRow(harness, findRow(harness, FOLDER.url));

  assert.equal(selectedTreeUrl(harness), FOLDER.url);
  assert.equal(findRow(harness, FOLDER.url).getAttribute('aria-expanded'), 'false');
  assert.equal(
    harness.getElement('tree-content').children.some((row) => row.dataset.url === INSIDE.url),
    false
  );
});

test('ファイルをシングルクリックしてもブラウザで開かず選択のみ行う', async () => {
  const harness = await startWithTree();

  clickRow(harness, findRow(harness, FILE.url));
  await harness.flush();

  assert.equal(selectedTreeUrl(harness), FILE.url);
  assert.equal(openExternalRequests(harness).length, 0);
});

test('ファイルをダブルクリックするとブラウザで開く', async () => {
  const harness = await startWithTree();

  clickRow(harness, findRow(harness, FILE.url), 1);
  clickRow(harness, findRow(harness, FILE.url), 2);
  dblclickRow(harness, findRow(harness, FILE.url));
  await harness.flush();

  const requests = openExternalRequests(harness);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url: FILE.url });
});

test('フォルダのダブルクリック操作では開閉が1回だけ切り替わる', async () => {
  const harness = await startWithTree();

  clickRow(harness, findRow(harness, FOLDER.url), 1);
  await harness.waitForPending('listDirectory');
  clickRow(harness, findRow(harness, FOLDER.url), 2);
  dblclickRow(harness, findRow(harness, FOLDER.url));

  assert.equal(findRow(harness, FOLDER.url).getAttribute('aria-expanded'), 'true');
  assert.equal(
    harness.requests.filter(
      (request) => request.method === 'listDirectory' && request.params && request.params.url === FOLDER.url
    ).length,
    1
  );
  assert.equal(openExternalRequests(harness).length, 0);
});

test('ツリー検索欄の表示中でもフォルダをクリックして展開できる', async () => {
  const harness = await startWithTree();

  dispatchKey(harness, '/');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), false);
  clickRow(harness, findRow(harness, FOLDER.url));
  await harness.waitForPending('listDirectory');
  await harness.respondTo('listDirectory', { result: [INSIDE] });

  assert.equal(selectedTreeUrl(harness), FOLDER.url);
  assert.equal(findRow(harness, FOLDER.url).getAttribute('aria-expanded'), 'true');
  assert.equal(findRow(harness, INSIDE.url).dataset.url, INSIDE.url);

  clickRow(harness, findRow(harness, FOLDER.url));
  assert.equal(findRow(harness, FOLDER.url).getAttribute('aria-expanded'), 'false');
});

test('フォルダを選択してoキーを押すと展開せずブラウザで開く', async () => {
  const harness = await startWithTree();

  assert.equal(selectedTreeUrl(harness), FOLDER.url);
  dispatchKey(harness, 'o');
  await harness.flush();

  const requests = openExternalRequests(harness);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url: FOLDER.url });
  assert.equal(findRow(harness, FOLDER.url).getAttribute('aria-expanded'), 'false');
  assert.equal(
    harness.requests.filter((request) => request.method === 'listDirectory').length,
    1
  );
});

test('ファイルを選択してoキーを押すとブラウザで開く', async () => {
  const harness = await startWithTree();

  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedTreeUrl(harness), FILE.url);
  dispatchKey(harness, 'o');
  await harness.flush();

  const requests = openExternalRequests(harness);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url: FILE.url });
});

test('プレビューにフォーカスがあるときoキーはブラウザで開かない', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', { result: [FOLDER, FILE] });

  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: { content: 'line1\n', encoding: 'utf-8', truncated: false, size: 6 },
  });
  dispatchKey(harness, 'w', { ctrlKey: true });
  dispatchKey(harness, 'l');
  assert.equal(harness.document.activeElement, harness.getElement('preview-viewport'));

  dispatchKey(harness, 'o');
  await harness.flush();

  assert.equal(openExternalRequests(harness).length, 0);
});

test('コンテキストメニューのブラウザで開くのショートカット表示がoになる', async () => {
  const harness = await startWithTree();

  dispatchElementEvent(harness.getElement('tree-viewport'), 'contextmenu', {
    target: findRow(harness, FILE.url),
    clientX: 20,
    clientY: 30,
  });
  const items = harness.getElement('context-menu').children.map((button) => ({
    label: button.children[0] ? button.children[0].textContent : '',
    shortcut: button.children[1] ? button.children[1].textContent : '',
  }));
  const openItem = items.find((item) => item.label === 'ブラウザで開く');
  assert.ok(openItem);
  assert.equal(openItem.shortcut, 'o');
});

test('ヘルプと仕様書にクリック操作の説明が記載されている', () => {
  assert.match(INDEX_SOURCE, /data-i18n="help\.tree\.clickShortcut"/);
  assert.match(INDEX_SOURCE, /data-i18n="help\.tree\.click"/);
  assert.match(INDEX_SOURCE, /data-i18n="help\.tree\.dblclickShortcut"/);
  assert.match(INDEX_SOURCE, /data-i18n="help\.tree\.dblclick"/);
  assert.match(SPEC_SOURCE, /項目を左クリック : フォルダの場合は選択して展開\/閉じるのトグル、ファイルの場合は選択のみ/);
  assert.match(SPEC_SOURCE, /ファイルを左ダブルクリック : ブラウザで開く/);
});

test('ヘルプと仕様書にoキーの説明が記載されている', () => {
  assert.match(INDEX_SOURCE, /data-i18n="help\.tree\.open"/);
  assert.match(SPEC_SOURCE, /`o` : フォルダ\/ファイルにかかわらず選択した項目をブラウザで開く/);
});
