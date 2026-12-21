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

async function startPreview() {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: { content: 'line1\nneedle line\n', encoding: 'utf-8', truncated: false, size: 22 },
  });
  return harness;
}

function applyPreviewFilter(harness, value) {
  const previewFilter = harness.getElement('preview-filter');
  previewFilter.value = value;
  dispatchElementEvent(previewFilter, 'input');
}

function previewLines(harness) {
  return harness
    .getElement('preview-content')
    .children.filter((child) => child.classList && child.classList.contains('preview-line'));
}

test('プレビュー欄でフィルター設定中にEscキーを押下するとフィルターを解除する', async () => {
  const harness = await startPreview();
  const previewViewport = harness.getElement('preview-viewport');
  const previewFilter = harness.getElement('preview-filter');
  const previewPane = harness.getElement('preview-pane');

  applyPreviewFilter(harness, 'needle');
  assert.equal(previewLines(harness).length, 1);

  previewViewport.focus();
  dispatchKey(harness, 'Escape');

  assert.equal(previewFilter.value, '');
  assert.equal(harness.getElement('preview-filter-clear').classList.contains('hidden'), true);
  assert.equal(previewPane.classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, previewViewport);
  assert.equal(previewLines(harness).length, 2);
});

test('プレビュー欄でフィルター未設定時にEscキーを押下するとプレビューを閉じてツリーへフォーカスする', async () => {
  const harness = await startPreview();
  const previewViewport = harness.getElement('preview-viewport');

  previewViewport.focus();
  dispatchKey(harness, 'Escape');

  assert.equal(harness.getElement('preview-pane').classList.contains('hidden'), true);
  assert.equal(harness.getElement('splitter').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);
});

test('プレビューのフィルター欄でフィルター設定中にEscキーを押下するとフィルターを解除してプレビューへフォーカスする', async () => {
  const harness = await startPreview();
  const previewViewport = harness.getElement('preview-viewport');
  const previewFilter = harness.getElement('preview-filter');

  previewFilter.focus();
  applyPreviewFilter(harness, 'needle');
  assert.equal(previewLines(harness).length, 1);

  dispatchKey(harness, 'Escape');

  assert.equal(previewFilter.value, '');
  assert.equal(harness.getElement('preview-filter-clear').classList.contains('hidden'), true);
  assert.equal(harness.getElement('preview-pane').classList.contains('hidden'), false);
  assert.equal(harness.document.activeElement, previewViewport);
  assert.equal(previewLines(harness).length, 2);
});

test('プレビューのフィルター欄でフィルター未設定時にEscキーを押下するとプレビューを閉じてツリーへフォーカスする', async () => {
  const harness = await startPreview();
  const previewFilter = harness.getElement('preview-filter');

  previewFilter.focus();
  dispatchKey(harness, 'Escape');

  assert.equal(harness.getElement('preview-pane').classList.contains('hidden'), true);
  assert.equal(harness.getElement('splitter').classList.contains('hidden'), true);
  assert.equal(harness.document.activeElement, harness.getElement('tree-viewport'));
  assert.equal(harness.document.body.classList.contains('focus-tree'), true);
});
