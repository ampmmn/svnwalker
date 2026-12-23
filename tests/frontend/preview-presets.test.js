'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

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

function presetRows(harness) {
  return harness
    .getElement('preset-list')
    .children.filter((node) => node.classList && node.classList.contains('preset-row'));
}

function menuItems(harness) {
  return harness
    .getElement('preview-preset-menu')
    .children.filter((node) => node.classList && node.classList.contains('preset-menu-item'));
}

function previewLines(harness) {
  return harness
    .getElement('preview-content')
    .children.filter((node) => node.classList && node.classList.contains('preview-line'));
}

function presetSaveRequests(harness) {
  return harness.requests.filter(
    (request) => request.method === 'updateSetting' && request.params.key === 'previewFilterPresets'
  );
}

function lastPresetSave(harness) {
  const requests = presetSaveRequests(harness);
  return requests.length > 0 ? requests[requests.length - 1] : null;
}

async function openPreviewWithLines(harness, content) {
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: {
      content: content || 'alpha\nbanana\ngamma\n',
      encoding: 'utf-8',
      truncated: false,
      size: 20,
    },
  });
}

test('プリセット設定ボタンで設定モーダルを開き、×ボタンで元のフォーカスへ戻る', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  const treeViewport = harness.getElement('tree-viewport');
  assert.equal(harness.document.activeElement, treeViewport);

  dispatchElementEvent(harness.getElement('preview-preset-settings-btn'), 'click');
  assert.equal(harness.getElement('preset-modal').classList.contains('hidden'), false);
  assert.equal(harness.getElement('modal-overlay').classList.contains('hidden'), false);
  assert.equal(harness.getElement('preset-list').children[0].classList.contains('preset-empty'), true);
  assert.equal(harness.document.activeElement, harness.getElement('preset-add'));

  dispatchElementEvent(harness.getElement('preset-close'), 'click');
  assert.equal(harness.getElement('preset-modal').classList.contains('hidden'), true);
  assert.equal(harness.getElement('modal-overlay').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, treeViewport);
});

test('プリセット設定モーダルはEscキーでも閉じる', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchElementEvent(harness.getElement('preview-preset-settings-btn'), 'click');
  assert.equal(harness.document.activeElement, harness.getElement('preset-add'));

  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('preset-modal').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});

test('プリセットの追加と入力で名前・キーワードが保存される', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchElementEvent(harness.getElement('preview-preset-settings-btn'), 'click');

  dispatchElementEvent(harness.getElement('preset-add'), 'click');
  const rows = presetRows(harness);
  assert.equal(rows.length, 1);
  const nameInput = rows[0].children[0];
  const keywordInput = rows[0].children[1];
  assert.equal(harness.document.activeElement, nameInput);

  // 片方だけ入力された状態では保存対象にならない
  nameInput.value = 'Error';
  dispatchElementEvent(nameInput, 'input');
  await harness.flush();
  assert.deepEqual(lastPresetSave(harness).params.value, []);

  keywordInput.value = 'error';
  dispatchElementEvent(keywordInput, 'input');
  await harness.flush();
  assert.deepEqual(lastPresetSave(harness).params.value, [{ name: 'Error', keyword: 'error' }]);
});

test('プリセットの並び替え・削除・空行の破棄が反映される', async () => {
  const harness = createAppHarness({
    settings: {
      previewFilterPresets: [
        { name: 'Error', keyword: 'error' },
        { name: 'Failure', keyword: 'warn | error' },
      ],
    },
  });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchElementEvent(harness.getElement('preview-preset-settings-btn'), 'click');

  let rows = presetRows(harness);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].value, 'Error');
  assert.equal(rows[0].children[2].disabled, true);
  assert.equal(rows[0].children[3].disabled, false);
  assert.equal(rows[1].children[2].disabled, false);
  assert.equal(rows[1].children[3].disabled, true);
  assert.equal(harness.document.activeElement, rows[0].children[0]);

  // 2行目を上へ移動
  dispatchElementEvent(rows[1].children[2], 'click');
  await harness.flush();
  assert.deepEqual(lastPresetSave(harness).params.value, [
    { name: 'Failure', keyword: 'warn | error' },
    { name: 'Error', keyword: 'error' },
  ]);
  rows = presetRows(harness);
  assert.equal(rows[0].children[0].value, 'Failure');
  assert.equal(rows[1].children[0].value, 'Error');
  assert.equal(rows[0].children[2].disabled, true);
  assert.equal(rows[0].children[3].disabled, false);
  // 先頭へ移動した行の上下移動ボタンへフォーカスが移る
  assert.equal(harness.document.activeElement, rows[0].children[3]);

  // 空行の追加では保存リクエストを送らない
  const savesBeforeAdd = presetSaveRequests(harness).length;
  dispatchElementEvent(harness.getElement('preset-add'), 'click');
  await harness.flush();
  rows = presetRows(harness);
  assert.equal(rows.length, 3);
  assert.equal(harness.document.activeElement, rows[2].children[0]);
  assert.equal(presetSaveRequests(harness).length, savesBeforeAdd);

  // 2行目 (Error) を削除
  dispatchElementEvent(rows[1].children[4], 'click');
  await harness.flush();
  assert.deepEqual(lastPresetSave(harness).params.value, [{ name: 'Failure', keyword: 'warn | error' }]);
  rows = presetRows(harness);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].value, 'Failure');
  assert.equal(rows[1].children[0].value, '');
  assert.equal(harness.document.activeElement, rows[1].children[0]);

  // モーダルを閉じると未入力の空行は取り除かれる
  dispatchElementEvent(harness.getElement('preset-close'), 'click');
  dispatchElementEvent(harness.getElement('preview-preset-settings-btn'), 'click');
  rows = presetRows(harness);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].children[0].value, 'Failure');
});

