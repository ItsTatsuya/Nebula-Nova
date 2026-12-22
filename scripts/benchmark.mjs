// Compares the performance of two copies of the theme in a real Zen window.
//
//   npm run benchmark -- --a <old copy> --b <new copy>
//
// A copy is a folder with theme.json in it, such as a checkout of a release:
//   git clone https://github.com/ItsTatsuya/Nebula-Nova old
//   git -C old checkout <commit of the release>
//
// Options:
//   --repeats 6      measured launches of each copy; 4 or more for a verdict
//   --seconds 5      length of each scenario
//   --transparent    turn transparent browsing on
//   --light          light mode instead of dark
//   --baseline       also measure Zen without the theme
//   --only a,b       run only these scenarios (names in SCENARIOS)
//   --out file.json  save every sample
//   --zen <dir>      Zen's install folder
//   --sine <dir>     a profile's chrome folder that has Sine in it
//
// How it stays fair, and what it cannot tell you, is in docs/benchmark.md.
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

if (process.platform !== "win32")
  throw new Error("GPU time is read from Windows counters; run it on Windows.");

const { values: options } = parseArgs({
  options: {
    a: { type: "string" },
    b: { type: "string" },
    repeats: { type: "string", default: "6" },
    seconds: { type: "string", default: "5" },
    transparent: { type: "boolean", default: false },
    light: { type: "boolean", default: false },
    baseline: { type: "boolean", default: false },
    only: { type: "string" },
    out: { type: "string" },
    zen: {
      type: "string",
      default: path.join(process.env.ProgramFiles, "Zen Browser"),
    },
    sine: { type: "string" },
  },
});
if (!options.a || !options.b) throw new Error("Give both --a and --b.");
const REPEATS = Number(options.repeats);
const SECONDS = Number(options.seconds);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let running = null; // the open browser, to close it if something fails

/* ------------------------------ Scenarios ----------------------------- */

// Each runs in the browser window. `setup` is not measured. `run` is measured
// and works to a fixed timetable, so both copies are asked for the same work
// in the same time; without it the window is simply left alone.
const SCENARIOS = {
  idle: {
    label: "Nothing happening",
    setup: `await open(STILL)`,
  },
  sidebar: {
    label: "Compact sidebar over a moving page",
    setup: `await open(MOVING); sidebar(true)`,
  },
  player: {
    label: "Same, with the media player showing",
    setup: `
      await open(SOUND);
      const media = gBrowser.selectedTab;
      for (let i = 0; i < 40 && !media.soundPlaying; i++) await wait(100);
      await open(MOVING);
      sidebar(true);
      const player = () => document.querySelector("#zen-media-controls-toolbar .zen-media-main-vbox, #zen-media-controls-toolbar .zen-media-card")?.getClientRects().length;
      for (let i = 0; i < 80 && !player(); i++) await wait(100);
      if (!player()) throw new Error("the media player did not show");
      if (!media.soundPlaying) throw new Error("no sound");`,
  },
  hover: {
    label: "Pointer moving across the tabs",
    setup: `await open(STILL); sidebar(true)`,
    run: `
      const tabs = gBrowser.visibleTabs;
      await every(50, (step) => {
        const box = tabs[Math.floor(step / 4) % tabs.length].getBoundingClientRect();
        mouse("mousemove", box.x + 20 + (step % 4) * 30, box.y + box.height / 2);
      });`,
  },
  urlbar: {
    label: "Opening and closing the address bar",
    setup: `await open(STILL)`,
    run: `
      await every(500, (step) => {
        if (step % 2) { gURLBar.view.close(); gURLBar.blur(); gBrowser.selectedBrowser.focus(); }
        else { gURLBar.focus(); gURLBar.search("tab"); }
      });
      gURLBar.view.close(); gURLBar.blur();`,
  },
  tabs: {
    label: "Switching tabs",
    setup: `await open(STILL); sidebar(true)`,
    run: `
      const tabs = gBrowser.visibleTabs;
      await every(250, (step) => { gBrowser.selectedTab = tabs[step % tabs.length]; });`,
  },
  library: {
    label: "Library open over a moving page",
    setup: `
      await open(MOVING); sidebar(true); await wait(400);
      document.getElementById("zen-library-button").click();`,
    cleanup: `document.getElementById("zen-library-button").click(); await wait(700);`,
  },
  settings: {
    label: "Scrolling Zen's settings",
    setup: `
      await open("about:preferences#privacy", 2500);
      const page = gBrowser.contentDocument.querySelector(".main-content");
      if (page.scrollHeight - page.clientHeight < 600) throw new Error("nothing to scroll");`,
    run: `
      const page = gBrowser.contentDocument.querySelector(".main-content");
      await every(16, (step) => {
        const room = page.scrollHeight - page.clientHeight;
        const at = (step * 12) % (room * 2);
        page.scrollTop = at > room ? room * 2 - at : at;
      });`,
  },
};

