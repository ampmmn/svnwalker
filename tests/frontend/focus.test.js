'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

const STYLES_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'styles.css'), 'utf8');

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

function currentPreviewIndex(harness) {
  const current = harness
    .getElement('preview-content')
    .children.find((row) => row.classList && row.classList.contains('current'));
  return current ? Number(current.dataset.filteredIndex) : -1;
}

async function openPreviewWithLines(harness) {
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: { content: 'line1\nline2\nline3\n', encoding: 'utf-8', truncated: false, size: 18 },
  });
}

test('起点URLがある場合、一覧取得完了前からツリーにフォーカスされる', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.waitForPending('listDirectory');
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});

test('ルート一覧取得成功時、先頭項目が選択されツリーにフォーカスが残る', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  const treeViewport = harness.getElement('tree-viewport');
  assert.equal(harness.document.activeElement, treeViewport);

  const rows = harness.getElement('tree-content').children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].dataset.url, ROOT_NODES[0].url);
  assert.equal(rows[0].classList.contains('selected'), true);
});

test('ルート一覧取得失敗時、フォーカスが外れていればツリーへ戻す', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.waitForPending('listDirectory');

  const treeViewport = harness.getElement('tree-viewport');
  treeViewport.blur();
  assert.equal(harness.document.activeElement, harness.document.body);

  await harness.respondTo('listDirectory', { error: { message: '取得に失敗しました', code: 'network' } });
  assert.equal(harness.document.activeElement, treeViewport);
  assert.equal(harness.getElement('tree-empty').classList.contains('hidden'), false);
});

test('一覧取得完了時に別要素へフォーカスしている場合はフォーカスを奪わない', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.waitForPending('listDirectory');

  const input = harness.getElement('tree-search-input');
  input.focus();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  assert.equal(harness.document.activeElement, input);
});

test('起点URL未設定時は設定モーダルを開き起点URL欄へフォーカスする', async () => {
  const harness = createAppHarness({ settings: { startUrl: '' } });
  await harness.start();
  await harness.flush();

  assert.equal(harness.pending.length, 0);
  assert.equal(harness.getElement('settings-modal').classList.contains('hidden'), false);
  assert.equal(harness.getElement('modal-overlay').classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, harness.getElement('set-start-url'));
});

test('起動時に開いた設定モーダルを閉じるとツリーへフォーカスする', async () => {
  const harness = createAppHarness({ settings: { startUrl: '' } });
  await harness.start();
  await harness.flush();

  dispatchElementEvent(harness.getElement('settings-close'), 'click');
  assert.equal(harness.getElement('settings-modal').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});

test('ツリーにフォーカスがある間は body に focus-tree が付く', async () => {
  const harness = createAppHarness();
  await harness.start();
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);
  assert.equal(harness.document.body.classList.contains('focus-preview'), false);

  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);
  assert.equal(harness.document.body.classList.contains('focus-preview'), false);
});

test('プレビューへフォーカス移動するとフォーカス側のクラスが切り替わる', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  // 先頭のフォルダからファイルへ移動してプレビューを開く
  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: { content: 'line1\nline2\n', encoding: 'utf-8', truncated: false, size: 12 },
  });

  const body = harness.document.body;
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);

  dispatchKey(harness, 'w', { ctrlKey: true });
  dispatchKey(harness, 'l');
  assert.equal(harness.document.activeElement, harness.getElement('preview-viewport'));
  assert.equal(body.classList.contains('focus-preview'), true);
  assert.equal(body.classList.contains('focus-tree'), false);

  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('preview-pane').classList.contains('hidden'), true);
  assert.equal(harness.getElement('splitter').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);
});

test('フィルター欄のフォーカスは所属ペインのフォーカスとして扱う', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchKey(harness, 'p');

  const body = harness.document.body;
  const treeSearchInput = harness.getElement('tree-search-input');
  const previewFilter = harness.getElement('preview-filter');

  treeSearchInput.focus();
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);

  previewFilter.focus();
  assert.equal(body.classList.contains('focus-tree'), false);
  assert.equal(body.classList.contains('focus-preview'), true);

  treeSearchInput.focus();
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);
});

