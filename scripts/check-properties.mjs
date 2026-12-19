// Property tests for js/nebula.uc.js. Each property generalises a bug that
// was fixed in this project's history (see the commit named in each block),
// so the fix is checked against many generated inputs instead of one example.
//
//   node scripts/check-properties.mjs          (random seed, printed on failure)
//   SEED=123 node scripts/check-properties.mjs (replay a failure)
//   RUNS=2000 node scripts/check-properties.mjs

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { gen, property, results, BASE_SEED } from "./lib/pbt.mjs";
import {
  FakeElement,
  MODULES,
  makeEnv,
  makePrefs,
  preferences,
} from "./lib/fake-browser.mjs";

const RUNS = Number(process.env.RUNS ?? 150);
const fields = preferences.filter((e) => e.property);
const stringFields = fields.filter((e) => e.type === "string");
const fontOptions = fields
  .find((e) => e.property === "nebula-ui-font")
  .options.map((o) => o.value);

// css-tree's grammar stands in for CSS.supports. Like Gecko's parser it
// accepts an unclosed comment or string at the end of a value.
const require = createRequire(import.meta.url);
let csstree = null;
try {
  csstree = require("css-tree");
} catch {
  console.warn("css-tree unavailable; CSS validity properties are skipped.");
}
const cssSupports = (property, value) => {
  try {
    const ast = csstree.parse(value, { context: "value" });
    return !csstree.lexer.matchProperty(property, ast).error;
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------
// Lifecycle: destroy() must undo init() whatever happened in between.
// Generalises aaada4b "Fix Nebula theme runtime and animation issues" and the
// reload path (window.Nebula.destroy() before a re-run of the script).

function installZenGlobals(env) {
  const w = env.window;
  class ThemePicker {
    blendWithWhiteOverlay(color, opacity) {
      return `original(${color},${opacity})`;
    }
  }
  w.gZenThemePicker = new ThemePicker();
  env.originalBlend = ThemePicker.prototype.blendWithWhiteOverlay;
  env.themePickerProto = ThemePicker.prototype;
  env.slider = env.el("input", "PanelUI-zen-gradient-generator-opacity");
  env.slider.value = "50";
  const activate = function () {
    const card = new FakeElement(env, "hbox");
    card.className = "zen-media-card";
    env.mediaToolbar.append(card);
    return "activated";
  };
  w.gZenMediaController = { activateMediaControls: activate };
  env.originalActivate = activate;
  env.popup = env.el("menupopup", "contentAreaContextMenu");
  env.popup.state = "open";
  for (let i = 0; i < 4; i++)
    env.popup.append(new FakeElement(env, "menuitem"));
}

const lifecycleOp = gen.pick([
  "timer",
  "frames",
  "popupshowing",
  "popuphidden",
  "toggleMenuPref",
  "toggleGlow",
  "compact",
  "slider",
  "media",
  "ctrltab",
]);

async function runOp(env, op) {
  const doc = env.document;
  switch (op) {
    case "timer":
      return env.fireTimer(0);
    case "frames":
      return env.fireFrames();
    case "popupshowing":
    case "popuphidden":
      env.popup.state = op === "popupshowing" ? "open" : "closed";
      doc.dispatch(op, { target: env.popup });
      return env.settle();
    case "toggleMenuPref":
      env.prefs.setBoolPref(
        "nebula-disable-menu-animations",
        !env.prefs.getBoolPref("nebula-disable-menu-animations", false),
      );
      return env.settle();
    case "toggleGlow":
      env.prefs.setIntPref(
        "nebula-active-tab-glow",
        (env.prefs.getIntPref("nebula-active-tab-glow", 0) + 1) % 3,
      );
      return env.settle();
    case "compact":
      env.document.documentElement.setAttribute(
        "zen-compact-mode",
        String(Math.random() < 0.5),
      );
      return env.settle();
    case "slider":
      env.slider.value = env.slider.value === "0" ? "50" : "0";
      env.slider.dispatch("input");
      doc.dispatch("popupshowing", { target: env.popup });
      return env.settle();
    case "media":
      env.window.gZenMediaController.activateMediaControls(
        {
          getMetadata: () => ({}),
          addEventListener() {},
          removeEventListener() {},
        },
        { currentURI: { spec: "https://example.com" } },
      );
      return env.settle();
    case "ctrltab":
      env.ctrlTabPanel.rect = { top: 10, left: 10, width: 300, height: 200 };
      env.ctrlTabPanel.dispatch("popupshown");
      return env.settle();
  }
}

await property(
  "every module: destroy() at any point leaves no listeners, observers, timers, attributes or patches",
  gen.record({
    module: gen.pick(MODULES),
    before: gen.array(lifecycleOp, 0, 8),
    after: gen.array(lifecycleOp, 0, 6),
    lateGlobals: gen.bool(),
  }),
  async ({ module, before, after, lateGlobals }) => {
    const env = makeEnv({
      prefs: makePrefs({ user: { "nebula-active-tab-glow": 2 } }),
      gBrowser: !lateGlobals,
    });
    if (!lateGlobals) installZenGlobals(env);
    const instance = new env.classes[module]();
    const started = instance.init?.();
    if (started?.then) env.pending.add(started);
    await env.settle();
    if (lateGlobals) installZenGlobals(env);
    for (const op of before) await runOp(env, op);
    instance.destroy();
    for (const op of after) await runOp(env, op);
    while (env.timers.size) await env.fireTimer();
    await env.fireFrames();
    assert.deepEqual(env.residue(), [], `${module} left residue`);
    assert.equal(
      env.themePickerProto.blendWithWhiteOverlay,
      env.originalBlend,
      "theme picker patch not restored",
    );
    assert.equal(
      env.window.gZenMediaController.activateMediaControls,
      env.originalActivate,
      "media controller patch not restored",
    );
  },
  { runs: RUNS * 2 },
);

await property(
  "GradientSlider.destroy() never removes a patch another mod applied after it",
  gen.bool(),
  async (secondModPatches) => {
    const env = makeEnv();
    installZenGlobals(env);
    const m = new env.classes.NebulaGradientSliderModule();
    m.init();
    const ours = env.themePickerProto.blendWithWhiteOverlay;
    let theirs = ours;
    if (secondModPatches) {
      theirs = function (...args) {
        return ours.apply(this, args);
      };
      env.themePickerProto.blendWithWhiteOverlay = theirs;
    }
    m.destroy();
    const now = env.themePickerProto.blendWithWhiteOverlay;
    if (secondModPatches) assert.equal(now, theirs);
    else assert.equal(now, env.originalBlend);
    // Whatever remains must behave like the original once Nebula is gone.
    env.slider.value = "0";
    assert.equal(
      env.window.gZenThemePicker.blendWithWhiteOverlay("x", 0.5),
      "original(x,0.5)",
    );
  },
  { runs: 10 },
);

// ---------------------------------------------------------------------------
// Favicon glow. Generalises the favicon race fixes in aaada4b / 69f7299:
// an old request must never paint the current tab, and the glow must be
// correct once everything settles.

const PALETTE = [
  [240, 60, 60],
  [60, 100, 240],
  [60, 240, 80],
  [250, 200, 30],
  [200, 40, 220],
];
const faviconOp = gen.oneOf(
  gen.record({ op: gen.constant("select"), tab: gen.int(0, 2) }),
  gen.record({
    op: gen.constant("icon"),
    tab: gen.int(0, 2),
    color: gen.int(0, PALETTE.length - 1),
    ready: gen.bool(),
    remove: gen.frequency([1, gen.constant(true)], [5, gen.constant(false)]),
  }),
  gen.record({ op: gen.constant("load"), tab: gen.int(0, 2) }),
  gen.record({ op: gen.constant("error"), tab: gen.int(0, 2) }),
  gen.record({ op: gen.constant("glow"), value: gen.int(0, 2) }),
  gen.record({ op: gen.constant("timer"), pick: gen.int(0, 5) }),
);

function makeTab(env, index) {
  const tab = new FakeElement(env, "tab");
  tab.index = index;
  tab.setIcon = (colorIndex, ready, remove) => {
    tab.version = (tab.version ?? 0) + 1;
    tab.broken = false;
    if (remove) {
      tab.removeAttribute("image");
      tab.color = null;
    } else {
      tab.setAttribute("image", `moz-remote-image://${index}/${tab.version}`);
      tab.color = PALETTE[colorIndex];
    }
    const listeners = new Map();
    tab.iconImage = {
      complete: ready,
      naturalWidth: ready ? 16 : 0,
      pixels: new Uint8ClampedArray(tab.color ? [...tab.color, 255] : []),
      listeners,
      addEventListener: (t, cb) => listeners.set(t, cb),
      removeEventListener: (t) => listeners.delete(t),
    };
  };
  tab.setIcon(index, true, false);
  return tab;
}

await property(
  "favicon glow: never shows a stale tab's colour, and converges to the selected icon's colour",
  gen.array(faviconOp, 1, 25),
  async (ops) => {
    const env = makeEnv({
      prefs: makePrefs({ user: { "nebula-active-tab-glow": 2 } }),
    });
    let drawn = null;
    env.makeCanvas = () => ({
      getContext: () => ({
        clearRect() {},
        drawImage(img) {
          drawn = img;
        },
        getImageData: () => ({ data: drawn.pixels }),
      }),
    });
    const tabs = [0, 1, 2].map((i) => makeTab(env, i));
    env.gBrowser.selectedTab = tabs[0];
    const m = new env.classes.NebulaPolyfillModule();
    await m.init();
    await env.settle();
    const root = env.document.documentElement;
    const shown = () =>
      root.style._custom.get("--nebula-selected-favicon-color");
    // Animated favicons swap the icon many times a second, so the same tab
    // keeps the colour it showed until the next frame is sampled. Only that
    // carry-over is allowed: the value last checked, on the same tab, with
    // no tab switch in between.
    let carried = null;
    const check = (when) => {
      const value = shown();
      const tab = env.gBrowser.selectedTab;
      const last = carried;
      carried = value === undefined ? null : { value, tab };
      if (value === undefined) return;
      assert.equal(
        env.prefs.getIntPref("nebula-active-tab-glow"),
        2,
        `${when}: glow shown while disabled`,
      );
      if (last && last.tab === tab && last.value === value) return;
      assert.ok(
        tab.color && !tab.broken,
        `${when}: glow shown for a tab without an icon`,
      );
      assert.equal(
        value,
        `rgb(${tab.color.join(", ")})`,
        `${when}: stale colour`,
      );
    };
    for (const step of ops) {
      const tab = tabs[step.tab];
      switch (step.op) {
        case "select":
          if (env.gBrowser.selectedTab !== tab) carried = null;
          env.gBrowser.selectedTab = tab;
          env.gBrowser.tabContainer.dispatch("TabSelect");
          break;
        case "icon":
          tab.setIcon(step.color, step.ready, step.remove);
          env.gBrowser.tabContainer.dispatch("TabAttrModified", {
            target: tab,
            detail: { changed: ["image"] },
          });
          break;
        case "load":
          if (!tab.iconImage.complete && tab.color) {
            tab.iconImage.complete = true;
            tab.iconImage.naturalWidth = 16;
            tab.iconImage.listeners.get("load")?.();
          }
          break;
        case "error":
          // Only a pending load can fail, with or without a listener. As in
          // HTML, a broken <img> is complete with no pixels, and stays broken
          // until its source changes, which Zen reports as a new icon.
          if (!tab.iconImage.complete) {
            tab.broken = true;
            tab.iconImage.complete = true;
            tab.iconImage.naturalWidth = 0;
            tab.iconImage.listeners.get("error")?.();
          }
          break;
        case "glow":
          env.prefs.setIntPref("nebula-active-tab-glow", step.value);
          break;
        case "timer":
          await env.fireTimer(step.pick);
          break;
      }
      await env.settle();
      check(JSON.stringify(step));
    }
    // Liveness: finish every load and timer, then the glow must be right.
    for (
      let i = 0;
      i < 50 &&
      (env.timers.size || tabs.some((t) => t.iconImage.listeners.size));
      i++
    ) {
      for (const t of tabs)
        if (t.iconImage.listeners.size && t.color && !t.broken) {
          t.iconImage.complete = true;
          t.iconImage.naturalWidth = 16;
          t.iconImage.listeners.get("load")?.();
        }
      await env.fireTimer();
    }
    await env.settle();
    check("settled");
    const tab = env.gBrowser.selectedTab;
    const glowOn = env.prefs.getIntPref("nebula-active-tab-glow") === 2;
    if (glowOn && tab.color && !tab.broken)
      assert.equal(
        shown(),
        `rgb(${tab.color.join(", ")})`,
        "glow missing after settling",
      );
    else assert.equal(shown(), undefined);
    for (const t of tabs)
      assert.equal(t.iconImage.listeners.size, 0, "icon listeners left behind");
    m.destroy();
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Gradient contrast 0. Generalises 5c78973 "fix: gradient slider binding".

const channel = gen.int(0, 255);
const colorInput = gen.oneOf(
  gen.array(channel, 3, 3),
  gen.map(
    gen.record({
      r: channel,
      g: channel,
      b: channel,
      sep: gen.pick([",", ", ", " "]),
    }),
    ({ r, g, b, sep }) => `rgb(${r}${sep}${g}${sep}${b})`,
  ),
  gen.map(
    gen.record({ r: channel, g: channel, b: channel, a: gen.float(0, 1) }),
    ({ r, g, b, a }) => `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`,
  ),
  gen.map(
    gen.record({ r: channel, g: channel, b: channel, a: gen.int(0, 100) }),
    ({ r, g, b, a }) => `rgb(${r} ${g} ${b} / ${a}%)`,
  ),
  gen.pick(["#ff0000", "transparent", "", "hsl(0 0% 0%)"]),
);

await property(
  "gradient slider at 0: the blend is the base colour at alpha 0; otherwise Zen's own result",
  gen.record({
    color: colorInput,
    slider: gen.pick(["0", "0", "1", "50", "100"]),
    opacity: gen.float(0, 1),
  }),
  async ({ color, slider, opacity }) => {
    const env = makeEnv();
    installZenGlobals(env);
    const m = new env.classes.NebulaGradientSliderModule();
    m.init();
    env.slider.value = slider;
    const out = env.window.gZenThemePicker.blendWithWhiteOverlay(
      color,
      opacity,
    );
    if (slider !== "0") {
      assert.equal(out, `original(${color},${opacity})`);
    } else {
      const m2 = /^rgba\((\d+),(\d+),(\d+),0\)$/.exec(out);
      assert.ok(m2, `not a transparent rgba: ${out}`);
      const expected = Array.isArray(color)
        ? color
        : /^rgb/.test(color)
          ? color
              .match(/\d*\.?\d+/g)
              .slice(0, 3)
              .map(Number)
          : [0, 0, 0];
      assert.deepEqual(m2.slice(1).map(Number), expected);
    }
    m.destroy();
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Font preference migration. Generalises 704125d, fb0f40e and 4134786 (the UI
// font moved from an int to a string and the custom field was renamed).

const fontState = gen.record({
  font: gen.oneOf(
    gen.constant(undefined),
    gen.int(-3, 12),
    gen.pick([...fontOptions, "inherit", "unknown-font"]),
  ),
  oldCustom: gen.oneOf(
    gen.constant(undefined),
    gen.pick(["", "  ", "Cascadia Code", "Inter"]),
  ),
  newCustom: gen.oneOf(gen.constant(undefined), gen.pick(["Fira Sans", ""])),
  enable: gen.oneOf(gen.constant(undefined), gen.bool()),
});

await property(
  "UI font migration: ints map into the dropdown, user choices survive, and a second run changes nothing",
  fontState,
  async ({ font, oldCustom, newCustom, enable }) => {
    const user = {};
    if (font !== undefined) user["nebula-ui-font"] = font;
    if (oldCustom !== undefined) user["var-nebula-ui-font-custom"] = oldCustom;
    if (newCustom !== undefined) user["nebula-ui-font-custom"] = newCustom;
    if (enable !== undefined) user["nebula-ui-font-custom-enable"] = enable;
    const prefs = makePrefs({ user });
    const env = makeEnv({ prefs });
    const m = new env.classes.NebulaPolyfillModule();
    m._migrateUiFontPref(prefs);
    const after = prefs.effective("nebula-ui-font");
    if (typeof font === "number")
      assert.ok(fontOptions.includes(after), `int ${font} -> ${after}`);
    else if (font === "inherit") assert.equal(after, "browser");
    else assert.equal(after, font);
    assert.ok(
      !prefs.userValues.has("var-nebula-ui-font-custom"),
      "old custom key kept",
    );
    if (newCustom !== undefined)
      assert.equal(
        prefs.effective("nebula-ui-font-custom"),
        newCustom,
        "user custom font overwritten",
      );
    else if (oldCustom?.trim())
      assert.equal(prefs.effective("nebula-ui-font-custom"), oldCustom.trim());
    if (enable !== undefined)
      assert.equal(
        prefs.effective("nebula-ui-font-custom-enable"),
        enable,
        "user toggle overwritten",
      );
    const snapshot = JSON.stringify([...prefs.userValues]);
    m._migrateUiFontPref(prefs);
    assert.equal(
      JSON.stringify([...prefs.userValues]),
      snapshot,
      "migration not idempotent",
    );
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// First-install defaults. Generalises 902bad6 "Fix Sine settings parse so
// glass prefs apply on first install" and 704125d.

await property(
  "startup defaults: every Nebula pref gets a typed default and no saved choice is ever rewritten",
  gen.array(gen.int(0, fields.length - 1), 0, 15),
  async (savedIndexes) => {
    const user = {};
    for (const i of savedIndexes) {
      const f = fields[i];
      if (f.property === "nebula-ui-font") continue; // migrated on purpose
      user[f.property] =
        typeof f.defaultValue === "boolean"
          ? !f.defaultValue
          : typeof f.defaultValue === "number"
            ? f.defaultValue + 1
            : `${f.defaultValue}x`;
    }
    const prefs = makePrefs({ user });
    const env = makeEnv({ prefs });
    const m = new env.classes.NebulaPolyfillModule();
    await m.ensureRuntimePrefs();
    for (const f of fields) {
      if (/^(?:var-)?nebula-/.test(f.property))
        assert.equal(
          prefs.defaultValues.get(f.property),
          f.defaultValue,
          f.property,
        );
      else
        assert.ok(
          !prefs.defaultValues.has(f.property),
          `${f.property}: Zen owns this default`,
        );
    }
    for (const [name, value] of Object.entries(user))
      assert.equal(
        prefs.userValues.get(name),
        value,
        `${name}: saved value changed`,
      );
    assert.deepEqual(prefs.writes, [], "startup wrote to the user branch");
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// CSS variable bridge. Generalises "invalid input must never be saved or
// emitted" (check-config) and the shared-sheet fix (one registration).

const hostile = gen.pick([
  "/*",
  " /*",
  "*/",
  '"',
  "'",
  "\\",
  ";",
  "}",
  "{",
  " !important",
  "invalid",
  "",
]);
const fieldValue = (f) =>
  gen.oneOf(
    gen.constant(f.defaultValue),
    f.property.endsWith("ui-font-custom")
      ? gen.pick(["Inter", '"Segoe UI", Arial', "Fira Code", "serif"])
      : /glass-blur|border-radius|essentials-width|media-player-offset/.test(
            f.property,
          )
        ? gen.map(gen.int(0, 80), (n) => `${n}px`)
        : /saturation|grayscale/.test(f.property)
          ? gen.map(gen.int(0, 300), (n) => `${n}%`)
          : gen.map(
              gen.record({
                r: channel,
                g: channel,
                b: channel,
                a: gen.int(0, 100),
              }),
              ({ r, g, b, a }) => `rgb(${r} ${g} ${b} / ${a}%)`,
            ),
    gen.map(
      gen.record({
        base: gen.constant(f.defaultValue || "Inter"),
        tail: hostile,
      }),
      ({ base, tail }) => base + tail,
    ),
  );

if (csstree)
  await property(
    "CSS bridge: one sheet, every value valid or its default, and no input can break out of its declaration",
    gen.record(
      Object.fromEntries(stringFields.map((f) => [f.property, fieldValue(f)])),
    ),
    async (values) => {
      const prefs = makePrefs({ user: values });
      const env = makeEnv({ prefs, cssSupports });
      const m = new env.classes.NebulaPolyfillModule();
      await m.ensureRuntimePrefs();
      prefs.writes.length = 0;
      m.syncConfigVariables();
      assert.equal(env.sheets.size, 1, "exactly one variables sheet");
      const spec = [...env.sheets][0];
      m.syncConfigVariables();
      assert.deepEqual(
        [...env.sheets],
        [spec],
        "re-sync with the same prefs must keep the sheet",
      );
      assert.deepEqual(prefs.writes, [], "sync wrote prefs");
      const css = decodeURIComponent(
        spec.replace(/^data:text\/css;charset=utf-8,/, ""),
      );
      // Parse as Gecko would and read back every declaration.
      const ast = csstree.parse(css, { parseCustomProperty: false });
      const declared = new Map();
      csstree.walk(ast, {
        visit: "Declaration",
        enter(d) {
          declared.set(d.property, {
            value: csstree.generate(d.value).trim(),
            important: d.important,
          });
        },
      });
      for (const f of stringFields) {
        const d = declared.get(`--${f.property}`);
        assert.ok(
          d,
          `--${f.property} lost from the sheet (input ${JSON.stringify(values[f.property])})`,
        );
        assert.ok(d.important, `--${f.property} lost !important`);
      }
      assert.ok(
        declared.has("--nebula-ui-font-custom"),
        "pdf.js font bridge lost",
      );
      m.destroy();
      assert.equal(env.sheets.size, 0);
    },
    { runs: RUNS },
  );

// ---------------------------------------------------------------------------
// Transparent-page underlay (3.6.x). The generated SVG must use the same blur
// and saturation as the CSS glass.

await property(
  "underlay filter: stdDeviation and saturate match the glass settings or the preset",
  gen.record({
    blur: gen.oneOf(
      gen.map(gen.int(0, 120), (n) => `${n}px`),
      gen.map(gen.float(0, 60), (n) => `${n.toFixed(1)}px`),
      gen.pick(["2em", "invalid"]),
    ),
    sat: gen.oneOf(
      gen.map(gen.int(0, 300), (n) => `${n}%`),
      gen.map(gen.float(0, 3), (n) => n.toFixed(2)),
      gen.pick(["invalid"]),
    ),
    preset: gen.oneOf(gen.constant(undefined), gen.int(0, 4)),
  }),
  async ({ blur, sat, preset }) => {
    const user = {
      "var-nebula-glass-blur": blur,
      "var-nebula-glass-saturation": sat,
    };
    if (preset !== undefined) user["nebula-glass-preset"] = preset;
    const prefs = makePrefs({ user });
    const env = makeEnv({ prefs });
    const m = new env.classes.NebulaPolyfillModule();
    await m.ensureRuntimePrefs();
    const out = m._underlayDeclarations();
    const presets = { 1: ["14", 1.2], 3: ["56", 1.7] };
    const effectivePreset = preset ?? 2;
    let want;
    if (presets[effectivePreset]) want = presets[effectivePreset];
    else {
      const b = blur === "invalid" ? "32px" : blur;
      const s = sat === "invalid" ? "140%" : sat;
      const bm = /^(\d*\.?\d+)px$/.exec(b);
      const sm = /^(\d*\.?\d+)(%?)$/.exec(s);
      want =
        bm && sm ? [bm[1], sm[2] ? Number(sm[1]) / 100 : Number(sm[1])] : null;
    }
    if (!want) return assert.equal(out, "");
    const svg = decodeURIComponent(
      /url\("data:image\/svg\+xml;charset=utf-8,([^"#]+)#dark"\)/.exec(out)[1],
    );
    assert.ok(svg.includes(`stdDeviation="${want[0]}"`), svg);
    assert.ok(svg.includes(`type="saturate" values="${want[1]}"`), svg);
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Menu stagger. Generalises the context-menu stagger fix (hidden items spread
// the delay "so thin it disappeared") in aaada4b.

await property(
  "menu stagger: starts at 0, never decreases, visible rows only, last row within 200ms",
  gen.record({
    items: gen.array(gen.bool(), 0, 140),
    kind: gen.pick(["menupopup", "panelview"]),
  }),
  async ({ items, kind }) => {
    const env = makeEnv();
    const m = new env.classes.NebulaMenuModule();
    m.init();
    const popup = env.el(kind, "p");
    popup.state = "open";
    let body = popup;
    if (kind !== "menupopup") {
      body = new FakeElement(env, "vbox");
      body.className = "panel-subview-body";
      popup.className = "panel-subview";
      popup.append(body);
    }
    const nodes = items.map((hidden) => {
      const n = new FakeElement(
        env,
        kind === "menupopup" ? "menuitem" : "toolbarbutton",
      );
      if (kind !== "menupopup") n.className = "subviewbutton";
      if (hidden) n.setAttribute("hidden", "true");
      body.append(n);
      return n;
    });
    env.document.dispatch("popupshowing", { target: popup });
    await env.fireFrames();
    const animated = nodes.filter((n) =>
      n.classList.contains("nebula-menu-anim"),
    );
    assert.deepEqual(
      animated,
      nodes.filter((n) => !n.hasAttribute("hidden")),
      "hidden rows animated",
    );
    const delays = animated.map((n) => parseInt(n.style.animationDelay, 10));
    if (delays.length) assert.equal(delays[0], 0);
    for (let i = 1; i < delays.length; i++)
      assert.ok(delays[i] >= delays[i - 1], `delay decreases at ${i}`);
    assert.ok(
      delays.every((d) => d <= 200),
      "row starts after 200ms",
    );
    if (kind === "menupopup" && delays.length > 1)
      assert.ok(
        delays.at(-1) >= 200 - delays.length || delays.length * 50 <= 250,
        "stagger compressed too far",
      );
    env.document.dispatch("popuphidden", { target: popup });
    await env.fireFrames();
    assert.ok(
      !nodes.some((n) => n.classList.contains("nebula-menu-anim")),
      "classes left after hide",
    );
    m.destroy();
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Popup blur and search-suggestion toggles: they write Firefox prefs, so they
// must converge, be idempotent, and leave Firefox's defaults alone.

await property(
  "popup blur toggle: off means mica popups 0, on means non-zero, and a second sync writes nothing",
  gen.record({
    firefoxDefault: gen.oneOf(gen.constant(undefined), gen.int(0, 2)),
    firefoxUser: gen.oneOf(gen.constant(undefined), gen.int(0, 2)),
    toggles: gen.array(gen.oneOf(gen.constant(undefined), gen.bool()), 1, 6),
  }),
  async ({ firefoxDefault, firefoxUser, toggles }) => {
    const defaults = {};
    const user = {};
    if (firefoxDefault !== undefined)
      defaults["widget.windows.mica.popups"] = firefoxDefault;
    if (firefoxUser !== undefined)
      user["widget.windows.mica.popups"] = firefoxUser;
    const prefs = makePrefs({ user, defaults });
    const env = makeEnv({ prefs });
    const m = new env.classes.NebulaPopupBlurModule();
    m.init();
    for (const t of toggles) {
      if (t === undefined) prefs.clearUserPref("nebula-blur-popups");
      else prefs.setBoolPref("nebula-blur-popups", t);
      const on = prefs.getBoolPref("nebula-blur-popups", true);
      const effective = prefs.effective("widget.windows.mica.popups") ?? 2;
      if (on) assert.notEqual(effective, 0);
      else assert.equal(effective, 0);
      const before = prefs.writes.length;
      m._sync();
      assert.equal(prefs.writes.length, before, "sync not idempotent");
    }
    m.destroy();
  },
  { runs: RUNS },
);

await property(
  "search suggestions toggle: on forces Firefox off, startup with it off writes nothing",
  gen.record({
    firefoxUser: gen.oneOf(gen.constant(undefined), gen.bool()),
    start: gen.bool(),
    toggles: gen.array(gen.bool(), 0, 5),
  }),
  async ({ firefoxUser, start, toggles }) => {
    const user = { "nebula-hide-search-suggestions": start };
    if (firefoxUser !== undefined)
      user["browser.urlbar.suggest.searches"] = firefoxUser;
    const prefs = makePrefs({
      user,
      defaults: { "browser.urlbar.suggest.searches": true },
    });
    const env = makeEnv({ prefs });
    const m = new env.classes.NebulaSearchSuggestionsModule();
    m.init();
    if (!start)
      assert.deepEqual(
        prefs.writes,
        [],
        "startup with the toggle off wrote prefs",
      );
    for (const t of [start, ...toggles]) {
      prefs.setBoolPref("nebula-hide-search-suggestions", t);
      if (t)
        assert.equal(prefs.effective("browser.urlbar.suggest.searches"), false);
    }
    m.destroy();
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Media artwork. Generalises the cover-art fixes (safe URLs, YouTube fallback,
// binding existing cards on startup).

const ytId = gen.string(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
  11,
  11,
);
await property(
  "YouTube artwork: every watch/shorts/live/youtu.be form yields that video's thumbnail",
  gen.record({
    id: ytId,
    form: gen.pick([
      "https://www.youtube.com/watch?v=ID",
      "https://youtube.com/watch?v=ID&t=42s",
      "https://m.youtube.com/watch?list=PL1&v=ID",
      "https://music.youtube.com/watch?v=ID",
      "https://www.youtube.com/shorts/ID",
      "https://www.youtube.com/live/ID?si=abc",
      "https://youtu.be/ID",
      "https://youtu.be/ID?t=10",
      "https://youtu.be/ID/",
      "https://WWW.YOUTUBE.COM/watch?v=ID",
    ]),
  }),
  async ({ id, form }) => {
    const env = makeEnv();
    const m = new env.classes.NebulaMediaCoverArtModule();
    const url = form.replace("ID", id);
    assert.equal(
      m._youtubeArtwork({ currentURI: { spec: url } }),
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      url,
    );
  },
  { runs: RUNS },
);

await property(
  "YouTube artwork: other hosts and malformed ids never produce a thumbnail",
  gen.record({
    host: gen.pick([
      "youtube.com.evil.test",
      "notyoutube.com",
      "youtube.co",
      "example.com",
      "www.youtube.com",
    ]),
    id: gen.string("abc-_/?#%. 0", 0, 14),
  }),
  async ({ host, id }) => {
    const env = makeEnv();
    const m = new env.classes.NebulaMediaCoverArtModule();
    const out = m._youtubeArtwork({
      currentURI: { spec: `https://${host}/watch?v=${encodeURIComponent(id)}` },
    });
    if (host === "www.youtube.com" && /^[\w-]{11}$/.test(id)) return;
    assert.equal(out, null);
  },
  { runs: RUNS },
);

const unescapeCssString = (s) =>
  s.replace(/\\([0-9a-fA-F]{1,6}\s?|[\s\S])/g, (_, e) =>
    /^[0-9a-fA-F]/.test(e) ? String.fromCodePoint(parseInt(e, 16)) : e,
  );

await property(
  "cover art: only http(s)/data/blob URLs reach CSS, the largest image wins, and the url() round-trips",
  gen.array(
    gen.record({
      src: gen.oneOf(
        gen.map(
          gen.string("abc\"\\)( '%", 0, 8),
          (s) => `https://img.test/${s}`,
        ),
        gen.pick([
          "javascript:alert(1)",
          "chrome://x/y.png",
          "file:///c:/x.png",
          "data:image/png;base64,AAAA",
          "blob:https://a.test/1",
          "not a url",
          "",
        ]),
      ),
      w: gen.int(0, 2000),
    }),
    0,
    5,
  ),
  async (artwork) => {
    const env = makeEnv({
      prefs: makePrefs({ user: { "nebula-media-background-enabled": true } }),
    });
    const m = new env.classes.NebulaMediaCoverArtModule();
    m.backgroundEnabled = true;
    const card = env.el("hbox", "card");
    const controller = {
      getMetadata: () => ({
        artwork: artwork.map((a) => ({ src: a.src, sizes: `${a.w}x${a.w}` })),
      }),
    };
    m._updateCardArtwork(card, controller, {
      currentURI: { spec: "about:blank" },
    });
    const safe = (s) => {
      try {
        const u = new URL(s);
        return ["http:", "https:", "data:", "blob:"].includes(u.protocol)
          ? u.href
          : null;
      } catch {
        return null;
      }
    };
    const best = [...artwork]
      .sort((a, b) => b.w * b.w - a.w * a.w)
      .map((a) => safe(a.src))
      .find(Boolean);
    const overlay = card.children[0];
    if (!best) {
      assert.ok(!overlay, "overlay for unsafe artwork");
      assert.ok(!card.hasAttribute("nebula-has-cover-art"));
      return;
    }
    const css = overlay.style._custom.get("--nebula-media-cover-url");
    const quoted = /^url\("((?:[^"\\]|\\.)*)"\)$/s.exec(css);
    assert.ok(quoted, `unquoted or broken url(): ${css}`);
    assert.equal(unescapeCssString(quoted[1]), best);
  },
  { runs: RUNS },
);

await property(
  "existing media cards: each card and each controller is bound at most once",
  gen.record({
    cards: gen.array(
      gen.record({ title: gen.pick(["A", "B", "C", ""]), sharing: gen.bool() }),
      0,
      4,
    ),
    controllers: gen.array(
      gen.record({
        title: gen.pick(["A", "B", "C", null]),
        active: gen.bool(),
      }),
      0,
      4,
    ),
  }),
  async ({ cards, controllers }) => {
    const env = makeEnv();
    const m = new env.classes.NebulaMediaCoverArtModule();
    m.toolbar = env.mediaToolbar;
    for (const c of cards) {
      const card = new FakeElement(env, "hbox");
      card.className = "zen-media-card";
      if (c.sharing) card.setAttribute("media-sharing", "");
      const title = new FakeElement(env, "label");
      title.className = "zen-media-title";
      title.textContent = c.title;
      card.append(title);
      env.mediaToolbar.append(card);
    }
    env.gBrowser.browsers = controllers.map((c) => ({
      browsingContext: {
        mediaController: {
          isActive: c.active,
          getMetadata: () => ({ title: c.title }),
          addEventListener() {},
          removeEventListener() {},
        },
      },
    }));
    m._bindExistingCards();
    const bound = [...m.cardControllers.values()].map((e) => e.controller);
    assert.equal(new Set(bound).size, bound.length, "controller bound twice");
    for (const [card] of m.cardControllers)
      assert.ok(!card.hasAttribute("media-sharing"), "screen-share card bound");
    for (const [card, { controller }] of m.cardControllers) {
      const title = card.querySelector(".zen-media-title").textContent;
      const t = controller.getMetadata().title;
      if (t && title)
        assert.equal(t, title, "card shows another controller's artwork");
    }
  },
  { runs: RUNS },
);

// Regression: Nebula polled for Zen's media controller and gave up after
// 30s, so a window whose delayed startup ran later got no artwork at all.
await property(
  "media artwork: every card gets its cover however late Zen builds its media controller",
  gen.record({
    zenDelay: gen.int(0, 400),
    plays: gen.array(gen.int(0, 3), 1, 6),
  }),
  async ({ zenDelay, plays }) => {
    const env = makeEnv({
      prefs: makePrefs({ user: { "nebula-media-background-enabled": true } }),
    });
    const m = new env.classes.NebulaMediaCoverArtModule();
    m.init();
    for (let i = 0; i < zenDelay && (await env.fireTimer()); i++);
    // A minimal stand-in for Zen's controller: one card per tab, appended
    // to the toolbar before its title is filled in, as Zen 1.24 does.
    const byBrowser = new Map();
    env.window.gZenMediaController = {
      activateMediaControls(controller, browser) {
        if (!controller?.isActive || byBrowser.has(browser)) return;
        const card = new FakeElement(env, "toolbaritem");
        card.className = "zen-media-card";
        const title = new FakeElement(env, "label");
        title.className = "zen-media-title";
        card.append(title);
        env.mediaToolbar.append(card);
        title.textContent = controller.getMetadata().title;
        byBrowser.set(browser, card);
      },
    };
    const browsers = [0, 1, 2, 3].map((i) => ({
      currentURI: { spec: `https://music.test/${i}` },
      browsingContext: {
        mediaController: {
          isActive: true,
          getMetadata: () => ({
            title: `Track ${i}`,
            artwork: [{ src: `https://img.test/${i}.jpg`, sizes: "96x96" }],
          }),
          addEventListener() {},
          removeEventListener() {},
        },
      },
    }));
    env.gBrowser.browsers = browsers;
    for (const i of plays) {
      const b = browsers[i];
      env.window.gZenMediaController.activateMediaControls(
        b.browsingContext.mediaController,
        b,
      );
      await env.settle();
    }
    for (const [b, card] of byBrowser) {
      const i = browsers.indexOf(b);
      const overlay = card.querySelector(".Nebula-media-cover-art");
      assert.ok(overlay, `card ${i} has no artwork (zenDelay ${zenDelay})`);
      assert.equal(
        overlay.style._custom.get("--nebula-media-cover-url"),
        `url("https://img.test/${i}.jpg")`,
      );
    }
    m.destroy();
    assert.deepEqual(env.residue(), []);
  },
  { runs: RUNS },
);

// ---------------------------------------------------------------------------
// Settings color swatches (new). A minimal canvas colour parser following the
// HTML serialisation rules: opaque colours become #rrggbb, others rgba().

function fakeCanvasContext() {
  let style = "#000000";
  const hex2 = (n) => n.toString(16).padStart(2, "0");
  return {
    get fillStyle() {
      return style;
    },
    set fillStyle(v) {
      let m;
      let rgba = null;
      if ((m = /^#([0-9a-f]{6})$/i.exec(v)))
        rgba = [0, 2, 4]
          .map((i) => parseInt(m[1].slice(i, i + 2), 16))
          .concat(1);
      else if ((m = /^#([0-9a-f]{3})$/i.exec(v)))
        rgba = [...m[1]].map((c) => parseInt(c + c, 16)).concat(1);
      else if (
        (m =
          /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(
            v,
          ))
      )
        rgba = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
      else if (v === "black") rgba = [0, 0, 0, 1];
      if (!rgba || rgba.slice(0, 3).some((c) => c > 255) || rgba[3] > 1) return;
      const [r, g, b, a] = rgba;
      style =
        a === 1
          ? `#${hex2(r)}${hex2(g)}${hex2(b)}`
          : `rgba(${r}, ${g}, ${b}, ${a})`;
    },
  };
}

function settingsDoc(env, ids) {
  const doc = new FakeElement(env, "html");
  const dialog = new FakeElement(env, "vbox");
  dialog.className = "sineItemPreferenceDialogContent";
  doc.append(dialog);
  const rows = ids.map(([id, value]) => {
    const row = new FakeElement(env, "hbox", id);
    const text = new FakeElement(env, "input");
    text.attrs.set("type", "text");
    text.value = value;
    text.events = [];
    text.dispatchEvent = (e) => {
      text.events.push(e.type);
      text.dispatch(e.type);
    };
    row.append(text);
    dialog.append(row);
    return { row, text };
  });
  // Attribute selectors the module uses, on top of the fake's simple ones.
  doc.querySelectorAll = (sel) =>
    sel.includes("hbox[id^=")
      ? rows.map((r) => r.row)
      : [...doc.descendants()].filter((e) => e.matches(sel));
  for (const { row } of rows)
    row.querySelector = (sel) =>
      sel === 'input[type="text"]'
        ? row.children.find((c) => c.attrs.get("type") === "text")
        : (row.children.find((c) => c.matches(sel)) ?? null);
  doc.createElementNS = (_ns, tag) =>
    tag === "canvas"
      ? { getContext: () => fakeCanvasContext() }
      : new FakeElement(env, tag);
  doc.defaultView = {
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
  };
  return { doc, rows };
}

const hexColor = gen.map(
  gen.array(channel, 3, 3),
  (c) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`,
);
await property(
  "color swatch: picking keeps the field's alpha, and the field parses back to what was picked",
  gen.record({
    start: gen.oneOf(
      hexColor,
      gen.map(
        gen.record({ c: gen.array(channel, 3, 3), a: gen.int(0, 100) }),
        ({ c, a }) => `rgba(${c.join(", ")}, ${a / 100})`,
      ),
      gen.pick(["#abc", "black", "not a color", ""]),
    ),
    picks: gen.array(hexColor, 1, 4),
  }),
  async ({ start, picks }) => {
    const env = makeEnv();
    const m = new env.classes.NebulaColorPickerModule();
    const { doc, rows } = settingsDoc(env, [
      ["var-nebula-glow-color-1", start],
      ["var-nebula-glass-blur", "32px"],
      ["var-nebula-tabs-hover-dark", "rgba(0, 0, 0, 0.45)"],
    ]);
    m._decorate(doc);
    m._decorate(doc);
    const pickers = (r) =>
      r.row.children.filter((c) => c.classList.contains("nebula-color-picker"));
    assert.equal(
      pickers(rows[0]).length,
      1,
      "colour field needs exactly one swatch",
    );
    assert.equal(pickers(rows[1]).length, 0, "blur field is not a colour");
    assert.equal(pickers(rows[2]).length, 1);
    const picker = pickers(rows[0])[0];
    assert.equal(
      rows[0].row.children[0],
      picker,
      "swatch sits before the field",
    );
    const startColor = m.parseColor(doc, start);
    const alpha = startColor?.alpha ?? 1;
    if (startColor) assert.equal(picker.value, startColor.hex);
    for (const hex of picks) {
      picker.value = hex;
      picker.dispatch("input");
      const back = m.parseColor(doc, rows[0].text.value);
      assert.ok(
        back,
        `field holds an unparseable colour: ${rows[0].text.value}`,
      );
      assert.equal(back.hex, hex);
      assert.ok(
        Math.abs(back.alpha - alpha) < 0.001,
        `alpha ${alpha} became ${back.alpha}`,
      );
    }
    assert.deepEqual(
      rows[0].text.events,
      [],
      "Sine must not save on every drag step",
    );
    picker.dispatch("change");
    assert.deepEqual(
      rows[0].text.events,
      ["change"],
      "closing the picker commits once",
    );
  },
  { runs: RUNS },
);

const ran = results.reduce((n, r) => n + (r.runs ?? 0), 0);
console.log(
  `${results.length} properties held across ${ran} generated cases (SEED=${BASE_SEED}).`,
);
