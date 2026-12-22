// Finds Nebula selectors that can never match in the installed Zen builds.
//
// A selector is dead when a name it requires (id, class, attribute or
// element) appears in none of the files of the document it styles: Zen's
// omni.ja archives, Sine, or Nebula's own script and preferences. Names
// inside :not(), :where(), :is() and :-moz-any() are not required.
//
//   npm run check:dead
//   npm run check:dead -- --zen "C:/Program Files/Zen Browser" --sine <dir>
//
// With no --zen, it reads every Zen install in the default locations. With
// no --sine, it uses the first Zen profile that has Sine.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

const root = path.resolve(import.meta.dirname, "..");
const TEXT = /\.(xhtml|html|js|mjs|css|ftl|inc|xml|json|dtd)$/;
const WORD = /[A-Za-z_][A-Za-z0-9_-]*/g;

// Each Nebula stylesheet styles one kind of document, so a name only counts
// when it appears in that document's sources.
const SCOPES = {
  chrome: (p) => !/(^|\/)(localization|devtools|pdfjs)\//.test(p),
  pip: (p) => /pictureinpicture|\/widgets\/|\/elements\//.test(p),
  pdf: (p) => /(^|\/)pdfjs\//.test(p),
  print: (p) => /print|\/widgets\/|\/elements\//.test(p),
  prefs: (p) =>
    /preferences|\/widgets\/|\/elements\//.test(p) &&
    !/(^|\/)localization\//.test(p),
  about: (p) => !/(^|\/)(localization|devtools|pdfjs)\//.test(p),
};

function parseArgs(argv) {
  const args = { zen: [], sine: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--zen") args.zen.push(argv[++i]);
    else if (argv[i] === "--sine") args.sine = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function defaultZenInstalls() {
  const candidates =
    process.platform === "win32"
      ? ["Zen Browser", "Zen Twilight"].map((name) =>
          path.join(process.env.ProgramFiles ?? "C:/Program Files", name),
        )
      : process.platform === "darwin"
        ? ["/Applications/Zen.app/Contents/Resources"]
        : ["/opt/zen", "/usr/lib/zen", "/usr/lib/zen-browser"];
  return candidates.filter((dir) => existsSync(path.join(dir, "omni.ja")));
}

function defaultSine() {
  const profiles =
    process.platform === "win32"
      ? path.join(process.env.APPDATA ?? "", "zen", "Profiles")
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library/Application Support/zen/Profiles")
        : path.join(os.homedir(), ".zen");
  if (!existsSync(profiles)) return null;
  for (const name of readdirSync(profiles)) {
    const dir = path.join(profiles, name, "chrome", "JS");
    if (existsSync(path.join(dir, "sine.sys.mjs"))) return dir;
  }
  return null;
}

// Mozilla writes omni.ja as an "optimized" jar: the central directory sits at
// the start and the end record's offsets do not point at it, so standard zip
// readers fail. Walking the central directory entries works for both layouts.
function* readJar(file) {
  const buf = readFileSync(file);
  let at = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (at !== -1 && buf.readUInt32LE(at) === 0x02014b50) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (!TEXT.test(name)) continue;
    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    yield [name, method === 8 ? inflateRawSync(data) : data];
  }
}

function* readDir(dir, base = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* readDir(file, base);
    else if (TEXT.test(entry.name))
      yield [path.relative(base, file), readFileSync(file)];
  }
}

function buildCorpus(sources, everywhere) {
  const words = Object.fromEntries(
    Object.keys(SCOPES).map((scope) => [scope, new Set()]),
  );
  for (const [name, data] of sources) {
    const file = name.split(path.sep).join("/");
    const found = data.toString("latin1").match(WORD) ?? [];
    for (const [scope, test] of Object.entries(SCOPES))
      if (test(file)) for (const word of found) words[scope].add(word);
  }
  // Sine and Nebula build markup of their own in every document.
  for (const [, data] of everywhere)
    for (const word of data.toString("latin1").match(WORD) ?? [])
      for (const set of Object.values(words)) set.add(word);
  return words;
}

function scopeOf(rule, file) {
  for (let node = rule.parent; node; node = node.parent) {
    if (node.type !== "atrule" || node.name !== "-moz-document") continue;
    if (node.params.includes("pictureinpicture")) return "pip";
    if (node.params.includes("print.html")) return "print";
    if (/about:(preferences|settings)/.test(node.params)) return "prefs";
    if (node.params.includes("about:")) return "about";
  }
  return file.endsWith("better-pdf.css") ? "pdf" : "chrome";
}

const OPTIONAL = /^:(not|where|is|-moz-any|matches)$/i;

function requiredNames(selector) {
  const names = new Set();
  selector.walk((node) => {
    for (let parent = node.parent; parent; parent = parent.parent)
      if (parent.type === "pseudo" && OPTIONAL.test(parent.value)) return;
    if (node.type === "id" || node.type === "class") names.add(node.value);
    else if (node.type === "attribute") names.add(node.attribute);
    else if (
      node.type === "tag" &&
      node.value !== "*" &&
      !/^\d/.test(node.value)
    )
      names.add(node.value.toLowerCase());
  });
  return [...names];
}

function* stylesheets(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    // The settings page styles its own markup, not Zen's.
    if (file === path.join(root, "nebula", "settings")) continue;
    if (entry.isDirectory()) yield* stylesheets(file);
    else if (entry.name.endsWith(".css")) yield file;
  }
}

function findDead(words) {
  const dead = [];
  for (const file of stylesheets(path.join(root, "nebula"))) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    postcss.parse(readFileSync(file, "utf8")).walkRules((rule) => {
      if (/keyframes/i.test(rule.parent?.name ?? "")) return;
      const known = words[scopeOf(rule, relative)];
      for (const selector of selectorParser().astSync(rule.selector).nodes) {
        const missing = requiredNames(selector).filter((n) => !known.has(n));
        if (missing.length)
          dead.push({
            at: `${relative}:${rule.source.start.line}`,
            selector: selector.toString().trim().replace(/\s+/g, " "),
            missing,
          });
      }
    });
  }
  return dead;
}

const args = parseArgs(process.argv.slice(2));
const installs = args.zen.length ? args.zen : defaultZenInstalls();
const sine = args.sine ?? defaultSine();
if (!installs.length) {
  console.error("No Zen install found. Pass --zen <install dir>.");
  process.exit(2);
}

const jars = installs.flatMap((dir) =>
  ["omni.ja", "browser/omni.ja"]
    .map((jar) => path.join(dir, jar))
    .filter((jar) => existsSync(jar) && statSync(jar).isFile()),
);
const everywhere = [
  ...readDir(path.join(root, "js")),
  ["preferences.json", readFileSync(path.join(root, "preferences.json"))],
  ...(sine ? readDir(sine) : []),
];
const words = buildCorpus(
  jars.flatMap((jar) => [...readJar(jar)]),
  everywhere,
);
const dead = findDead(words);

console.log(`Zen: ${installs.join(", ")}`);
console.log(`Sine: ${sine ?? "not found; Mods page rules may be reported"}`);
for (const { at, selector, missing } of dead)
  console.log(`${at}  ${selector}\n    missing: ${missing.join(", ")}`);
console.log(
  dead.length
    ? `${dead.length} selector(s) can never match.`
    : "No dead selectors.",
);
process.exit(dead.length ? 1 : 0);