test('プレビューフィルターで上下キーを押すとフォーカスを維持したまま現在行が移動する', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await openPreviewWithLines(harness);

  const filter = harness.getElement('preview-filter');
  filter.focus();
  assert.equal(currentPreviewIndex(harness), 0);

  const downEvent = dispatchKey(harness, 'ArrowDown');
  assert.equal(downEvent.defaultPrevented, true);
  assert.equal(harness.document.activeElement, filter);
  assert.equal(currentPreviewIndex(harness), 1);
  assert.equal(harness.document.body.classList.contains('focus-preview'), true);

  const upEvent = dispatchKey(harness, 'ArrowUp');
  assert.equal(upEvent.defaultPrevented, true);
  assert.equal(harness.document.activeElement, filter);
  assert.equal(currentPreviewIndex(harness), 0);
});

test('プレビューフィルターでEnterを押すとプレビュー欄へフォーカスを戻し、Escでフィルター未設定時はプレビューを閉じる', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await openPreviewWithLines(harness);

  const filter = harness.getElement('preview-filter');
  filter.focus();
  dispatchKey(harness, 'Enter');
  assert.equal(harness.document.activeElement, harness.getElement('preview-viewport'));

  filter.focus();
  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('preview-pane').classList.contains('hidden'), true);
  assert.equal(harness.getElement('splitter').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});

test('モーダル表示中は両ペインとも非フォーカス表示になる', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  const body = harness.document.body;
  dispatchElementEvent(harness.getElement('settings-btn'), 'click');
  assert.equal(harness.document.activeElement, harness.getElement('set-start-url'));
  assert.equal(body.classList.contains('focus-tree'), false);
  assert.equal(body.classList.contains('focus-preview'), false);

  dispatchElementEvent(harness.getElement('settings-close'), 'click');
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);
});

test('フォーカス状態に応じたキャレットのCSS規則がある', () => {
  assert.match(STYLES_SOURCE, /body\.focus-tree\s+\.tree-row\.selected/);
  assert.match(STYLES_SOURCE, /body\.focus-preview\s+\.preview-line\.current/);
});

test('ウィンドウ非アクティブ化でツリーのフォーカスが外れても、復帰時にフォーカスと選択行を維持する', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  const treeViewport = harness.getElement('tree-viewport');
  const body = harness.document.body;
  dispatchKey(harness, 'ArrowDown');
  const selectedBefore = selectedTreeUrl(harness);
  assert.equal(selectedBefore, ROOT_NODES[1].url);
  assert.equal(harness.document.activeElement, treeViewport);
  assert.equal(body.classList.contains('focus-tree'), true);

  treeViewport.blur();
  harness.dispatchWindowEvent('blur');
  assert.equal(harness.document.activeElement, body);
  assert.equal(body.classList.contains('focus-tree'), false);

  harness.dispatchWindowEvent('focus');
  assert.equal(harness.document.activeElement, treeViewport);
  assert.equal(body.classList.contains('focus-tree'), true);
  assert.equal(body.classList.contains('focus-preview'), false);
  assert.equal(selectedTreeUrl(harness), selectedBefore);
});

test('プレビュー表示中にウィンドウ非アクティブ化でフォーカスが外れても、復帰時に元の要素へ戻す', async () => {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await openPreviewWithLines(harness);

  const filter = harness.getElement('preview-filter');
  filter.focus();
  assert.equal(harness.document.body.classList.contains('focus-preview'), true);

  filter.blur();
  harness.dispatchWindowEvent('blur');
  assert.equal(harness.document.activeElement, harness.document.body);

  harness.dispatchWindowEvent('focus');
  assert.equal(harness.document.activeElement, filter);
  assert.equal(harness.document.body.classList.contains('focus-preview'), true);
  assert.equal(harness.document.body.classList.contains('focus-tree'), false);
});

test('ツリー検索欄のフォーカスもウィンドウ復帰時に復元する', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  dispatchKey(harness, '/');
  const input = harness.getElement('tree-search-input');
  assert.equal(harness.document.activeElement, input);

  input.blur();
  harness.dispatchWindowEvent('blur');
  harness.dispatchWindowEvent('focus');
  assert.equal(harness.document.activeElement, input);
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);
});

test('モーダル表示中はウィンドウ復帰時にツリーへフォーカスを移さない', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  dispatchElementEvent(harness.getElement('settings-btn'), 'click');
  const startUrl = harness.getElement('set-start-url');
  assert.equal(harness.document.activeElement, startUrl);

  startUrl.blur();
  harness.dispatchWindowEvent('blur');
  harness.dispatchWindowEvent('focus');
  assert.equal(harness.document.activeElement, harness.document.body);
  assert.equal(harness.document.body.classList.contains('focus-tree'), false);
});
