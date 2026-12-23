'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppHarness, dispatchElementEvent } = require('./app-harness.js');
const i18n = require('../../web/i18n.js');

const WEB_DIR = path.join(__dirname, '..', '..', 'web');
const INDEX_SOURCE = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
const APP_SOURCE = fs.readFileSync(path.join(WEB_DIR, 'app.js'), 'utf8');

const START_URL = 'https://example.com/repo/';
const FILE_BIN = {
  url: `${START_URL}file.bin`,
  name: 'file.bin',
  isDir: false,
  rev: '1',
  author: 'alice',
  date: '2026-12-20T10:00:00Z',
};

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

function collectIndexKeys() {
  const keys = [];
  const attrPattern = /data-i18n(?:-html|-placeholder|-title|-aria-label)?="([^"]+)"/g;
  let match = attrPattern.exec(INDEX_SOURCE);
  while (match !== null) {
    keys.push(match[1]);
    match = attrPattern.exec(INDEX_SOURCE);
  }
  return keys;
}

function collectAppKeys() {
  const keys = [];
  const callPattern = /\bt\('([^']+)'/g;
  let match = callPattern.exec(APP_SOURCE);
  while (match !== null) {
    keys.push(match[1]);
    match = callPattern.exec(APP_SOURCE);
  }
  return keys;
}

function updateSettingRequests(harness) {
  return harness.requests.filter((request) => request.method === 'updateSetting');
}

test('英語と日本語の文言辞書に同じキーが揃い、HTMLとアプリの参照キーをすべて含む', () => {
  const enKeys = Object.keys(i18n.MESSAGES.en).sort();
  const jaKeys = Object.keys(i18n.MESSAGES.ja).sort();
  assert.deepEqual(enKeys, jaKeys);

  const referenced = new Set(collectIndexKeys().concat(collectAppKeys()));
  assert.ok(referenced.size > 0);
  for (const key of referenced) {
    assert.ok(Object.prototype.hasOwnProperty.call(i18n.MESSAGES.en, key), `英語辞書にキーがありません: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(i18n.MESSAGES.ja, key), `日本語辞書にキーがありません: ${key}`);
  }
});

test('index.html はデフォルト英語で言語設定とヘルプ文言の翻訳キーを持つ', () => {
  assert.match(INDEX_SOURCE, /<html lang="en">/);
  assert.match(INDEX_SOURCE, /<select id="set-language">/);
  assert.match(INDEX_SOURCE, /<option value="en"[^>]*data-i18n="settings\.language\.en">English<\/option>/);
  assert.match(INDEX_SOURCE, /<option value="ja"[^>]*data-i18n="settings\.language\.ja">日本語<\/option>/);
  assert.match(INDEX_SOURCE, /<script src="i18n\.js"><\/script>\s*<script src="app\.js"><\/script>/);
  assert.equal(i18n.translate('en', 'settings.title'), 'App Settings');
  assert.equal(i18n.translate('ja', 'settings.title'), 'アプリ設定');
  assert.equal(i18n.translate('en', 'help.tree.search'), 'Show the tree search bar');
  assert.equal(i18n.translate('ja', 'help.tree.search'), 'ツリー検索欄を表示');
});

test('言語パラメータを置換し、未対応言語は英語として扱う', () => {
  assert.equal(i18n.translate('en', 'copy.failed', { message: 'denied' }), 'Failed to copy: denied');
  assert.equal(i18n.translate('ja', 'copy.failed', { message: 'denied' }), 'コピーに失敗しました: denied');
  assert.equal(i18n.normalizeLanguage('fr'), 'en');
  assert.equal(i18n.translate('fr', 'tree.loading'), 'Loading…');
});

test('言語設定が未指定の場合は英語UIで起動する', async () => {
  const harness = createAppHarness({ settings: { language: undefined } });
  await harness.start();
  await harness.waitForPending('listDirectory');

  assert.equal(harness.document.documentElement.lang, 'en');
  assert.equal(harness.getElement('set-language').value, 'en');
  assert.equal(harness.getElement('tree-empty-title').textContent, 'Loading…');

  await harness.respondTo('listDirectory', { result: [] });

  assert.equal(harness.getElement('tree-empty-title').textContent, 'This folder is empty');
});

test('設定画面で言語を変更すると即時保存され、動的UIとhtml langが切り替わる', async () => {
  const harness = createAppHarness({ settings: { language: 'en' } });
  await harness.start();
  await harness.respondTo('listDirectory', { result: [FILE_BIN] });

  assert.equal(harness.document.documentElement.lang, 'en');
  dispatchElementEvent(harness.getElement('settings-btn'), 'click');
  assert.equal(harness.getElement('set-language').value, 'en');
  assert.equal(
    harness.getElement('set-max-hint').textContent,
    'The default is 2048 KB (2 MiB). Only the beginning is shown when the size is exceeded.'
  );

  const languageSelect = harness.getElement('set-language');
  languageSelect.value = 'ja';
  dispatchElementEvent(languageSelect, 'change');
  await harness.flush();

  let languageRequests = updateSettingRequests(harness).filter((request) => request.params.key === 'language');
  assert.equal(languageRequests.length, 1);
  assert.equal(languageRequests[0].params.value, 'ja');
  assert.equal(harness.document.documentElement.lang, 'ja');
  assert.equal(harness.getElement('set-language').value, 'ja');
  assert.equal(
    harness.getElement('set-max-hint').textContent,
    '初期値は 2048 KB (2 MiB) です。超過分は先頭のみ表示します。'
  );

  dispatchElementEvent(harness.getElement('settings-close'), 'click');
  dispatchKey(harness, 'p');
  await harness.flush();
  assert.equal(harness.getElement('preview-empty-title').textContent, 'プレビュー対象外の拡張子です');
  assert.equal(
    harness.getElement('preview-empty-sub').textContent,
    '「file.bin」はプレビュー対象外です。\n設定（F10）の「プレビュー対象拡張子」に追加すると表示できます。'
  );

  dispatchElementEvent(harness.getElement('settings-btn'), 'click');
  languageSelect.value = 'en';
  dispatchElementEvent(languageSelect, 'change');
  await harness.flush();

  languageRequests = updateSettingRequests(harness).filter((request) => request.params.key === 'language');
  assert.equal(languageRequests.length, 2);
  assert.equal(languageRequests[1].params.value, 'en');
  assert.equal(harness.document.documentElement.lang, 'en');
  assert.equal(harness.getElement('preview-empty-title').textContent, 'This extension is not previewable');
  assert.equal(
    harness.getElement('preview-empty-sub').textContent,
    '"file.bin" is not a preview target.\nAdd it to "Preview extensions" in Settings (F10) to display it.'
  );
});
