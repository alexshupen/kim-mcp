#!/usr/bin/env node
// Kim MCP: Workbench tools beside enfusion-mcp: instant code (kim_exec), background compile/input, play-mode
// tools for vehicles, characters, maps and assets, and allowlisted dialog handling.
// Zero dependencies. Talks to the Workbench NET API (TCP 5775) like enfusion-mcp does.
//
// MCP mode:  node server.mjs
// CLI mode:  node server.mjs call <tool> ['{"json":"args"}']   (for testing without an MCP client)

import { Socket } from "node:net";
import { existsSync, readdirSync, statSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir, tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { runUi, makeTerrainImports } from "./ui.mjs";
import { makeMapTools } from "./map.mjs";

const HOST = "127.0.0.1";
const PORT = Number(process.env.KIMMCP_PORT || 5775);
const CLIENT_ID = "KimMCP";

// ---------- NET API wire protocol (see enfusion-mcp dist/workbench/protocol.js) ----------

function pstr(s) {
  const b = Buffer.from(s, "utf-8");
  const len = Buffer.alloc(4);
  len.writeInt32LE(b.length, 0);
  return Buffer.concat([len, b]);
}

function readPstr(buf, off) {
  const n = buf.readInt32LE(off);
  return { value: buf.toString("utf-8", off + 4, off + 4 + n), next: off + 4 + n };
}

function wbCall(apiFunc, params = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ver = Buffer.alloc(4);
    ver.writeInt32LE(1, 0);
    const req = Buffer.concat([ver, pstr(CLIENT_ID), pstr("JsonRPC"), pstr(JSON.stringify({ ...params, APIFunc: apiFunc }))]);
    const sock = new Socket();
    const chunks = [];
    const timer = setTimeout(() => { sock.destroy(); reject(new Error(`timeout after ${timeoutMs} ms (Workbench busy, or not reachable while in this state)`)); }, timeoutMs);
    sock.on("data", (d) => chunks.push(d));
    sock.on("error", (e) => { clearTimeout(timer); reject(e.code === "ECONNREFUSED" ? new Error("Workbench NET API not reachable on port " + PORT + " (is Workbench running?)") : e); });
    sock.on("close", () => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      if (buf.length < 4) return reject(new Error("empty response"));
      try {
        const st = readPstr(buf, 0);
        if (st.value !== "Ok") return reject(new Error("Workbench error: " + st.value));
        if (buf.length <= st.next) return resolve({});
        const pl = readPstr(buf, st.next).value;
        resolve(pl ? JSON.parse(pl) : {});
      } catch (e) { reject(e); }
    });
    sock.connect(PORT, HOST, () => sock.end(req));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- engine $profile folder lookup ----------

function profileCandidates() {
  const docs = join(homedir(), "Documents", "My Games");
  const out = [];
  if (process.env.KIMMCP_PROFILE) out.push(process.env.KIMMCP_PROFILE);
  if (existsSync(docs)) {
    for (const d of readdirSync(docs)) {
      if (/reforger/i.test(d)) out.push(join(docs, d, "profile"), join(docs, d));
    }
  }
  return out.filter(existsSync);
}

function findNewestShot(baseName, sinceMs) {
  let best = null;
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name.toLowerCase().startsWith(baseName.toLowerCase()) && /\.(bmp|png|jpg)$/i.test(e.name)) {
        const m = statSync(p).mtimeMs;
        if (m >= sinceMs - 2000 && (!best || m > best.m)) best = { p, m };
      }
    }
  };
  for (const root of profileCandidates()) walk(root, 0);
  return best?.p || null;
}

function bmpToPng(bmp) {
  // Optional: PNG is easier to view and send. Falls back to the BMP when Pillow is missing.
  const png = bmp.replace(/\.bmp$/i, ".png");
  try {
    execFileSync("python", ["-I", "-c", "import sys;from PIL import Image;Image.open(sys.argv[1]).save(sys.argv[2])", bmp, png], { stdio: "ignore" });
    return png;
  } catch { return bmp; }
}

// ---------- which Workbench owns the port, and its console.log ----------

const ADDON = process.env.KIMMCP_ADDON || "C:/test/test";
const HERE = dirname(fileURLToPath(import.meta.url));
const WB_LOGS = join(homedir(), "Documents", "My Games", "ArmaReforgerWorkbench", "logs");

function ps(cmd) {
  return execFileSync("powershell", ["-NoProfile", "-Command", cmd], { encoding: "utf-8" }).trim();
}

function portOwner() {
  const out = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf-8" });
  const m = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(":" + PORT) && c[3] === "LISTENING");
  return m ? Number(m[4]) : null;
}

function workbenchInfo(pid = portOwner()) {
  if (!pid) return null;
  let j;
  // After a crash, Workbench's CrashReporter.exe inherits the listening socket: the port shows the dead pid.
  try { j = JSON.parse(ps(`Get-Process -Id ${pid} | Select-Object Id,MainWindowTitle,@{n='start';e={$_.StartTime.ToString('yyyy-MM-dd HH:mm:ss')}} | ConvertTo-Json`)); }
  catch { return { pid, dead: true, hint: "port " + PORT + " is held by dead pid " + pid + ": after a Workbench crash its CrashReporter.exe keeps the socket. Stop CrashReporter.exe (Workbench folder), then kim_launch." }; }
  const start = new Date(j.start.replace(" ", "T")).getTime();
  // Log folders are named by Workbench start time: take the first one at or after it (two Workbenches = two folders).
  let log = null, best = Infinity;
  for (const d of readdirSync(WB_LOGS)) {
    const m = d.match(/^logs_(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)$/);
    if (!m) continue;
    const t = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`).getTime();
    const dt = t - start;
    if (dt >= -3000 && dt < best) { best = dt; log = join(WB_LOGS, d, "console.log"); }
  }
  return { pid, title: j.MainWindowTitle, started: j.start, log };
}

const COMPILE_DONE = "Compiling Game scripts took";

// Clicks Ignore on the "Enfusion engine" resource-leak assert (426 px wide) of this process with posted
// messages, so no focus is needed. Same logic as tools/bgcompile.sh.
const DISMISS_PY = String.raw`
import ctypes, sys
from ctypes import wintypes
u = ctypes.windll.user32
pid = int(sys.argv[1])
CB = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
def txt(h):
    b = ctypes.create_unicode_buffer(4096); u.GetWindowTextW(h, b, 4096); return b.value
def cls(h):
    b = ctypes.create_unicode_buffer(64); u.GetClassNameW(h, b, 64); return b.value
@CB
def cb(h, l):
    p = wintypes.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(p))
    if p.value != pid or not u.IsWindowVisible(h) or txt(h) != 'Enfusion engine' or cls(h) != '#32770':
        return True
    kids = []
    @CB
    def kc(c, l2):
        kids.append((c, cls(c), txt(c))); return True
    u.EnumChildWindows(h, kc, 0)
    body = ' '.join(t for c, k, t in kids if k == 'Static')
    # Only the vanilla/handler leak assert; anything else stays for the user.
    if 'Resources are leaking' not in body:
        print('other: ' + body[:200].replace('\n', ' ')); return True
    for c, k, t in kids:
        if k == 'Button' and ('Ignore' in t or '\ubb34\uc2dc' in t):
            u.PostMessageW(c, 0x00F5, 0, 0)  # BM_CLICK, no focus needed
            print('dismissed'); return True
    print('no ignore button'); return True
u.EnumWindows(cb, 0)
`;

// Visible top-level window titles of one process: tells a blocking dialog ("Virtual machine exception",
// "Script Authorization Required", leak assert) apart from a busy Workbench.
const TITLES_PY = String.raw`
import ctypes, sys
from ctypes import wintypes
sys.stdout.reconfigure(encoding='utf-8')
u = ctypes.windll.user32
pid = int(sys.argv[1])
@ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
def cb(h, l):
    p = wintypes.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(p))
    if p.value == pid and u.IsWindowVisible(h):
        b = ctypes.create_unicode_buffer(1000); u.GetWindowTextW(h, b, 1000)
        if b.value: print(b.value)
    return True
