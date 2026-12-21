'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

const STYLES_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'styles.css'), 'utf8');
const INDEX_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'index.html'), 'utf8');

const START_URL = 'https://example.com/repo/';
const ROOT_NODES = [
  {
    url: `${START_URL}folder/`,
    name: 'folder',
    isDir: true,
    rev: '10',
    author: 'alice',
    date: '2026-12-20T10:00:00Z',
  },
  {
    url: `${START_URL}file.txt`,
    name: 'file.txt',
    isDir: false,
    rev: '11',
    author: 'bob',
    date: '2026-12-20T11:00:00Z',
  },
];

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
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  return harness;
}

function showLogRequests(harness) {
  return harness.requests.filter((request) => request.method === 'showLog');
}

function openContextMenuFor(harness, url) {
  const treeViewport = harness.getElement('tree-viewport');
  const row = harness
    .getElement('tree-content')
    .children.find((child) => child.dataset.url === url);
  assert.ok(row, `行が見つかりません: ${url}`);
  dispatchElementEvent(treeViewport, 'contextmenu', { target: row, clientX: 20, clientY: 30 });
  return harness.getElement('context-menu').children.map((button) => ({
    button,
    label: button.children[0] ? button.children[0].textContent : '',
    shortcut: button.children[1] ? button.children[1].textContent : '',
  }));
}

test('TortoiseProc が利用可能なとき Ctrl-L で選択項目の URL をログ表示する', async () => {
  const harness = await startWithTree({ tortoiseAvailable: true });

  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'l', { ctrlKey: true });
  await harness.flush();

  const requests = showLogRequests(harness);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url: `${START_URL}file.txt` });
});

test('TortoiseProc が利用できないとき Ctrl-L はログを要求せずトーストを表示する', async () => {
  const harness = await startWithTree({ tortoiseAvailable: false });

  dispatchKey(harness, 'l', { ctrlKey: true });
  await harness.flush();

  assert.equal(showLogRequests(harness).length, 0);
  const toasts = harness.getElement('toast-container').children;
  assert.ok(toasts.some((toast) => toast.textContent.includes('TortoiseSVN が利用できません')));
});

test('プレビューにフォーカスがあるとき Ctrl-L はログを表示しない', async () => {
  const harness = await startWithTree({
    tortoiseAvailable: true,
    holdMethods: ['listDirectory', 'readFile'],
  });

  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: { content: 'line1\n', encoding: 'utf-8', truncated: false, size: 6 },
  });
  dispatchKey(harness, 'w', { ctrlKey: true });
  dispatchKey(harness, 'l');
  assert.equal(harness.document.activeElement, harness.getElement('preview-viewport'));

  dispatchKey(harness, 'l', { ctrlKey: true });
  await harness.flush();

  assert.equal(showLogRequests(harness).length, 0);
});

test('コンテキストメニューのログ表示は利用可能時に選択項目のログを表示する', async () => {
  const harness = await startWithTree({ tortoiseAvailable: true });

  const items = openContextMenuFor(harness, `${START_URL}file.txt`);
  const logItem = items.find((item) => item.label === 'ログを表示');
  assert.ok(logItem);
  assert.equal(logItem.shortcut, 'Ctrl-L');
  assert.equal(Boolean(logItem.button.disabled), false);

  dispatchElementEvent(logItem.button, 'click');
  await harness.flush();

  const requests = showLogRequests(harness);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url: `${START_URL}file.txt` });
  assert.equal(harness.getElement('context-menu').classList.contains('hidden'), true);
});

test('TortoiseProc が利用できないときコンテキストメニューのログ表示は無効になる', async () => {
  const harness = await startWithTree({ tortoiseAvailable: false });

  for (const node of ROOT_NODES) {
    const items = openContextMenuFor(harness, node.url);
    const logItem = items.find((item) => item.label === 'ログを表示');
    assert.ok(logItem, `${node.name} にログ表示メニューがありません`);
    assert.equal(logItem.button.disabled, true);
    assert.equal(logItem.button.getAttribute('aria-disabled'), 'true');

    dispatchElementEvent(logItem.button, 'click');
    await harness.flush();
  }

  assert.equal(showLogRequests(harness).length, 0);
});

test('無効なコンテキストメニュー項目の CSS とヘルプの Ctrl-L 表記がある', () => {
  assert.match(STYLES_SOURCE, /\.menu-item:disabled\s*\{/);
  assert.match(STYLES_SOURCE, /\.menu-item:disabled:hover\s*\{/);
  assert.match(INDEX_SOURCE, /<kbd>Ctrl-L<\/kbd>/);
});