const chosen = options.only?.split(",") ?? Object.keys(SCENARIOS);
for (const name of chosen)
  if (!SCENARIOS[name]) throw new Error(`Unknown scenario: ${name}`);

/* ------------------------------ Test pages ---------------------------- */

const temp = mkdtempSync(path.join(os.tmpdir(), "nebula-benchmark-"));

function writePages() {
  const page = (name, body) => {
    const file = path.join(temp, `${name}.html`);
    writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><title>${name}</title>${body}`,
    );
    return pathToFileURL(file).href;
  };
  // A quiet tone. Zen's player needs sound that really plays; the profile
  // turns the output volume down to nothing. Media under 3 seconds long does
  // not get a player.
  const rate = 8000;
  const samples = rate * 10;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    wav.writeInt16LE(
      Math.round(Math.sin((i / rate) * 880 * Math.PI) * 6000),
      44 + i * 2,
    );
  writeFileSync(path.join(temp, "tone.wav"), wav);
  const text = "<p>The quick brown fox jumps over the lazy dog.</p>".repeat(40);
  return {
    STILL: page(
      "Still",
      `<body style="background:#446;color:#fff;font:16px sans-serif">${text}`,
    ),
    MOVING: page(
      "Moving",
      `<style>
        body { margin: 0; overflow: hidden; background: #223; color: #fff; font: 20px sans-serif }
        div { width: 200vw; background: repeating-linear-gradient(60deg, #c43 0 80px, #38c 80px 160px, #eb3 160px 240px); animation: move 4s linear infinite }
        @keyframes move { to { transform: translateX(-480px) } }
      </style><div>${text}</div>`,
    ),
    SOUND: page(
      "Sound",
      `<audio src="tone.wav" loop autoplay></audio><script>
        navigator.mediaSession.metadata = new MediaMetadata({ title: "Tone", artist: "Benchmark" });
      </script>`,
    ),
  };
}

/* ------------------------------- Profiles ----------------------------- */

function findSine() {
  if (options.sine) return options.sine;
  const profiles = path.join(process.env.APPDATA, "zen/Profiles");
  const found = readdirSync(profiles)
    .map((name) => path.join(profiles, name, "chrome"))
    .find((dir) => existsSync(path.join(dir, "JS/sine.sys.mjs")));
  if (!found) throw new Error("No profile with Sine found; pass --sine.");
  return found;
}

const PREFS = {
  "app.update.enabled": false,
  "browser.aboutwelcome.enabled": false,
  "browser.sessionstore.resume_from_crash": false,
  "browser.shell.checkDefaultBrowser": false,
  "browser.tabs.allow_transparent_browser": options.transparent,
  "browser.tabs.unloadOnLowMemory": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "extensions.update.enabled": false,
  // The same frame rate on every monitor.
  "layout.frame_rate": 60,
  "media.autoplay.default": 0,
  "media.volume_scale": "0.0",
  "sine.allow-unsafe-js": true,
  "sine.auto-updates": false,
  "sine.engine.auto-update": false,
  "toolkit.startup.max_resumed_crashes": -1,
  "ui.prefersReducedMotion": 0,
  "ui.prefersReducedTransparency": 0,
  "ui.systemUsesDarkTheme": options.light ? 0 : 1,
  // The window sits outside the screen, where the real pointer and other
  // windows cannot disturb it. Without this Zen would stop drawing it.
  "widget.windows.window_occlusion_tracking.enabled": false,
  "zen.view.compact.enable-at-startup": true,
  "zen.welcome-screen.seen": true,
};

function makeProfile(name, theme, sine, port) {
  const profile = path.join(temp, name);
  const mods = path.join(profile, "chrome/sine-mods");
  mkdirSync(mods, { recursive: true });
  const prefs = { ...PREFS, "marionette.port": port };
  writeFileSync(
    path.join(profile, "user.js"),
    Object.entries(prefs)
      .map(([key, value]) => `user_pref("${key}", ${JSON.stringify(value)});`)
      .join("\n"),
  );
  for (const part of ["JS", "utils"])
    cpSync(path.join(sine, part), path.join(profile, "chrome", part), {
      recursive: true,
    });
  let manifest = {};
  let chrome = "";
  let content = "";
  if (theme) {
    const target = path.join(mods, "Nebula");
    for (const part of [
      "nebula",
      "js",
      "preferences.json",
      "theme.json",
      "userChrome.css",
      "userContent.css",
    ])
      cpSync(path.join(theme, part), path.join(target, part), {
        recursive: true,
      });
    const template = path.join(theme, "template/mods.json");
    manifest = JSON.parse(readFileSync(template, "utf8"));
    Object.assign(manifest.Nebula, { enabled: true, "no-updates": true });
    const link = (file) =>
      `@import "${pathToFileURL(path.join(target, file)).href}";\n`;
    chrome = link("userChrome.css");
    content = link("userContent.css");
  }
  writeFileSync(path.join(mods, "mods.json"), JSON.stringify(manifest));
  writeFileSync(path.join(mods, "chrome.css"), chrome);
  writeFileSync(path.join(mods, "content.css"), content);
  return profile;
}

/* -------------------------------- Browser ----------------------------- */

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Firefox's own automation protocol, "<length>:<json>" over a socket. */
class Browser {
  #socket;
  #buffer = Buffer.alloc(0);
  #waiting = [];
  #id = 0;

  static async launch(profile, port) {
    const browser = new Browser();
    const child = spawn(
      path.join(options.zen, "zen.exe"),
      [
        "-marionette",
        "-remote-allow-system-access",
        "-no-remote",
        "-profile",
        profile,
      ],
      {
        stdio: "ignore",
        env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
      },
    );
    browser.pid = child.pid;
    running = browser;
    await browser.#connect(port);
    const { capabilities } = await browser.command("WebDriver:NewSession", {
      capabilities: { alwaysMatch: {} },
    });
    // zen.exe may start a second process and leave; this is the real one.
    browser.pid = capabilities["moz:processID"];
    await browser.command("Marionette:SetContext", { value: "chrome" });
    return browser;
  }

  async #connect(port) {
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          const socket = net.connect(port, "127.0.0.1");
          const timer = setTimeout(() => {
            socket.destroy();
            reject(new Error("no greeting"));
          }, 5000);
          socket.once("error", reject);
          this.#waiting = [
            () => {
              clearTimeout(timer);
              resolve();
            },
          ];
          socket.on("data", (data) => this.#receive(data));
          this.#socket = socket;
        });
        this.#socket.on("error", () => {});
        return;
      } catch {
        await wait(250);
      }
    }
    throw new Error("Zen did not start.");
  }

  #receive(data) {
    this.#buffer = Buffer.concat([this.#buffer, data]);
    for (;;) {
      const colon = this.#buffer.indexOf(":");
      if (colon < 0) return;
      const end = colon + 1 + Number(this.#buffer.subarray(0, colon));
      if (this.#buffer.length < end) return;
      const message = JSON.parse(this.#buffer.subarray(colon + 1, end));
      this.#buffer = this.#buffer.subarray(end);
      this.#waiting.shift()?.(message);
    }
  }

  async command(name, parameters = {}) {
    const body = JSON.stringify([0, ++this.#id, name, parameters]);
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${name} timed out`)),
        60_000,
      );
      this.#waiting.push((message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    this.#socket.write(`${Buffer.byteLength(body)}:${body}`);
    const [, , error, result] = await reply;
    if (error) throw new Error(`${name}: ${error.message}`);
    return result;
  }

  async run(code) {
    const { value } = await this.command("WebDriver:ExecuteAsyncScript", {
      script: `const done = arguments[arguments.length - 1];
        (async () => { ${HELPERS} ${code} })()
          .then((value) => done({ value: value ?? null }), (error) => done({ error: String(error) }));`,
      args: [],
      newSandbox: true,
      scriptTimeout: 50_000,
    });
    if (value.error) throw new Error(value.error);
    return value.value;
  }

  async quit() {
    await this.command("Marionette:Quit", { flags: ["eForceQuit"] }).catch(
      () => {},
    );
    this.#socket.destroy();
    for (let i = 0; i < 40; i++) {
      try {
        process.kill(this.pid, 0);
      } catch {
        return wait(1000);
      }
      await wait(250);
    }
    this.kill();
    await wait(2000);
  }

  kill() {
    spawnSync("taskkill", ["/F", "/T", "/PID", String(this.pid)]);
  }
}