u.EnumWindows(cb, 0)
`;

function windowTitles(pid) {
  try { return execFileSync("python", ["-I", "-c", TITLES_PY, String(pid)], { encoding: "utf-8" }).split(/\r?\n/).filter(Boolean); } catch { return []; }
}

function blockingDialogs(pid = portOwner()) {
  if (!pid) return [];
  return windowTitles(pid).filter((t) => !/^Enfusion Workbench|^World Editor|^Script Editor|^Resource Manager/.test(t));
}

// Dialogs that stop Workbench while a call runs. Checked every 1.5 s during each call:
// allowed ones are answered at once, anything else ends the call with its text (no 30-60 s timeout).
const MAIN_WINDOW = /^(Enfusion Workbench|World Editor|Script Editor|Resource Manager|Arma Reforger Workbench)/;

function runDialogsPs(pid) {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "dialogs.ps1"), "-ProcessId", String(pid)], { encoding: "utf-8", timeout: 20000 });
    return JSON.parse(out.trim().split(/\r?\n/).pop() || "[]");
  } catch { return []; }
}

function handleDialogs(pid) {
  const handled = [], blocking = [];
  if (!pid) return { handled, blocking };
  const titles = windowTitles(pid).filter((t) => !MAIN_WINDOW.test(t)); // cheap check first
  if (!titles.length) return { handled, blocking };
  if (titles.includes("Enfusion engine")) { // Win32 assert box (Abort/Retry/Ignore)
    const r = dismissLeakDialog(pid);
    if (r.includes("dismissed")) handled.push("ignored 'Resources are leaking' assert");
    else blocking.push("engine assert: " + r.trim() + " (the user decides)");
  }
  if (titles.some((t) => t !== "Enfusion engine")) {
    for (const d of runDialogsPs(pid)) {
      if (d.action === "authorized") handled.push("authorized: " + d.text);
      else if (d.action === "ok") handled.push("notice closed: " + d.title + ": " + d.text);
      else if (/virtual machine exception/i.test(d.title)) blocking.push("Virtual machine exception (a script hit a NULL or similar): " + d.text.slice(0, 300) + " -> the user presses Continue/Ignore, not Debug");
      else if (d.title === "Script Authorization Required") blocking.push("Script Authorization Required: " + d.text + " (not in auth-allow.txt: the user decides; add it there only with their OK)");
      else if (d.buttons === "Cancel") continue; // a progress window (terrain, map imports): it closes by itself
      else blocking.push(d.title + ": " + d.text + " [" + d.buttons + "]");
    }
  }
  return { handled, blocking };
}

async function wbCallChecked(apiFunc, params, timeoutMs) {
  const pid = portOwner();
  const pre = handleDialogs(pid);
  if (pre.blocking.length) throw new Error("Workbench waits on a dialog: " + pre.blocking.join(" | "));
  let done = false, result, error;
  const call = wbCall(apiFunc, params, timeoutMs).then((r) => { result = r; }, (e) => { error = e; }).finally(() => { done = true; });
  const handled = [...pre.handled];
  while (!done) {
    await Promise.race([sleep(1500), call]);
    if (done) break;
    const d = handleDialogs(pid);
    handled.push(...d.handled);
    if (d.blocking.length) throw new Error("Workbench waits on a dialog: " + d.blocking.join(" | "));
  }
  if (error) throw error;
  if (handled.length && result && typeof result === "object") result.dialogsHandled = handled;
  return result;
}

function dismissLeakDialog(pid) {
  try { return execFileSync("python", ["-I", "-c", DISMISS_PY, String(pid)], { encoding: "utf-8" }); } catch { return ""; }
}

function readLog(file) {
  try { return readFileSync(file, "utf-8"); } catch { return ""; }
}

// Script errors of one compile: '(E)' lines between the compile start and its 'took' line.
function compileErrors(text) {
  return text.split(/\r?\n/).filter((l) => /\(E\)/.test(l) && /SCRIPT|@"/.test(l) && !/SCR_ResupplySelfSupportStationAction|Leaked '(KimMCP_|PacejkaPlotTool)/.test(l))
    .map((l) => l.replace(/^\S+\s+/, "").trim());
}

async function compile({ timeoutSec = 60 } = {}) {
  const wb = workbenchInfo();
  if (!wb) throw new Error("no Workbench listens on port " + PORT);
  if (!wb.log) throw new Error("log folder of Workbench pid " + wb.pid + " not found");
  const before = readLog(wb.log);
  const off = before.length;
  const n0 = before.split(COMPILE_DONE).length - 1;
  // Reload Scripts lives in the Script Editor menu: open the module if it is not open yet (no focus change).
  await wbCall("KimMCP_Editor", { action: "openScriptEditor" }, 15000).catch(() => {});
  let menuResult = null, menuError = null, dismissed = 0, blocked = null;
  // The menu call returns only when the reload is done or a dialog blocks it: do not await it.
  wbCallChecked("KimMCP_Editor", { action: "menu", module: "script", path: "Build>Reload Scripts" }, timeoutSec * 1000)
    .then((r) => { menuResult = r; }).catch((e) => { menuError = e.message; });
  const t0 = Date.now();
  let text = "";
  while (Date.now() - t0 < timeoutSec * 1000) {
    await sleep(1000);
    const d = handleDialogs(wb.pid);
    dismissed += d.handled.length;
    if (d.blocking.length) { blocked = d.blocking; break; }
    text = readLog(wb.log);
    if (text.split(COMPILE_DONE).length - 1 > n0) break;
    if (menuError) break;
    if (menuResult && menuResult.result === false) break;
  }
  const part = text.slice(off);
  const done = part.includes(COMPILE_DONE);
  const took = part.match(/Compiling Game scripts took: ([\d.]+) ms/);
  return {
    compiled: done,
    ms: took ? Number(took[1]) : null,
    // Compile errors carry a source position; other (E) lines are runtime noise from stopping the game.
    errors: compileErrors(part).filter((l) => l.includes('@"') || /Can't compile/.test(l)),
    otherErrors: compileErrors(part).filter((l) => !(l.includes('@"') || /Can't compile/.test(l))).slice(0, 10),
    dialogsHandled: dismissed,
    menu: menuResult, menuError,
    workbench: { pid: wb.pid, title: wb.title },
    dialogs: blocked || (done ? undefined : blockingDialogs(wb.pid)),
    hint: done ? undefined : "no new compile line in the log; Script Editor may be closed (kim_menu cannot reach it) or a dialog waits",
  };
}

// ---------- snippets: tested scripts in snippets/*.c run through kim_exec ----------

const SNIPPETS = join(HERE, "snippets");

function argText(args) {
  return Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => k + "=" + (Array.isArray(v) ? v.join(" ") : String(v))).join("\n");
}

async function runSnippet(name, args = {}, { keep = false, timeoutMs = 30000 } = {}) {
  const prelude = readFileSync(join(SNIPPETS, "_prelude.c"), "utf-8");
  const body = readFileSync(join(SNIPPETS, name + ".c"), "utf-8");
  const preLines = prelude.split("\n").length;
  const r = await wbCallChecked("KimMCP_Exec", { code: prelude + "\n" + body, arg: argText(args), keep }, timeoutMs);
  if (r.status !== "ok") {
    const line = r.errorLine + 1 - preLines;
    return { ok: false, error: r.error, at: line > 0 ? `snippets/${name}.c:${line}` : `snippets/_prelude.c:${r.errorLine + 1}` };
  }
  const out = r.output ? r.output.split("\n") : [];
  return { ok: !out.some((l) => l.startsWith("error:")), output: out, dialogsHandled: r.dialogsHandled };
}

const snippetTool = (name, description, properties, opts) => ({
  description, inputSchema: { type: "object", properties },
  run: async (a = {}) => runSnippet(name, a, opts),
});

// ---------- map work: Workbench windows in the background (ui.mjs), worlds, terrain and roads (map.mjs) ----------

const map = makeMapTools({
  snippet: runSnippet,
  exec: (a) => tools.kim_exec.run(a),
  call: wbCallChecked,
  rawCall: wbCall,
  title: () => windowTitles(portOwner()).find((t) => t.startsWith("World Editor")) ?? null,
  logText: () => { const wb = workbenchInfo(); return wb?.log ? readLog(wb.log) : ""; },
  sleep,
});

async function terrainImport(kind, args) {
  const wb = workbenchInfo();
  if (!wb || wb.dead) return { ok: false, error: wb?.hint || "nothing listens on port " + PORT };
  if (!wb.log) return { ok: false, error: "console.log of Workbench pid " + wb.pid + " not found; it is needed to see the import finish" };
  const s = await wbCallChecked("KimMCP_State", {}, 15000);
  if (!s.editorApi) return { ok: false, error: "World Editor is not in edit mode (closed, or play mode: kim_stop first)" };
  const imports = makeTerrainImports({
    ui: (request) => runUi(wb.pid, request),
    log: () => readLog(wb.log),
    notices: async () => handleDialogs(wb.pid),
    save: () => map.save(),
    alive: () => portOwner() === wb.pid,
    sleep,
  });
  return imports[kind](args);
}

// ---------- tools ----------

const tools = {
  kim_workbench: {
    description: "Which Workbench owns the Net API port (pid, window title, start time, its console.log path). Use it before reading logs: with two Workbenches open the newest log folder may belong to the other one.",
    inputSchema: { type: "object", properties: {} },
    run: async () => workbenchInfo() || { running: false, hint: "nothing listens on port " + PORT },
  },
  kim_launch: {
    description: "Start a Workbench project and wait until its Net API answers. project: 'dev' (C:/test/test, has the KimMCP handlers) or 'release' (C:/test/KimAmugaeCamera) or a full addon.gproj path. Returns the real Workbench pid (not the launcher's). The first play after each start shows 'Script Authorization Required' for the user to click.",
    inputSchema: { type: "object", properties: { project: { type: "string" }, timeoutSec: { type: "number" } } },
    run: async ({ project = "dev", timeoutSec = 90 } = {}) => {
      const gproj = project === "dev" ? "C:\\test\\test\\addon.gproj" : project === "release" ? "C:\\test\\KimAmugaeCamera\\addon.gproj" : project;
      const already = workbenchInfo();
      if (already?.dead) return { started: false, ...already };
      const exe = "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma Reforger Tools\\Workbench\\ArmaReforgerWorkbenchSteamDiag.exe";
      const addons = "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma Reforger\\addons,C:\\test";
      const t0 = Date.now();
      ps(`Start-Process '${exe}' -ArgumentList '-addonsDir "${addons}" -gproj "${gproj}"'`);
      if (already && !already.dead) return { started: true, note: "another Workbench already owns port " + PORT + "; the new one gets no Net API", portOwner: already };
      while (Date.now() - t0 < timeoutSec * 1000) {
        await sleep(2000);
        const wb = workbenchInfo();
        if (!wb) continue;
        try { await wbCall("KimMCP_State", {}, 3000); return { started: true, ready: true, pid: wb.pid, title: wb.title, startedAt: wb.started, log: wb.log, sec: Math.round((Date.now() - t0) / 1000) }; } catch { /* still loading */ }
      }
      return { started: true, ready: false, workbench: workbenchInfo(), hint: "Net API did not answer: check File > Options > Net API > Enabled" };
    },
  },
  kim_compile: {
    description: "WARNING: if any script has an error, the WorkbenchGame module fails and every KimMCP handler is gone until a Workbench restart (kim_launch); use kim_exec to try code first. Reload (compile) scripts in the background, with no focus or keys, and return the result read from this Workbench's own console.log: compiled true/false, time, and script error lines ('@\"file,line\": message'). Clicks Ignore on the vanilla 'Resources are leaking' assert by itself. Needs the Script Editor module open.",
    inputSchema: { type: "object", properties: { timeoutSec: { type: "number" } } },
    run: async (a = {}) => compile(a),
  },
  kim_exec: {
    description: "Run Enforce Script written on the spot inside Workbench, at once (no reload, no restart). code = statements for the body of 'void KimExec(KimMCP_ExecCtx ctx)', or a whole script that defines that function plus helper classes (set whole:true). Write results with ctx.Out(string); ctx.arg = arg. Default parent module 'wbgame' sees Game classes, GetGame(), Workbench and the World Editor API; works in edit mode and during play. A syntax error comes back as error/errorLine and breaks nothing. A runtime NULL access, though, opens a modal 'Virtual machine exception' dialog that freezes Workbench until the user presses Continue: null-check every pointer (if (!x) { ctx.Out(\"no x\"); return; }).",
    inputSchema: { type: "object", properties: { code: { type: "string" }, arg: { type: "string" }, whole: { type: "boolean" }, parent: { type: "string", enum: ["wbgame", "game"] }, keep: { type: "boolean", description: "keep the module alive: needed when the code puts its own functions in the call queue (per-frame samplers). Define void KimExecStop() to remove them; unkeep:true (with any code) calls it and frees all kept modules. Unkeep before kim_stop." }, unkeep: { type: "boolean" }, file: { type: "string", description: "path of a .c file with the whole script (defines KimExec); use instead of code for longer scripts" }, timeoutSec: { type: "number", description: "default 30; a script that takes longer keeps running in Workbench" } } },
    run: async ({ code = "", file, arg = "", whole = false, parent = "wbgame", keep = false, unkeep = false, timeoutSec = 30 }) => {
      if (file) { code = readFileSync(file, "utf-8"); whole = true; }
      if (unkeep) return wbCallChecked("KimMCP_Exec", { unkeep: true }, 15000);
      const src = whole ? code : "void KimExec(KimMCP_ExecCtx ctx)\n{\n" + code + "\n}\n";
      const r = await wbCallChecked("KimMCP_Exec", { code: src, arg, parent, keep }, timeoutSec * 1000);
      if (r.status !== "ok") return { ok: false, error: r.error, errorLine: whole ? r.errorLine + 1 : r.errorLine - 1, hint: "errorLine counts from the first line of your code" };
      return { ok: r.called === true || r.called === 1, output: r.output ? r.output.split("\n") : [] };
    },
  },
  kim_input: {
    description: "Background input during play, through the game's own InputManager (no window focus, no OS keys). hold: [{action, value, sec}] keeps an input action at a value (CharacterForward 1 = walk forward, -1 back; CharacterRight; CharacterSprint; CarThrust; CarSteering -1..1; CarBrake; ...). tap: [{action, frames}] presses a button for exactly frames frames (default 1; toggles fired twice with 150-300 ms holds); [{action, ms}] holds it for ms instead: CharacterCrouch, CharacterProne, CharacterStand, CharacterJump, CharacterRaiseWeapon, CharacterWeaponADS, CharacterReload, SwitchCameraType (1st/3rd person toggle). Turning: hold CharacterAimRight/CharacterAimLeft/CharacterAimUp/CharacterAimDown (value 1 for 0.5 s ~ 38 deg). Verified in the background 2026-12-22: forward, aim right, crouch, SwitchCameraType. release:true stops all holds. list:'filter' returns action names containing filter. Returns the active holds.",
    inputSchema: { type: "object", properties: { hold: { type: "array", items: { type: "object" } }, tap: { type: "array", items: { type: "object" } }, release: { type: "boolean" }, list: { type: "string" } } },
    run: async ({ hold = [], tap = [], release = false, list } = {}) => {
      const q = (x) => '"' + String(x).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
      const lines = [];
      if (list !== undefined) {
        lines.push(`InputManager im = GetGame().GetInputManager(); if (!im) { ctx.Out("no input manager"); return; }`,
          `string f = ${q(list)}; f.ToLower();`,
          `for (int i = 0; i < im.GetActionCount(); i++) { string n = im.GetActionName(i); string l = n; l.ToLower(); if (f.IsEmpty() || l.Contains(f)) ctx.Out(n); }`);
      }
      if (release) lines.push(`KimMCP_Drive.ReleaseAll();`);
      for (const h of hold) lines.push(`KimMCP_Drive.Hold(${q(h.action)}, ${Number(h.value ?? 1)}, ${Number(h.sec ?? 1)});`);
      // A button press is a short hold: ActivateAction returned true but did nothing for CharacterCrouch (2026-12-22).
      for (const t of tap) lines.push(t.ms ? `KimMCP_Drive.Hold(${q(t.action)}, 1, ${Number(t.ms) / 1000});` : `KimMCP_Drive.Press(${q(t.action)}, ${Math.max(1, Math.round(Number(t.frames ?? 1)))});`);
      lines.push(`ctx.Out("active: " + KimMCP_Drive.Active());`);
      const r = await tools.kim_exec.run({ code: lines.join("\n") });
      return r;
    },
  },
  kim_spawn: snippetTool("spawn", "Spawn a prefab during play (or in the edit-mode game world). prefab = path, GUID optional ('Prefabs/Vehicles/Wheeled/UAZ469/UAZ469.et'). pos = 'x y z' (default: dist m in front of the player, default 6), yaw deg (default: player's), ground 1/0 (snap to surface, default 1), lift m above it. Returns the entity id.",
    { prefab: { type: "string" }, pos: { type: "string" }, dist: { type: "number" }, yaw: { type: "number" }, ground: { type: "number" }, lift: { type: "number" } }),
  kim_teleport: snippetTool("teleport", "Move the player (or the vehicle they sit in) to pos 'x y z' and optional yaw. ground 1 (default) puts it on the surface.",
    { pos: { type: "string" }, yaw: { type: "number" }, ground: { type: "number" }, lift: { type: "number" } }),
  kim_vehicle: snippetTool("vehicle", "Vehicle work during play. action 'enter' = get the player into the nearest vehicle within radius (default 30 m), seat pilot|cargo|turret (teleports into the seat); 'exit'; 'state' (default) = speed km/h, angular velocity, engine, gear, handbrake, rpm, throttle, steering, wheel contact, health. Drive with kim_input (CarThrust, CarSteering, CarBrake, CarHandBrake; the engine starts on throttle). Per-frame data: kim_sample.",
    { action: { type: "string", enum: ["state", "enter", "exit"] }, radius: { type: "number" }, seat: { type: "string", enum: ["pilot", "cargo", "turret"] } }),
  kim_char: snippetTool("char", "Player character: action 'state' (default) = prefab, pos, health 0..1, bleeding, faction, stance/raised/ADS/sprint/3rd person/gadget, current weapon, inventory items; 'items' = items only; 'give' = spawn prefab into the inventory (count); 'heal' = full heal.",
    { action: { type: "string", enum: ["state", "items", "give", "heal"] }, prefab: { type: "string" }, count: { type: "number" } }),
  kim_sample: snippetTool("sample", "Record one line per frame for sec seconds (default 3) into the kim_log buffer under tag (default KIMSAMPLE): vehicle (pos, ypr, km/h, rpm, gear, throttle, steer) or character (pos, ypr, stance, raised, ads), plus the rendered camera. Start it, drive with kim_input, then kim_log filter=<tag>. Call kim_exec unkeep:true before kim_stop.",
    { sec: { type: "number" }, tag: { type: "string" } }, { keep: true }),
  kim_perf: snippetTool("perf", "Performance and density around the player (or pos): fps, frame time, entity / vehicle / character count within radius (default 100 m), and the top prefabs by count. Use it to find heavy spots on a map.",
    { pos: { type: "string" }, radius: { type: "number" }, top: { type: "number" } }),
  kim_find: snippetTool("find", "List files in the game's virtual file system (base game + loaded addons, incl. .pak). path (default 'Prefabs/'), ext (default '.et'), name = substring filter, max (default 200). Works in edit mode.",
    { path: { type: "string" }, ext: { type: "string" }, name: { type: "string" }, max: { type: "number" } }),
  kim_aim: snippetTool("aim", "Ray from the rendered camera (play mode): what the view centre hits (point, distance, entity prefab, surface). dist default 1000 m.",
    { dist: { type: "number" } }),
  kim_read: snippetTool("read", "Read a text file (script .c, prefab .et, .conf, .layout) from the game's virtual file system, base game .pak files included, as numbered lines. grep = only matching lines, from/count = range (default 1/400). Works in edit mode. Use it to read vanilla code when enfusion-mcp game_read has no index.",
    { path: { type: "string" }, grep: { type: "string" }, from: { type: "number" }, count: { type: "number" } }),
  kim_topview: {
    description: "Map work, edit mode: put the World Editor camera height m (default 150) above pos 'x z' looking straight down (or along dir 'x y z'), then take an engine screenshot. Returns the image path. Stop play first.",
    inputSchema: { type: "object", properties: { pos: { type: "string" }, height: { type: "number" }, dir: { type: "string" }, name: { type: "string" } }, required: ["pos"] },
    run: async ({ pos, height, dir, name = "top_" + Date.now() }) => {
      const cam = await runSnippet("topcam", { pos, height, dir });
      if (!cam.ok) return cam;
      await sleep(1500); // let terrain and objects stream in
      const shot = await tools.kim_shot.run({ name });
      return { camera: cam.output, ...shot };
    },
  },
  kim_gamemode: snippetTool("gamemode", "Map / mission check during play: game mode class and prefab, factions, spawn points (index, faction, position, name), the player's faction.",
    { max: { type: "number" } }),
  kim_burst: {
    description: "Background screen recording: the engine saves a screenshot every intervalMs (default 100 = 10 fps) for sec seconds (default 2), then they are joined into a GIF (width default 960, needs Python + Pillow). Combine with kim_input to film a motion. No window focus needed. Play mode.",
    inputSchema: { type: "object", properties: { sec: { type: "number" }, intervalMs: { type: "number" }, width: { type: "number" }, name: { type: "string" } } },
    run: async ({ sec = 2, intervalMs = 100, width = 960, name = "burst_" + Date.now() } = {}) => {
      const t0 = Date.now();
      const r = await runSnippet("burst", { sec, intervalMs, name }, { keep: true });
      if (!r.ok) return r;
      await sleep(sec * 1000 + 2500);
      await wbCall("KimMCP_Exec", { unkeep: true }).catch(() => {});
      const dir = profileCandidates().map((d) => join(d, "KimMCP")).find((d) => existsSync(d));
      if (!dir) return { ok: false, hint: "no $profile:KimMCP folder" };
      const frames = readdirSync(dir).filter((f) => f.startsWith(name + "_") && /\.(bmp|png|jpg)$/i.test(f)).sort().map((f) => join(dir, f))
        .filter((f) => statSync(f).mtimeMs >= t0 - 2000);
      if (!frames.length) return { ok: false, hint: "no frames written" };
      const gif = join(dir, name + ".gif");
      const py = "import sys;from PIL import Image\nw=int(sys.argv[1]);out=sys.argv[2];ms=int(sys.argv[3])\nims=[]\nfor f in sys.argv[4:]:\n  im=Image.open(f).convert('RGB');h=int(im.height*w/im.width);ims.append(im.resize((w,h)))\nims[0].save(out,save_all=True,append_images=ims[1:],duration=ms,loop=0)";
      try { execFileSync("python", ["-I", "-c", py, String(width), gif, String(intervalMs), ...frames], { stdio: "ignore" }); }
      catch (e) { return { ok: true, frames: frames.length, gif: null, hint: "GIF failed (Pillow missing?): " + e.message.slice(0, 120), dir }; }
      for (const f of frames) { try { unlinkSync(f); } catch {} }
      return { ok: true, frames: frames.length, gif, fps: Math.round(frames.length / sec) };
    },
  },
  kim_import: {
    description: "Asset pipeline, edit mode: register files already copied into an addon folder (FBX/OBJ model, PNG/TGA/DDS texture, ...) with the Resource Manager. Creates the .meta (GUID) and, with build 1 (default), builds the runtime resource (.xob / .edds). Files that already have a .meta are rebuilt instead. file = absolute path, several separated by ';'. Typical flow: Blender MCP exports FBX into <addon>/Assets/..., then kim_import, then a prefab references the .xob.",
    inputSchema: { type: "object", properties: { file: { type: "string" }, build: { type: "number" } }, required: ["file"] },
    run: async ({ file, build = 1 }) => {
      const metaOf = (f) => {
        const stem = f.replace(/\.[^./]+$/, "");
        const built = /\.(fbx|obj)$/i.test(f) ? ".xob" : /\.(png|tga|dds|jpg|tif|tiff)$/i.test(f) ? ".edds" : "";
        return [f + ".meta", built ? stem + built + ".meta" : null].filter(Boolean);
      };
      const all = file.split(";").map((f) => f.trim().replace(/\\/g, "/")).filter(Boolean);
      const missing = all.filter((f) => !existsSync(f));
      if (missing.length) return { ok: false, error: "not found: " + missing.join(", "), hint: "copy the files into the addon folder first" };
      // Rebuild takes the built resource path (x.edds / x.xob); the source path pops 'Reimport failed!'.
      const registered = all.filter((f) => metaOf(f).some(existsSync));
      const rebuild = registered.map((f) => metaOf(f).find(existsSync).replace(/\.meta$/, ""));
      const fresh = all.filter((f) => !registered.includes(f));
      const r = await runSnippet("import", { file: fresh.join(";"), rebuild: rebuild.join(";"), build });
      await sleep(2000); // import notices can pop up after the call returns
      const late = handleDialogs(portOwner());
      return { ...r, dialogsHandled: late.handled.length ? late.handled : undefined, waitingOn: late.blocking.length ? late.blocking : undefined };
    },
  },
  kim_grep: snippetTool("grep", "Search vanilla (and loaded addon) script text, .pak files included: text = substring (case-insensitive), path (default 'Scripts/Game/'), ext (default '.c'), max result lines (default 60), def 1 = only definition-looking lines (class/proto/void/override ...). Returns 'file:line: code' and a hit count. Use it to find how vanilla calls an API, who overrides a method, where an event is invoked. Then kim_read for the context.",
    { text: { type: "string" }, path: { type: "string" }, ext: { type: "string" }, max: { type: "number" }, def: { type: "number" } }, { timeoutMs: 120000 }),
  kim_ai: snippetTool("ai", "Mission testing with AI groups, play mode. action 'spawn' = group prefab (default Prefabs/Groups/OPFOR/Group_USSR_LightFireTeam.et) at pos or dist m in front of the player (default 30); 'move' = give group (index from state, 0 = nearest) a waypoint at pos (wp = waypoint prefab, default AIWaypoint_Move; wpRadius = arrival radius, default 5 m; keep 1 keeps old waypoints). Needs a world with AIWorld + navmesh (mission worlds such as Coop_CombatOps_Arland); 'state' (default) = all groups within radius (default 3000 m) of center or the player, nearest first: faction, members, leader position, current waypoint + distance, each member's position/stance/dead; 'clear' = delete group (or all 1). Track movement over time with repeated state calls or kim_sample.",
    { action: { type: "string", enum: ["state", "spawn", "move", "clear"] }, prefab: { type: "string" }, pos: { type: "string" }, dist: { type: "number" }, group: { type: "number" }, wp: { type: "string" }, radius: { type: "number" }, wpRadius: { type: "number" }, center: { type: "string" }, keep: { type: "number" }, all: { type: "number" } }),
  kim_inspect: snippetTool("inspect", "Look inside one entity during play: class, prefab, position, parent, children, every component class, and the prefab's top-level plain values (* = set in that prefab file itself; attr = name filter, attrs 0 = skip). target = player (default) | vehicle (player's) | aim (what the view centre hits, dist) | nearest (prefab name contains 'name', within radius around the player or center).",
    { target: { type: "string", enum: ["player", "vehicle", "aim", "nearest"] }, name: { type: "string" }, radius: { type: "number" }, center: { type: "string" }, dist: { type: "number" }, attrs: { type: "number" }, attr: { type: "string" } }),
  kim_watch: snippetTool("watch", "Event log for mission/script testing, play mode: every intervalMs (default 100) for sec seconds (default 60) scans characters and vehicles within radius (default 200 m) of center (default: follows the player) and writes changes to the kim_log buffer under tag (default KIMWATCH): NEW, GONE, DEAD, HEALTH a -> b, ENTER/EXIT vehicle. Start it, run the scenario (kim_ai, kim_input, kim_exec), then kim_log filter=KIMWATCH. Call kim_exec unkeep:true before kim_stop.",
    { sec: { type: "number" }, radius: { type: "number" }, center: { type: "string" }, intervalMs: { type: "number" }, tag: { type: "string" } }, { keep: true }),
  kim_log: {
    description: "Read in-memory log lines that dev scripts wrote with KimMCP_Log.Add(tag, text), at once (console.log reaches disk 1-2 min late). since = last seq you got (0 = all), filter = substring, max = newest N lines (default 200). clear:true empties the buffer.",
    inputSchema: { type: "object", properties: { since: { type: "number" }, filter: { type: "string" }, max: { type: "number" }, clear: { type: "boolean" } } },
    run: async ({ since = 0, filter = "", max = 200, clear = false } = {}) => {
      if (clear) return wbCall("KimMCP_Game", { action: "clearLog" });
      const r = await wbCall("KimMCP_Game", { action: "log", since, filter, max });
      return { seq: r.seq, count: r.message, lines: r.output ? r.output.split("\n") : [] };
    },
  },
  kim_flag: {
    description: "Set or list runtime debug flags that dev scripts read with KimMCP_Log.Flag(name) / FlagValue(name), without a recompile. Omit name to list all.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, value: { type: "string" } } },
    run: async ({ name, value = "1" } = {}) => wbCall("KimMCP_Game", name ? { action: "setFlag", name, value } : { action: "flags" }),
  },
  kim_state: {
    description: "Read Workbench mode and, during play, the player character's state (position, yaw/pitch/roll, stance 0=stand 1=crouch 2=prone, weaponRaised, ads, sprinting, freeLook, thirdPerson, lean) and the current camera position/angles. Use this to verify play behaviour as numbers instead of capturing a GIF.",
    inputSchema: { type: "object", properties: {} },
    run: async () => wbCall("KimMCP_State"),
  },
  kim_stop: {
    description: "Stop Workbench play mode and confirm it really stopped (polls kim_state until no player is controlled, up to timeoutSec per attempt). Tries SwitchToEditMode ('api', works with Workbench minimized), then the Game > Stop menu action as a fallback. Returns stopped:false rather than claiming success.",
    inputSchema: { type: "object", properties: { method: { type: "string", enum: ["api", "menu"] }, timeoutSec: { type: "number" } } },
    run: async ({ method, timeoutSec = 6 } = {}) => {
      const before = await wbCall("KimMCP_State");
      // inPlay also covers spawn screens with no player (Capture & Hold welcome screen, 2026-12-22).
      if (!before.playing && !before.inPlay) return { stopped: true, note: "was not playing", state: before };
      const attempts = [];
      let s = before;
      for (const m of method ? [method] : ["api", "menu"]) {
        const r = await wbCall("KimMCP_Stop", { method: m });
        attempts.push({ method: m, handler: r });
        const end = Date.now() + timeoutSec * 1000;
        while (Date.now() < end) {
          await sleep(400);
          try { s = await wbCall("KimMCP_State", {}, 3000); } catch (e) { s = { error: String(e.message) }; continue; }
          if (!s.playing && !s.inPlay) return { stopped: true, attempts, state: s };
        }
      }
      return { stopped: false, attempts, state: s, hint: "still playing; stop it from World Editor Game > Stop" };
    },
  },
  kim_play: {
    description: "Start Workbench play mode without foreground clicks and confirm a player is controlled. Opens World Editor first if needed; world = optional .ent path to open before playing (e.g. 'worlds/MP/MpTest/MpTest.ent'). Answers Script Authorization Required with Yes by itself only for script/method pairs in kim-mcp/auth-allow.txt, closes OK-only notices, and stops with the text of any other dialog for the user.",
    inputSchema: { type: "object", properties: { world: { type: "string" }, debugMode: { type: "boolean" }, timeoutSec: { type: "number" } } },
    run: async ({ world, debugMode = false, timeoutSec = 60 } = {}) => {
      const steps = [];
      let s = await wbCall("KimMCP_State");
      if (s.playing) return { playing: true, note: "already playing", state: s };
      if (s.inPlay) return { playing: false, inPlay: true, hint: "play mode runs but no player is controlled (spawn screen?). kim_stop first to restart, or work without a player." };
      if (!s.editorApi) {
        steps.push(await wbCall("KimMCP_Editor", { action: "openWorldEditor" }));
        const end = Date.now() + 30000;
        while (Date.now() < end && !s.editorApi) {
          await sleep(1000);
          try { s = await wbCall("KimMCP_State", {}, 3000); } catch { /* module still loading */ }
        }
        if (!s.editorApi) return { playing: false, steps, hint: "World Editor did not open within 30 s" };
      }
      if (world) {
        steps.push(await wbCall("KimMCP_Editor", { action: "openWorld", path: world }, 60000));
        await sleep(2000);
      }
      steps.push(await wbCall("KimMCP_Editor", { action: "play", debugMode }));
      const end = Date.now() + timeoutSec * 1000;
      const pid = portOwner();
      while (Date.now() < end) {
        await sleep(1000);
        // Script Authorization Required: answer Yes only for requests listed in auth-allow.txt.
        const d = handleDialogs(pid);
        if (d.handled.length) steps.push({ dialogsHandled: d.handled });
        if (d.blocking.length) return { playing: false, steps, waitingOn: d.blocking };
        try { s = await wbCall("KimMCP_State", {}, 3000); } catch (e) { s = { error: String(e.message) }; continue; }
        if (s.playing) return { playing: true, steps, state: s };
        if (s.inPlay && Date.now() > end - (timeoutSec - 15) * 1000) return { playing: false, inPlay: true, steps, hint: "play started but no player after 15 s: this world probably shows a spawn/faction screen. AI and world tools work without a player." };
      }
      return { playing: false, steps, state: s, hint: "no player after timeout; check Workbench for a dialog (Script Authorization Required) waiting for the user" };
    },
  },
  kim_menu: {
    description: "Run a Workbench menu item from script, in the background. module: 'world' (World Editor, default) or 'script' (Script Editor). path: menu titles joined by '>', e.g. 'Build>Compile and Reload Scripts'. result=false means no such menu item.",
    inputSchema: { type: "object", properties: { module: { type: "string", enum: ["world", "script"] }, path: { type: "string" } }, required: ["path"] },
    run: async ({ module = "world", path }) => {
      // Menu actions run synchronously inside the NET API call. "Game>Play Game" deadlocked Workbench
      // (stuck on "Switching to game mode", had to be killed, 2026-12-17), so mode switches stay on kim_play/kim_stop.
      if (/^\s*game\s*>/i.test(path)) throw new Error("Game menu is blocked here (it can deadlock Workbench). Use kim_play / kim_stop.");
      return wbCall("KimMCP_Editor", { action: "menu", module, path }, 30000);
    },
  },
  kim_ui: {
    description: "Work in Workbench's own windows in the background: no real mouse, the user's cursor never moves, Workbench may be behind other windows. Only for things without a script way (tool panels, dialogs). action: 'windows' (default) = open windows; 'list' = controls of one window (name, type, position, state, value); 'press' = button, tab, check box, list row (checked true/false = wanted state); 'set' = text field; 'contextmenu' = right-click a row and pick a menu entry in the same call (menus close between calls); 'key' = enter, escape, arrows, ...; 'shot' = picture of one window, also when covered; 'restore' = open a minimized window behind all others. window = title part or hwnd (default World Editor). Find the control by name, exact unless contains; narrow it with type (Button, TabItem, CheckBox, Edit, ListItem, TreeItem, ...), within (name of the panel) or nth. Long lists and trees are searched only with deep:true. Refuses windows of other programs, 'Script Authorization Required', 'Virtual machine exception' and anything named Publish. A new dialog can take the keyboard for a moment; it is given back (focus in the result). kim_menu is simpler for menu bar items.",
    inputSchema: { type: "object", properties: {
      action: { type: "string", enum: ["windows", "list", "press", "set", "contextmenu", "key", "shot", "restore"] },
      window: { type: "string" }, name: { type: "string" }, type: { type: "string" }, within: { type: "string" }, contains: { type: "boolean", description: "name is only a part of the full name" }, nth: { type: "number" }, deep: { type: "boolean" }, max: { type: "number" },
      checked: { type: "boolean" }, how: { type: "string", enum: ["auto", "click", "invoke", "toggle", "select", "expand"], description: "auto is right nearly always; toggle only flips the mark of a tool button without starting the tool" },
      text: { type: "string", description: "for set" }, key: { type: "string" }, pick: { type: "string", description: "contextmenu: entry to press" }, mustSelect: { type: "boolean", description: "contextmenu: fail unless the row is the selected one" },
      file: { type: "string", description: "shot: PNG path" }, waitMs: { type: "number" } } },
    run: async (a = {}) => {
      const pid = portOwner();
      if (!pid) return { ok: false, error: "nothing listens on port " + PORT };
      const request = { action: "windows", ...a };
      if (request.window !== undefined) request.window = String(request.window);
      if (request.action === "shot" && !request.file) {
        const dir = join(tmpdir(), "kim-mcp-shots");
        mkdirSync(dir, { recursive: true });
        request.file = join(dir, "window_" + Date.now() + ".png");
      }
      return runUi(pid, request);
    },
  },
  kim_colormap: {
    description: "Import the terrain colour map (Terrain Tool > Manage > Import satellite map) in the background and wait for the finish line in the log: 80-90 s on a 16 km map. file = picture path (default: the one the dialog remembers), renderRoads (default true) draws the roads into it; the other dialog settings stay as remembered. dryRun:true fills in the dialog, reports it and cancels. WORKBENCH SAVES THE RESULT TO DISK BY ITSELF, so back up the world folder first. Refuses a world with unsaved changes: kim_world save first.",
    inputSchema: { type: "object", properties: { file: { type: "string" }, renderRoads: { type: "boolean" }, dryRun: { type: "boolean" }, timeoutSec: { type: "number", description: "default 300" } } },
    run: (a = {}) => terrainImport("colormap", a),
  },
  kim_mask: {
    description: "Import surface masks (Paint tab, layer menu > Priority Surface Mask Import) in the background, one after another, about 90 s each. masks = [{ layer: 'Grass_03', file: 'C:/.../grass.png' }], 8-bit grayscale PNG. OVERWRITES that surface: export the masks first (kim_terrain exportMasks). Saves the world between masks, because Workbench demands it, and stops at the first failure. Refuses the 'default' layer and a world with unsaved changes. timeoutSec per mask (default 420).",
    inputSchema: { type: "object", properties: { masks: { type: "array", items: { type: "object", properties: { layer: { type: "string" }, file: { type: "string" } }, required: ["layer", "file"] } }, timeoutSec: { type: "number" } }, required: ["masks"] },
    run: (a = {}) => terrainImport("mask", a),
  },
  kim_world: {
    description: "World Editor world: action 'info' (default) = path and unsaved changes; 'save'; 'open' (world = '$MyMap:MyMap.ent' or a vanilla path); 'reopen' = open via (default MpTest) and then the same world again, which loads it fresh from disk. open and reopen refuse while there are unsaved changes. Save and reopen are separate calls on purpose.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["info", "save", "open", "reopen"] }, world: { type: "string" }, via: { type: "string" }, timeoutSec: { type: "number", description: "default 180 per step" } } },
    run: (a = {}) => map.world(a),
  },
  kim_terrain: {
    description: "Terrain by script, edit mode. action 'info' (default) = resolution, tiles, tile size, bounds, surface materials; 'heights' = ground height at points 'x z x z ...'; 'read' = tiles 'x0 y0 x1 y1' or area 'xMin zMin xMax zMax' in metres into a float32 grid (file, plus file.json); 'write' = heights from file into the open world: .f32 grid with its .json, or .bin records (int32 tileX, int32 tileY, 128x128 float32), world = part of the open world's path (required), dryRun only checks the file; 'exportMasks' = every surface mask as PNG into dir. Heights that are read INCLUDE road beds, written ones must be WITHOUT, else road shoulders pile up twice: write refuses a grid marked withRoads unless force. Nothing is saved: kim_world save.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["info", "heights", "read", "write", "exportMasks"] }, points: { type: "string" }, tiles: { type: "string" }, area: { type: "string" }, file: { type: "string" }, world: { type: "string" }, dir: { type: "string" }, dryRun: { type: "boolean" }, force: { type: "boolean" }, timeoutSec: { type: "number" } } },
    run: (a = {}) => map.terrain(a),
  },
  kim_roads: {
    description: "Compare road spline points with the ground, edit mode. action 'check' (default) = points more than limit (default 0.3 m) off, worst roads first; 'fit' = move those points onto the ground (not further than maxMove, default 3 m); 'redo' = switch AdjustHeightMap off and on for roads that are off, so the ground is shaped again. prefix = start of the road names (default 'ROAD_ SROAD_'). End points and turned roads are skipped. After fit and redo it measures until two results agree, because Workbench reshapes the ground in the background. Nothing is saved.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["check", "fit", "redo"] }, prefix: { type: "string" }, limit: { type: "number" }, maxMove: { type: "number" }, max: { type: "number", description: "roads to list, default 20" }, waitSec: { type: "number", description: "longest wait for the ground to settle, default 90" } } },
    run: (a = {}) => map.roads(a),
  },
  kim_run: {
    description: "Run several script files (each a whole script with KimExec, like kim_exec file) one after another and stop at the first problem: compile error, dialog, timeout, an output line starting with 'error', or one matching stopIf (regular expression). files = paths or { file, arg }. Returns seconds and output per file and what was not run.",
    inputSchema: { type: "object", properties: { files: { type: "array", items: {} }, stopIf: { type: "string" }, timeoutSec: { type: "number", description: "per file, default 120" } }, required: ["files"] },
    run: (a = {}) => map.run(a),
  },
  kim_shot: {
    description: "Have the engine save a screenshot itself (no window capture). Returns the image file path. name = file base name.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, waitSec: { type: "number" } } },
    run: async ({ name = "shot_" + Date.now(), waitSec = 5 } = {}) => {
      const t0 = Date.now();
      const r = await wbCall("KimMCP_Shot", { path: "$profile:KimMCP/" + name });
      const end = Date.now() + waitSec * 1000;
      while (Date.now() < end) {
        await sleep(300);
        const f = findNewestShot(name, t0);
        if (f) { await sleep(300); return { ok: true, file: bmpToPng(f), handler: r }; }
      }
      return { ok: false, handler: r, searched: profileCandidates(), hint: "no file appeared; the engine may only write screenshots while the game view renders" };
    },
  },
};

// ---------- CLI mode ----------

if (process.argv[2] === "call") {
  const t = tools[process.argv[3]];
  if (!t) { console.error("tools: " + Object.keys(tools).join(", ")); process.exit(2); }
  const raw = process.argv[4] ? (process.argv[4].startsWith("@") ? readFileSync(process.argv[4].slice(1), "utf-8") : process.argv[4]) : "{}";
  t.run(JSON.parse(raw))
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error("ERROR: " + e.message); process.exit(1); });
} else {
  // ---------- MCP stdio mode (newline-delimited JSON-RPC) ----------
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  createInterface({ input: process.stdin }).on("line", async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const { id, method, params } = msg;
    if (id === undefined) return; // notification
    try {
      if (method === "initialize") {
        send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "kim-mcp", version: "0.3.0" } } });
      } else if (method === "tools/list") {
        send({ jsonrpc: "2.0", id, result: { tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) } });
      } else if (method === "tools/call") {
        const t = tools[params?.name];
        if (!t) throw new Error("unknown tool " + params?.name);
        try {
          const r = await t.run(params.arguments || {});
          send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(r, null, 2) }] } });
        } catch (e) {
          send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: e.message }] } });
        }
      } else if (method === "ping") {
        send({ jsonrpc: "2.0", id, result: {} });
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + method } });
      }
    } catch (e) {
      send({ jsonrpc: "2.0", id, error: { code: -32603, message: e.message } });
    }
  });
}
