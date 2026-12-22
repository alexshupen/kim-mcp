// Workbench windows in the background: the ui.ps1 caller and the terrain imports built on it.
// The imports get everything from outside (ui, log text, sleep), so test/run-ui-test.mjs runs them on a mock window.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { openSync, readSync, closeSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// The PowerShell helper is started on the first request and ends itself after 2 idle minutes.
const helpers = new Map(); // test process name or "" -> helper

function helper(testProcess = "") {
  let h = helpers.get(testProcess);
  if (h) return h;
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "ui.ps1")];
  if (testProcess) args.push("-TestProcessName", testProcess);
  const p = spawn("powershell", args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  h = { p, queue: Promise.resolve(), waiting: null, err: "", idle: null };
  const drop = () => {
    if (helpers.get(testProcess) === h) helpers.delete(testProcess);
    h.waiting?.({ ok: false, error: "UI helper stopped: " + (h.err.trim().slice(0, 600) || "no message") });
  };
  p.on("exit", drop); p.on("error", drop); p.stdin.on("error", () => {});
  p.stderr.setEncoding("utf-8").on("data", (d) => { h.err += d; });
  createInterface({ input: p.stdout }).on("line", (l) => { let r; try { r = JSON.parse(l); } catch { return; } h.waiting?.(r); });
  p.unref(); p.stdin.unref?.(); p.stdout.unref?.(); p.stderr.unref?.();
  helpers.set(testProcess, h);
  return h;
}

export function runUi(pid, request, { testProcess, timeoutMs = 60000 } = {}) {
  const h = helper(testProcess);
  clearTimeout(h.idle);
  const run = () => new Promise((resolve) => {
    // The timer also keeps Node alive while the answer is pending.
    const timer = setTimeout(() => { h.waiting?.({ ok: false, error: `no answer in ${timeoutMs / 1000} s (Workbench is busy)` }); h.p.kill(); }, timeoutMs);
    h.waiting = (r) => { h.waiting = null; clearTimeout(timer); resolve(r); };
    if (h.p.exitCode !== null) return h.waiting({ ok: false, error: "UI helper stopped" });
    h.p.stdin.write(JSON.stringify({ pid, request: JSON.stringify(request) }) + "\n");
  });
  const result = h.queue.then(run);
  h.queue = result;
  result.then(() => { clearTimeout(h.idle); h.idle = setTimeout(() => h.p.stdin.end(), 120000); h.idle.unref(); });
  return result;
}

export function pngInfo(file) {
  const b = Buffer.alloc(29);
  const fd = openSync(file, "r");
  try { readSync(fd, b, 0, 29, 0); } finally { closeSync(fd); }
  if (b.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bits: b[24], color: { 0: "gray", 2: "rgb", 3: "palette", 4: "gray+alpha", 6: "rgba" }[b[25]] };
}

const WORLD = "World Editor";
const winPath = (p) => p.replace(/\\/g, "/");
const samePath = (a, b) => winPath(a).toLowerCase() === winPath(b).toLowerCase();

class StepError extends Error {}

/**
 * ctx: { ui(request) -> result, log() -> whole console.log text, notices() -> { handled, blocking } (closes OK-only boxes),
 *        save() -> saves the world, throws when that fails, alive() -> bool, sleep(ms) }
 */
