'use strict';

(() => {
  // ---------- 定数 ----------
  const ROW_H = 26;
  const LINE_H = 20;
  const OVERSCAN = 6;
  const SCROLL_OFFSET_ROWS = 5;
  const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
  const G_TIMEOUT_MS = 700;

  const FOLDER_ICON =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' +
    '<path fill="#eba400" d="M1 3.4C1 2.6 1.6 2 2.4 2h3.3l1.5 1.6h6.4c.8 0 1.4.6 1.4 1.4v7.6c0 .8-.6 1.4-1.4 1.4H2.4C1.6 14 1 13.4 1 12.6V3.4z"/>' +
    '</svg>';
  const FILE_ICON =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' +
    '<path fill="#9aa4ae" d="M3.5 1.5h5.4L13 5.6V14a.5.5 0 0 1-.5.5h-9A.5.5 0 0 1 3 14V2a.5.5 0 0 1 .5-.5z"/>' +
    '<path fill="#eef2f6" d="M9 1.8V5.5h3.6L9 1.8z"/>' +
    '</svg>';

  // ---------- DOM ----------
  const el = {
    layout: document.getElementById('layout'),
    treePane: document.getElementById('tree-pane'),
    treeSearchPane: document.getElementById('tree-search-pane'),
    treeSearchInput: document.getElementById('tree-search-input'),
    treeSearchAll: document.getElementById('tree-search-all'),
    treeSearchResults: document.getElementById('tree-search-results'),
    settingsBtn: document.getElementById('settings-btn'),
    treeViewport: document.getElementById('tree-viewport'),
    treeContent: document.getElementById('tree-content'),
    treeEmpty: document.getElementById('tree-empty'),
    treeEmptyTitle: document.getElementById('tree-empty-title'),
    treeEmptySub: document.getElementById('tree-empty-sub'),
    splitter: document.getElementById('splitter'),
    previewPane: document.getElementById('preview-pane'),
    previewFilter: document.getElementById('preview-filter'),
    previewFilterClear: document.getElementById('preview-filter-clear'),
    previewPresetToggle: document.getElementById('preview-preset-toggle'),
    previewPresetSettingsBtn: document.getElementById('preview-preset-settings-btn'),
    previewPresetMenu: document.getElementById('preview-preset-menu'),
    previewTitle: document.getElementById('preview-title'),
    previewNotice: document.getElementById('preview-notice'),
    previewViewport: document.getElementById('preview-viewport'),
    previewContent: document.getElementById('preview-content'),
    previewEmpty: document.getElementById('preview-empty'),
    previewEmptyTitle: document.getElementById('preview-empty-title'),
    previewEmptySub: document.getElementById('preview-empty-sub'),
    toastContainer: document.getElementById('toast-container'),
    contextMenu: document.getElementById('context-menu'),
    modalOverlay: document.getElementById('modal-overlay'),
    settingsModal: document.getElementById('settings-modal'),
    settingsClose: document.getElementById('settings-close'),
    helpModal: document.getElementById('help-modal'),
    helpClose: document.getElementById('help-close'),
    presetModal: document.getElementById('preset-modal'),
    presetClose: document.getElementById('preset-close'),
    presetList: document.getElementById('preset-list'),
    presetAdd: document.getElementById('preset-add'),
    setStartUrl: document.getElementById('set-start-url'),
    setUsername: document.getElementById('set-username'),
    setPassword: document.getElementById('set-password'),
    setExtensions: document.getElementById('set-extensions'),
    setMaxKb: document.getElementById('set-max-kb'),
    setMaxHint: document.getElementById('set-max-hint'),
    setLanguage: document.getElementById('set-language'),
  };

  const i18n = window.SvnwalkerI18n || null;

  // ---------- 状態 ----------
  const state = {
    settings: {
      startUrl: '',
      username: '',
      password: '',
      language: 'en',
      previewExtensions: ['.txt'],
      previewMaxBytes: DEFAULT_MAX_BYTES,
      previewFilterPresets: [],
    },
    treeGeneration: 0,
    rootUrl: '',
    root: { url: '', children: null, loaded: false, loading: false, error: null },
    nodes: new Map(),
    expanded: new Set(),
    selectedUrl: null,
    rows: [],
    treeSearch: {
      open: false,
      query: '',
      allLevels: false,
      currentDirUrl: '',
      results: [],
      selectedIndex: 0,
    },
    pendingG: null,
    pendingCtrlW: null,
    preview: {
      open: false,
      nodeUrl: null,
      nodeName: '',
      status: 'idle',
      lines: [],
      filtered: [],
      filter: '',
      cursor: 0,
      encoding: '',
      truncated: false,
      size: -1,
      error: '',
      requestId: null,
    },
    splitRatio: 0.5,
    modal: null,
    previewPresetMenu: {
      open: false,
      activeIndex: -1,
    },
    focusedBeforeModal: null,
    lastFocusTarget: null,
    tortoiseAvailable: false,
    reconnectTimer: null,
    previewReloadTimer: null,
    contextNodeUrl: null,
    dateCache: new Map(),
  };

  function normalizeLanguage(language) {
    if (i18n && typeof i18n.normalizeLanguage === 'function') {
      return i18n.normalizeLanguage(language);
    }
    return language === 'ja' ? 'ja' : 'en';
  }

  function currentLanguage() {
    return normalizeLanguage(state.settings && state.settings.language);
  }

  function t(key, params) {
    if (i18n && typeof i18n.translate === 'function') {
      return i18n.translate(currentLanguage(), key, params);
    }
    return key;
  }

  // ---------- IPC ----------
  const webview = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  let nextRequestId = 1;
  const pendingRequests = new Map();

  function postRaw(payload) {
    if (!webview) {
      return;
    }
    webview.postMessage(JSON.stringify(payload));
  }

  function createRequest(method, params) {
    const id = nextRequestId++;
    const promise = new Promise((resolve, reject) => {
      pendingRequests.set(id, { resolve, reject });
    });
    postRaw({ id, method, params: params || {} });
    return { id, promise };
  }

  function call(method, params) {
    return createRequest(method, params).promise;
  }

  if (webview) {
    webview.addEventListener('message', (event) => {
      let message = event.data;
      if (typeof message === 'string') {
        try {
          message = JSON.parse(message);
        } catch (_error) {
          return;
        }
      }
      if (!message || typeof message !== 'object') {
        return;
      }
      if (message.id === undefined || !pendingRequests.has(message.id)) {
        return;
      }
      const pending = pendingRequests.get(message.id);
      pendingRequests.delete(message.id);
      if (message.error) {
        const error = new Error(message.error.message || t('error.fallback'));
        error.code = message.error.code;
        pending.reject(error);
      } else {
        pending.resolve(message.result);
      }
    });
  }

  // ---------- 汎用ヘルパー ----------
  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatNodeDate(node) {
    const raw = node.date || node.modified;
    if (!raw) {
      return '';
    }
    if (state.dateCache.has(raw)) {
      return state.dateCache.get(raw);
    }
    let formatted = raw;
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) {
      formatted =
        `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ` +
        `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    } else {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw);
      if (match) {
        formatted = `${match[1]}/${match[2]}/${match[3]} ${match[4]}:${match[5]}`;
      }
    }
    state.dateCache.set(raw, formatted);
    return formatted;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return '-';
    }
    if (bytes >= 1024 * 1024) {
      const mib = bytes / (1024 * 1024);
      return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
    }
    return `${Math.round(bytes / 1024)} KB`;
  }

  function normalizeDirUrl(input) {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      return '';
    }
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
    }
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  }

  function parseExtensions(text) {
    const parts = String(text || '')
      .split(/[,\u3001\n]+/)
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
    const result = [];
    for (let ext of parts) {
      if (!ext.startsWith('.')) {
        ext = `.${ext}`;
      }
      if (ext.length < 2) {
        continue;
      }
      if (!result.includes(ext)) {
        result.push(ext);
      }
    }
    return result;
  }

  // 名前とキーワードが両方入力されたプリセットだけを順序を保って抽出する
  function normalizePreviewPresets(list) {
    if (!Array.isArray(list)) {
      return [];
    }
    const result = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const keyword = typeof item.keyword === 'string' ? item.keyword.trim() : '';
      if (!name || !keyword) {
        continue;
      }
      result.push({ name, keyword });
    }
    return result;
  }

  function isPreviewTarget(node) {
    if (!node || node.isDir) {
      return false;
    }
    const lower = node.name.toLowerCase();
    const extensions = Array.isArray(state.settings.previewExtensions) ? state.settings.previewExtensions : [];
    return extensions.some((ext) => typeof ext === 'string' && ext.length > 1 && lower.endsWith(ext.toLowerCase()));
  }

  // 半角スペース区切りをAND、バー区切りをORとしてキーワード条件を解析する
  function parseKeywordQuery(raw) {
    const normalized = String(raw || '').trim().toLowerCase();
    if (!normalized) {
      return { groups: [], terms: [] };
    }
    const groups = [];
    for (const orPart of normalized.split('|')) {
      const terms = orPart.split(' ').filter((term) => term.length > 0);
      if (terms.length > 0) {
        groups.push(terms);
      }
    }
    const terms = [];
    const seen = new Set();
    for (const group of groups) {
      for (const term of group) {
        if (!seen.has(term)) {
          seen.add(term);
          terms.push(term);
        }
      }
    }
    return { groups, terms };
  }

  function matchesKeywordQuery(text, query) {
    if (!query || query.groups.length === 0) {
      return true;
    }
    const lowerText = String(text || '').toLowerCase();
    return query.groups.some((terms) => terms.every((term) => lowerText.includes(term)));
  }

  function appendHighlighted(container, text, terms) {
    const source = String(text);
    const lowerText = source.toLowerCase();
    const termList = Array.isArray(terms) ? terms : [terms];
    const ranges = [];
    for (const rawTerm of termList) {
      const term = String(rawTerm || '').toLowerCase();
      if (!term) {
        continue;
      }
      let pos = 0;
      let found = lowerText.indexOf(term, pos);
      while (found !== -1) {
        ranges.push({ start: found, end: found + term.length });
        pos = found + term.length;
        found = lowerText.indexOf(term, pos);
      }
    }
    if (ranges.length === 0) {
      container.textContent = source;
      return;
    }
    ranges.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [ranges[0]];
    for (let i = 1; i < ranges.length; i += 1) {
      const range = ranges[i];
      const last = merged[merged.length - 1];
      if (range.start < last.end) {
        last.end = Math.max(last.end, range.end);
      } else {
        merged.push(range);
      }
    }
    let pos = 0;
    for (const range of merged) {
      if (range.start > pos) {
        container.appendChild(document.createTextNode(source.slice(pos, range.start)));
      }
      const mark = document.createElement('mark');
      mark.textContent = source.slice(range.start, range.end);
      container.appendChild(mark);
      pos = range.end;
    }
    if (pos < source.length) {
      container.appendChild(document.createTextNode(source.slice(pos)));
    }
  }

  function showToast(message, duration = 2400) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    while (el.toastContainer.children.length > 3) {
      el.toastContainer.removeChild(el.toastContainer.firstChild);
    }
    window.setTimeout(() => {
      toast.classList.add('toast-out');
      window.setTimeout(() => toast.remove(), 220);
    }, duration);
  }

  // ---------- 設定 ----------
  function mergeSettings(raw) {
    const next = {
      startUrl: typeof raw.startUrl === 'string' ? raw.startUrl : '',
      username: typeof raw.username === 'string' ? raw.username : '',
      password: typeof raw.password === 'string' ? raw.password : '',
      language: normalizeLanguage(raw.language),
      previewExtensions: Array.isArray(raw.previewExtensions)
        ? raw.previewExtensions.filter((ext) => typeof ext === 'string')
        : ['.txt'],
      previewMaxBytes:
        typeof raw.previewMaxBytes === 'number' && raw.previewMaxBytes > 0 ? raw.previewMaxBytes : DEFAULT_MAX_BYTES,
      previewFilterPresets: normalizePreviewPresets(raw.previewFilterPresets),
    };
    state.settings = next;
  }

  function applyStaticTranslations() {
    if (document.documentElement) {
      document.documentElement.lang = currentLanguage();
    }
    if (typeof document.querySelectorAll !== 'function') {
      return;
    }
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key) {
        node.textContent = t(key);
      }
    });
    document.querySelectorAll('[data-i18n-html]').forEach((node) => {
      const key = node.getAttribute('data-i18n-html');
      if (key) {
        node.innerHTML = t(key);
      }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      const key = node.getAttribute('data-i18n-placeholder');
      if (key) {
        node.setAttribute('placeholder', t(key));
      }
    });
    document.querySelectorAll('[data-i18n-title]').forEach((node) => {
      const key = node.getAttribute('data-i18n-title');
      if (key) {
        node.setAttribute('title', t(key));
      }
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((node) => {
      const key = node.getAttribute('data-i18n-aria-label');
      if (key) {
        node.setAttribute('aria-label', t(key));
      }
    });
  }

  function refreshMaxHint() {
    const raw = el.setMaxKb.value.trim();
    if (/^\d+$/.test(raw)) {
      const kb = Number(raw);
      if (Number.isInteger(kb) && kb >= 1 && kb <= 65536) {
        setMaxHint(t('settings.maxHint.default'), false);
        return;
      }
    }
    setMaxHint(t('settings.maxHint.invalid'), true);
  }

  function applyLanguage() {
    applyStaticTranslations();
    if (el.setLanguage) {
      el.setLanguage.value = currentLanguage();
    }
    renderTree();
    if (state.treeSearch.open) {
      renderTreeSearchResults();
    }
    if (state.preview.open) {
      renderPreview();
    }
    if (previewPresetMenuOpen()) {
      renderPreviewPresetMenu();
    }
    if (state.modal === 'presets') {
      renderPresetRows();
    }
    if (state.modal === 'settings') {
      refreshMaxHint();
    }
  }

  function syncSettingsForm() {
    el.setStartUrl.value = state.settings.startUrl || '';
    el.setUsername.value = state.settings.username || '';
    el.setPassword.value = state.settings.password || '';
    el.setExtensions.value = (state.settings.previewExtensions || []).join(', ');
    el.setMaxKb.value = String(Math.max(1, Math.round((state.settings.previewMaxBytes || DEFAULT_MAX_BYTES) / 1024)));
    el.setLanguage.value = currentLanguage();
    setMaxHint(t('settings.maxHint.default'), false);
  }

  function setMaxHint(message, isError) {
    el.setMaxHint.textContent = message;
    el.setMaxHint.classList.toggle('error', Boolean(isError));
  }

  function saveSetting(key, value, reconnect) {
    return call('updateSetting', { key, value })
      .then(() => {
        if (reconnect) {
          scheduleReconnect();
        }
      })
      .catch((error) => {
        showToast(t('settings.saveFailed', { message: error.message }));
      });
  }

  function scheduleReconnect() {
    if (state.reconnectTimer) {
      window.clearTimeout(state.reconnectTimer);
    }
    state.reconnectTimer = window.setTimeout(() => {
      state.reconnectTimer = null;
      resetTreeAndLoad();
    }, 700);
  }

  function schedulePreviewReload() {
    if (!state.preview.open) {
      return;
    }
    if (state.previewReloadTimer) {
      window.clearTimeout(state.previewReloadTimer);
    }
    state.previewReloadTimer = window.setTimeout(() => {
      state.previewReloadTimer = null;
      const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
      if (state.preview.open && node && !node.isDir && isPreviewTarget(node)) {
        loadPreview(node);
      }
    }, 500);
  }

  // ---------- ツリー ----------
  function makeNode(raw, parentUrl) {
    return {
      url: raw.url,
      name: raw.name || '',
      isDir: Boolean(raw.isDir),
      rev: raw.rev || '',
      author: raw.author || '',
      date: raw.date || '',
      modified: raw.modified || '',
      size: typeof raw.size === 'number' ? raw.size : -1,
      parentUrl,
      children: null,
      loaded: false,
      loading: false,
      error: null,
    };
  }

  function sortUrlList(urls) {
    urls.sort((a, b) => {
      const nodeA = state.nodes.get(a);
      const nodeB = state.nodes.get(b);
      if (!nodeA || !nodeB) {
        return 0;
      }
      if (nodeA.isDir !== nodeB.isDir) {
        return nodeA.isDir ? -1 : 1;
      }
      return nodeA.name.localeCompare(nodeB.name, undefined, { sensitivity: 'base', numeric: true });
    });
    return urls;
  }

  function resetTreeAndLoad() {
    state.treeGeneration += 1;
    state.rootUrl = normalizeDirUrl(state.settings.startUrl);
    state.root = { url: state.rootUrl, children: null, loaded: false, loading: false, error: null };
    state.nodes.clear();
    state.expanded.clear();
    state.selectedUrl = null;
    state.rows = [];
    closeTreeSearch(false);
    hideContextMenu();
    closePreviewPresetMenu(false);

    cancelPreviewRequest();
    resetPreviewData(false);
    if (state.preview.open) {
      renderPreview();
    }

    renderTree();
    if (!state.rootUrl) {
      return;
    }
    loadDirectory(state.rootUrl, true, state.treeGeneration);
  }

  function loadDirectory(url, isRoot, generation) {
    const gen = generation !== undefined ? generation : state.treeGeneration;
    if (isRoot) {
      if (gen !== state.treeGeneration) {
        return;
      }
      state.root.loading = true;
      state.root.error = null;
    } else {
      const node = state.nodes.get(url);
      if (!node) {
        return;
      }
      node.loading = true;
      node.error = null;
    }
    renderTree();

    createRequest('listDirectory', { url })
      .promise.then((result) => {
        if (isRoot) {
          if (gen !== state.treeGeneration || state.rootUrl !== url) {
            return;
          }
          const rawNodes = Array.isArray(result) ? result : (result && Array.isArray(result.nodes) ? result.nodes : []);
          const children = [];
          for (const raw of rawNodes) {
            const node = makeNode(raw, url);
            if (state.nodes.has(node.url)) {
              continue;
            }
            state.nodes.set(node.url, node);
            children.push(node.url);
          }
          sortUrlList(children);
          state.root.children = children;
          state.root.loaded = true;
          state.root.loading = false;
          state.root.error = null;

          state.selectedUrl = null;
          renderTree();
          refreshTreeSearchAfterLoad(url);
          if (!state.selectedUrl) {
            state.selectedUrl = firstNodeUrl();
            scrollSelectedIntoView();
            renderTreeWindow();
          }
          updatePreviewForSelection();
          focusTreeIfUnfocused();
        } else {
          const node = state.nodes.get(url);
          if (!node || state.nodes.get(url) !== node) {
            return;
          }
          const rawNodes = Array.isArray(result) ? result : (result && Array.isArray(result.nodes) ? result.nodes : []);
          const children = [];
          for (const raw of rawNodes) {
            const child = makeNode(raw, url);
            if (state.nodes.has(child.url)) {
              continue;
            }
            state.nodes.set(child.url, child);
            children.push(child.url);
          }
          sortUrlList(children);
          node.children = children;
          node.loading = false;
          node.loaded = true;
          node.error = null;
          renderTree();
          refreshTreeSearchAfterLoad(url);
          if (state.selectedUrl && (state.selectedUrl === url || state.selectedUrl.startsWith(url))) {
            scrollSelectedIntoView();
            renderTreeWindow();
          }
        }
      })
      .catch((error) => {
        if (isRoot) {
          if (gen !== state.treeGeneration || state.rootUrl !== url) {
            return;
          }
          state.root.loading = false;
          if (error.code === 'cancelled') {
            renderTree();
            return;
          }
          state.root.error = error.message || t('tree.loadFailed');
          renderTree();
          refreshTreeSearchAfterLoad(url);
          focusTreeIfUnfocused();
        } else {
          const node = state.nodes.get(url);
          if (!node || state.nodes.get(url) !== node) {
            return;
          }
          node.loading = false;
          if (error.code === 'cancelled') {
            renderTree();
            refreshTreeSearchAfterLoad(url);
            return;
          }
          node.error = error.message || t('tree.loadFailed');
          renderTree();
          refreshTreeSearchAfterLoad(url);
        }
      });
  }

  function expandNode(url) {
    const node = state.nodes.get(url);
    if (!node || !node.isDir) {
      return;
    }
    const wasExpanded = state.expanded.has(url);
    state.expanded.add(url);
    if (!node.loaded && !node.loading) {
      loadDirectory(url, false);
    } else {
      if (!wasExpanded) {
        renderTree();
      }
    }
    if (state.selectedUrl === url) {
      scrollSelectedIntoView();
      renderTreeWindow();
    }
  }

  function collapseNode(url) {
    const node = state.nodes.get(url);
    if (!node || !node.isDir) {
      return;
    }
    if (!state.expanded.has(url)) {
      return;
    }
    state.expanded.delete(url);
    if (state.selectedUrl && state.selectedUrl !== url && state.selectedUrl.startsWith(url)) {
      state.selectedUrl = url;
    }
    renderTree();
    scrollSelectedIntoView();
    renderTreeWindow();
    updatePreviewForSelection();
  }

  function toggleFolder(url) {
    if (state.expanded.has(url)) {
      collapseNode(url);
    } else {
      expandNode(url);
    }
  }

  function computeTreeRows() {
    const rows = [];
    const rootChildren = state.root.children || [];

    const buildNormal = (url, depth) => {
      const node = state.nodes.get(url);
      if (!node) {
        return;
      }
      rows.push({ type: 'node', node, depth });
      if (node.isDir && state.expanded.has(url)) {
        if (node.children) {
          for (const childUrl of node.children) {
            buildNormal(childUrl, depth + 1);
          }
        }
        if (node.loading && !node.loaded) {
          rows.push({ type: 'status', status: 'loading', depth: depth + 1, url });
        } else if (node.error && !node.loaded) {
          rows.push({ type: 'status', status: 'error', depth: depth + 1, url, message: node.error });
        }
      }
    };
    for (const childUrl of rootChildren) {
      buildNormal(childUrl, 0);
    }
    return rows;
  }

  function firstNodeUrl() {
    for (const row of state.rows) {
      if (row.type === 'node') {
        return row.node.url;
      }
    }
    return null;
  }

  function isNodeVisible(url) {
    if (!url) {
      return false;
    }
    return state.rows.some((row) => row.type === 'node' && row.node.url === url);
  }

  function renderTree() {
    const previousSelected = state.selectedUrl;
    state.rows = computeTreeRows();
    if (state.selectedUrl && (!state.nodes.has(state.selectedUrl) || !isNodeVisible(state.selectedUrl))) {
      state.selectedUrl = null;
    }

    el.treeContent.style.height = `${state.rows.length * ROW_H}px`;
    el.treeContent.style.minHeight = state.rows.length * ROW_H > 0 ? '0' : '100%';
    renderTreeWindow();
    updateTreeEmpty();
    if (state.preview.open && previousSelected !== state.selectedUrl) {
      updatePreviewForSelection();
    }
  }

  function updateTreeEmpty() {
    if (!state.rootUrl) {
      showTreeEmpty(t('tree.empty.noStartUrlTitle'), t('tree.empty.noStartUrlSub'));
      return;
    }
    if (state.root.loading && !state.root.loaded) {
      showTreeEmpty(t('tree.loading'), state.rootUrl);
      return;
    }
    if (state.root.error) {
      showTreeEmpty(t('tree.empty.loadFailedTitle'), t('tree.empty.loadFailedSub', { message: state.root.error }));
      return;
    }
    if (!state.root.loaded) {
      hideTreeEmpty();
      return;
    }
    if (state.rows.length === 0) {
      showTreeEmpty(t('tree.empty.folder'), '');
      return;
    }
    hideTreeEmpty();
  }

  function showTreeEmpty(title, sub) {
    el.treeEmptyTitle.textContent = title;
    el.treeEmptySub.textContent = sub || '';
    el.treeEmpty.classList.remove('hidden');
  }

  function hideTreeEmpty() {
    el.treeEmpty.classList.add('hidden');
  }

  let treeRenderScheduled = false;
  function scheduleRenderTreeWindow() {
    if (treeRenderScheduled) {
      return;
    }
    treeRenderScheduled = true;
    window.requestAnimationFrame(() => {
      treeRenderScheduled = false;
      renderTreeWindow();
    });
  }

  function renderTreeWindow() {
    const viewport = el.treeViewport;
    const scrollTop = viewport.scrollTop;
    const viewHeight = viewport.clientHeight || 600;
    const start = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
    const end = Math.min(state.rows.length, Math.ceil((scrollTop + viewHeight) / ROW_H) + OVERSCAN);
    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i += 1) {
      fragment.appendChild(buildTreeRow(state.rows[i], i));
    }
    el.treeContent.replaceChildren(fragment);
  }

  function buildTreeRow(row, index) {
    const div = document.createElement('div');
    div.className = 'tree-row';
    div.classList.toggle('even', (index + 1) % 2 === 0);
    div.style.top = `${index * ROW_H}px`;

    if (row.type === 'status') {
      div.classList.add('status-row');
      if (row.status === 'error') {
        div.classList.add('error');
      }
      div.dataset.statusUrl = row.url;
      div.dataset.statusKind = row.status;
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.style.paddingLeft = `${8 + row.depth * 16}px`;
      cell.textContent = row.status === 'loading' ? t('tree.loading') : t('tree.status.loadErrorRetry');
      div.appendChild(cell);
      return div;
    }

    const node = row.node;
    const selected = node.url === state.selectedUrl;
    div.dataset.url = node.url;
    div.classList.toggle('selected', selected);
    div.setAttribute('role', 'treeitem');
    div.setAttribute('aria-level', String(row.depth + 1));
    if (node.isDir) {
      div.setAttribute('aria-expanded', String(state.expanded.has(node.url)));
    }

    const nameCell = document.createElement('div');
    nameCell.className = 'cell name';
    nameCell.style.paddingLeft = `${8 + row.depth * 16}px`;

    const twisty = document.createElement('span');
    twisty.className = 'twisty';
    if (node.isDir) {
      twisty.textContent = state.expanded.has(node.url) ? '▾' : '▸';
    } else {
      twisty.classList.add('leaf');
    }
    nameCell.appendChild(twisty);

    const icon = document.createElement('span');
    icon.className = 'node-icon';
    icon.innerHTML = node.isDir ? FOLDER_ICON : FILE_ICON;
    nameCell.appendChild(icon);

    const nameText = document.createElement('span');
    nameText.className = 'name-text';
    nameText.textContent = node.name;
    nameCell.appendChild(nameText);
    div.appendChild(nameCell);

    const revCell = document.createElement('div');
    revCell.className = 'cell rev';
    revCell.textContent = node.rev || '';
    div.appendChild(revCell);

    const dateCell = document.createElement('div');
    dateCell.className = 'cell date';
    dateCell.textContent = formatNodeDate(node);
    div.appendChild(dateCell);

    const authorCell = document.createElement('div');
    authorCell.className = 'cell author';
    authorCell.textContent = node.author || '';
    div.appendChild(authorCell);

    return div;
  }

  function currentTreeIndex() {
    return state.rows.findIndex((row) => row.type === 'node' && row.node.url === state.selectedUrl);
  }

  function snapToNodeIndex(target, direction) {
    if (state.rows.length === 0) {
      return -1;
    }
    const clamped = Math.max(0, Math.min(state.rows.length - 1, target));
    if (state.rows[clamped].type === 'node') {
      return clamped;
    }
    const step = direction >= 0 ? 1 : -1;
    for (let i = clamped; i >= 0 && i < state.rows.length; i += step) {
      if (state.rows[i].type === 'node') {
        return i;
      }
    }
    for (let i = clamped; i >= 0 && i < state.rows.length; i -= step) {
      if (state.rows[i].type === 'node') {
        return i;
      }
    }
    return -1;
  }

  function calculateScrollTop(itemTop, itemHeight, scrollTop, viewHeight, contentHeight) {
    if (viewHeight <= 0) {
      return scrollTop;
    }
    const margin = Math.min(
      SCROLL_OFFSET_ROWS,
      Math.max(0, Math.floor((viewHeight - itemHeight) / (2 * itemHeight)))
    ) * itemHeight;
    let next = scrollTop;
    if (itemTop < scrollTop + margin) {
      next = itemTop - margin;
    } else if (itemTop + itemHeight > scrollTop + viewHeight - margin) {
      next = itemTop + itemHeight + margin - viewHeight;
    }
    const maxScroll = Math.max(0, contentHeight - viewHeight);
    return Math.max(0, Math.min(maxScroll, next));
  }

  function scrollSelectedIntoView() {
    if (!state.selectedUrl) {
      return;
    }
    const index = state.rows.findIndex((row) => row.type === 'node' && row.node.url === state.selectedUrl);
    if (index < 0) {
      return;
    }
    const viewport = el.treeViewport;
    const viewHeight = viewport.clientHeight || 0;
    const contentHeight = state.rows.length * ROW_H;
    viewport.scrollTop = calculateScrollTop(index * ROW_H, ROW_H, viewport.scrollTop, viewHeight, contentHeight);
  }

  function setSelection(url, options = {}) {
    if (!url || !state.nodes.has(url)) {
      state.selectedUrl = null;
    } else {
      state.selectedUrl = url;
    }
    if (options.scroll !== false) {
      scrollSelectedIntoView();
    }
    renderTreeWindow();
    if (options.preview !== false) {
      updatePreviewForSelection();
    }
  }

  function moveTreeBy(delta) {
    const current = currentTreeIndex();
    if (current < 0) {
      const target = snapToNodeIndex(delta >= 0 ? 0 : state.rows.length - 1, delta >= 0 ? 1 : -1);
      if (target >= 0) {
        setSelection(state.rows[target].node.url);
      }
      return;
    }
    const target = snapToNodeIndex(current + delta, delta);
    if (target >= 0 && target !== current) {
      setSelection(state.rows[target].node.url);
    }
  }

  function moveTreeTo(edge) {
    if (state.rows.length === 0) {
      return;
    }
    const target =
      edge === 'top' ? snapToNodeIndex(0, 1) : snapToNodeIndex(state.rows.length - 1, -1);
    if (target >= 0) {
      setSelection(state.rows[target].node.url);
    }
  }

  function treeExpandSelected() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (node && node.isDir) {
      expandNode(node.url);
    }
  }

  function treeCollapseOrParent() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      return;
    }
    if (node.isDir && state.expanded.has(node.url)) {
      collapseNode(node.url);
      return;
    }
    const parentUrl = node.parentUrl;
    if (parentUrl && state.nodes.has(parentUrl) && isNodeVisible(parentUrl)) {
      setSelection(parentUrl);
    }
  }

  function treeActivateSelected() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      return;
    }
    if (node.isDir) {
      expandNode(node.url);
    } else {
      openInBrowser(node.url);
    }
  }

  function openSelectedInBrowser() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      return;
    }
    openInBrowser(node.url);
  }

  // ---------- ツリー検索 ----------
  function isTreeSearchFocusTarget(target) {
    return target === el.treeSearchInput || target === el.treeSearchResults || target === el.treeSearchAll;
  }

  function treeSearchDirInfo(url) {
    if (url === state.rootUrl) {
      return {
        children: state.root.children || [],
        loading: state.root.loading && !state.root.loaded,
        error: state.root.error && !state.root.loaded ? state.root.error : null,
      };
    }
    const node = state.nodes.get(url);
    if (!node || !node.isDir) {
      return { children: [], loading: false, error: null };
    }
    return {
      children: node.children || [],
      loading: node.loading && !node.loaded,
      error: node.error && !node.loaded ? node.error : null,
    };
  }

  function treeSearchParentDirUrl() {
    const currentDirUrl = state.treeSearch.currentDirUrl;
    if (!currentDirUrl || currentDirUrl === state.rootUrl) {
      return null;
    }
    const node = state.nodes.get(currentDirUrl);
    return node ? node.parentUrl : null;
  }

  function treeSearchRelativePath(url) {
    const rootUrl = state.rootUrl || '';
    if (rootUrl && url.startsWith(rootUrl)) {
      return url.slice(rootUrl.length) || url;
    }
    return url;
  }

  function computeTreeSearchResults() {
    const ts = state.treeSearch;
    const query = parseKeywordQuery(ts.query);
    const results = [];
    if (!ts.allLevels) {
      if (matchesKeywordQuery('..', query)) {
        results.push({ type: 'parent' });
      }
      const info = treeSearchDirInfo(ts.currentDirUrl);
      for (const childUrl of info.children) {
        const node = state.nodes.get(childUrl);
        if (!node) {
          continue;
        }
        if (!matchesKeywordQuery(node.name, query)) {
          continue;
        }
        results.push({ type: 'node', node, displayText: node.name });
      }
      return results;
    }
    const nodes = [];
    for (const node of state.nodes.values()) {
      if (!matchesKeywordQuery(node.name, query)) {
        continue;
      }
      nodes.push(node);
    }
    nodes.sort((a, b) =>
      treeSearchRelativePath(a.url).localeCompare(treeSearchRelativePath(b.url), undefined, {
        sensitivity: 'base',
        numeric: true,
      })
    );
    for (const node of nodes) {
      results.push({ type: 'node', node, displayText: treeSearchRelativePath(node.url) });
    }
    return results;
  }

  function rebuildTreeSearchResults(resetSelection) {
    const ts = state.treeSearch;
    ts.results = computeTreeSearchResults();
    if (resetSelection !== false) {
      ts.selectedIndex = ts.results.length > 0 ? 0 : -1;
    } else if (ts.selectedIndex >= ts.results.length || ts.selectedIndex < 0) {
      ts.selectedIndex = ts.results.length > 0 ? 0 : -1;
    }
    renderTreeSearchResults();
    scrollTreeSearchSelectionIntoView();
  }

  function renderTreeSearchResults() {
    const ts = state.treeSearch;
    const query = parseKeywordQuery(ts.query);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < ts.results.length; i += 1) {
      const item = ts.results[i];
      const row = document.createElement('div');
      row.className = 'tree-search-row';
      row.setAttribute('role', 'option');
      row.dataset.index = String(i);
      if (i === ts.selectedIndex) {
        row.classList.add('selected');
      }
      row.setAttribute('aria-selected', String(i === ts.selectedIndex));
      if (item.type === 'parent') {
        row.classList.add('parent-row');
        row.dataset.action = 'parent';
        const parentName = document.createElement('span');
        parentName.className = 'tree-search-name';
        appendHighlighted(parentName, '..', query.terms);
        row.appendChild(parentName);
      } else {
        row.dataset.url = item.node.url;
        const icon = document.createElement('span');
        icon.className = 'node-icon';
        icon.innerHTML = item.node.isDir ? FOLDER_ICON : FILE_ICON;
        row.appendChild(icon);
        const nameSpan = document.createElement('span');
        nameSpan.className = 'tree-search-name';
        appendHighlighted(nameSpan, item.displayText, query.terms);
        row.appendChild(nameSpan);
      }
      fragment.appendChild(row);
    }
    if (!ts.allLevels) {
      const info = treeSearchDirInfo(ts.currentDirUrl);
      if (info.loading) {
        const status = document.createElement('div');
        status.className = 'tree-search-status';
        status.textContent = t('tree.loading');
        fragment.appendChild(status);
      } else if (info.error) {
        const status = document.createElement('div');
        status.className = 'tree-search-status';
        status.textContent = t('tree.loadFailed');
        fragment.appendChild(status);
      }
    }
    if (ts.results.length === 0 && (query.groups.length > 0 || ts.allLevels)) {
      const empty = document.createElement('div');
      empty.className = 'tree-search-empty';
      empty.textContent = t('treeSearch.empty');
      fragment.appendChild(empty);
    }
    el.treeSearchResults.replaceChildren(fragment);
  }

  function scrollTreeSearchSelectionIntoView() {
    const ts = state.treeSearch;
    if (ts.selectedIndex < 0) {
      return;
    }
    const viewport = el.treeSearchResults;
    const viewHeight = viewport.clientHeight || 0;
    const contentHeight = Math.max(viewport.scrollHeight || 0, ts.results.length * ROW_H);
    viewport.scrollTop = calculateScrollTop(
      ts.selectedIndex * ROW_H,
      ROW_H,
      viewport.scrollTop,
      viewHeight,
      contentHeight
    );
  }

  function openTreeSearch() {
    const ts = state.treeSearch;
    if (ts.open) {
      el.treeSearchInput.focus();
      el.treeSearchInput.select();
      return;
    }
    const selectedNode = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    ts.open = true;
    ts.query = '';
    ts.currentDirUrl = selectedNode && selectedNode.parentUrl ? selectedNode.parentUrl : state.rootUrl;
    ts.selectedIndex = 0;
    el.treeSearchInput.value = '';
    el.treeSearchAll.checked = ts.allLevels;
    el.treeSearchPane.classList.remove('hidden');
    rebuildTreeSearchResults(true);
    el.treeSearchInput.focus();
    updateFocusedPane(document.activeElement);
  }

  function closeTreeSearch(focusTreeAfter) {
    const ts = state.treeSearch;
    if (!ts.open) {
      return;
    }
    ts.open = false;
    ts.query = '';
    ts.currentDirUrl = '';
    ts.results = [];
    ts.selectedIndex = -1;
    el.treeSearchInput.value = '';
    el.treeSearchResults.replaceChildren();
    el.treeSearchPane.classList.add('hidden');
    if (focusTreeAfter) {
      focusTree();
    }
    updateFocusedPane(document.activeElement);
  }

  function applyTreeSearchQuery(value) {
    const ts = state.treeSearch;
    ts.query = String(value || '');
    el.treeSearchInput.value = ts.query;
    rebuildTreeSearchResults(true);
  }

  function setTreeSearchAllLevels(value) {
    const ts = state.treeSearch;
    ts.allLevels = Boolean(value);
    el.treeSearchAll.checked = ts.allLevels;
    rebuildTreeSearchResults(true);
  }

  function moveTreeSearchSelection(delta) {
    const ts = state.treeSearch;
    if (ts.results.length === 0) {
      return;
    }
    const next = Math.max(0, Math.min(ts.results.length - 1, ts.selectedIndex + delta));
    if (next !== ts.selectedIndex) {
      ts.selectedIndex = next;
      renderTreeSearchResults();
      scrollTreeSearchSelectionIntoView();
    }
    if (document.activeElement !== el.treeSearchResults) {
      el.treeSearchResults.focus();
    }
  }

  function selectTreeSearchIndex(index) {
    const ts = state.treeSearch;
    if (!Number.isInteger(index) || index < 0 || index >= ts.results.length) {
      return;
    }
    ts.selectedIndex = index;
    renderTreeSearchResults();
    scrollTreeSearchSelectionIntoView();
    el.treeSearchResults.focus();
  }

  function revealTreeNode(url) {
    const ancestors = [];
    let node = state.nodes.get(url);
    while (node && node.parentUrl && node.parentUrl !== state.rootUrl) {
      ancestors.unshift(node.parentUrl);
      node = state.nodes.get(node.parentUrl);
    }
    for (const ancestorUrl of ancestors) {
      const ancestor = state.nodes.get(ancestorUrl);
      if (ancestor && ancestor.isDir) {
        expandNode(ancestorUrl);
      }
    }
    renderTree();
    setSelection(url);
  }

  function openTreeSearchDir(dirUrl, selectTreeFolder) {
    const ts = state.treeSearch;
    if (!dirUrl) {
      return;
    }
    ts.currentDirUrl = dirUrl;
    if (selectTreeFolder) {
      if (state.nodes.has(dirUrl)) {
        revealTreeNode(dirUrl);
      } else {
        renderTree();
      }
    }
    const dirNode = state.nodes.get(dirUrl);
    if (dirNode && dirNode.isDir && !dirNode.loaded && !dirNode.loading) {
      expandNode(dirUrl);
    }
    rebuildTreeSearchResults(true);
    el.treeSearchInput.focus();
  }

  function activateTreeSearchSelection() {
    const ts = state.treeSearch;
    const item = ts.results[ts.selectedIndex];
    if (!item) {
      return;
    }
    if (item.type === 'parent') {
      const parentUrl = treeSearchParentDirUrl();
      if (!parentUrl) {
        return;
      }
      ts.query = '';
      el.treeSearchInput.value = '';
      openTreeSearchDir(parentUrl, true);
      return;
    }
    const node = item.node;
    ts.query = '';
    el.treeSearchInput.value = '';
    if (node.isDir) {
      openTreeSearchDir(node.url, true);
      return;
    }
    revealTreeNode(node.url);
    closeTreeSearch(true);
  }

  function refreshTreeSearchAfterLoad(url) {
    const ts = state.treeSearch;
    if (!ts.open) {
      return;
    }
    if (ts.allLevels || ts.currentDirUrl === url) {
      rebuildTreeSearchResults(false);
    }
  }

  function isTreeSearchTypeableKey(event) {
    return (
      typeof event.key === 'string' &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.isComposing
    );
  }

  function pageSizeTree() {
    return Math.max(1, Math.floor((el.treeViewport.clientHeight || ROW_H * 10) / ROW_H));
  }

  // ---------- ブラウザ・コピー ----------
  function openInBrowser(url) {
    call('openExternal', { url }).catch((error) => {
      showToast(t('browser.launchFailed', { message: error.message }));
    });
  }

  function copySelectedUrl() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      showToast(t('copy.noItemSelected'));
      return;
    }
    call('copyText', { text: node.url })
      .then(() => showToast(t('copy.urlCopied')))
      .catch((error) => showToast(t('copy.failed', { message: error.message })));
  }

  function showLogForUrl(url) {
    if (!url) {
      showToast(t('log.noItemSelected'));
      return;
    }
    if (!state.tortoiseAvailable) {
      showToast(t('log.tortoiseUnavailable'));
      return;
    }
    call('showLog', { url }).catch((error) => {
      showToast(t('log.showFailed', { message: error.message }));
    });
  }

  function showLogSelected() {
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      showToast(t('log.noItemSelected'));
      return;
    }
    showLogForUrl(node.url);
  }

  // ---------- コンテキストメニュー ----------
  function contextMenuOpen() {
    return !el.contextMenu.classList.contains('hidden');
  }

  function hideContextMenu() {
    if (contextMenuOpen()) {
      el.contextMenu.classList.add('hidden');
    }
    state.contextNodeUrl = null;
  }

  function addMenuItem(label, action, shortcut, options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu-item';
    button.setAttribute('role', 'menuitem');
    const disabled = Boolean(options && options.disabled);
    if (disabled) {
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
    }
    const labelSpan = document.createElement('span');
    labelSpan.textContent = label;
    button.appendChild(labelSpan);
    if (shortcut) {
      const shortcutSpan = document.createElement('span');
      shortcutSpan.className = 'menu-shortcut';
      shortcutSpan.textContent = shortcut;
      button.appendChild(shortcutSpan);
    }
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (disabled) {
        return;
      }
      hideContextMenu();
      action();
    });
    el.contextMenu.appendChild(button);
  }

  function showContextMenu(node, x, y) {
    closePreviewPresetMenu(false);
    state.contextNodeUrl = node.url;
    el.contextMenu.replaceChildren();
    if (node.isDir) {
      const expanded = state.expanded.has(node.url);
      addMenuItem(expanded ? t('contextMenu.close') : t('contextMenu.expand'), () => toggleFolder(node.url));
    }
    addMenuItem(t('contextMenu.openInBrowser'), () => openInBrowser(node.url), 'o');
    addMenuItem(t('contextMenu.showLog'), () => showLogForUrl(node.url), 'Ctrl-L', {
      disabled: !state.tortoiseAvailable,
    });
    addMenuItem(t('contextMenu.copyUrl'), () => copySelectedUrl(), 'y');
    el.contextMenu.classList.remove('hidden');
    const rect = el.contextMenu.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 6);
    const top = Math.min(y, window.innerHeight - rect.height - 6);
    el.contextMenu.style.left = `${Math.max(4, left)}px`;
    el.contextMenu.style.top = `${Math.max(4, top)}px`;
  }

  // ---------- プレビュー ----------
  function cancelPreviewRequest() {
    if (state.preview.requestId !== null) {
      const id = state.preview.requestId;
      state.preview.requestId = null;
      call('cancel', { id }).catch(() => {});
    }
  }

  function resetPreviewData(clearFilter) {
    const preview = state.preview;
    preview.nodeUrl = null;
    preview.nodeName = '';
    preview.status = 'idle';
    preview.lines = [];
    preview.filtered = [];
    preview.cursor = 0;
    preview.encoding = '';
    preview.truncated = false;
    preview.size = -1;
    preview.error = '';
    if (clearFilter) {
      preview.filter = '';
      el.previewFilter.value = '';
      el.previewFilterClear.classList.add('hidden');
    }
  }

  function splitLines(text) {
    if (!text) {
      return [];
    }
    const lines = text.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].endsWith('\r')) {
        lines[i] = lines[i].slice(0, -1);
      }
    }
    return lines;
  }

  function applyPreviewFilter() {
    const preview = state.preview;
    const query = parseKeywordQuery(preview.filter);
    const indices = [];
    if (query.groups.length === 0) {
      for (let i = 0; i < preview.lines.length; i += 1) {
        indices.push(i);
      }
    } else {
      for (let i = 0; i < preview.lines.length; i += 1) {
        if (matchesKeywordQuery(preview.lines[i], query)) {
          indices.push(i);
        }
      }
    }
    preview.filtered = indices;
    preview.cursor = 0;
  }

  function setPreviewFilterValue(value) {
    const next = String(value === undefined || value === null ? '' : value);
    state.preview.filter = next;
    el.previewFilter.value = next;
    el.previewFilterClear.classList.toggle('hidden', next.length === 0);
    applyPreviewFilter();
    el.previewViewport.scrollTop = 0;
    el.previewViewport.scrollLeft = 0;
    renderPreview();
  }

  function clearPreviewFilter() {
    closePreviewPresetMenu(false);
    setPreviewFilterValue('');
  }

  // ---------- フィルタープリセット ----------
  function previewPresetMenuOpen() {
    return state.previewPresetMenu.open;
  }

  function renderPreviewPresetMenu() {
    const presets = normalizePreviewPresets(state.settings.previewFilterPresets);
    el.previewPresetMenu.replaceChildren();
    if (presets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'preset-menu-empty';
      empty.textContent = t('preset.menuEmpty');
      el.previewPresetMenu.appendChild(empty);
      return;
    }
    presets.forEach((preset, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'preset-menu-item';
      if (index === state.previewPresetMenu.activeIndex) {
        item.classList.add('active');
      }
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', index === state.previewPresetMenu.activeIndex ? 'true' : 'false');
      item.dataset.index = String(index);
      item.title = `${preset.name}: ${preset.keyword}`;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'preset-menu-name';
      nameSpan.textContent = preset.name;
      const keywordSpan = document.createElement('span');
      keywordSpan.className = 'preset-menu-keyword';
      keywordSpan.textContent = preset.keyword;
      item.appendChild(nameSpan);
      item.appendChild(keywordSpan);
      el.previewPresetMenu.appendChild(item);
    });
  }

  function positionPreviewPresetMenu() {
    const rect = el.previewPresetToggle.getBoundingClientRect();
    const menuRect = el.previewPresetMenu.getBoundingClientRect();
    const left = Math.max(4, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - 6));
    const top = Math.min(rect.bottom + 2, window.innerHeight - menuRect.height - 6);
    el.previewPresetMenu.style.left = `${left}px`;
    el.previewPresetMenu.style.top = `${Math.max(4, top)}px`;
  }

  function openPreviewPresetMenu() {
    hideContextMenu();
    const presets = normalizePreviewPresets(state.settings.previewFilterPresets);
    const current = state.preview.filter.trim();
    let activeIndex = presets.findIndex((preset) => preset.keyword === current);
    if (activeIndex < 0) {
      activeIndex = presets.length > 0 ? 0 : -1;
    }
    state.previewPresetMenu.open = true;
    state.previewPresetMenu.activeIndex = activeIndex;
    renderPreviewPresetMenu();
    el.previewPresetMenu.classList.remove('hidden');
    el.previewPresetToggle.setAttribute('aria-expanded', 'true');
    positionPreviewPresetMenu();
  }

  function closePreviewPresetMenu(focusFilter) {
    if (!state.previewPresetMenu.open) {
      return;
    }
    state.previewPresetMenu.open = false;
    state.previewPresetMenu.activeIndex = -1;
    el.previewPresetMenu.classList.add('hidden');
    el.previewPresetToggle.setAttribute('aria-expanded', 'false');
    if (focusFilter) {
      el.previewFilter.focus();
    }
  }

  function movePreviewPresetMenu(delta) {
    const presets = normalizePreviewPresets(state.settings.previewFilterPresets);
    if (presets.length === 0) {
      return;
    }
    let index = state.previewPresetMenu.activeIndex;
    if (!Number.isInteger(index) || index < 0) {
      index = delta > 0 ? -1 : 0;
    }
    index = Math.max(0, Math.min(presets.length - 1, index + delta));
    state.previewPresetMenu.activeIndex = index;
    renderPreviewPresetMenu();
    const item = el.previewPresetMenu.children[index];
    if (item && typeof item.scrollIntoView === 'function') {
      item.scrollIntoView({ block: 'nearest' });
    }
  }

  function applyPreviewPreset(preset) {
    setPreviewFilterValue(preset.keyword);
    el.previewFilter.focus();
  }

  function selectPreviewPreset(index) {
    const presets = normalizePreviewPresets(state.settings.previewFilterPresets);
    if (!Number.isInteger(index) || index < 0 || index >= presets.length) {
      closePreviewPresetMenu(false);
      return;
    }
    const preset = presets[index];
    closePreviewPresetMenu(false);
    applyPreviewPreset(preset);
  }

  function commitPreviewPresetMenu() {
    selectPreviewPreset(state.previewPresetMenu.activeIndex);
  }

  function updatePreviewChrome() {
    const preview = state.preview;
    el.previewTitle.textContent = preview.nodeName || '';
    el.previewTitle.title = preview.nodeName || '';
    if ((preview.status === 'ready' || preview.status === 'binary') && preview.truncated) {
      el.previewNotice.textContent = t('preview.notice.truncated', {
        size: formatBytes(state.settings.previewMaxBytes),
      });
      el.previewNotice.classList.remove('hidden');
    } else {
      el.previewNotice.classList.add('hidden');
      el.previewNotice.textContent = '';
    }
  }

  function showPreviewEmpty(title, sub) {
    el.previewEmptyTitle.textContent = title;
    el.previewEmptySub.textContent = sub || '';
    el.previewEmpty.classList.remove('hidden');
    el.previewContent.replaceChildren();
  }

  function hidePreviewEmpty() {
    el.previewEmpty.classList.add('hidden');
  }

  function renderPreview() {
    updatePreviewChrome();
    const preview = state.preview;
    if (preview.status === 'loading') {
      showPreviewEmpty(t('tree.loading'), preview.nodeName);
      return;
    }
    if (preview.status === 'folder') {
      showPreviewEmpty(t('preview.empty.folder'), preview.nodeName);
      return;
    }
    if (preview.status === 'unsupported') {
      showPreviewEmpty(
        t('preview.empty.unsupportedTitle'),
        t('preview.empty.unsupportedSub', { name: preview.nodeName })
      );
      return;
    }
    if (preview.status === 'binary') {
      showPreviewEmpty(t('preview.empty.binaryTitle'), t('preview.empty.binarySub'));
      return;
    }
    if (preview.status === 'error') {
      showPreviewEmpty(t('preview.empty.loadFailed'), preview.error);
      return;
    }
    if (preview.status === 'empty') {
      showPreviewEmpty(t('preview.empty.noContent'), '');
      return;
    }
    if (preview.status === 'ready') {
      if (preview.filtered.length === 0) {
        showPreviewEmpty(
          t('preview.empty.noMatchingLines'),
          t('preview.empty.keywordSub', { keyword: preview.filter.trim() })
        );
        return;
      }
      hidePreviewEmpty();
      renderPreviewWindow();
      return;
    }
    hidePreviewEmpty();
    el.previewContent.replaceChildren();
  }

  function renderPreviewWindow() {
    const preview = state.preview;
    if (preview.status !== 'ready') {
      return;
    }
    const total = preview.filtered.length;
    if (total === 0) {
      el.previewContent.replaceChildren();
      return;
    }
    const viewport = el.previewViewport;
    const scrollTop = viewport.scrollTop;
    const viewHeight = viewport.clientHeight || 600;
    const start = Math.max(0, Math.floor(scrollTop / LINE_H) - OVERSCAN);
    const end = Math.min(total, Math.ceil((scrollTop + viewHeight) / LINE_H) + OVERSCAN);
    const query = parseKeywordQuery(preview.filter);
    const fragment = document.createDocumentFragment();

    const topSpacer = document.createElement('div');
    topSpacer.className = 'preview-spacer';
    topSpacer.style.height = `${start * LINE_H}px`;
    fragment.appendChild(topSpacer);

    for (let i = start; i < end; i += 1) {
      const originalIndex = preview.filtered[i];
      const row = document.createElement('div');
      row.className = 'preview-line';
      row.dataset.filteredIndex = String(i);
      if (i === preview.cursor) {
        row.classList.add('current');
      }
      const gutter = document.createElement('span');
      gutter.className = 'gutter';
      gutter.textContent = String(originalIndex + 1);
      const textSpan = document.createElement('span');
      textSpan.className = 'line-text';
      appendHighlighted(textSpan, preview.lines[originalIndex], query.terms);
      row.appendChild(gutter);
      row.appendChild(textSpan);
      fragment.appendChild(row);
    }

    const bottomSpacer = document.createElement('div');
    bottomSpacer.className = 'preview-spacer';
    bottomSpacer.style.height = `${(total - end) * LINE_H}px`;
    fragment.appendChild(bottomSpacer);

    el.previewContent.replaceChildren(fragment);
  }

  function ensurePreviewCursorVisible() {
    const preview = state.preview;
    if (preview.filtered.length === 0) {
      return;
    }
    const viewport = el.previewViewport;
    const viewHeight = viewport.clientHeight || 0;
    const contentHeight = preview.filtered.length * LINE_H;
    viewport.scrollTop = calculateScrollTop(
      preview.cursor * LINE_H,
      LINE_H,
      viewport.scrollTop,
      viewHeight,
      contentHeight
    );
  }

  function movePreviewBy(delta) {
    const preview = state.preview;
    if (preview.status !== 'ready' || preview.filtered.length === 0) {
      return;
    }
    preview.cursor = Math.max(0, Math.min(preview.filtered.length - 1, preview.cursor + delta));
    ensurePreviewCursorVisible();
    renderPreviewWindow();
  }

  function movePreviewTo(edge) {
    const preview = state.preview;
    if (preview.status !== 'ready' || preview.filtered.length === 0) {
      return;
    }
    preview.cursor = edge === 'top' ? 0 : preview.filtered.length - 1;
    ensurePreviewCursorVisible();
    renderPreviewWindow();
  }

  function pageSizePreview() {
    return Math.max(1, Math.floor((el.previewViewport.clientHeight || LINE_H * 10) / LINE_H));
  }

  function copyCurrentLine() {
    const preview = state.preview;
    if (preview.status !== 'ready' || preview.filtered.length === 0) {
      showToast(t('preview.line.noLine'));
      return;
    }
    const originalIndex = preview.filtered[preview.cursor];
    const text = preview.lines[originalIndex] !== undefined ? preview.lines[originalIndex] : '';
    call('copyText', { text })
      .then(() => showToast(t('preview.line.copied')))
      .catch((error) => showToast(t('copy.failed', { message: error.message })));
  }

  function loadPreview(node) {
    cancelPreviewRequest();
    const preview = state.preview;
    preview.nodeUrl = node.url;
    preview.nodeName = node.name;
    preview.status = 'loading';
    preview.lines = [];
    preview.filtered = [];
    preview.cursor = 0;
    preview.encoding = '';
    preview.truncated = false;
    preview.size = -1;
    preview.error = '';
    el.previewViewport.scrollTop = 0;
    el.previewViewport.scrollLeft = 0;
    renderPreview();

    const request = createRequest('readFile', { url: node.url });
    const requestId = request.id;
    preview.requestId = requestId;
    request.promise
      .then((result) => {
        if (preview.requestId !== requestId) {
          return;
        }
        preview.requestId = null;
        if (state.selectedUrl !== node.url) {
          return;
        }
        preview.encoding = result.encoding || '';
        preview.truncated = Boolean(result.truncated);
        preview.size = typeof result.size === 'number' ? result.size : -1;
        if (result.binary) {
          preview.status = 'binary';
          preview.lines = [];
          preview.filtered = [];
          renderPreview();
          return;
        }
        const lines = splitLines(result.content || '');
        preview.lines = lines;
        applyPreviewFilter();
        preview.status = lines.length === 0 ? 'empty' : 'ready';
        el.previewViewport.scrollTop = 0;
        el.previewViewport.scrollLeft = 0;
        renderPreview();
      })
      .catch((error) => {
        if (preview.requestId !== requestId) {
          return;
        }
        preview.requestId = null;
        if (error.code === 'cancelled') {
          if (preview.nodeUrl === node.url && preview.status === 'loading') {
            preview.status = 'idle';
            renderPreview();
          }
          return;
        }
        preview.status = 'error';
        preview.error = error.message || t('tree.loadFailed');
        renderPreview();
      });
  }

  function updatePreviewForSelection() {
    const preview = state.preview;
    if (!preview.open) {
      return;
    }
    const node = state.selectedUrl ? state.nodes.get(state.selectedUrl) : null;
    if (!node) {
      cancelPreviewRequest();
      resetPreviewData(false);
      renderPreview();
      return;
    }
    if (node.isDir) {
      cancelPreviewRequest();
      resetPreviewData(false);
      preview.status = 'folder';
      preview.nodeUrl = node.url;
      preview.nodeName = node.name;
      renderPreview();
      return;
    }
    if (!isPreviewTarget(node)) {
      cancelPreviewRequest();
      resetPreviewData(false);
      preview.status = 'unsupported';
      preview.nodeUrl = node.url;
      preview.nodeName = node.name;
      renderPreview();
      return;
    }
    if (preview.nodeUrl === node.url && (preview.status === 'ready' || preview.status === 'loading')) {
      return;
    }
    loadPreview(node);
  }

  function applySplitLayout() {
    el.treePane.style.flex = `0 0 ${(state.splitRatio * 100).toFixed(3)}%`;
    el.previewPane.style.flex = '1 1 0';
  }

  function openPreview() {
    if (state.preview.open) {
      return;
    }
    state.preview.open = true;
    el.previewPane.classList.remove('hidden');
    el.splitter.classList.remove('hidden');
    el.previewFilter.value = state.preview.filter;
    el.previewFilterClear.classList.toggle('hidden', state.preview.filter.length === 0);
    applySplitLayout();
    updatePreviewForSelection();
  }

  function closePreview(focusTreeAfter) {
    if (!state.preview.open) {
      return;
    }
    state.preview.open = false;
    cancelPreviewRequest();
    if (state.preview.status === 'loading') {
      state.preview.status = 'idle';
      state.preview.nodeUrl = null;
    }
    hideContextMenu();
    closePreviewPresetMenu(false);
    el.previewPane.classList.add('hidden');
    el.splitter.classList.add('hidden');
    el.treePane.style.flex = '';
    if (focusTreeAfter) {
      focusTree();
    }
    updateFocusedPane(document.activeElement);
  }

  function togglePreview() {
    if (state.preview.open) {
      closePreview(true);
    } else {
      openPreview();
    }
  }

  // ---------- フォーカス・モーダル ----------
  function paneOfElement(target) {
    if (target === el.treeViewport || isTreeSearchFocusTarget(target)) {
      return 'tree';
    }
    if (
      state.preview.open &&
      (target === el.previewViewport ||
        target === el.previewFilter ||
        target === el.previewPresetToggle ||
        target === el.previewPresetSettingsBtn)
    ) {
      return 'preview';
    }
    return null;
  }

  function updateFocusedPane(target) {
    const pane = paneOfElement(target);
    document.body.classList.toggle('focus-tree', pane === 'tree');
    document.body.classList.toggle('focus-preview', pane === 'preview');
  }

  function focusTree() {
    el.treeViewport.focus({ preventScroll: true });
  }

  // ツリー／プレビュー系の要素のうち、フォーカスを復元できる要素かを判定する
  function isRestorableFocusTarget(target) {
    if (!target || typeof target.focus !== 'function') {
      return false;
    }
    if (target === el.treeViewport) {
      return true;
    }
    if (target === el.treeSearchInput || target === el.treeSearchResults || target === el.treeSearchAll) {
      return state.treeSearch.open;
    }
    if (
      target === el.previewViewport ||
      target === el.previewFilter ||
      target === el.previewPresetToggle ||
      target === el.previewPresetSettingsBtn
    ) {
      return state.preview.open;
    }
    return false;
  }

  // ウィンドウが非アクティブになった際に外れたフォーカスを、復帰時に元の要素へ戻す
  function restoreFocusOnWindowFocus() {
    if (state.modal !== null) {
      return;
    }
    const active = document.activeElement;
    if (active !== null && active !== document.body) {
      return;
    }
    const target = isRestorableFocusTarget(state.lastFocusTarget) ? state.lastFocusTarget : el.treeViewport;
    target.focus({ preventScroll: true });
    updateFocusedPane(document.activeElement);
    requestImeOff();
  }

  function focusTreeIfUnfocused() {
    if (state.modal === null && (document.activeElement === document.body || document.activeElement === el.treeViewport)) {
      focusTree();
    }
  }

  function focusPreview() {
    if (state.preview.open) {
      el.previewViewport.focus({ preventScroll: true });
    } else {
      focusTree();
    }
  }

  function requestImeOff() {
    call('setImeOff', {}).catch(() => {});
  }

  function isPreviewFocused() {
    const active = document.activeElement;
    return state.preview.open && active !== null && (active === el.previewViewport || el.previewViewport.contains(active));
  }

  function presetRowElements(index) {
    const rows = Array.from(el.presetList.children).filter(
      (node) => node && node.classList && node.classList.contains('preset-row')
    );
    return rows[index] || null;
  }

  function focusPresetRow(index, kind) {
    const row = presetRowElements(index);
    if (!row) {
      return;
    }
    const children = Array.from(row.children);
    let target = children[0];
    if (kind === 'keyword') {
      target = children[1];
    } else if (kind === 'up') {
      target = children[2];
    } else if (kind === 'down') {
      target = children[3];
    } else if (kind === 'remove') {
      target = children[4];
    }
    if (target && typeof target.focus === 'function') {
      target.focus();
    }
  }

  function savePreviewPresets() {
    const presets = normalizePreviewPresets(state.settings.previewFilterPresets);
    saveSetting('previewFilterPresets', presets, false);
  }

  function renderPresetRows() {
    const presets = Array.isArray(state.settings.previewFilterPresets) ? state.settings.previewFilterPresets : [];
    el.presetList.replaceChildren();
    if (presets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'preset-empty';
      empty.textContent = t('preset.settingsEmpty');
      el.presetList.appendChild(empty);
      return;
    }
    presets.forEach((preset, index) => {
      const row = document.createElement('div');
      row.className = 'preset-row';
      row.dataset.index = String(index);

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'preset-input preset-name';
      nameInput.placeholder = t('preset.namePlaceholder');
      nameInput.value = typeof preset.name === 'string' ? preset.name : '';
      nameInput.spellcheck = false;
      nameInput.autocomplete = 'off';
      nameInput.setAttribute('aria-label', t('preset.nameAria', { index: index + 1 }));
      nameInput.addEventListener('input', () => onPresetFieldInput(index, 'name', nameInput.value));

      const keywordInput = document.createElement('input');
      keywordInput.type = 'text';
      keywordInput.className = 'preset-input preset-keyword';
      keywordInput.placeholder = t('preset.keywordPlaceholder');
      keywordInput.value = typeof preset.keyword === 'string' ? preset.keyword : '';
      keywordInput.spellcheck = false;
      keywordInput.autocomplete = 'off';
      keywordInput.setAttribute('aria-label', t('preset.keywordAria', { index: index + 1 }));
      keywordInput.addEventListener('input', () => onPresetFieldInput(index, 'keyword', keywordInput.value));

      const label = nameInput.value || t('preset.defaultName', { index: index + 1 });
      const upButton = document.createElement('button');
      upButton.type = 'button';
      upButton.className = 'preset-move preset-up';
      upButton.textContent = '↑';
      upButton.title = t('preset.moveUpTitle');
      upButton.setAttribute('aria-label', t('preset.moveUpAria', { label }));
      upButton.disabled = index === 0;
      upButton.addEventListener('click', () => movePreset(index, -1));

      const downButton = document.createElement('button');
      downButton.type = 'button';
      downButton.className = 'preset-move preset-down';
      downButton.textContent = '↓';
      downButton.title = t('preset.moveDownTitle');
      downButton.setAttribute('aria-label', t('preset.moveDownAria', { label }));
      downButton.disabled = index === presets.length - 1;
      downButton.addEventListener('click', () => movePreset(index, 1));

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'preset-remove';
      removeButton.textContent = '×';
      removeButton.title = t('preset.removeTitle');
      removeButton.setAttribute('aria-label', t('preset.removeAria', { label }));
      removeButton.addEventListener('click', () => removePreset(index));

      row.appendChild(nameInput);
      row.appendChild(keywordInput);
      row.appendChild(upButton);
      row.appendChild(downButton);
      row.appendChild(removeButton);
      el.presetList.appendChild(row);
    });
  }

  function onPresetFieldInput(index, field, value) {
    const presets = state.settings.previewFilterPresets;
    if (!Array.isArray(presets) || !presets[index]) {
      return;
    }
    presets[index][field] = value;
    savePreviewPresets();
  }

  function addPreset() {
    if (!Array.isArray(state.settings.previewFilterPresets)) {
      state.settings.previewFilterPresets = [];
    }
    state.settings.previewFilterPresets.push({ name: '', keyword: '' });
    renderPresetRows();
    focusPresetRow(state.settings.previewFilterPresets.length - 1, 'name');
  }

  function movePreset(index, delta) {
    const presets = state.settings.previewFilterPresets;
    if (!Array.isArray(presets)) {
      return;
    }
    const target = index + delta;
    if (index < 0 || index >= presets.length || target < 0 || target >= presets.length) {
      return;
    }
    const moved = presets[index];
    presets[index] = presets[target];
    presets[target] = moved;
    savePreviewPresets();
    renderPresetRows();
    const row = presetRowElements(target);
    if (!row) {
      return;
    }
    const children = Array.from(row.children);
    const upButton = children[2];
    const downButton = children[3];
    const preferred = delta < 0 ? upButton : downButton;
    const fallback = delta < 0 ? downButton : upButton;
    const focusTarget =
      preferred && !preferred.disabled ? preferred : fallback && !fallback.disabled ? fallback : children[0];
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    }
  }

  function removePreset(index) {
    const presets = state.settings.previewFilterPresets;
    if (!Array.isArray(presets) || index < 0 || index >= presets.length) {
      return;
    }
    presets.splice(index, 1);
    savePreviewPresets();
    renderPresetRows();
    if (presets.length === 0) {
      el.presetAdd.focus();
    } else {
      focusPresetRow(Math.min(index, presets.length - 1), 'name');
    }
  }

  function openPresetModal() {
    hideContextMenu();
    closePreviewPresetMenu(false);
    state.focusedBeforeModal = document.activeElement;
    el.settingsModal.classList.add('hidden');
    el.helpModal.classList.add('hidden');
    el.presetModal.classList.remove('hidden');
    el.modalOverlay.classList.remove('hidden');
    state.modal = 'presets';
    renderPresetRows();
    const presets = state.settings.previewFilterPresets;
    if (Array.isArray(presets) && presets.length > 0) {
      focusPresetRow(0, 'name');
    } else {
      el.presetAdd.focus();
    }
  }

  function openSettingsModal() {
    hideContextMenu();
    closePreviewPresetMenu(false);
    state.focusedBeforeModal = document.activeElement;
    syncSettingsForm();
    el.helpModal.classList.add('hidden');
    el.presetModal.classList.add('hidden');
    el.settingsModal.classList.remove('hidden');
    el.modalOverlay.classList.remove('hidden');
    state.modal = 'settings';
    el.setStartUrl.focus();
  }

  function openHelpModal() {
    hideContextMenu();
    closePreviewPresetMenu(false);
    state.focusedBeforeModal = document.activeElement;
    el.settingsModal.classList.add('hidden');
    el.presetModal.classList.add('hidden');
    el.helpModal.classList.remove('hidden');
    el.modalOverlay.classList.remove('hidden');
    state.modal = 'help';
    el.helpClose.focus();
  }

  function closeModal() {
    if (state.modal === null) {
      return;
    }
    const closingModal = state.modal;
    const target = state.focusedBeforeModal;
    state.focusedBeforeModal = null;
    state.modal = null;
    el.modalOverlay.classList.add('hidden');
    el.settingsModal.classList.add('hidden');
    el.helpModal.classList.add('hidden');
    el.presetModal.classList.add('hidden');
    if (closingModal === 'presets') {
      // 未入力のプリセット行は保存対象外なので、閉じる際に取り除く
      state.settings.previewFilterPresets = normalizePreviewPresets(state.settings.previewFilterPresets);
    }
    if (
      target &&
      target !== document.body &&
      target !== el.settingsBtn &&
      target !== el.helpClose &&
      document.contains(target) &&
      typeof target.focus === 'function'
    ) {
      target.focus({ preventScroll: true });
    } else if (state.preview.open && target === el.previewViewport) {
      focusPreview();
    } else {
      focusTree();
    }
  }

  // ---------- キー操作 ----------
  function onKeyDown(event) {
    const key = event.key;

    if (state.modal !== null) {
      if (key === 'Escape') {
        event.preventDefault();
        closeModal();
      }
      return;
    }

    if (previewPresetMenuOpen()) {
      if (!event.isComposing && key === 'ArrowDown') {
        event.preventDefault();
        movePreviewPresetMenu(1);
        return;
      }
      if (!event.isComposing && key === 'ArrowUp') {
        event.preventDefault();
        movePreviewPresetMenu(-1);
        return;
      }
      if (key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        commitPreviewPresetMenu();
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        closePreviewPresetMenu(true);
        return;
      }
    }

    if (contextMenuOpen()) {
      if (key === 'Escape') {
        event.preventDefault();
        hideContextMenu();
        return;
      }
      hideContextMenu();
    }

    const target = event.target;
    const ctrlGlobal = event.ctrlKey && !event.altKey && !event.metaKey;
    const altGlobal = event.altKey && !event.ctrlKey && !event.metaKey;
    if (ctrlGlobal && !event.shiftKey && key.toLowerCase() === 'f') {
      event.preventDefault();
      openTreeSearch();
      return;
    }

    if (isTreeSearchFocusTarget(target)) {
      if ((ctrlGlobal || altGlobal) && !event.shiftKey && key.toLowerCase() === 'a') {
        event.preventDefault();
        setTreeSearchAllLevels(!state.treeSearch.allLevels);
        return;
      }
      if (target === el.treeSearchAll) {
        return;
      }
      if (!event.isComposing && key === 'ArrowDown') {
        event.preventDefault();
        moveTreeSearchSelection(1);
        return;
      }
      if (!event.isComposing && key === 'ArrowUp') {
        event.preventDefault();
        moveTreeSearchSelection(-1);
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        if (state.treeSearch.query.length > 0) {
          applyTreeSearchQuery('');
        } else {
          closeTreeSearch(true);
        }
        return;
      }
      if (key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        activateTreeSearchSelection();
        return;
      }
      if (target === el.treeSearchResults && isTreeSearchTypeableKey(event)) {
        event.preventDefault();
        el.treeSearchInput.focus();
        applyTreeSearchQuery(el.treeSearchInput.value + key);
      }
      return;
    }
    if (target === el.previewFilter) {
      if (!event.isComposing && key === 'ArrowDown') {
        event.preventDefault();
        movePreviewBy(1);
        return;
      }
      if (!event.isComposing && key === 'ArrowUp') {
        event.preventDefault();
        movePreviewBy(-1);
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        if (state.preview.filter.length > 0) {
          clearPreviewFilter();
          el.previewFilter.blur();
          focusPreview();
        } else {
          closePreview(true);
        }
        return;
      }
      if (key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        el.previewFilter.blur();
        focusPreview();
      }
      return;
    }
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (event.isComposing) {
      return;
    }

    const now = performance.now();
    const ctrlOnly = event.ctrlKey && !event.altKey && !event.metaKey;
    if (ctrlOnly && !event.shiftKey && key.toLowerCase() === 'w') {
      event.preventDefault();
      state.pendingCtrlW = now;
      state.pendingG = null;
      return;
    }
    if (ctrlOnly && !event.shiftKey && key.toLowerCase() === 'c') {
      event.preventDefault();
      if (isPreviewFocused()) {
        copyCurrentLine();
      } else {
        copySelectedUrl();
      }
      return;
    }
    if (ctrlOnly && !event.shiftKey && key.toLowerCase() === 'l') {
      event.preventDefault();
      if (!isPreviewFocused()) {
        showLogSelected();
      }
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) {
      state.pendingCtrlW = null;
      return;
    }

    const pendingCtrlW = state.pendingCtrlW !== null && now - state.pendingCtrlW < G_TIMEOUT_MS;
    if (pendingCtrlW && (key === 'l' || key === 'h')) {
      state.pendingCtrlW = null;
      event.preventDefault();
      if (key === 'l') {
        if (state.preview.open) {
          focusPreview();
        }
      } else {
        focusTree();
      }
      return;
    }
    state.pendingCtrlW = null;

    const pendingG = state.pendingG !== null && now - state.pendingG < G_TIMEOUT_MS;
    if (pendingG && key === 'g') {
      state.pendingG = null;
      event.preventDefault();
      if (isPreviewFocused()) {
        movePreviewTo('top');
      } else {
        moveTreeTo('top');
      }
      return;
    }
    if (pendingG && key === 'a') {
      state.pendingG = null;
      event.preventDefault();
      openSettingsModal();
      return;
    }
    if (key === 'g' && !event.shiftKey) {
      state.pendingG = now;
      event.preventDefault();
      return;
    }
    state.pendingG = null;

    if (key === 'F10') {
      event.preventDefault();
      openSettingsModal();
      return;
    }
    if (key === '?') {
      event.preventDefault();
      openHelpModal();
      return;
    }

    if (isPreviewFocused()) {
      switch (key) {
        case 'ArrowUp':
        case 'k':
          event.preventDefault();
          movePreviewBy(-1);
          break;
        case 'ArrowDown':
        case 'j':
          event.preventDefault();
          movePreviewBy(1);
          break;
        case 'PageUp':
          event.preventDefault();
          movePreviewBy(-pageSizePreview());
          break;
        case 'PageDown':
          event.preventDefault();
          movePreviewBy(pageSizePreview());
          break;
        case 'Home':
          event.preventDefault();
          movePreviewTo('top');
          break;
        case 'End':
        case 'G':
          event.preventDefault();
          movePreviewTo('bottom');
          break;
        case '/':
          event.preventDefault();
          el.previewFilter.focus();
          el.previewFilter.select();
          break;
        case 'p':
          event.preventDefault();
          closePreview(true);
          break;
        case 'Escape':
          event.preventDefault();
          if (state.preview.filter.length > 0) {
            clearPreviewFilter();
          } else {
            closePreview(true);
          }
          break;
        case 'y':
          event.preventDefault();
          copyCurrentLine();
          break;
        default:
          break;
      }
      return;
    }

    switch (key) {
      case 'ArrowUp':
      case 'k':
        event.preventDefault();
        moveTreeBy(-1);
        break;
      case 'ArrowDown':
      case 'j':
        event.preventDefault();
        moveTreeBy(1);
        break;
      case 'ArrowRight':
      case 'l':
        event.preventDefault();
        treeExpandSelected();
        break;
      case 'ArrowLeft':
      case 'h':
        event.preventDefault();
        treeCollapseOrParent();
        break;
      case 'Enter':
        event.preventDefault();
        treeActivateSelected();
        break;
      case 'o':
        event.preventDefault();
        openSelectedInBrowser();
        break;
      case '/':
        event.preventDefault();
        openTreeSearch();
        break;
      case 'Home':
        event.preventDefault();
        moveTreeTo('top');
        break;
      case 'End':
      case 'G':
        event.preventDefault();
        moveTreeTo('bottom');
        break;
      case 'PageDown':
        event.preventDefault();
        moveTreeBy(pageSizeTree());
        break;
      case 'PageUp':
        event.preventDefault();
        moveTreeBy(-pageSizeTree());
        break;
      case 'p':
        event.preventDefault();
        togglePreview();
        break;
      case 'y':
        event.preventDefault();
        copySelectedUrl();
        break;
      default:
        break;
    }
  }

  // ---------- イベントバインド ----------
  function bindEvents() {
    el.treeViewport.addEventListener('scroll', scheduleRenderTreeWindow);
    el.treeViewport.addEventListener('click', (event) => {
      const row = event.target.closest('.tree-row');
      if (!row) {
        focusTree();
        return;
      }
      if (row.dataset.statusUrl) {
        if (row.dataset.statusKind === 'error') {
          loadDirectory(row.dataset.statusUrl, false);
        }
        focusTree();
        return;
      }
      const url = row.dataset.url;
      const node = url ? state.nodes.get(url) : null;
      if (node) {
        focusTree();
        setSelection(node.url);
        // ダブルクリックの2回目クリックでは開閉を二重に切り替えない
        if (node.isDir && !(event.detail >= 2)) {
          toggleFolder(node.url);
        }
      }
    });
    el.treeViewport.addEventListener('dblclick', (event) => {
      const row = event.target.closest('.tree-row');
      if (!row || !row.dataset.url) {
        return;
      }
      const node = state.nodes.get(row.dataset.url);
      if (!node || node.isDir) {
        return;
      }
      event.preventDefault();
      openInBrowser(node.url);
    });
    el.treeViewport.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const row = event.target.closest('.tree-row');
      if (!row || !row.dataset.url) {
        hideContextMenu();
        return;
      }
      const node = state.nodes.get(row.dataset.url);
      if (!node) {
        return;
      }
      setSelection(node.url);
      focusTree();
      showContextMenu(node, event.clientX, event.clientY);
    });

    el.treeEmpty.addEventListener('click', () => {
      if (state.root.error) {
        resetTreeAndLoad();
      } else if (!state.rootUrl) {
        openSettingsModal();
      }
    });

    el.treeSearchInput.addEventListener('input', () => {
      applyTreeSearchQuery(el.treeSearchInput.value);
    });
    el.treeSearchAll.addEventListener('change', () => {
      setTreeSearchAllLevels(el.treeSearchAll.checked);
    });
    el.treeSearchResults.addEventListener('click', (event) => {
      const row = event.target.closest('.tree-search-row');
      if (!row || row.dataset.index === undefined) {
        el.treeSearchResults.focus();
        return;
      }
      selectTreeSearchIndex(Number(row.dataset.index));
    });
    el.treeSearchResults.addEventListener('dblclick', (event) => {
      const row = event.target.closest('.tree-search-row');
      if (!row || row.dataset.index === undefined) {
        return;
      }
      event.preventDefault();
      selectTreeSearchIndex(Number(row.dataset.index));
      activateTreeSearchSelection();
    });
    el.settingsBtn.addEventListener('click', () => openSettingsModal());

    el.previewViewport.addEventListener('scroll', () => {
      window.requestAnimationFrame(renderPreviewWindow);
    });
    el.previewViewport.addEventListener('click', (event) => {
      const row = event.target.closest('.preview-line');
      if (!row) {
        focusPreview();
        return;
      }
      const index = Number(row.dataset.filteredIndex);
      focusPreview();
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        return;
      }
      if (Number.isInteger(index) && state.preview.status === 'ready' && state.preview.filtered.length > 0) {
        state.preview.cursor = Math.max(0, Math.min(state.preview.filtered.length - 1, index));
        renderPreviewWindow();
      }
    });
    el.previewViewport.addEventListener('contextmenu', (event) => {
      event.preventDefault();
    });

    el.previewFilter.addEventListener('input', () => {
      closePreviewPresetMenu(false);
      setPreviewFilterValue(el.previewFilter.value);
    });
    el.previewFilterClear.addEventListener('click', () => {
      clearPreviewFilter();
      el.previewFilter.focus();
    });
    el.previewPresetToggle.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    el.previewPresetToggle.addEventListener('click', () => {
      if (previewPresetMenuOpen()) {
        closePreviewPresetMenu(true);
        return;
      }
      if (!state.preview.open) {
        return;
      }
      openPreviewPresetMenu();
      el.previewFilter.focus();
    });
    el.previewPresetMenu.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    el.previewPresetMenu.addEventListener('click', (event) => {
      const item = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.preset-menu-item')
        : null;
      if (!item) {
        return;
      }
      selectPreviewPreset(Number(item.dataset.index));
    });
    el.previewPresetSettingsBtn.addEventListener('click', () => openPresetModal());

    // スプリッタのドラッグ
    el.splitter.addEventListener('mousedown', (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      const layoutRect = el.layout.getBoundingClientRect();
      const onMove = (moveEvent) => {
        const ratio = Math.max(0.22, Math.min(0.78, (moveEvent.clientX - layoutRect.left) / layoutRect.width));
        state.splitRatio = ratio;
        applySplitLayout();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        document.body.classList.remove('resizing');
      };
      document.body.classList.add('resizing');
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // 設定モーダル
    el.settingsClose.addEventListener('click', closeModal);
    el.helpClose.addEventListener('click', closeModal);
    el.presetClose.addEventListener('click', closeModal);
    el.presetAdd.addEventListener('click', addPreset);
    el.setLanguage.addEventListener('change', () => {
      const language = normalizeLanguage(el.setLanguage.value);
      state.settings.language = language;
      applyLanguage();
      saveSetting('language', language, false);
    });
    el.setStartUrl.addEventListener('input', () => {
      state.settings.startUrl = el.setStartUrl.value;
      saveSetting('startUrl', el.setStartUrl.value, true);
    });
    el.setUsername.addEventListener('input', () => {
      state.settings.username = el.setUsername.value;
      saveSetting('username', el.setUsername.value, true);
    });
    el.setPassword.addEventListener('input', () => {
      state.settings.password = el.setPassword.value;
      saveSetting('password', el.setPassword.value, true);
    });
    el.setExtensions.addEventListener('input', () => {
      const parsed = parseExtensions(el.setExtensions.value);
      state.settings.previewExtensions = parsed;
      saveSetting('previewExtensions', parsed, false);
      if (state.preview.open) {
        updatePreviewForSelection();
      }
    });
    el.setExtensions.addEventListener('blur', () => {
      el.setExtensions.value = (state.settings.previewExtensions || []).join(', ');
    });
    el.setMaxKb.addEventListener('input', () => {
      const raw = el.setMaxKb.value.trim();
      if (!/^\d+$/.test(raw)) {
        setMaxHint(t('settings.maxHint.invalid'), true);
        return;
      }
      const kb = Number(raw);
      if (!Number.isInteger(kb) || kb < 1 || kb > 65536) {
        setMaxHint(t('settings.maxHint.invalid'), true);
        return;
      }
      setMaxHint(t('settings.maxHint.default'), false);
      state.settings.previewMaxBytes = kb * 1024;
      saveSetting('previewMaxBytes', state.settings.previewMaxBytes, false);
      schedulePreviewReload();
    });

    // コンテキストメニューとプリセットのドロップダウンを閉じる
    document.addEventListener('mousedown', (event) => {
      if (contextMenuOpen() && !el.contextMenu.contains(event.target)) {
        hideContextMenu();
      }
      if (
        previewPresetMenuOpen() &&
        !el.previewPresetMenu.contains(event.target) &&
        !el.previewPresetToggle.contains(event.target)
      ) {
        closePreviewPresetMenu(false);
      }
    }, true);
    window.addEventListener('blur', () => {
      hideContextMenu();
      closePreviewPresetMenu(false);
    });
    window.addEventListener('focus', restoreFocusOnWindowFocus);
    window.addEventListener('resize', () => {
      hideContextMenu();
      closePreviewPresetMenu(false);
    });
    window.addEventListener('resize', scheduleRenderTreeWindow);

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', (event) => {
      const target = event.target;
      if (paneOfElement(target) !== null) {
        state.lastFocusTarget = target;
      }
      updateFocusedPane(target);
      if (
        isTreeSearchFocusTarget(target) ||
        target === el.previewFilter ||
        target === el.treeViewport ||
        target === el.previewViewport
      ) {
        requestImeOff();
      }
    });
    document.addEventListener('focusout', (event) => {
      const target = event.target;
      updateFocusedPane(event.relatedTarget || null);
      if (isTreeSearchFocusTarget(target) || target === el.previewFilter) {
        requestImeOff();
      }
    });
  }

  // ---------- 初期化 ----------
  async function init() {
    bindEvents();
    applyStaticTranslations();
    if (!webview) {
      showTreeEmpty(t('init.noWebViewTitle'), t('init.noWebViewSub'));
      return;
    }
    try {
      const rawSettings = await call('getSettings', {});
      mergeSettings(rawSettings || {});
      applyStaticTranslations();
      syncSettingsForm();
      try {
        const availability = await call('getTortoiseProcAvailability', {});
        state.tortoiseAvailable = Boolean(availability && availability.available);
      } catch (_error) {
        state.tortoiseAvailable = false;
      }
      if (!state.settings.startUrl.trim()) {
        resetTreeAndLoad();
        openSettingsModal();
      } else {
        resetTreeAndLoad();
        focusTree();
      }
    } catch (error) {
      showTreeEmpty(t('init.settingsLoadFailedTitle'), error.message || String(error));
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