test('プリセットのドロップダウンに有効な条件だけを表示し、選択でフィルターを適用する', async () => {
  const harness = createAppHarness({
    holdMethods: ['listDirectory', 'readFile'],
    settings: {
      previewFilterPresets: [
        { name: 'Banana', keyword: 'banana' },
        { name: '空キーワード', keyword: '   ' },
        { name: 'Alpha or gamma', keyword: 'alpha | gamma' },
      ],
    },
  });
  await harness.start();
  await openPreviewWithLines(harness);

  const filter = harness.getElement('preview-filter');
  const toggle = harness.getElement('preview-preset-toggle');
  const menu = harness.getElement('preview-preset-menu');

  dispatchElementEvent(toggle, 'click');
  assert.equal(menu.classList.contains('hidden'), false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(harness.document.activeElement, filter);

  const items = menuItems(harness);
  assert.equal(items.length, 2);
  assert.equal(items[0].children[0].textContent, 'Banana');
  assert.equal(items[0].children[1].textContent, 'banana');
  assert.equal(items[1].children[0].textContent, 'Alpha or gamma');
  assert.equal(items[0].classList.contains('active'), true);

  dispatchElementEvent(menu, 'click', { target: items[1] });
  assert.equal(menu.classList.contains('hidden'), true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(filter.value, 'alpha | gamma');
  assert.equal(harness.getElement('preview-filter-clear').classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, filter);
  assert.equal(harness.getElement('preview-viewport').scrollTop, 0);
  assert.equal(previewLines(harness).length, 2);
});

test('プリセットがない場合、ドロップダウンに案内を表示する', async () => {
  const harness = createAppHarness({
    settings: { previewFilterPresets: [{ name: '', keyword: 'x' }] },
  });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  dispatchKey(harness, 'p');
  dispatchElementEvent(harness.getElement('preview-preset-toggle'), 'click');

  const menu = harness.getElement('preview-preset-menu');
  assert.equal(menu.classList.contains('hidden'), false);
  assert.equal(menu.children.length, 1);
  assert.equal(menu.children[0].classList.contains('preset-menu-empty'), true);
  assert.equal(menu.children[0].textContent, 'プリセットがありません');
  assert.equal(menuItems(harness).length, 0);
});

test('プリセットのドロップダウンをキーボードで操作でき、外側の操作で閉じる', async () => {
  const harness = createAppHarness({
    holdMethods: ['listDirectory', 'readFile'],
    settings: {
      previewFilterPresets: [
        { name: 'Alpha', keyword: 'alpha' },
        { name: 'Banana', keyword: 'banana' },
      ],
    },
  });
  await harness.start();
  await openPreviewWithLines(harness);

  const filter = harness.getElement('preview-filter');
  const toggle = harness.getElement('preview-preset-toggle');
  const menu = harness.getElement('preview-preset-menu');

  dispatchElementEvent(toggle, 'click');
  assert.equal(menuItems(harness)[0].classList.contains('active'), true);

  const downEvent = dispatchKey(harness, 'ArrowDown');
  assert.equal(downEvent.defaultPrevented, true);
  assert.equal(menuItems(harness)[1].classList.contains('active'), true);
  assert.equal(harness.document.activeElement, filter);
  // ドロップダウン表示中の上下キーではプレビューの現在行は移動しない
  const current = harness
    .getElement('preview-content')
    .children.find((row) => row.classList && row.classList.contains('current'));
  assert.equal(Number(current.dataset.filteredIndex), 0);

  const enterEvent = dispatchKey(harness, 'Enter');
  assert.equal(enterEvent.defaultPrevented, true);
  assert.equal(menu.classList.contains('hidden'), true);
  assert.equal(filter.value, 'banana');
  assert.equal(harness.document.activeElement, filter);
  assert.equal(previewLines(harness).length, 1);

  // 再度開くと現在のフィルターに一致するプリセットが選択されている
  dispatchElementEvent(toggle, 'click');
  assert.equal(menuItems(harness)[1].classList.contains('active'), true);

  const escapeEvent = dispatchKey(harness, 'Escape');
  assert.equal(escapeEvent.defaultPrevented, true);
  assert.equal(menu.classList.contains('hidden'), true);
  assert.equal(filter.value, 'banana');

  // 入力するとドロップダウンは閉じる
  dispatchElementEvent(toggle, 'click');
  assert.equal(menu.classList.contains('hidden'), false);
  filter.value = 'alpha';
  dispatchElementEvent(filter, 'input');
  assert.equal(menu.classList.contains('hidden'), true);
  assert.equal(previewLines(harness).length, 1);

  // 一覧の外側をクリックすると閉じる
  dispatchElementEvent(toggle, 'click');
  assert.equal(menu.classList.contains('hidden'), false);
  harness.document.dispatchEvent({
    type: 'mousedown',
    target: harness.getElement('tree-viewport'),
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(menu.classList.contains('hidden'), true);

  // ウィンドウが非アクティブになると閉じる
  dispatchElementEvent(toggle, 'click');
  assert.equal(menu.classList.contains('hidden'), false);
  harness.dispatchWindowEvent('blur');
  assert.equal(menu.classList.contains('hidden'), true);

  // ウィンドウのリサイズでも閉じる
  dispatchElementEvent(toggle, 'click');
  assert.equal(menu.classList.contains('hidden'), false);
  harness.dispatchWindowEvent('resize');
  assert.equal(menu.classList.contains('hidden'), true);
});
