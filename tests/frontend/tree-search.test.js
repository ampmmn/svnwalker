'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

const START_URL = 'https://example.com/repo/';

function makeNode(url, name, isDir) {
  return {
    url,
    name,
    isDir: Boolean(isDir),
    rev: '10',
    author: 'alice',
    date: '2026-12-20T10:00:00Z',
  };
}

const FOLDER_URL = `${START_URL}folder/`;
const SUB_URL = `${FOLDER_URL}sub/`;

const ROOT_NODES = [
  makeNode(FOLDER_URL, 'folder', true),
  makeNode(`${START_URL}root.txt`, 'root.txt', false),
];

const FOLDER_NODES = [
  makeNode(SUB_URL, 'sub', true),
  makeNode(`${FOLDER_URL}inner.txt`, 'inner.txt', false),
  makeNode(`${FOLDER_URL}other.txt`, 'other.txt', false),
];

const SUB_NODES = [makeNode(`${SUB_URL}deep.txt`, 'deep.txt', false)];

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

function resultRows(harness) {
  return harness
    .getElement('tree-search-results')
    .children.filter((row) => row.classList && row.classList.contains('tree-search-row'));
}

function resultUrls(harness) {
  return resultRows(harness).map((row) => row.dataset.url || '..');
}

function selectedResultIndex(harness) {
  const row = resultRows(harness).find((item) => item.classList.contains('selected'));
  return row ? Number(row.dataset.index) : -1;
}

function selectedTreeUrl(harness) {
  const selected = harness
    .getElement('tree-content')
    .children.find((row) => row.classList && row.classList.contains('selected'));
  return selected ? selected.dataset.url : null;
}

function typeQuery(harness, value) {
  const input = harness.getElement('tree-search-input');
  input.value = value;
  dispatchElementEvent(input, 'input');
}

async function loadTree() {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  return harness;
}

test('「/」と Ctrl-F でツリー検索欄を開き、入力欄へフォーカスして現在の階層と「..」を表示する', async () => {
  const harness = await loadTree();

  dispatchKey(harness, '/');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), false);
  const input = harness.getElement('tree-search-input');
  assert.equal(harness.document.activeElement, input);
  assert.equal(input.value, '');
  assert.equal(harness.getElement('tree-search-all').checked, false);
  assert.deepEqual(resultUrls(harness), ['..', FOLDER_URL, `${START_URL}root.txt`]);
  assert.equal(resultRows(harness)[0].children[0].textContent, '..');

  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));

  dispatchKey(harness, 'f', { ctrlKey: true });
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, input);
});

test('キーワード入力で現在の階層をインクリメンタルに絞り込み、一致しない「..」は表示しない', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: [
      makeNode(`${START_URL}alpha.txt`, 'Alpha.txt', false),
      makeNode(`${START_URL}beta.txt`, 'beta.txt', false),
    ],
  });

  dispatchKey(harness, '/');
  typeQuery(harness, 'AL');
  assert.deepEqual(resultUrls(harness), [`${START_URL}alpha.txt`]);
  const marks = resultRows(harness)[0].children[1].children.filter((node) => node.tagName === 'MARK');
  assert.equal(marks.length, 1);
  assert.equal(marks[0].textContent.toLowerCase(), 'al');

  typeQuery(harness, 'zzz');
  assert.deepEqual(resultUrls(harness), []);
  assert.ok(
    harness
      .getElement('tree-search-results')
      .children.some((node) => node.classList && node.classList.contains('tree-search-empty'))
  );

  // ツリー表示自体はフィルターされない
  assert.equal(harness.getElement('tree-content').children.length, 2);
});

