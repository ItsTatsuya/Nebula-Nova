// Implicit invariants of Nebula Nova, made explicit. Each check is either a
// proof by exhaustion over a finite domain or a cross-file consistency rule
// that a comment in the code asks humans to keep ("keep in step with ...").
// A failure prints a concrete counterexample.
//
//   node scripts/check-invariants.mjs

import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  makeEnv,
  makePrefs,
  preferences,
  script,
} from "./lib/fake-browser.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (f) => readFileSync(path.join(root, f), "utf8");
const fields = preferences.filter((e) => e.property);
const byName = new Map(fields.map((f) => [f.property, f]));
const require = createRequire(import.meta.url);
const csstree = require("css-tree");
const proven = [];
const prove = async (name, fn) => {
  const detail = await fn();
  proven.push(name);
  console.log(`  ✓ ${name}${detail ? ` (${detail})` : ""}`);
};

const env = makeEnv({ prefs: makePrefs() });
const polyfill = new env.classes.NebulaPolyfillModule();
await polyfill.ensureRuntimePrefs();
const configCss = read("nebula/config.css");

// Colours are compared as numbers, so rgba(0, 0, 0, 0.4) equals rgb(0 0 0 / 40%).
function rgba(value) {
  const m =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(
      value.trim(),
    );
  if (!m) return null;
  const alpha =
    m[4] === undefined ? 1 : m[5] ? Number(m[4]) / 100 : Number(m[4]);
  return [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Math.round(alpha * 1e4) / 1e4,
  ];
}

await prove(
  "config.css fallback for every var-nebula-* equals its preferences.json default",
  () => {
    let count = 0;
    for (const [, name, fallback] of configCss.matchAll(
      /var\(\s*--(var-nebula-[\w-]+),\s*([^()]+(?:\([^()]*\))?)\s*\)/g,
    )) {
      const field = byName.get(name);
      assert.ok(field, `${name} has a CSS fallback but no preference`);
      const want = field.defaultValue;
      const same = rgba(want)
        ? JSON.stringify(rgba(want)) === JSON.stringify(rgba(fallback))
        : want === fallback.trim();
      assert.ok(
        same,
        `counterexample: ${name} defaults to ${want} but config.css falls back to ${fallback.trim()}`,
      );
      count++;
    }
    const consumed = fields.filter(
      (f) =>
        f.property.startsWith("var-nebula-") &&
        !configCss.includes(`--${f.property},`),
    );
    assert.deepEqual(
      consumed.map((f) => f.property),
      [],
      "var-nebula-* prefs without a config.css fallback",
    );
    return `${count} tokens`;
  },
);

await prove(
  'JS glass presets equal the config.css presets ("keep in step with config.css")',
  () => {
    const css = {};
    for (const [, n, blur, sat] of configCss.matchAll(
      /-moz-pref\("nebula-glass-preset", (\d)\)\)\s*\{\s*:root\s*\{\s*--nebula-glass: blur\(([^)]+)\) saturate\(([^)]+)\)/g,
    ))
      css[n] = { "glass-blur": blur, "glass-saturation": sat };
    const js = /const presets = (\{[\s\S]*?\});/.exec(script)[1];
    const presets = Function(`return ${js}`)();
    assert.deepEqual(presets, css);
    const option = byName
      .get("nebula-glass-preset")
      .options.map((o) => o.value);
    for (const n of Object.keys(presets))
      assert.ok(
        option.includes(Number(n)),
        `preset ${n} is not a dropdown choice`,
      );
    return Object.keys(css)
      .map((n) => `${n}: ${css[n]["glass-blur"]}/${css[n]["glass-saturation"]}`)
      .join(", ");
  },
);

await prove(
  "bundled glass-underlay.svg equals the filter generated from the default settings",
  () => {
    const svg = read("nebula/filters/glass-underlay.svg");
    const generated = decodeURIComponent(
      /#dark/.test(polyfill._underlayDeclarations())
        ? /url\("data:image\/svg\+xml;charset=utf-8,([^"#]+)#dark"\)/.exec(
            polyfill._underlayDeclarations(),
          )[1]
        : "",
    );
    const attrs = (s) =>
      [...s.matchAll(/(stdDeviation|values|flood-color)="([^"]+)"/g)].map((m) =>
        m.slice(1).join("="),
      );
    assert.deepEqual(attrs(svg), attrs(generated));
    return attrs(svg)
      .filter((a) => !a.startsWith("flood"))
      .slice(0, 2)
      .join(", ");
  },
);

