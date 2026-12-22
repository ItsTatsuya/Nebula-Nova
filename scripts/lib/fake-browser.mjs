// A small, deliberately strict model of the Firefox chrome APIs that
// js/nebula.uc.js touches: preferences with observers, elements with
// listeners and attributes, observers, timers and the style-sheet service.
// It exists so properties can check what the script leaves behind.
// It does not model layout, the compositor, or native widgets.

import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "../..");
export const script = readFileSync(path.join(root, "js/nebula.uc.js"), "utf8");
export const preferences = JSON.parse(
  readFileSync(path.join(root, "preferences.json"), "utf8"),
);

export const MODULES = [
  "NebulaPolyfillModule",
  "NebulaGradientSliderModule",
  "NebulaMediaCoverArtModule",
  "NebulaMediaHeightModule",
  "NebulaMenuModule",
  "NebulaCtrlTabDualBackgroundModule",
  "NebulaSearchSuggestionsModule",
  "NebulaPopupBlurModule",
  "NebulaSettingsPageModule",
];

const PREF_STRING = 32;
const PREF_INT = 64;
const PREF_BOOL = 128;
const typeOf = (v) =>
  typeof v === "string"
    ? PREF_STRING
    : typeof v === "number"
      ? PREF_INT
      : typeof v === "boolean"
        ? PREF_BOOL
        : 0;

export function makePrefs({ user = {}, defaults = {} } = {}) {
  const userValues = new Map(Object.entries(user));
  const defaultValues = new Map(Object.entries(defaults));
  const observers = [];
  const writes = [];
  const notify = (name) => {
    for (const { prefix, observer } of [...observers])
      if (name.startsWith(prefix))
        observer.observe(null, "nsPref:changed", name);
  };
  const get = (type) => (name, fallback) => {
    const value = userValues.has(name)
      ? userValues.get(name)
      : defaultValues.get(name);
    if (value === undefined) {
      if (fallback === undefined)
        throw new Error(`NS_ERROR_UNEXPECTED ${name}`);
      return fallback;
    }
    // Firefox throws when a pref is read with the wrong type.
    if (typeOf(value) !== type) throw new Error(`NS_ERROR_UNEXPECTED ${name}`);
    return value;
  };
  const set = (type) => (name, value) => {
    const existing = userValues.has(name)
      ? userValues.get(name)
      : defaultValues.get(name);
    if (existing !== undefined && typeOf(existing) !== type)
      throw new Error(`NS_ERROR_UNEXPECTED type change ${name}`);
    writes.push({ op: "set", name, value });
    const changed = userValues.get(name) !== value;
    userValues.set(name, value);
    if (changed) notify(name);
  };
  const setDefault = (type) => (name, value) => {
    const existing = defaultValues.get(name);
    if (existing !== undefined && typeOf(existing) !== type)
      throw new Error(`NS_ERROR_UNEXPECTED default type change ${name}`);
    if (type === PREF_INT && !Number.isInteger(value))
      throw new Error(`setIntPref(${name}) with non-integer ${value}`);
    defaultValues.set(name, value);
  };
  return {
    PREF_STRING,
    PREF_INT,
    PREF_BOOL,
    userValues,
    defaultValues,
    observers,
    writes,
    effective: (name) =>
      userValues.has(name) ? userValues.get(name) : defaultValues.get(name),
    getPrefType: (name) =>
      typeOf(
        userValues.has(name) ? userValues.get(name) : defaultValues.get(name),
      ),
    prefHasUserValue: (name) => userValues.has(name),
    getBoolPref: get(PREF_BOOL),
    getIntPref: get(PREF_INT),
    getStringPref: get(PREF_STRING),
    setBoolPref: set(PREF_BOOL),
    setIntPref: set(PREF_INT),
    setStringPref: set(PREF_STRING),
    clearUserPref(name) {
      writes.push({ op: "clear", name });
      if (userValues.delete(name)) notify(name);
    },
    getDefaultBranch: () => ({
      setBoolPref: setDefault(PREF_BOOL),
      setIntPref: setDefault(PREF_INT),
      setStringPref: setDefault(PREF_STRING),
    }),
    addObserver(prefix, observer) {
      observers.push({ prefix, observer });
    },
    removeObserver(prefix, observer) {
      const i = observers.findIndex(
        (o) => o.prefix === prefix && o.observer === observer,
      );
      if (i >= 0) observers.splice(i, 1);
    },
  };
}