test('キーワードが「..」に一致する場合は「..」を表示してハイライトする', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeQuery(harness, '.');
  assert.deepEqual(resultUrls(harness), ['..', `${START_URL}root.txt`]);
  const dotMarks = resultRows(harness)[0].children[0].children.filter((node) => node.tagName === 'MARK');
  assert.equal(dotMarks.length, 2);
  assert.equal(dotMarks[0].textContent, '.');

  typeQuery(harness, '..');
  assert.deepEqual(resultUrls(harness), ['..']);
  const dotDotMarks = resultRows(harness)[0].children[0].children.filter((node) => node.tagName === 'MARK');
  assert.equal(dotDotMarks.length, 1);
  assert.equal(dotDotMarks[0].textContent, '..');
  assert.equal(
    harness
      .getElement('tree-search-results')
      .children.some((node) => node.classList && node.classList.contains('tree-search-empty')),
    false
  );

  typeQuery(harness, '...');
  assert.deepEqual(resultUrls(harness), []);
  assert.equal(
    harness
      .getElement('tree-search-results')
      .children.some((node) => node.classList && node.classList.contains('tree-search-empty')),
    true
  );
});

test('上下キーで結果欄にフォーカスが移り選択項目が移動し、結果欄の文字入力で入力欄へ戻る', async () => {
  const harness = await loadTree();

  dispatchKey(harness, '/');
  const input = harness.getElement('tree-search-input');
  const results = harness.getElement('tree-search-results');
  assert.equal(selectedResultIndex(harness), 0);

  const downEvent = dispatchKey(harness, 'ArrowDown');
  assert.equal(downEvent.defaultPrevented, true);
  assert.equal(harness.document.activeElement, results);
  assert.equal(selectedResultIndex(harness), 1);
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedResultIndex(harness), 2);
  dispatchKey(harness, 'ArrowUp');
  assert.equal(selectedResultIndex(harness), 1);

  const typedEvent = dispatchKey(harness, 'f');
  assert.equal(typedEvent.defaultPrevented, true);
  assert.equal(harness.document.activeElement, input);
  assert.equal(input.value, 'f');
  assert.deepEqual(resultUrls(harness), [FOLDER_URL]);
});

test('Ctrl-A で全階層表示を切り替え、取得済みの折りたたまれた項目も検索・選択できる', async () => {
  const harness = await loadTree();

  // folder と sub の子要素を取得してから両方折りたたむ
  dispatchKey(harness, 'ArrowRight');
  await harness.respondTo('listDirectory', { result: FOLDER_NODES });
  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'ArrowRight');
  await harness.respondTo('listDirectory', { result: SUB_NODES });
  dispatchKey(harness, 'ArrowLeft');
  dispatchKey(harness, 'ArrowLeft');
  dispatchKey(harness, 'ArrowLeft');

  // 折りたたみ状態では folder と root.txt のみ表示
  assert.deepEqual(
    harness.getElement('tree-content').children.map((row) => row.dataset.url),
    [FOLDER_URL, `${START_URL}root.txt`]
  );

  dispatchKey(harness, '/');
  typeQuery(harness, 'deep');
  assert.deepEqual(resultUrls(harness), []);

  const ctrlA = dispatchKey(harness, 'a', { ctrlKey: true });
  assert.equal(ctrlA.defaultPrevented, true);
  assert.equal(harness.getElement('tree-search-all').checked, true);
  assert.deepEqual(resultUrls(harness), [`${SUB_URL}deep.txt`]);

  const deepRow = resultRows(harness)[0];
  assert.equal(deepRow.dataset.url, `${SUB_URL}deep.txt`);
  dispatchElementEvent(deepRow, 'click');
  assert.equal(selectedResultIndex(harness), 0);
  dispatchKey(harness, 'Enter');

  // ファイル選択で検索欄を閉じ、祖先を展開してツリー上で選択する
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(selectedTreeUrl(harness), `${SUB_URL}deep.txt`);
  assert.ok(
    harness.getElement('tree-content').children.some((row) => row.dataset.url === `${SUB_URL}deep.txt`)
  );
});

test('チェックボックスの変更で全階層表示を切り替え、キーワードをクリアする', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');
  const checkbox = harness.getElement('tree-search-all');

  checkbox.checked = true;
  dispatchElementEvent(checkbox, 'change');
  assert.deepEqual(resultUrls(harness), [FOLDER_URL, `${START_URL}root.txt`]);

  checkbox.checked = false;
  dispatchElementEvent(checkbox, 'change');
  assert.deepEqual(resultUrls(harness), ['..', FOLDER_URL, `${START_URL}root.txt`]);
});