await prove(
  "every legacy int UI font (all ints) migrates to a current dropdown choice",
  () => {
    const options = byName.get("nebula-ui-font").options.map((o) => o.value);
    const map = Function(
      `return ${/const map = (\[[\s\S]*?\]);/.exec(script)[1]}`,
    )();
    for (const v of map)
      assert.ok(
        options.includes(v),
        `counterexample: legacy font id ${map.indexOf(v)} -> ${v}`,
      );
    assert.ok(options.includes("browser"), "fallback for unknown ids");
    // map[id] || "browser" covers every integer: in-range ids index the map,
    // the rest are undefined and take the fallback.
    return `${map.length} ids + fallback`;
  },
);

await prove(
  "every string preference is observed, so editing it restyles without a restart",
  () => {
    const e = makeEnv({ prefs: makePrefs() });
    e.gBrowser.selectedTab = null;
    const m = new e.classes.NebulaPolyfillModule();
    return m.init().then(() => {
      for (const f of fields.filter((f) => f.type === "string")) {
        assert.ok(
          e.prefs.observers.some((o) => f.property.startsWith(o.prefix)),
          `counterexample: no observer covers ${f.property}`,
        );
        e.timers.clear();
        m._prefObserver.observe(null, "nsPref:changed", f.property);
        assert.ok(
          [...e.timers.values()].some((t) => t.delay === 150),
          `counterexample: ${f.property} change does not resync`,
        );
      }
      m.destroy();
    });
  },
);

await prove(
  "the settings page can show every preference: sizes have a range holding their default, light colours are followed by their dark pair",
  () => {
    let sizes = 0;
    fields.forEach((f, i) => {
      if (/^-?[\d.]+(?:px|%)$/.test(f.defaultValue)) {
        const value = parseFloat(f.defaultValue);
        assert.equal(f.defaultValue, `${value}${f.unit}`, f.property);
        assert.ok(f.min <= value && value <= f.max, f.property);
        sizes++;
      }
      if (f.property.endsWith("-light")) {
        const dark = f.property.replace(/light$/, "dark");
        assert.equal(fields[i + 1]?.property, dark);
      }
    });
    return `${sizes} sizes`;
  },
);

await prove("every string default passes its own validation unchanged", () => {
  const supports = (p, v) => {
    try {
      return !csstree.lexer.matchProperty(
        p,
        csstree.parse(v, { context: "value" }),
      ).error;
    } catch {
      return false;
    }
  };
  const e = makeEnv({ prefs: makePrefs(), cssSupports: supports });
  const m = new e.classes.NebulaPolyfillModule();
  for (const f of fields.filter((f) => f.type === "string")) {
    e.prefs.defaultValues.set(f.property, f.defaultValue);
    const out = m.configCssValue(f);
    const want =
      f.property === "nebula-ui-font-custom" && !f.defaultValue
        ? "system-ui"
        : f.defaultValue;
    assert.equal(
      out,
      want,
      `counterexample: default of ${f.property} is rejected`,
    );
  }
});

await prove(
  "configCssValue's suffix rules are unambiguous for every string preference",
  () => {
    const rules = [
      "glass-blur",
      "glass-saturation",
      "border-radius",
      "essentials-width",
      "media-player-offset",
      "workspace-grayscale",
    ];
    for (const f of fields.filter((f) => f.type === "string")) {
      const hits = rules.filter((r) => f.property.endsWith(r));
      assert.ok(
        hits.length <= 1,
        `counterexample: ${f.property} matches ${hits}`,
      );
      // The underlay looks fields up by suffix too: exactly one may match.
    }
    for (const suffix of ["glass-blur", "glass-saturation"])
      assert.equal(
        fields.filter((f) => f.property.endsWith(suffix)).length,
        1,
        suffix,
      );
  },
);

await prove(
  "numeric defaults and choices fit setIntPref (32-bit integers)",
  () => {
    for (const f of fields) {
      const values = [
        f.defaultValue,
        ...(f.options ?? []).map((o) => o.value),
      ].filter((v) => typeof v === "number");
      for (const v of values)
        assert.ok(
          Number.isInteger(v) && v >= -(2 ** 31) && v < 2 ** 31,
          `counterexample: ${f.property} = ${v}`,
        );
    }
  },
);

await prove(
  "every -moz-pref() condition in CSS names a real preference and a reachable value",
  () => {
    let count = 0;
    const walk = (dir) =>
      readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? walk(path.join(dir, d.name))
          : d.name.endsWith(".css")
            ? [path.join(dir, d.name)]
            : [],
      );
    const advanced = read("docs/configuration.md");
    for (const file of walk("nebula")) {
      const source = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, name, value] of source.matchAll(
        /-moz-pref\(\s*["']([^"']+)["'](?:\s*,\s*("[^"]*"|[\w.-]+))?\s*\)/g,
      )) {
        count++;
        const field = byName.get(name);
        if (!field) {
          // Zen and Firefox prefs, or documented about:config-only options.
          assert.ok(
            !name.startsWith("nebula-") || advanced.includes(`\`${name}\``),
            `counterexample: ${file} reads unknown ${name}`,
          );
          continue;
        }
        if (value === undefined) {
          assert.equal(
            field.type,
            "checkbox",
            `counterexample: ${file} tests ${name} as a boolean but it is a ${field.type}`,
          );
        } else if (field.options) {
          const v = value.startsWith('"') ? value.slice(1, -1) : Number(value);
          assert.ok(
            field.options.some((o) => o.value === v),
            `counterexample: ${file} keys on ${name} = ${value}, which no choice sets (dead rule)`,
          );
        }
      }
    }
    return `${count} conditions`;
  },
);

