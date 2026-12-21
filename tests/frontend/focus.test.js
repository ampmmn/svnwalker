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

  const filter = harness.getElement('tree-filter');
  filter.focus();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });
  assert.equal(harness.document.activeElement, filter);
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
