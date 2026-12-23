'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { FakeDocument } = require('./fake-dom.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INDEX_HTML = fs.readFileSync(path.join(REPO_ROOT, 'web', 'index.html'), 'utf8');
const I18N_SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'web', 'i18n.js'), 'utf8');
const APP_SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'web', 'app.js'), 'utf8');

const DEFAULT_SETTINGS = {
  startUrl: 'https://example.com/repo/',
  username: '',
  password: '',
  language: 'ja',
  previewExtensions: ['.txt'],
  previewMaxBytes: 2 * 1024 * 1024,
  previewFilterPresets: [],
};

// index.html に定義された要素のID・タグ・初期クラスを読み取る
function parseElementDeclarations(html) {
  const declarations = new Map();
  const tagPattern = /<([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*?)>/g;
  let tagMatch = tagPattern.exec(html);
  while (tagMatch !== null) {
    const tagName = tagMatch[1];
    const attributes = {};
    const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"/g;
    let attrMatch = attrPattern.exec(tagMatch[2]);
    while (attrMatch !== null) {
      attributes[attrMatch[1]] = attrMatch[2];
      attrMatch = attrPattern.exec(tagMatch[2]);
    }
    if (attributes.id) {
      declarations.set(attributes.id, {
        tagName,
        className: attributes.class || '',
      });
    }
    tagMatch = tagPattern.exec(html);
  }
  return declarations;
}

const ELEMENT_DECLARATIONS = parseElementDeclarations(INDEX_HTML);

class FakeWebview {
  constructor(handler) {
    this.handler = handler;
    this.listeners = [];
  }

  addEventListener(type, listener) {
    if (type === 'message') {
      this.listeners.push(listener);
    }
  }

  postMessage(raw) {
    const request = JSON.parse(raw);
    queueMicrotask(() => {
      this.handler(request, (response) => this.respond(request.id, response));
    });
  }

  respond(id, response) {
    const message =
      response && response.error ? { id, error: response.error } : { id, result: response ? response.result : null };
    const event = { data: JSON.stringify(message) };
    for (const listener of this.listeners.slice()) {
      listener(event);
    }
  }
}

function dispatchElementEvent(element, type, eventInit) {
  const event = Object.assign(
    {
      type,
      target: element,
      currentTarget: element,
      preventDefault() {},
      stopPropagation() {},
    },
    eventInit || {}
  );
  element.dispatchEvent(event);
  return event;
}

function createAppHarness(options) {
  const config = options || {};
  const document = new FakeDocument();
  for (const [id, declaration] of ELEMENT_DECLARATIONS) {
    document.registerElement(id, declaration.tagName, declaration.className);
  }

  const settings = Object.assign({}, DEFAULT_SETTINGS, config.settings || {});
  const settingsError = config.settingsError || null;
  const tortoiseAvailable = Boolean(config.tortoiseAvailable);
  const holdMethods = new Set(config.holdMethods || ['listDirectory']);
  const pendingRequests = [];
  const requests = [];
  const windowListeners = new Map();

  const windowObject = {
    document,
    innerWidth: 1024,
    innerHeight: 768,
    setTimeout: (fn, ms, ...args) => setTimeout(fn, ms, ...args),
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
    getSelection: () => ({ isCollapsed: true }),
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) {
        windowListeners.set(type, []);
      }
      windowListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = windowListeners.get(type);
      if (!list) {
        return;
      }
      const index = list.indexOf(listener);
      if (index >= 0) {
        list.splice(index, 1);
      }
    },
    chrome: null,
  };

  const webview = new FakeWebview((request, respond) => {
    requests.push(request);
    if (holdMethods.has(request.method)) {
      pendingRequests.push({ request, respond });
      return;
    }
    if (request.method === 'getSettings') {
      if (settingsError) {
        respond({ error: { message: settingsError, code: 'error' } });
      } else {
        respond({ result: settings });
      }
      return;
    }
    if (request.method === 'getTortoiseProcAvailability') {
      respond({ result: { available: tortoiseAvailable } });
      return;
    }
    respond({ result: null });
  });
  windowObject.chrome = { webview };

  const sandbox = {
    window: windowObject,
    document,
    performance: { now: () => Date.now() },
    setTimeout: windowObject.setTimeout,
    clearTimeout: windowObject.clearTimeout,
    console,
  };
  vm.runInNewContext(I18N_SOURCE, sandbox, { filename: path.join('web', 'i18n.js') });
  vm.runInNewContext(APP_SOURCE, sandbox, { filename: path.join('web', 'app.js') });

  async function flush(rounds) {
    const count = rounds === undefined ? 4 : rounds;
    for (let i = 0; i < count; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  async function waitFor(predicate, timeoutMs) {
    const limit = timeoutMs === undefined ? 1000 : timeoutMs;
    const startedAt = Date.now();
    while (!predicate()) {
      if (Date.now() - startedAt > limit) {
        throw new Error('waitFor timed out');
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  function findPendingIndex(method) {
    return pendingRequests.findIndex((entry) => entry.request.method === method);
  }

  function dispatchWindowEvent(type, eventInit) {
    const event = Object.assign(
      {
        type,
        target: windowObject,
        currentTarget: windowObject,
        preventDefault() {},
        stopPropagation() {},
      },
      eventInit || {}
    );
    const list = windowListeners.get(type);
    if (list) {
      for (const listener of list.slice()) {
        listener(event);
      }
    }
    return event;
  }

  return {
    document,
    window: windowObject,
    pending: pendingRequests,
    requests,
    dispatchWindowEvent,
    getElement(id) {
      return document.getElementById(id);
    },
    async start() {
      document.dispatchEvent({
        type: 'DOMContentLoaded',
        target: document,
        preventDefault() {},
        stopPropagation() {},
      });
      await flush();
    },
    async waitForPending(method) {
      await waitFor(() => findPendingIndex(method) >= 0);
    },
    async respondTo(method, response) {
      await this.waitForPending(method);
      const index = findPendingIndex(method);
      const entry = pendingRequests[index];
      pendingRequests.splice(index, 1);
      entry.respond(response);
      await flush();
    },
    flush,
    waitFor,
    dispatchElementEvent,
  };
}

module.exports = { createAppHarness, dispatchElementEvent };
