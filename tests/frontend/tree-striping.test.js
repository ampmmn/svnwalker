'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');

const STYLES_SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'styles.css'), 'utf8');
const START_URL = 'https://example.com/repo/';
const ROW_H = 26;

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

function dispatchKey(harness, key) {
  const event = {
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
  };
  harness.document.dispatchEvent(event);
}

test('ツリービューの偶数行目に even クラスが付与される', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: ['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((name) => makeNode(name, false)),
  });

  const rows = harness.getElement('tree-content').children;
  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map((row) => row.classList.contains('even')),
    [false, true, false, true]
  );
});

test('フォルダ展開後の表示順で偶数行目が決まる', async () => {
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: [makeNode('folder/', true), makeNode('after.txt', false)],
  });

  dispatchKey(harness, 'ArrowRight');
  await harness.respondTo('listDirectory', {
    result: [makeNode('inside.txt', false, `${START_URL}folder/`)],
  });

  const rows = harness.getElement('tree-content').children;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].dataset.url, `${START_URL}folder/`);
  assert.equal(rows[1].dataset.url, `${START_URL}folder/inside.txt`);
  assert.equal(rows[2].dataset.url, `${START_URL}after.txt`);
  assert.deepEqual(
    rows.map((row) => row.classList.contains('even')),
    [false, true, false]
  );
});

test('スクロールして途中から描画されても絶対インデックスで偶数行目が決まる', async () => {
  const names = Array.from({ length: 40 }, (_, i) => `file-${String(i).padStart(2, '0')}.txt`);
  const harness = createAppHarness();
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: names.map((name) => makeNode(name, false)),
  });

  const viewport = harness.getElement('tree-viewport');
  viewport.clientHeight = ROW_H * 2;
  viewport.scrollTop = ROW_H * 7;
  dispatchElementEvent(viewport, 'scroll');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await harness.flush();

  const rows = harness.getElement('tree-content').children;
  assert.ok(rows.length > 0);
  assert.equal(rows[0].style.top, `${ROW_H}px`);
  for (const row of rows) {
    const index = parseInt(row.style.top, 10) / ROW_H;
    assert.equal(row.classList.contains('even'), (index + 1) % 2 === 0);
  }
});

test('読み込み中のステータス行も含めて偶数行目が決まる', async () => {
  const folder = makeNode('folder/', true);
  const harness = createAppHarness({ holdMethods: ['listDirectory'] });
  await harness.start();
  await harness.respondTo('listDirectory', {
    result: [folder, makeNode('a.txt', false)],
  });

  dispatchKey(harness, 'ArrowRight');

  let rows = harness.getElement('tree-content').children;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].classList.contains('even'), false);
  assert.equal(rows[1].classList.contains('status-row'), true);
  assert.equal(rows[1].classList.contains('even'), true);
  assert.equal(rows[2].classList.contains('even'), false);

  await harness.respondTo('listDirectory', {
    result: [makeNode('inside.txt', false, `${START_URL}folder/`)],
  });
  rows = harness.getElement('tree-content').children;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].classList.contains('even'), false);
  assert.equal(rows[1].dataset.url, `${START_URL}folder/inside.txt`);
  assert.equal(rows[1].classList.contains('even'), true);
  assert.equal(rows[2].classList.contains('even'), false);
});

test('偶数行の背景色はホバー・選択より優先されない順序で定義される', () => {
  const evenIndex = STYLES_SOURCE.indexOf('.tree-row.even');
  const hoverIndex = STYLES_SOURCE.indexOf('.tree-row:hover');
  const selectedIndex = STYLES_SOURCE.indexOf('.tree-row.selected,');
  assert.ok(evenIndex >= 0);
  assert.ok(evenIndex < hoverIndex);
  assert.ok(hoverIndex < selectedIndex);
  assert.match(STYLES_SOURCE, /--tree-row-even-bg:\s*#f6f8fa;/);
  assert.match(STYLES_SOURCE, /\.tree-row\.even\s*\{\s*background:\s*var\(--tree-row-even-bg\);\s*\}/);
});
