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

const ROOT_NODES = [
  makeNode(`${START_URL}folder/`, 'folder', true),
  makeNode(`${START_URL}file.txt`, 'file.txt', false),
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

function nodeText(node) {
  if (!node.children || node.children.length === 0) {
    return node.textContent;
  }
  return node.children.map(nodeText).join('');
}

function collectMarks(node) {
  const marks = [];
  if (node.tagName === 'MARK') {
    marks.push(node.textContent);
  }
  for (const child of node.children || []) {
    marks.push(...collectMarks(child));
  }
  return marks;
}

function resultRows(harness) {
  return harness
    .getElement('tree-search-results')
    .children.filter((row) => row.classList && row.classList.contains('tree-search-row'));
}

function resultUrls(harness) {
  return resultRows(harness).map((row) => row.dataset.url || '..');
}

function findResultRow(harness, url) {
  return resultRows(harness).find((row) => row.dataset.url === url);
}

async function loadTree() {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: [
      makeNode(`${START_URL}alpha-beta.txt`, 'alpha-beta.txt', false),
      makeNode(`${START_URL}alpha-only.txt`, 'alpha-only.txt', false),
      makeNode(`${START_URL}beta-only.txt`, 'beta-only.txt', false),
      makeNode(`${START_URL}gamma.txt`, 'gamma.txt', false),
    ],
  });
  return harness;
}

function typeTreeQuery(harness, value) {
  const input = harness.getElement('tree-search-input');
  input.value = value;
  dispatchElementEvent(input, 'input');
}

const PREVIEW_CONTENT = [
  'alpha only line',
  'beta only line',
  'alpha beta together',
  'gamma line',
  'ALPHA BETA UPPER',
  'alpha-beta-gamma',
].join('\n');

async function startPreview() {
  const harness = createAppHarness({ holdMethods: ['listDirectory', 'readFile'] });
  await harness.start();
  await harness.respondTo('listDirectory', { result: ROOT_NODES });

  dispatchKey(harness, 'ArrowDown');
  dispatchKey(harness, 'p');
  await harness.waitForPending('readFile');
  await harness.respondTo('readFile', {
    result: {
      content: PREVIEW_CONTENT,
      encoding: 'utf-8',
      truncated: false,
      size: PREVIEW_CONTENT.length,
    },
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

function previewLineNumbers(harness) {
  return previewLines(harness).map((row) => Number(row.children[0].textContent));
}

function previewLineText(harness, originalLineNumber) {
  const row = previewLines(harness).find((line) => Number(line.children[0].textContent) === originalLineNumber);
  return row ? nodeText(row.children[1]) : null;
}

function previewLineMarks(harness, originalLineNumber) {
  const row = previewLines(harness).find((line) => Number(line.children[0].textContent) === originalLineNumber);
  return row ? collectMarks(row.children[1]) : [];
}

test('ツリー検索でスペース区切りをANDとして絞り込む', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeTreeQuery(harness, 'ALPHA beta');
  assert.deepEqual(resultUrls(harness), [`${START_URL}alpha-beta.txt`]);
  const row = findResultRow(harness, `${START_URL}alpha-beta.txt`);
  const marks = collectMarks(row.children[1]);
  assert.deepEqual(marks.map((mark) => mark.toLowerCase()), ['alpha', 'beta']);
});

test('ツリー検索でバー区切りをORとして絞り込む', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeTreeQuery(harness, 'gamma | beta-only');
  assert.deepEqual(resultUrls(harness), [
    `${START_URL}beta-only.txt`,
    `${START_URL}gamma.txt`,
  ]);
});

test('ツリー検索でANDをORより優先する', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeTreeQuery(harness, 'alpha beta | gamma');
  assert.deepEqual(resultUrls(harness), [
    `${START_URL}alpha-beta.txt`,
    `${START_URL}gamma.txt`,
  ]);
});

test('ツリー検索で区切り文字だけの入力は全件表示し、全角の区切り文字は演算子として扱わない', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeTreeQuery(harness, ' |  | ');
  assert.deepEqual(resultUrls(harness), [
    '..',
    `${START_URL}alpha-beta.txt`,
    `${START_URL}alpha-only.txt`,
    `${START_URL}beta-only.txt`,
    `${START_URL}gamma.txt`,
  ]);

  typeTreeQuery(harness, 'alpha｜beta');
  assert.deepEqual(resultUrls(harness), []);
});

test('ツリー検索でOR条件に一致する「..」を表示する', async () => {
  const harness = await loadTree();
  dispatchKey(harness, '/');

  typeTreeQuery(harness, 'gamma | ..');
  assert.deepEqual(resultUrls(harness), ['..', `${START_URL}gamma.txt`]);
});

test('プレビューフィルターでスペース区切りをAND、バー区切りをORとして行を絞り込む', async () => {
  const harness = await startPreview();

  applyPreviewFilter(harness, 'ALPHA beta');
  assert.deepEqual(previewLineNumbers(harness), [3, 5, 6]);
  assert.equal(previewLineText(harness, 3), 'alpha beta together');
  assert.deepEqual(previewLineMarks(harness, 3), ['alpha', 'beta']);
  assert.deepEqual(previewLineMarks(harness, 5), ['ALPHA', 'BETA']);
  assert.deepEqual(previewLineMarks(harness, 6), ['alpha', 'beta']);

  applyPreviewFilter(harness, 'alpha | gamma');
  assert.deepEqual(previewLineNumbers(harness), [1, 3, 4, 5, 6]);
});

test('プレビューフィルターでANDをORより優先する', async () => {
  const harness = await startPreview();

  applyPreviewFilter(harness, 'alpha beta | gamma');
  assert.deepEqual(previewLineNumbers(harness), [3, 4, 5, 6]);
});

test('プレビューフィルターで重なり合うハイライト範囲を結合する', async () => {
  const harness = await startPreview();

  applyPreviewFilter(harness, 'alpha-beta | beta-gamma');
  assert.deepEqual(previewLineNumbers(harness), [6]);
  assert.deepEqual(previewLineMarks(harness, 6), ['alpha-beta-gamma']);
});

test('プレビューフィルターで区切り文字だけの入力は全件表示し、全角の区切り文字は演算子として扱わない', async () => {
  const harness = await startPreview();

  applyPreviewFilter(harness, ' |  | ');
  assert.deepEqual(previewLineNumbers(harness), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(previewLineMarks(harness, 3), []);

  applyPreviewFilter(harness, 'alpha｜beta');
  assert.deepEqual(previewLineNumbers(harness), []);
  assert.equal(harness.getElement('preview-empty-title').textContent, '一致する行がありません');
});