const pages = writePages();
const HELPERS = `
  const { STILL, MOVING, SOUND } = ${JSON.stringify(pages)};
  const SECONDS = ${SECONDS};
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const toolbox = document.getElementById("navigator-toolbox");
  const sidebar = (open) => open ? toolbox.setAttribute("zen-has-hover", "true") : toolbox.removeAttribute("zen-has-hover");
  const mouse = (type, x, y) => window.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 0, buttons: 0 }, {});
  const open = async (url, settle = 900) => {
    const tab = gBrowser.addTrustedTab(url);
    gBrowser.selectedTab = tab;
    await wait(settle);
    return tab;
  };
  // Steps run on a clock, not one after another, so slow work is not
  // rewarded with fewer steps.
  const every = async (ms, step) => {
    const start = performance.now();
    for (let i = 0; i * ms < SECONDS * 1000; i++) {
      const left = start + i * ms - performance.now();
      if (left > 0) await wait(left);
      step(i);
    }
  };
  const snapshot = async () => {
    const info = await ChromeUtils.requestProcInfo();
    const utils = window.windowUtils;
    const cpu = (list) => list.reduce((sum, { cpuTime }) => sum + cpuTime, 0) / 1e6;
    return {
      time: performance.now(),
      window: info.cpuTime / 1e6,
      gpuProcess: cpu(info.children.filter(({ type }) => type === "gpu")),
      pages: cpu(info.children.filter(({ type }) => type !== "gpu")),
      memory: info.memory / 1048576,
      gpuPid: info.children.find(({ type }) => type === "gpu")?.pid,
      reflows: utils.framesReflowed ?? 0,
      restyles: utils.restyleGeneration ?? 0,
      paints: Number(utils.lastTransactionId ?? 0),
    };
  };
`;

