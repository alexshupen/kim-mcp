#!/usr/bin/env node
// Kim MCP: extra Workbench tools beside enfusion-mcp (state, real stop, engine screenshot).
// Zero dependencies. Talks to the Workbench NET API (TCP 5775) like enfusion-mcp does.
//
// MCP mode:  node server.mjs
// CLI mode:  node server.mjs call <tool> ['{"json":"args"}']   (for testing without an MCP client)

import { Socket } from "node:net";
import { existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";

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

// ---------- tools ----------

const tools = {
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
      if (!before.playing) return { stopped: true, note: "was not playing", state: before };
      const attempts = [];
      let s = before;
      for (const m of method ? [method] : ["api", "menu"]) {
        const r = await wbCall("KimMCP_Stop", { method: m });
        attempts.push({ method: m, handler: r });
        const end = Date.now() + timeoutSec * 1000;
        while (Date.now() < end) {
          await sleep(400);
          try { s = await wbCall("KimMCP_State", {}, 3000); } catch (e) { s = { error: String(e.message) }; continue; }
          if (!s.playing) return { stopped: true, attempts, state: s };
        }
      }
      return { stopped: false, attempts, state: s, hint: "still playing; stop it from World Editor Game > Stop" };
    },
  },
  kim_play: {
    description: "Start Workbench play mode without foreground clicks and confirm a player is controlled. Opens World Editor first if needed; world = optional .ent path to open before playing (e.g. 'worlds/MP/MpTest/MpTest.ent'). If it times out, a Workbench dialog (often 'Script Authorization Required') is probably waiting for the user.",
    inputSchema: { type: "object", properties: { world: { type: "string" }, debugMode: { type: "boolean" }, timeoutSec: { type: "number" } } },
    run: async ({ world, debugMode = false, timeoutSec = 60 } = {}) => {
      const steps = [];
      let s = await wbCall("KimMCP_State");
      if (s.playing) return { playing: true, note: "already playing", state: s };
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
      while (Date.now() < end) {
        await sleep(1000);
        try { s = await wbCall("KimMCP_State", {}, 3000); } catch (e) { s = { error: String(e.message) }; continue; }
        if (s.playing) return { playing: true, steps, state: s };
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
  t.run(process.argv[4] ? JSON.parse(process.argv[4]) : {})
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
        send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "kim-mcp", version: "0.1.0" } } });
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