export function makeTerrainImports(ctx) {
  const { ui, sleep } = ctx;

  async function must(what, request) {
    const r = await ui(request);
    if (!r.ok) throw new StepError(what + ": " + r.error);
    return r;
  }

  async function windows() { return (await must("window list", { action: "windows" })).windows; }

  // World Editor open, no dialog over it, everything saved. Returns its window.
  async function ready() {
    const all = await windows();
    const we = all.find((w) => w.title.startsWith(WORLD));
    if (!we) throw new StepError("World Editor is not open");
    if (!we.enabled) throw new StepError("World Editor waits on a dialog: " + all.filter((w) => w.enabled && w.title && w !== we).map((w) => w.title).join(" | "));
    // The import itself refuses unsaved terrain. Saving is the caller's decision, so it is not done here.
    if (we.title.trim().endsWith("*")) throw new StepError("the world has unsaved changes; run kim_world action save first");
    if (we.minimized) await must("restore", { action: "restore", window: WORLD });
    return we;
  }

  async function openTerrainTab(tab) {
    // Pressing the button again would switch the tool off, so look first.
    const tool = await must("Terrain Tool button", { action: "list", window: WORLD, name: "Terrain Tool", type: "CheckBox" });
    if (!tool.controls[0]) throw new StepError("no Terrain Tool button in the World Editor toolbar");
    if (!tool.controls[0].checked) await must("Terrain Tool", { action: "press", window: WORLD, name: "Terrain Tool", type: "CheckBox", checked: true });
    let last = null;
    for (let i = 0; i < 30; i++) { // the first use loads terrain editor data for 15-20 s
      const dock = await ui({ action: "list", window: WORLD, name: "Terrain Tool", type: "TabItem" });
      const t = dock.ok && dock.controls[0];
      if (t && !t.selected) await ui({ action: "press", window: WORLD, name: "Terrain Tool", type: "TabItem" });
      last = await ui({ action: "press", window: WORLD, name: tab, type: "TabItem" });
      if (last.ok && last.after !== "NotSelected") return;
      await sleep(1500);
    }
    throw new StepError(`the ${tab} tab of the Terrain Tool did not open: ${last?.error || "still not selected"}`);
  }

  async function newDialog(result, title) {
    for (let i = 0; i < 20; i++) {
      const w = (result.opened || []).find((x) => x.enabled && x.title) || (await windows()).find((x) => x.enabled && x.title === title);
      if (w && w.title === title) return w;
      if (w) throw new StepError(`a dialog opened, but it is '${w.title}', not '${title}'` + ((await ctx.notices()).blocking.join(" | ") || ""));
      await sleep(500);
    }
    throw new StepError(`'${title}' did not open`);
  }

  async function chooseFile(dialog, file) {
    const window = String(dialog.hwnd);
    const want = winPath(file), cut = want.lastIndexOf("/"), folder = want.slice(0, cut + 1), base = want.slice(cut + 1);
    const look = async () => {
      const c = (await must("file dialog", { action: "list", window })).controls;
      return { name: c.find((x) => x.type === "Edit" && x.name === "File name:")?.value || "", folder: winPath(c.find((x) => x.type === "ComboBox" && /[\\/]/.test(x.value || ""))?.value || "").replace(/\/$/, "") + "/" };
    };
    // Open is invoked, not clicked: while the name suggestions are showing, a click only closes that list.
    // Folder first, then the name: Qt shortens a full path to the bare name by itself without going to the folder.
    let now = await look();
    if (!samePath(now.folder, folder)) {
      await must("folder", { action: "set", window, name: "File name:", type: "Edit", text: folder, mayChange: true });
      await must("Open folder", { action: "press", window, name: "Open", type: "Button", how: "invoke" });
      for (let i = 0; i < 10 && !samePath((now = await look()).folder, folder); i++) await sleep(300);
      if (!samePath(now.folder, folder)) throw new StepError(`the file dialog stays in ${now.folder} instead of ${folder}`);
    }
    // Pick the row in the list. A name that is only typed loses to a row still selected from before, such as the folder.
    let row;
    for (let i = 0; i < 6; i++) {
      row = await ui({ action: "press", window, name: base, within: "Files", deep: true, how: "select" });
      if (row.ok) break;
      await sleep(300);
    }
    // The name box does not follow the row while it has the keyboard.
    if (!row.ok || (await look()).name !== base) await must("file name", { action: "set", window, name: "File name:", type: "Edit", text: base });
    now = await look();
    if (now.name !== base || !samePath(now.folder, folder)) throw new StepError(`the file dialog shows '${now.name}' in ${now.folder} instead of ${want}`);
    // An open suggestion list can swallow the first press, so look whether the dialog closed and press again.
    for (const how of ["invoke", "click", "invoke"]) {
      const r = await ui({ action: "press", window, name: "Open", type: "Button", how });
      for (let i = 0; i < 6; i++) {
        if (!(await windows()).some((w) => w.hwnd === dialog.hwnd)) return;
        await sleep(150);
      }
      if (!r.ok) throw new StepError("Open: " + r.error);
    }
    throw new StepError("the file dialog did not accept " + file);
  }

  // Leave no dialog open behind a failed step: it would block Workbench for the user and every other tool.
  async function closeOurs(titles) {
    const closed = [];
    for (let i = 0; i < 3; i++) {
      const w = (await windows().catch(() => [])).find((x) => x.enabled && titles.includes(x.title));
      if (!w) break;
      const r = await ui({ action: "press", window: String(w.hwnd), name: "Cancel", type: "Button" });
      if (!r.ok) break;
      closed.push(w.title);
    }
    return closed;
  }

  // The result line in console.log is the proof; windows are only read to notice a refusal or a crash.
  async function waitForLog(offset, pattern, timeoutSec, t0) {
    const end = Date.now() + timeoutSec * 1000;
    let nextLook = Date.now() + 5000;
    while (Date.now() < end) {
      const part = ctx.log().slice(offset);
      const m = part.match(pattern);
      if (m) {
        const line = part.slice(part.lastIndexOf("\n", m.index) + 1).split(/\r?\n/)[0].trim();
        return { finished: /successfully/.test(line), line, sec: Math.round((Date.now() - t0) / 1000) };
      }
      if (!ctx.alive()) throw new StepError("Workbench is gone (crashed?) during the import");
      if (Date.now() > nextLook) {
        nextLook = Date.now() + 15000;
        const d = await ctx.notices();
        if (d.blocking.length) throw new StepError("Workbench waits on a dialog: " + d.blocking.join(" | "));
        const no = d.handled.find((h) => /saved? (first|your changes)|cannot|failed|not found|prohibited/i.test(h));
        if (no && !ctx.log().slice(offset).match(pattern)) throw new StepError("Workbench refused: " + no);
      }
      await sleep(1500);
    }
    throw new StepError(`no result line in the log after ${timeoutSec} s; the import may still run (kim_ui action windows shows it)`);
  }

  async function guarded(ours, fn) {
    try { return await fn(); }
    catch (e) {
      if (!(e instanceof StepError)) throw e;
      const closed = await closeOurs(ours);
      const late = await ctx.notices().catch(() => null);
      return { ok: false, error: e.message, dialogsClosed: closed.length ? closed : undefined, notices: late?.handled.length ? late.handled : undefined };
    }
  }

  const SAT = "Import Satellite Map";

  async function colormap({ file, renderRoads = true, timeoutSec = 300, dryRun = false } = {}) {
    if (file && !existsSync(file)) return { ok: false, error: "not found: " + file };
    return guarded([SAT, "Import satellite map"], async () => {
      await ready();
      await openTerrainTab("Manage");
      const dlg = await newDialog(await must("import button", { action: "press", window: WORLD, name: "Import satellite map...", type: "Button" }), SAT);
      const window = String(dlg.hwnd);
      const read = async () => {
        const c = (await must("dialog", { action: "list", window })).controls;
        const edits = c.filter((x) => x.type === "Edit");
        return { path: edits.map((x) => x.value || "").find((v) => /[\\/].+\.\w+$/.test(v)) || "", roads: c.find((x) => x.type === "CheckBox" && x.name === "Render roads")?.checked };
      };
      let now = await read();
      if (file && !samePath(now.path, file)) {
        const before = new Set((await windows()).map((w) => w.hwnd));
        await must("... button", { action: "press", window, name: "...", type: "Button" });
        let pick = null;
        for (let i = 0; i < 20 && !pick; i++) { await sleep(300); pick = (await windows()).find((w) => !before.has(w.hwnd) && w.enabled && w.title); }
        if (!pick) throw new StepError("the file dialog did not open");
        try { await chooseFile(pick, file); }
        catch (e) { await ui({ action: "press", window: String(pick.hwnd), name: "Cancel", type: "Button" }); throw e; }
        now = await read();
        if (!samePath(now.path, file)) throw new StepError(`the dialog shows '${now.path}' instead of ${file}`);
      }
      if (now.roads === undefined) throw new StepError("no 'Render roads' box in the dialog");
      if (now.roads !== renderRoads) {
        await must("Render roads", { action: "press", window, name: "Render roads", type: "CheckBox", checked: renderRoads });
        now = await read();
        if (now.roads !== renderRoads) throw new StepError("could not set 'Render roads'");
      }
      if (!now.path) throw new StepError("the dialog remembers no picture; pass file");
      if (!existsSync(now.path)) throw new StepError("the dialog's picture does not exist: " + now.path);
      if (dryRun) { const closed = await closeOurs([SAT]); return { ok: closed.length > 0, dryRun: true, file: now.path, renderRoads: now.roads, note: "dialog filled in and cancelled; nothing imported" }; }
      const offset = ctx.log().length, t0 = Date.now();
      await must("OK", { action: "press", window, name: "OK", type: "Button" });
      const r = await waitForLog(offset, /Satellite map import (finished successfully|canceled by user|failed)|Failed to save terrain data|Invalid\/unsupported PNG format/, timeoutSec, t0);
      const late = await ctx.notices();
      return { ok: r.finished, file: now.path, renderRoads: now.roads, ...r, finished: undefined, notices: late.handled.length ? late.handled : undefined };
    });
  }

  const MASK = "Import surface mask";

  async function oneMask({ layer, file }, timeoutSec) {
    const png = pngInfo(file);
    if (!png) throw new StepError("not a PNG: " + file);
    if (png.color !== "gray" || png.bits !== 8) throw new StepError(`the mask must be 8-bit grayscale, this is ${png.bits}-bit ${png.color}: ${file}`);
    // mustSelect: with the wrong layer selected, the mask would overwrite that one.
    const menu = await must("layer menu", { action: "contextmenu", window: WORLD, within: "Terrain Tool", deep: true, name: layer, mustSelect: true, pick: "Priority Surface Mask Import from..." });
    const dlg = await newDialog(menu, MASK);
    const offset = ctx.log().length, t0 = Date.now();
    await chooseFile(dlg, file);
    const r = await waitForLog(offset, /Surface mask import (finished successfully|canceled by user|failed)|Surface mask import: /, timeoutSec, t0);
    await sleep(1500);
    const late = await ctx.notices(); // "Surface mask imported successfully!" [OK]
    if (late.blocking.length) throw new StepError("after the import: " + late.blocking.join(" | "));
    return { layer, file, size: `${png.width}x${png.height}`, ok: r.finished, line: r.line, sec: r.sec, notices: late.handled.length ? late.handled : undefined };
  }

  async function mask({ masks = [], timeoutSec = 420 } = {}) {
    if (!masks.length) return { ok: false, error: "masks: [{ layer, file }] is empty" };
    for (const m of masks) {
      if (!m.layer || !m.file) return { ok: false, error: "each mask needs layer and file" };
      if (/^default$/i.test(m.layer)) return { ok: false, error: "Workbench does not allow a mask on the 'default' layer" };
      if (!existsSync(m.file)) return { ok: false, error: "not found: " + m.file };
    }
    const done = [];
    const r = await guarded([MASK], async () => {
      await ready();
      await openTerrainTab("Paint");
      for (const m of masks) {
        const one = await oneMask(m, timeoutSec);
        done.push(one);
        if (!one.ok) throw new StepError(`${m.layer}: ${one.line}`);
        // Workbench wants terrain changes saved before the next import, and the tiles are on disk already.
        if ((await windows()).some((w) => w.title.startsWith(WORLD) && w.title.trim().endsWith("*"))) {
          try { await ctx.save(); one.saved = true; } catch (e) { throw new StepError(`saving after ${m.layer}: ${e.message}`); }
        }
      }
      return { ok: true };
    });
    return { ...r, imported: done.filter((d) => d.ok).length, of: masks.length, masks: done };
  }

  return { colormap, mask };
}
