'use strict';

// フロントエンドテスト用の最小限のDOMモック
class FakeClassList {
  constructor(initialClassName) {
    this.tokens = new Set(
      String(initialClassName || '')
        .split(/\s+/)
        .filter(Boolean)
    );
  }

  add(...names) {
    for (const name of names) {
      if (name) {
        this.tokens.add(name);
      }
    }
  }

  remove(...names) {
    for (const name of names) {
      this.tokens.delete(name);
    }
  }

  contains(name) {
    return this.tokens.has(name);
  }

  toggle(name, force) {
    if (force === undefined) {
      if (this.tokens.has(name)) {
        this.tokens.delete(name);
        return false;
      }
      this.tokens.add(name);
      return true;
    }
    if (force) {
      this.tokens.add(name);
      return true;
    }
    this.tokens.delete(name);
    return false;
  }

  toString() {
    return [...this.tokens].join(' ');
  }
}

class FakeElement {
  constructor(ownerDocument, tagName, id, className) {
    this.ownerDocument = ownerDocument;
    this.tagName = String(tagName || 'div').toUpperCase();
    this.id = id || '';
    this.classList = new FakeClassList(className);
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.value = '';
    this.title = '';
    this.textContent = '';
    this.innerHTMLValue = '';
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.clientWidth = 800;
    this.clientHeight = 600;
  }

  get className() {
    return this.classList.toString();
  }

  set className(value) {
    this.classList = new FakeClassList(value);
  }

  get innerHTML() {
    return this.innerHTMLValue;
  }

  set innerHTML(value) {
    this.innerHTMLValue = String(value);
  }

  get firstChild() {
    return this.children.length > 0 ? this.children[0] : null;
  }

  appendChild(child) {
    if (child && child.isFragment) {
      for (const fragmentChild of child.children.slice()) {
        this.appendChild(fragmentChild);
      }
      child.children = [];
      return child;
    }
    if (child) {
      child.parentNode = this;
      this.children.push(child);
    }
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    this.children = [];
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  contains(node) {
    if (node === this) {
      return true;
    }
    for (const child of this.children) {
      if (child === node) {
        return true;
      }
      if (child && typeof child.contains === 'function' && child.contains(node)) {
        return true;
      }
    }
    return false;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) {
      return;
    }
    const index = list.indexOf(listener);
    if (index >= 0) {
      list.splice(index, 1);
    }
  }

  dispatchEvent(event) {
    const list = this.listeners.get(event.type);
    if (!list) {
      return true;
    }
    for (const listener of list.slice()) {
      listener(event);
    }
    return true;
  }

  focus() {
    const doc = this.ownerDocument;
    const previous = doc.activeElement;
    if (previous === this) {
      return;
    }
    if (previous && previous !== doc.body) {
      this.dispatchFocusEvent('focusout', previous, this);
    }
    doc.setActiveElement(this);
    this.dispatchFocusEvent('focusin', this, previous === doc.body ? null : previous);
  }

  blur() {
    const doc = this.ownerDocument;
    if (doc.activeElement !== this) {
      return;
    }
    this.dispatchFocusEvent('focusout', this, null);
    doc.blurElement(this);
  }

  dispatchFocusEvent(type, target, relatedTarget) {
    const event = {
      type,
      target,
      currentTarget: target,
      relatedTarget,
      preventDefault() {},
      stopPropagation() {},
    };
    target.dispatchEvent(event);
    this.ownerDocument.dispatchEvent(event);
  }

  select() {}

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'id') {
      this.id = String(value);
    } else if (name === 'class') {
      this.className = String(value);
    }
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  closest(selector) {
    if (!selector || !selector.startsWith('.')) {
      return null;
    }
    const className = selector.slice(1);
    let current = this;
    while (current) {
      if (current.classList && current.classList.contains(className)) {
        return current;
      }
      current = current.parentNode;
    }
    return null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 120, height: 24, right: 120, bottom: 24 };
  }
}

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.elements = new Map();
    this.body = new FakeElement(this, 'body', '', '');
    this.documentElement = new FakeElement(this, 'html', '', '');
    this.documentElement.lang = '';
    this.activeElement = this.body;
  }

  setActiveElement(element) {
    this.activeElement = element;
  }

  blurElement(element) {
    if (this.activeElement === element) {
      this.activeElement = this.body;
    }
  }

  registerElement(id, tagName, className) {
    const element = new FakeElement(this, tagName, id, className);
    element.parentNode = this.body;
    this.body.children.push(element);
    this.elements.set(id, element);
    return element;
  }

  getElementById(id) {
    if (!this.elements.has(id)) {
      this.registerElement(id, 'div', '');
    }
    return this.elements.get(id);
  }

  createElement(tagName) {
    return new FakeElement(this, tagName, '', '');
  }

  createDocumentFragment() {
    return {
      isFragment: true,
      children: [],
      appendChild(child) {
        this.children.push(child);
        return child;
      },
    };
  }

  createTextNode(text) {
    return {
      nodeType: 3,
      textContent: String(text),
      children: [],
      contains() {
        return false;
      },
    };
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) {
      return;
    }
    const index = list.indexOf(listener);
    if (index >= 0) {
      list.splice(index, 1);
    }
  }

  dispatchEvent(event) {
    const list = this.listeners.get(event.type);
    if (!list) {
      return true;
    }
    for (const listener of list.slice()) {
      listener(event);
    }
    return true;
  }

  contains(node) {
    return node === this.body || this.body.contains(node);
  }
}

module.exports = { FakeDocument, FakeElement };