test('フォルダでEnterを押すとそのフォルダに入って一覧を再生成し、「..」で親階層へ戻る', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  // 初期選択は「..」なので folder まで移動して Enter
  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedResultIndex(harness), 1);
  dispatchKey(harness, 'Enter');
  await harness.respondTo('listDirectory', { result: FOLDER_NODES });

  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, harness.getElement('tree-search-input'));
  assert.equal(selectedTreeUrl(harness), FOLDER_URL);
  assert.deepEqual(resultUrls(harness), [
    '..',
    SUB_URL,
    `${FOLDER_URL}inner.txt`,
    `${FOLDER_URL}other.txt`,
  ]);

  // 先頭の「..」を選択して親階層へ戻る
  dispatchKey(harness, 'Enter');
  assert.deepEqual(resultUrls(harness), ['..', FOLDER_URL, `${START_URL}root.txt`]);

  // ファイルで Enter すると検索欄を閉じてツリーへフォーカス
  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedResultIndex(harness), 2);
  dispatchKey(harness, 'Enter');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(selectedTreeUrl(harness), `${START_URL}root.txt`);
});

test('Alt-A で全階層表示を切り替え、フォーカスを維持する', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  const input = harness.getElement('tree-search-input');
  assert.equal(harness.getElement('tree-search-all').checked, false);

  const altA = dispatchKey(harness, 'a', { altKey: true });
  assert.equal(altA.defaultPrevented, true);
  assert.equal(harness.document.activeElement, input);
  assert.equal(harness.getElement('tree-search-all').checked, true);
  assert.deepEqual(resultUrls(harness), [FOLDER_URL, `${START_URL}root.txt`]);

  dispatchKey(harness, 'A', { altKey: true });
  assert.equal(harness.getElement('tree-search-all').checked, false);
  assert.equal(harness.document.activeElement, input);
  assert.deepEqual(resultUrls(harness), ['..', FOLDER_URL, `${START_URL}root.txt`]);

  dispatchKey(harness, 'ArrowDown');
  const results = harness.getElement('tree-search-results');
  assert.equal(harness.document.activeElement, results);
  dispatchKey(harness, 'a', { altKey: true });
  assert.equal(harness.document.activeElement, results);
  assert.equal(harness.getElement('tree-search-all').checked, true);
  assert.deepEqual(resultUrls(harness), [FOLDER_URL, `${START_URL}root.txt`]);
});

test('検索欄を閉じて再度開いても全階層表示の状態を保持する', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');
  dispatchKey(harness, 'a', { altKey: true });
  assert.equal(harness.getElement('tree-search-all').checked, true);

  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);

  dispatchKey(harness, '/');
  assert.equal(harness.getElement('tree-search-all').checked, true);
  assert.deepEqual(resultUrls(harness), [FOLDER_URL, `${START_URL}root.txt`]);

  // ファイル選択の Enter で閉じた場合も状態を保持する
  dispatchKey(harness, 'ArrowDown');
  assert.equal(selectedResultIndex(harness), 1);
  dispatchKey(harness, 'Enter');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);

  dispatchKey(harness, '/');
  assert.equal(harness.getElement('tree-search-all').checked, true);
  assert.deepEqual(resultUrls(harness), [FOLDER_URL, `${START_URL}root.txt`]);
});

test('Escでキーワードをクリアし、キーワードが空のときは検索欄を閉じてツリーへフォーカスする', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');
  typeQuery(harness, 'root');
  assert.deepEqual(resultUrls(harness), [`${START_URL}root.txt`]);

  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), false);
  assert.equal(harness.getElement('tree-search-input').value, '');
  assert.equal(harness.document.activeElement, harness.getElement('tree-search-input'));
  assert.deepEqual(resultUrls(harness), ['..', FOLDER_URL, `${START_URL}root.txt`]);

  dispatchKey(harness, 'ArrowDown');
  assert.equal(harness.document.activeElement, harness.getElement('tree-search-results'));
  dispatchKey(harness, 'Escape');
  assert.equal(harness.getElement('tree-search-pane').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
});
