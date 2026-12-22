// Runs ui.ps1 and the colour map / mask imports against test/mock_workbench.py, a harmless Qt window of our own.
// Never touches Workbench: ui.ps1 only accepts the mock's process here.
//   node test/run-ui-test.mjs        needs a Python with PySide6 (or KIM_PYSIDE / KIM_QTDLL / QT_PLUGIN_PATH, see the mock)
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { deflateSync, crc32 } from "node:zlib";
import { runUi, makeTerrainImports } from "../ui.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "kim-ui-test-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (f) => (existsSync(f) ? readFileSync(f, "utf-8") : "");
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  " + JSON.stringify(detail))); if (!ok) failed++; };

function png(file, bits, color) {
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(4, 0); h.writeUInt32BE(4, 4); h[8] = bits; h[9] = color;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", h), chunk("IDAT", deflateSync(Buffer.alloc(4 * (1 + 4 * (color === 2 ? 3 : 1))))), chunk("IEND", Buffer.alloc(0))]));
  return file.replace(/\\/g, "/");
}

let n = 0;
async function mock(env, fn) {
  const events = join(dir, `events${++n}.txt`), log = join(dir, `console${n}.log`);
  writeFileSync(log, "");
  const p = spawn("python", ["-B", join(HERE, "mock_workbench.py"), events, log], { env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
  try {
    for (let i = 0; i < 60 && !/ready (\d+)/.test(read(events)); i++) await sleep(250);
    const pid = Number(read(events).match(/ready (\d+)/)?.[1]);
    if (!pid) throw new Error("the mock did not start");
    await sleep(500);
    const calls = [];
    const ui = async (q) => { const r = await runUi(pid, { ...q, debug: true }, { testProcess: "python" }); calls.push({ q, r }); if (process.env.VERBOSE) console.log(JSON.stringify(q), "=>", JSON.stringify(r).slice(0, 500)); return r; };
    const save = async () => { writeFileSync(events + ".save", ""); for (let i = 0; i < 30 && existsSync(events + ".save"); i++) await sleep(100); };
    const notices = async () => {
      const out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "..", "dialogs.ps1"), "-ProcessId", String(pid)], { encoding: "utf-8" });
      const l = JSON.parse(out.trim().split(/\r?\n/).pop() || "[]");
      return { handled: l.filter((d) => d.action !== "blocking").map((d) => d.title + ": " + d.text), blocking: l.filter((d) => d.action === "blocking" && d.buttons !== "Cancel").map((d) => d.title + ": " + d.text) };
    };
    const imports = makeTerrainImports({ ui, sleep, save, notices, log: () => read(log), alive: () => p.exitCode === null });
    await fn({ ui, imports, pid, calls, save, events: () => read(events) });
    console.log(`     (${calls.length} UI calls; focus given back ${calls.filter((c) => c.r.focus).length} times; cursor moved during ${calls.filter((c) => c.r.cursorMoved).length})`);
    check("  focus not kept", !calls.some((c) => c.r.focus === "taken by the dialog"), calls.filter((c) => c.r.focus).map((c) => [c.q.action, c.q.name, c.r.focus, c.r.focusWas, c.r.focusNow]));
  } finally { p.kill(); }
}

const old = png(join(dir, "old.png"), 8, 2), fresh = png(join(dir, "새 색지도.png"), 8, 2);
const gray = png(join(dir, "mask_a.png"), 8, 0), gray2 = png(join(dir, "mask_b.png"), 8, 0), rgb = png(join(dir, "mask_rgb.png"), 8, 2);

console.log("colour map");
await mock({ KIM_MOCK_SAT: old, KIM_MOCK_ROADS: "0" }, async ({ imports, events, ui }) => {
  let r = await imports.colormap({ dryRun: true });
  check("dry run fills in and cancels", r.ok && r.renderRoads === true && /satellite canceled/.test(events()) && !/satellite ok/.test(events()), r);
  r = await imports.colormap({});
  check("import with the remembered picture, roads switched on", r.ok && /finished successfully/.test(r.line) && events().includes(`satellite ok path=${old} roads=True`), [r, events()]);
  r = await imports.colormap({ file: fresh });
  check("import another picture (Korean file name)", r.ok && events().includes(`satellite ok path=${fresh} roads=True`), [r, events()]);
  check("Terrain Tool pressed once only", events().match(/terrain tool on/g)?.length === 1, events());
  r = await ui({ action: "shot", file: join(dir, "shot.png") });
  check("window picture", r.ok && !r.note && existsSync(join(dir, "shot.png")), r);
  r = await ui({ action: "press", name: "Terrain Tool", type: "CheckBox", checked: false });
  check("a wanted state that did not come is an error", !r.ok && /still On/.test(r.error), r);
  r = await ui({ action: "press", name: "Export height map..." });
  check("a missing control is an error", !r.ok, r);
});

console.log("masks");
await mock({}, async ({ imports, events }) => {
  let r = await imports.mask({ masks: [{ layer: "Grass_03", file: gray }, { layer: "ForestDeciduous_01_Base", file: gray2 }] });
  check("two masks, saved in between, notice closed", r.ok && r.imported === 2 && events().includes(`mask Grass_03 ${gray}`) && events().includes(`mask ForestDeciduous_01_Base ${gray2}`) && events().match(/saved/g)?.length === 2, [r, events()]);
  check("no other layer command ran", !/layer action (?!Priority Surface Mask Import from)/.test(events()), events());
  r = await imports.mask({ masks: [{ layer: "Grass_03", file: rgb }] });
  check("colour PNG refused", !r.ok && /grayscale/.test(r.error), r);
  r = await imports.mask({ masks: [{ layer: "NoSuchLayer", file: gray }] });
  check("unknown layer refused", !r.ok && /NoSuchLayer/.test(r.error), r);
  r = await imports.mask({ masks: [{ layer: "default", file: gray }] });
  check("default layer refused", !r.ok, r);
});

console.log("refusals");
await mock({ KIM_MOCK_DIRTY: "1" }, async ({ imports, events }) => {
  const r = await imports.colormap({});
  check("unsaved world refused", !r.ok && /unsaved/.test(r.error) && !/button/.test(events()), r);
});
await mock({ KIM_MOCK_AUTH: "1" }, async ({ ui, events, pid }) => {
  const w = (await ui({ action: "windows" })).windows.find((x) => x.title === "Script Authorization Required");
  check("authorization dialog is there", !!w, w);
  for (const q of [{ action: "press", name: "Yes" }, { action: "press", window: String(w.hwnd), name: "Yes", how: "invoke" }, { action: "key", window: "Script Authorization", key: "enter" }, { action: "contextmenu", window: "Script Authorization", name: "Yes" }]) {
    const r = await ui(q); check("refused: " + JSON.stringify(q).slice(0, 60), !r.ok && /refused/.test(r.error), r);
  }
  const b = await ui({ action: "press", window: "World Editor", name: "Terrain Tool", type: "CheckBox" });
  check("the window behind it is refused too", !b.ok, b);
  check("nobody answered it", !/AUTH/.test(events()), events());
  const wrong = await runUi(pid, { action: "windows" });
  check("a process that is not Workbench is refused", !wrong.ok && /refused/.test(wrong.error), wrong);
});

console.log(failed ? `${failed} FAILED (${dir})` : "all passed");
process.exit(failed ? 1 : 0);