/* ------------------------------- GPU time ----------------------------- */

/** Reads how long a process has kept the GPU's 3D engine busy, in ms. */
class GpuClock {
  #child;
  #replies = [];

  constructor() {
    this.#child = spawn("powershell", ["-NoProfile", "-Command", "-"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    createInterface({ input: this.#child.stdout }).on("line", (line) =>
      this.#replies.shift()?.(line),
    );
  }

  async read(pid) {
    const reply = new Promise((resolve) => this.#replies.push(resolve));
    this.#child.stdin.write(
      `$r = @(Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine -Filter "Name like 'pid[_]${pid}[_]%engtype[_]3D%'"); "$(($r | Measure-Object RunningTime -Sum).Sum) $($r[0].Timestamp_Sys100NS)"\n`,
    );
    const [busy, at] = (await reply).split(" ").map(Number);
    if (!at) throw new Error("Windows gave no GPU counters for Zen.");
    return { busy: busy / 1e4, at: at / 1e4 };
  }

  close() {
    this.#child.kill();
  }
}

/* ------------------------------ Measuring ----------------------------- */

async function measure(browser, gpu, name) {
  const { setup, run, cleanup = "" } = SCENARIOS[name];
  await browser.run(setup);
  await wait(1500);
  const before = await browser.run("return snapshot()");
  const gpuBefore = await gpu.read(before.gpuPid);
  if (run) await browser.run(run);
  else await wait(SECONDS * 1000);
  const gpuAfter = await gpu.read(before.gpuPid);
  const after = await browser.run("return snapshot()");
  // Back to the six plain tabs every scenario starts from.
  await browser.run(`${cleanup}
    sidebar(false);
    mouse("mousemove", innerWidth - 50, innerHeight - 50);
    const extra = [...gBrowser.tabs].filter((tab) => !tab.hasAttribute("benchmark-keep"));
    gBrowser.selectedTab = gBrowser.tabs.find((tab) => tab.hasAttribute("benchmark-keep"));
    for (const tab of extra) gBrowser.removeTab(tab, { animate: false });
    await wait(500);`);
  const seconds = (after.time - before.time) / 1000;
  const per = (key) => (after[key] - before[key]) / seconds;
  return {
    gpu:
      ((gpuAfter.busy - gpuBefore.busy) / (gpuAfter.at - gpuBefore.at)) * 1000,
    cpu: per("window") + per("gpuProcess"),
    pages: per("pages"),
    paints: per("paints"),
    reflows: per("reflows"),
    restyles: per("restyles"),
  };
}