function makeStyle() {
  const custom = new Map();
  return Object.assign(Object.create(null), {
    _custom: custom,
    setProperty: (name, value) => custom.set(name, value),
    removeProperty: (name) => custom.delete(name),
    getPropertyValue: (name) => custom.get(name) ?? "",
  });
}

export class FakeElement {
  constructor(env, localName, id = "") {
    this._env = env;
    this.localName = localName;
    this.nodeType = 1;
    this.id = id;
    this.attrs = new Map();
    this.listeners = [];
    this.style = makeStyle();
    this.children = [];
    this.parentNode = null;
    this._classes = new Set();
    const classes = this._classes;
    this.classList = {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, force = !classes.has(n)) => (
        force ? classes.add(n) : classes.delete(n),
        force
      ),
    };
    env.elements.add(this);
  }
  get className() {
    return [...this._classes].join(" ");
  }
  set className(value) {
    this._classes.clear();
    String(value)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((n) => this._classes.add(n));
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(value) {
    this.toggleAttribute("hidden", value);
  }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this._env.document.documentElement;
  }
  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    this._env.mutate(this, { type: "attributes", attributeName: name });
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  removeAttribute(name) {
    if (this.attrs.delete(name))
      this._env.mutate(this, { type: "attributes", attributeName: name });
  }
  toggleAttribute(name, force) {
    const on = force === undefined ? !this.attrs.has(name) : !!force;
    if (on !== this.attrs.has(name)) {
      on ? this.attrs.set(name, "") : this.attrs.delete(name);
      this._env.mutate(this, { type: "attributes", attributeName: name });
    }
    return on;
  }
  addEventListener(type, handler, options) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    if (
      !this.listeners.some(
        (l) =>
          l.type === type && l.handler === handler && l.capture === capture,
      )
    )
      this.listeners.push({ type, handler, capture, once: !!options?.once });
  }
  removeEventListener(type, handler, options) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    this.listeners = this.listeners.filter(
      (l) =>
        !(l.type === type && l.handler === handler && l.capture === capture),
    );
  }
  dispatch(type, init = {}) {
    const event = { type, target: this, ...init };
    for (const l of [...this.listeners].filter((l) => l.type === type)) {
      if (l.once) this.removeEventListener(type, l.handler, l.capture);
      const r =
        typeof l.handler === "function"
          ? l.handler(event)
          : l.handler.handleEvent(event);
      if (r?.then) this._env.pending.add(r);
    }
  }
  append(...nodes) {
    for (const n of nodes) {
      n.parentNode?._detach(n);
      n.parentNode = this;
      this.children.push(n);
    }
    this._env.mutate(this, {
      type: "childList",
      addedNodes: nodes,
      removedNodes: [],
    });
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  prepend(...nodes) {
    for (const n of nodes.reverse()) {
      n.parentNode?._detach(n);
      n.parentNode = this;
      this.children.unshift(n);
    }
    this._env.mutate(this, {
      type: "childList",
      addedNodes: nodes,
      removedNodes: [],
    });
  }
  _detach(node) {
    this.children = this.children.filter((c) => c !== node);
    node.parentNode = null;
    this._env.mutate(this, {
      type: "childList",
      addedNodes: [],
      removedNodes: [node],
    });
  }
  before(node) {
    const parent = this.parentNode;
    node.parentNode?._detach(node);
    node.parentNode = parent;
    parent.children.splice(parent.children.indexOf(this), 0, node);
    this._env.mutate(parent, {
      type: "childList",
      addedNodes: [node],
      removedNodes: [],
    });
  }
  remove() {
    this.parentNode?._detach(this);
  }
  *descendants() {
    for (const c of this.children) {
      yield c;
      yield* c.descendants();
    }
  }
  // Only the simple selectors the script uses are understood.
  matches(selector) {
    return selector.split(",").some((part) => {
      const s = part.trim();
      const m = /^([a-z-]*)((?:[#.][\w-]+)*)$/i.exec(s);
      if (!m) return false;
      if (m[1] && m[1] !== this.localName) return false;
      for (const [, kind, name] of m[2].matchAll(/([#.])([\w-]+)/g))
        if (kind === "#" ? this.id !== name : !this._classes.has(name))
          return false;
      return true;
    });
  }
  querySelectorAll(selector) {
    return [...this.descendants()].filter((e) => e.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  checkVisibility() {
    return !this.hasAttribute("hidden");
  }
  getBoundingClientRect() {
    return this.rect ?? { top: 0, left: 0, width: 0, height: 0 };
  }
}

/** Builds a fresh window with the script's modules loaded but not started. */
export function makeEnv({
  prefs = makePrefs(),
  cssSupports,
  gBrowser = true,
} = {}) {
  const env = {
    elements: new Set(),
    mutationObservers: new Set(),
    resizeObservers: new Set(),
    timers: new Map(),
    frames: new Map(),
    pending: new Set(),
    sheets: new Set(),
    obsObservers: new Set(),
    logs: [],
    prefs,
    nextId: 1,
  };
  env.mutate = (target, record) => {
    for (const mo of env.mutationObservers) mo._record(target, record);
  };
  const documentElement = new FakeElement(env, "html", "main-window");
  const document = {
    documentElement,
    readyState: "complete",
    listeners: [],
    getElementById: (id) =>
      id === documentElement.id
        ? documentElement
        : ([...documentElement.descendants()].find((e) => e.id === id) ?? null),
    querySelector: (s) =>
      s.startsWith("#")
        ? document.getElementById(s.slice(1))
        : documentElement.querySelector(s),
    querySelectorAll: (s) => documentElement.querySelectorAll(s),
    createElement: (tag) => new FakeElement(env, tag),
    createElementNS: (_ns, tag) => {
      if (tag === "canvas")
        return env.makeCanvas?.() ?? new FakeElement(env, tag);
      return new FakeElement(env, tag);
    },
  };
  // document is an event target too.
  for (const k of ["addEventListener", "removeEventListener", "dispatch"])
    document[k] = FakeElement.prototype[k];
  document._env = env;
  env.document = document;

  const el = (tag, id, parent = documentElement) => {
    const e = new FakeElement(env, tag, id);
    parent.append(e);
    return e;
  };
  env.el = el;
  env.toolbox = el("toolbox", "navigator-toolbox");
  env.browser = el("hbox", "browser");
  env.ctrlTabPanel = el("panel", "ctrlTab-panel");
  env.mediaToolbar = el("toolbar", "zen-media-controls-toolbar");

  if (gBrowser) {
    const tabContainer = el("tabs", "tabbrowser-tabs");
    env.gBrowser = { tabContainer, selectedTab: null, browsers: [] };
  }

  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.queue = [];
    }
    observe(target, options) {
      this.targets.push({ target, options });
      env.mutationObservers.add(this);
    }
    disconnect() {
      this.targets = [];
      env.mutationObservers.delete(this);
    }
    _record(target, record) {
      const watching = this.targets.some(({ target: t, options }) => {
        let node = target;
        const inScope =
          node === t ||
          (options.subtree && [...t.descendants()].includes(node));
        if (!inScope) return false;
        if (record.type === "attributes")
          return (
            options.attributes !== false &&
            (options.attributes || options.attributeFilter) &&
            (!options.attributeFilter ||
              options.attributeFilter.includes(record.attributeName))
          );
        return !!options.childList;
      });
      if (!watching) return;
      this.queue.push({ target, ...record });
      if (this.queue.length === 1)
        queueMicrotask(() => {
          const records = this.queue.splice(0);
          if (env.mutationObservers.has(this) && records.length)
            this.callback(records, this);
        });
    }
  }
  class ResizeObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      env.resizeObservers.add(this);
    }
    unobserve() {}
    disconnect() {
      env.resizeObservers.delete(this);
    }
  }

  const sheetService = {
    USER_SHEET: 1,
    loadAndRegisterSheet: (uri) => env.sheets.add(uri.spec),
    unregisterSheet: (uri) => {
      if (!env.sheets.delete(uri.spec)) throw new Error("not registered");
    },
    sheetRegistered: (uri) => env.sheets.has(uri.spec),
  };

  const context = {
    console: {
      log: (m) => env.logs.push(["log", m]),
      warn: (m) => env.logs.push(["warn", m]),
      error: (m) => env.logs.push(["error", m]),
    },
    document,
    location: { reload() {} },
    MutationObserver,
    ResizeObserver,
    setTimeout: (callback, delay = 0) => {
      const id = env.nextId++;
      env.timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: (id) => env.timers.delete(id),
    requestAnimationFrame: (callback) => {
      const id = env.nextId++;
      env.frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => env.frames.delete(id),
    getComputedStyle: (e) => ({
      display: e?.hasAttribute("hidden") ? "none" : "block",
      visibility: "visible",
    }),
    scrollX: 0,
    scrollY: 0,
    Services: {
      prefs,
      dirsvc: { get: () => ({ path: "profile/chrome" }) },
      io: { newURI: (spec) => ({ spec }) },
      wm: { getEnumerator: () => env.otherWindows ?? [] },
      obs: {
        addObserver: (o, topic) =>
          env.obsObservers.add(`${topic}`) && (env.obs = o),
        removeObserver: (_o, topic) => env.obsObservers.delete(topic),
      },
    },
    IOUtils: {
      readJSON: () => env.readJSON?.() ?? Promise.resolve(preferences),
    },
    PathUtils: {
      join: (...parts) => parts.join("/"),
      toFileURI: (p) => `file:///${p}`,
    },
    Cc: {
      "@mozilla.org/content/style-sheet-service;1": {
        getService: () => sheetService,
      },
      "@mozilla.org/chrome/chrome-registry;1": {
        getService: () => ({ convertChromeURL: (uri) => uri }),
      },
    },
    Ci: { nsIFile: {}, nsIStyleSheetService: {} },
    CSS: { supports: cssSupports ?? ((_p, v) => !!v && !/invalid/.test(v)) },
    ChromeUtils: { importESModule: () => ({ Services: context.Services }) },
    URL,
    queueMicrotask,
    encodeURIComponent,
    decodeURIComponent,
    gBrowser: env.gBrowser,
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  for (const k of ["addEventListener", "removeEventListener", "dispatch"])
    context[k] = FakeElement.prototype[k];
  context.listeners = [];
  context._env = env;

  // Expose the module classes; skip registration so each check starts them.
  vm.runInContext(
    script.replace(
      "// Register Nebula Modules",
      `globalThis.__classes = { ${MODULES.join(", ")} }; return; // Register Nebula Modules`,
    ),
    context,
  );
  env.window = context;
  env.classes = context.__classes;
  env.Nebula = context.Nebula;

  /** Runs every queued microtask and any pending promises. */
  env.settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setImmediate(r));
    }
  };
  /** Fires one timer (the earliest-delay one when `pick` is omitted). */
  env.fireTimer = async (pick) => {
    const entries = [...env.timers];
    if (!entries.length) return false;
    const [id, timer] =
      typeof pick === "number"
        ? entries[pick % entries.length]
        : entries.sort((a, b) => a[1].delay - b[1].delay)[0];
    env.timers.delete(id);
    const r = timer.callback();
    if (r?.then) env.pending.add(r);
    await env.settle();
    return true;
  };
  env.fireFrames = async () => {
    const frames = [...env.frames];
    env.frames.clear();
    for (const [, cb] of frames) cb(0);
    await env.settle();
  };
  /** Everything a module may have attached that destroy() must undo. */
  env.residue = () => {
    const all = [
      documentElement,
      ...documentElement.descendants(),
      document,
      context,
    ];
    const out = [];
    for (const e of all) {
      for (const l of e.listeners ?? [])
        out.push(`listener ${l.type} on ${e.id || e.localName || "window"}`);
    }
    for (const e of [documentElement, ...documentElement.descendants()]) {
      for (const name of e.attrs.keys())
        if (name.startsWith("nebula-"))
          out.push(`attribute ${name} on ${e.id || e.localName}`);
      for (const name of e.style._custom.keys())
        if (name.startsWith("--nebula-"))
          out.push(`style ${name} on ${e.id || e.localName}`);
      for (const c of e._classes)
        if (/^nebula-|^Nebula-/.test(c))
          out.push(`class ${c} on ${e.id || e.localName}`);
      if (/^nebula-/.test(e.id)) out.push(`element #${e.id}`);
    }
    for (const o of prefs.observers) out.push(`pref observer ${o.prefix}`);
    if (env.mutationObservers.size)
      out.push(`${env.mutationObservers.size} MutationObserver(s)`);
    if (env.resizeObservers.size)
      out.push(`${env.resizeObservers.size} ResizeObserver(s)`);
    if (env.timers.size) out.push(`${env.timers.size} timer(s)`);
    for (const topic of env.obsObservers)
      out.push(`observer-service topic ${topic}`);
    for (const spec of env.sheets)
      if (!spec.endsWith("better-pdf.css"))
        out.push(`sheet ${spec.slice(0, 40)}`);
    return out;
  };
  return env;
}