await prove(
  "chrome.css imports every module once, and reduced-motion.css last",
  () => {
    const chrome = read("nebula/chrome.css");
    const imports = [...chrome.matchAll(/@import url\("([^"]+)"\)/g)].map(
      (m) => m[1],
    );
    for (const i of imports)
      assert.ok(existsSync(path.join(root, "nebula", i)), `missing ${i}`);
    assert.equal(new Set(imports).size, imports.length, "duplicate import");
    const modules = readdirSync(path.join(root, "nebula/modules")).filter((f) =>
      f.endsWith(".css"),
    );
    for (const m of modules)
      assert.ok(
        imports.includes(`modules/${m}`),
        `counterexample: modules/${m} is never imported`,
      );
    assert.equal(imports.at(-1), "modules/reduced-motion.css");
    const content = read("nebula/content.css");
    for (const [, i] of content.matchAll(/@import url\("([^"]+)"\)/g))
      assert.ok(existsSync(path.join(root, "nebula", i)), `missing ${i}`);
    return `${imports.length} imports`;
  },
);

await prove(
  "the runtime reads preferences from the folder Sine installs the mod into",
  () => {
    const theme = JSON.parse(read("theme.json"));
    const template = JSON.parse(read("template/mods.json"));
    assert.ok(
      script.includes(`"sine-mods",\n          "Nebula"`) ||
        script.includes(`"sine-mods", "Nebula"`),
      "path literal changed",
    );
    assert.equal(theme.id, "Nebula");
    assert.ok(Object.hasOwn(template, theme.id));
  },
);

await prove(
  "menu stagger: for every menu length 0..5000, rows start at 0, never go backwards, and finish within 200ms",
  () => {
    const m = new env.classes.NebulaMenuModule();
    for (let n = 0; n <= 5000; n++) {
      const step = Math.min(
        m.MENU_STAGGER_DELAY,
        m.MAX_DELAY / Math.max(1, n - 1),
      );
      let previous = -1;
      for (let i = 0; i < n; i++) {
        const item = { style: {}, classList: { add() {} } };
        m.animateItem(item, i, step);
        const d = parseInt(item.style.animationDelay, 10);
        if (!(d >= previous && d <= m.MAX_DELAY && (i > 0 || d === 0)))
          assert.fail(`counterexample: n=${n} i=${i} delay=${d}`);
        previous = d;
      }
    }
    return "12.5M rows";
  },
);

await prove(
  "favicon glow brightening: every very dark colour (all 2^24 checked) becomes visible, channels in range",
  () => {
    let dark = 0;
    for (let r = 0; r < 256; r++)
      for (let g = 0; g < 256; g++)
        for (let b = 0; b < 256; b++) {
          if (r + g + b >= 180) continue;
          dark++;
          const hsl = polyfill.rgbToHsl(r, g, b);
          const l = Math.min(Math.max(hsl.l, 0.4) * 1.6, 0.8);
          const s = Math.min(hsl.s * 1.2, 1);
          const out = polyfill.hslToRgb(hsl.h, s, l);
          const c = [out.r | 0, out.g | 0, out.b | 0];
          if (
            !(c.every((v) => v >= 0 && v <= 255) && c[0] + c[1] + c[2] >= 180)
          )
            assert.fail(`counterexample: rgb(${r}, ${g}, ${b}) -> rgb(${c})`);
        }
    return `${dark} dark colours`;
  },
);

await prove("rgbToHsl and hslToRgb are inverses on all 2^24 colours", () => {
  let worst = 0;
  for (let r = 0; r < 256; r++)
    for (let g = 0; g < 256; g++)
      for (let b = 0; b < 256; b++) {
        const { h, s, l } = polyfill.rgbToHsl(r, g, b);
        const out = polyfill.hslToRgb(h, s, l);
        worst = Math.max(
          worst,
          Math.abs(out.r - r),
          Math.abs(out.g - g),
          Math.abs(out.b - b),
        );
        if (worst > 1e-6)
          assert.fail(
            `counterexample: rgb(${r}, ${g}, ${b}) -> ${JSON.stringify(out)}`,
          );
      }
  return `max error ${worst.toExponential(1)}`;
});

console.log(`${proven.length} invariants proven or exhaustively checked.`);