async function session(copy, gpu, warmUp) {
  const browser = await Browser.launch(copy.profile, copy.port);
  try {
    const startup = await browser.run(`
      window.moveTo(-6000, 60);
      window.resizeTo(1600, 900);
      await wait(${warmUp || 3000});
      const { process, firstPaint, sessionRestored } = Services.startup.getStartupInfo();
      for (let i = 0; i < 6; i++) gBrowser.addTrustedTab(STILL).setAttribute("benchmark-keep", "");
      gBrowser.selectedTab = gBrowser.tabs.at(-1);
      for (const tab of [...gBrowser.tabs]) if (!tab.hasAttribute("benchmark-keep")) gBrowser.removeTab(tab, { animate: false });
      gZenCompactModeManager.preference = true;
      await wait(1500);
      return { startup: firstPaint - process, theme: !!window.Nebula, styled: getComputedStyle(document.documentElement).getPropertyValue("--nebula-color-glass") !== "" };`);
    if (!!copy.theme !== startup.styled || !!copy.theme !== startup.theme)
      throw new Error(
        `${copy.name}: the theme ${copy.theme ? "did not load" : "loaded"}.`,
      );
    if (warmUp) return null;
    const result = { startup: startup.startup };
    for (const name of chosen) result[name] = await measure(browser, gpu, name);
    result.memory = (await browser.run("return snapshot()")).memory;
    return result;
  } finally {
    await browser.quit();
    running = null;
  }
}

/* ------------------------------- Results ------------------------------ */

const median = (values) => {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The change from a to b, with a 95% interval from resampling the runs. */
function compare(a, b) {
  let seed = 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const resample = (values) =>
    median(values.map(() => values[Math.floor(random() * values.length)]));
  const changes = Array.from(
    { length: 4000 },
    () => resample(b) - resample(a),
  ).sort((x, y) => x - y);
  const low = changes[100];
  const high = changes[3899];
  const before = median(a);
  const change = median(b) - before;
  return {
    a: before,
    b: median(b),
    change,
    percent: before ? (change / before) * 100 : 0,
    low,
    high,
    clear: low > 0 || high < 0,
  };
}

const METRICS = {
  gpu: ["GPU time", "ms/s"],
  cpu: ["CPU time", "ms/s"],
  paints: ["Window repaints", "/s"],
  reflows: ["Boxes laid out", "/s"],
};

function report(copies, samples) {
  const [a, b, baseline] = copies;
  const line = (label, pick, unit) => {
    const { clear, ...r } = compare(
      samples[a.key].map(pick),
      samples[b.key].map(pick),
    );
    const n = (value) => value.toFixed(Math.abs(value) < 10 ? 2 : 0);
    // Too little to notice, and within what two runs of one copy can differ by.
    const small =
      Math.abs(r.percent) < 3 || (Math.abs(r.change) < 0.5 && unit === "ms/s");
    const verdict =
      samples[a.key].length < 4
        ? "too few launches"
        : !clear
          ? "no clear difference"
          : small
            ? "negligible"
            : r.change < 0
              ? "lower"
              : "HIGHER";
    const stock = baseline
      ? ` ${n(median(samples[baseline.key].map(pick)))} |`
      : "";
    return `| ${label} |${stock} ${n(r.a)} | ${n(r.b)} | ${r.percent > 0 ? "+" : ""}${r.percent.toFixed(0)}% | ${n(r.low)} to ${n(r.high)} | ${verdict} |`;
  };
  const head = (title) =>
    `\n${title}\n\n| |${baseline ? " No theme |" : ""} ${a.name} | ${b.name} | Change | 95% range of the change | |\n|---|${baseline ? "---|" : ""}---|---|---|---|---|`;
  const out = [];
  for (const [key, [title, unit]] of Object.entries(METRICS)) {
    out.push(head(`**${title} (${unit})**`));
    for (const name of chosen)
      out.push(line(SCENARIOS[name].label, (run) => run[name][key], unit));
  }
  out.push(head("**Once per launch**"));
  out.push(line("Start to first paint (ms)", (run) => run.startup, "ms"));
  out.push(line("Memory, main process (MB)", (run) => run.memory, "MB"));
  return out.join("\n");
}

/* --------------------------------- Main ------------------------------- */

const gpu = new GpuClock();
process.on("SIGINT", () => {
  running?.kill();
  process.exit(1);
});

try {
  const sine = findSine();
  const version = (dir) =>
    JSON.parse(readFileSync(path.join(dir, "theme.json"), "utf8")).version;
  const copies = [
    { key: "a", theme: path.resolve(options.a) },
    { key: "b", theme: path.resolve(options.b) },
    ...(options.baseline ? [{ key: "none", theme: null }] : []),
  ];
  for (const copy of copies) {
    copy.name = copy.theme ? version(copy.theme) : "No theme";
    copy.port = await freePort();
    copy.profile = makeProfile(copy.key, copy.theme, sine, copy.port);
  }
  if (copies[0].name === copies[1].name)
    for (const copy of copies.slice(0, 2)) copy.name += ` (${copy.key})`;

  // A new profile builds caches on its first launch and catches up on
  // background work after it, so two launches go by unmeasured.
  for (const settle of [6000, 25_000])
    for (const copy of copies) await session(copy, gpu, settle);

  const samples = Object.fromEntries(copies.map(({ key }) => [key, []]));
  for (let i = 0; i < REPEATS; i++) {
    // Forward, then backward, so slow drift hits every copy alike.
    for (const copy of i % 2 ? copies.toReversed() : copies) {
      samples[copy.key].push(await session(copy, gpu, false));
      console.error(`run ${i + 1}/${REPEATS}: ${copy.name}`);
    }
  }

  const machine = {
    zen: /^Version=(.*)$/m
      .exec(readFileSync(path.join(options.zen, "application.ini"), "utf8"))[1]
      .trim(),
    cpu: os.cpus()[0].model.trim(),
    windows: os.release(),
    transparent: options.transparent,
    scheme: options.light ? "light" : "dark",
    repeats: REPEATS,
    seconds: SECONDS,
  };
  console.log(
    Object.entries(machine)
      .map(([key, value]) => `${key}: ${value}`)
      .join(", "),
  );
  console.log(report(copies, samples));
  if (options.out)
    writeFileSync(
      options.out,
      JSON.stringify(
        { machine, names: copies.map(({ name }) => name), samples },
        null,
        2,
      ),
    );
} finally {
  running?.kill();
  gpu.close();
  await wait(1000);
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    console.error(`Could not delete ${temp}; it is safe to remove.`);
  }
}
