// Map work without the screen: worlds, terrain heights, surface masks, roads, several scripts in a row.
// Uses Workbench's own Net API handlers where they exist (GetTerrainInfo, GetTileHeightmap, GetSurfaceMaterials,
// ExportSurfaceMasks) and snippets/ for the rest.

import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join, basename, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";

const NEUTRAL_WORLD = "$ArmaReforger:worlds/MP/MpTest/MpTest.ent";
const slash = (p) => p.replace(/\\/g, "/");
const numbers = (v) => (Array.isArray(v) ? v.flat() : String(v ?? "").trim().split(/[\s,;]+/).filter(Boolean)).map(Number);

// ---------- terrain files ----------

// Grid file: float32 rows, x runs fastest, z upwards; <file>.json beside it holds tiles, width and height.
export function gridToRecords(grid, meta, n) {
  const [x0, y0, x1, y1] = meta.tiles;
  const recs = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    const b = Buffer.alloc(8 + n * n * 4);
    b.writeInt32LE(tx, 0); b.writeInt32LE(ty, 4);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) b.writeFloatLE(grid[((ty - y0) * n + r) * meta.width + (tx - x0) * n + c], 8 + (r * n + c) * 4);
    recs.push(b);
  }
  return Buffer.concat(recs);
}

// Returns [{ x, y, middle }] or throws: a broken record would dig a hole into the terrain.
export function checkRecords(buf, info) {
  const n = info.cells, size = 8 + n * n * 4;
  if (!buf.length || buf.length % size) throw new Error(`the file has ${buf.length} bytes, not a multiple of ${size} (int32 tileX, int32 tileY, ${n}x${n} float32)`);
  const out = [], seen = new Set();
  for (let o = 0; o < buf.length; o += size) {
    const x = buf.readInt32LE(o), y = buf.readInt32LE(o + 4);
    if (x < 0 || y < 0 || x >= info.tilesX || y >= info.tilesY) throw new Error(`tile ${x},${y} is outside the terrain (${info.tilesX}x${info.tilesY} tiles)`);
    if (seen.has(x + "," + y)) throw new Error(`tile ${x},${y} is in the file twice`);
    seen.add(x + "," + y);
    for (let i = 0; i < n * n; i++) {
      const v = buf.readFloatLE(o + 8 + i * 4);
      if (!Number.isFinite(v) || Math.abs(v) > 10000) throw new Error(`tile ${x},${y} has the height ${v} at column ${i % n}, row ${Math.floor(i / n)}`);
    }
    const mid = n / 2;
    out.push({ x, y, middle: buf.readFloatLE(o + 8 + (mid * n + mid) * 4) });
  }
  return out;
}

/**
 * ctx: { snippet(name, args, { timeoutMs }), exec({ file, arg, timeoutSec }), call(apiFunc, params, timeoutMs) with dialog handling,
 *        rawCall(apiFunc, params, timeoutMs), title() -> World Editor window title or null, logText(), sleep(ms) }
 */
export function makeMapTools(ctx) {
  const { sleep } = ctx;

  async function snippet(name, args, timeoutSec = 60) {
    const r = await ctx.snippet(name, args, { timeoutMs: timeoutSec * 1000 });
    if (!r.ok) throw new Error(r.error || r.output?.find((l) => l.startsWith("error:")) || "snippet " + name + " failed");
    return r.output;
  }

  // ---------- world ----------

  const isDirty = () => { const t = ctx.title(); return t === null ? null : t.trim().endsWith("*"); };
  const worldPath = async () => (await snippet("world", { action: "path" }))[0];
  // The same world may be written with a GUID, an addon name or a full path: compare what all of them share.
  const worldName = (p) => slash(p).split(/[/:}]/).pop().toLowerCase();

  async function save(timeoutSec = 180) {
    const from = ctx.logText().length, t0 = Date.now();
    const [path] = await snippet("world", { action: "save" }, timeoutSec);
    let dirty = isDirty();
    while (dirty && Date.now() - t0 < timeoutSec * 1000) { await sleep(1000); dirty = isDirty(); }
    const bad = ctx.logText().slice(from).match(/^.*Failed to save.*$/m);
    if (bad) throw new Error("Workbench log: " + bad[0].trim());
    if (dirty) throw new Error("Save returned, but the World Editor title still ends with *");
    return { ok: true, world: path, sec: Math.round((Date.now() - t0) / 1000), checked: dirty === false ? "title has no *" : "no World Editor title to check" };
  }

  async function open(path, timeoutSec) {
    const dirty = isDirty();
    if (dirty === null) throw new Error("no World Editor window: cannot tell whether there are unsaved changes");
    if (dirty) throw new Error("the open world has unsaved changes (title ends with *); run action save first. Opening now would bring up a save prompt");
    const r = await ctx.call("KimMCP_Editor", { action: "openWorld", path }, timeoutSec * 1000);
    if (r.status === "error" || r.result === false) throw new Error(`could not open ${path}: ${r.message}`);
    const end = Date.now() + timeoutSec * 1000;
    let now = "";
    while (Date.now() < end) {
      await sleep(1500);
      try { now = await worldPath(); } catch (e) { if (/dialog/.test(e.message)) throw e; continue; }
      if (worldName(now) === worldName(path)) return now;
    }
    throw new Error(`asked for ${path}, but the open world is '${now}'`);
  }

  async function world({ action = "info", world: target, via = NEUTRAL_WORLD, timeoutSec = 180 } = {}) {
    if (action === "info") return { ok: true, world: await worldPath(), unsaved: isDirty(), title: ctx.title() };
    if (action === "save") return save(timeoutSec);
    if (action === "open") {
      if (!target) return { ok: false, error: "world is missing, e.g. $MyMap:MyMap.ent" };
      return { ok: true, world: await open(target, timeoutSec) };
    }
    if (action !== "reopen") return { ok: false, error: "unknown action " + action };
    // Asking for the world that is already open loads nothing, so another one goes in between.
    const back = target || await worldPath();
    if (worldName(back) === worldName(via)) return { ok: false, error: "via is the same world; name another one" };
    await open(via, timeoutSec);
    await sleep(2000);
    try { return { ok: true, world: await open(back, timeoutSec), via }; }
    catch (e) { return { ok: false, error: e.message, nowOpen: via, hint: `the wanted world is not open; try kim_world action open, world ${back}` }; }
  }

  // ---------- terrain ----------

  async function info() {
    const t = await ctx.call("GetTerrainInfo", { terrainIndex: 0 }, 60000);
    if (!t.tilesX || !t.resolutionX) throw new Error("no terrain (World Editor closed, play mode, or a world without terrain)");
    const [path, lo, hi] = await snippet("terrain", { action: "bounds" });
    const cells = Math.floor(t.resolutionX / t.tilesX), min = numbers(lo), max = numbers(hi);
    return { world: path, ...t, cells, tileMeters: cells * t.unitScale, min, max };
  }

  async function heights(points) {
    const out = [];
    for (let i = 0; i < points.length; i += 400) // keeps one request small
      out.push(...await snippet("terrain", { action: "heights", points: points.slice(i, i + 400).map((p) => p.join(" ")).join(" ") }));
    return out.map((v) => v === "none" ? null : Number(v));
  }

  const tilePoint = (t, x, y, c, r) => [t.min[0] + (x * t.cells + c) * t.unitScale, t.min[2] + (y * t.cells + r) * t.unitScale];

  async function read({ tiles, area, file }) {
    const t = await info(), n = t.cells;
    let box = numbers(tiles);
    if (!box.length && area !== undefined) {
      const a = numbers(area);
      if (a.length !== 4) throw new Error("area needs 'xMin zMin xMax zMax' in metres");
      box = [a[0] - t.min[0], a[1] - t.min[2], a[2] - t.min[0], a[3] - t.min[2]].map((v) => Math.floor(v / t.tileMeters));
      box = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(t.tilesX - 1, box[2]), Math.min(t.tilesY - 1, box[3])];
    }
    if (box.length === 2) box = [...box, ...box];
    const [x0, y0, x1, y1] = box;
    if (box.length !== 4 || !box.every(Number.isInteger) || x0 < 0 || y0 < 0 || x1 < x0 || y1 < y0 || x1 >= t.tilesX || y1 >= t.tilesY)
      throw new Error(`tiles needs 'x0 y0 x1 y1' within 0..${t.tilesX - 1}, 0..${t.tilesY - 1} (or give area in metres)`);
    const width = (x1 - x0 + 1) * n + 1, height = (y1 - y0 + 1) * n + 1, grid = new Float32Array(width * height);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      // The first terrain call can sit behind "Loading terrain editor data" for 20 s: watched there, plain after it.
      const h = (await (tx === x0 && ty === y0 ? ctx.call : ctx.rawCall)("GetTileHeightmap", { terrainIndex: 0, tileX: tx, tileY: ty }, 60000)).heightMap;
      if (h?.length !== (n + 1) * (n + 1)) throw new Error(`tile ${tx},${ty} came back with ${h?.length} heights instead of ${(n + 1) * (n + 1)}`);
      for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++) grid[((ty - y0) * n + r) * width + (tx - x0) * n + c] = h[r * (n + 1) + c];
    }
    // Two spots that are not on the diagonal prove that rows and columns are the right way round.
    const spots = [[n / 4, n / 2 + 3], [n - 9, 5]], real = await heights(spots.map(([c, r]) => tilePoint(t, x0, y0, c, r)));
    const wrong = spots.findIndex(([c, r], i) => real[i] === null || Math.abs(real[i] - grid[r * width + c]) > 0.05);
    if (wrong >= 0) throw new Error(`check failed: the ground is ${real[wrong]} m where the tile says ${grid[spots[wrong][1] * width + spots[wrong][0]]} m; nothing was written`);
    file = resolve(file || join(tmpdir(), "kim-mcp-terrain", `${worldName(t.world).replace(/\.ent$/, "")}_${x0}_${y0}_${x1}_${y1}.f32`));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(grid.buffer));
    let lo = Infinity, hi = -Infinity;
    for (const v of grid) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const meta = { world: t.world, tiles: [x0, y0, x1, y1], width, height, meters: t.unitScale, origin: tilePoint(t, x0, y0, 0, 0), order: "float32 little endian, x fastest, then z upwards", withRoads: true };
    writeFileSync(file + ".json", JSON.stringify(meta, null, 1));
    return { ok: true, file, ...meta, lowest: lo, highest: hi, note: "heights include road beds; writing them back would add the road shoulders twice" };
  }

  async function write({ file, world: want, force = false, dryRun = false }) {
    if (!file || !existsSync(file)) throw new Error("file not found: " + file);
    if (!want) throw new Error("name the world to change (part of its path, e.g. MyMap), so that no other world is written by mistake");
    const t = await info(), n = t.cells;
    if (!t.world.includes(want)) throw new Error(`the open world is ${t.world}, not ${want}`);
    let buf = readFileSync(file), use = resolve(file), temp = null;
    if (/\.f32$/i.test(file)) {
      if (!existsSync(file + ".json")) throw new Error(`${file}.json is missing; it needs tiles [x0,y0,x1,y1], width, height, withRoads (kim_terrain read writes one)`);
      const meta = JSON.parse(readFileSync(file + ".json", "utf-8"));
      if (meta.withRoads !== false && !force) throw new Error("these heights are marked as including road beds (withRoads); writing them would add the road shoulders twice. Write heights without roads and set withRoads:false, or pass force:true for ground without any road");
      const [x0, y0, x1, y1] = meta.tiles;
      if (meta.width < (x1 - x0 + 1) * n || meta.height < (y1 - y0 + 1) * n || buf.length !== meta.width * meta.height * 4) throw new Error("size of the grid does not fit width, height and tiles in the .json");
      buf = gridToRecords(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), meta, n);
      temp = use = join(tmpdir(), `kim-mcp-tiles-${process.pid}-${Date.now()}.bin`);
    }
    const recs = checkRecords(buf, t);
    if (dryRun) return { ok: true, dryRun: true, tiles: recs.length, world: t.world };
    if (temp) writeFileSync(temp, buf);
    try {
      const out = await snippet("terrain", { action: "write", file: slash(use), cells: n * n, world: want }, 60 + recs.length);
      const probe = recs.filter((_, i) => i % Math.ceil(recs.length / 200) === 0);
      const real = await heights(probe.map((r) => tilePoint(t, r.x, r.y, n / 2, n / 2)));
      const same = probe.filter((r, i) => real[i] !== null && Math.abs(real[i] - r.middle) < 0.05).length;
      return { ok: Number(out[0]) === recs.length, world: t.world, tiles: recs.length, written: Number(out[0]), check: `${same} of ${probe.length} tile middles are at the written height (roads and other modifiers can differ)`, note: "not saved yet (kim_world action save); roads are laid again in the background, wait some seconds before measuring" };
    } finally { if (temp) try { unlinkSync(temp); } catch {} }
  }

  async function exportMasks({ dir, timeoutSec = 600 }) {
    if (!dir) throw new Error("dir (absolute folder) is missing");
    dir = resolve(dir);
    mkdirSync(dir, { recursive: true });
    const t0 = Date.now();
    const r = await ctx.call("ExportSurfaceMasks", { terrainIndex: 0, exportDirectory: slash(dir) }, timeoutSec * 1000);
    const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).mtimeMs >= t0 - 2000);
    return { ok: !!r.success && files.length > 0, dir, files, sec: Math.round((Date.now() - t0) / 1000), error: r.success ? (files.length ? undefined : "Workbench reported success but wrote no file") : "ExportSurfaceMasks returned false" };
  }

  async function terrain(a = {}) {
    const action = a.action || "info";
    if (action === "info") return { ok: true, ...await info(), materials: (await ctx.call("GetSurfaceMaterials", { terrainIndex: 0 }, 30000)).materials };
    if (action === "heights") {
      const v = numbers(a.points);
      if (!v.length || v.length % 2 || v.some(Number.isNaN)) throw new Error("points needs 'x z x z ...'");
      const pts = []; for (let i = 0; i < v.length; i += 2) pts.push([v[i], v[i + 1]]);
      const h = await heights(pts);
      return { ok: true, heights: pts.map((p, i) => [...p, h[i]]) };
    }
    if (action === "read") return read(a);
    if (action === "write") return write(a);
    if (action === "exportMasks") return exportMasks(a);
    throw new Error("unknown action " + action);
  }

  // ---------- roads ----------

  function roadResult(lines) {
    const r = { worst: [] };
    for (const l of lines) {
      const m = l.match(/^(\w+)=(-?\d+)$/);
      if (m) r[m[1]] = Number(m[2]);
      else if (l.startsWith("worst ")) { const [size, n, x, z, diff, ...name] = l.slice(6).split(" "); r.worst.push({ road: name.join(" "), pointsOff: Number(n), maxOff: Number(size), at: `${x} ${z}`, groundMinusRoad: Number(diff) }); }
    }
    return r;
  }

  async function roads({ action = "check", prefix = "ROAD_ SROAD_", limit = 0.3, maxMove = 3, max = 20, waitSec = 90 } = {}) {
    if (!["check", "fit", "redo"].includes(action)) throw new Error("unknown action " + action);
    prefix = (Array.isArray(prefix) ? prefix : String(prefix).split(/[\s,]+/)).filter(Boolean).join(" ");
    if (!prefix) throw new Error("prefix is empty");
    const args = { prefix, limit, maxMove, max };
    const first = roadResult(await snippet("roads", { ...args, action }, 120));
    if (action === "check") return { ok: true, limit, ...first };
    // Workbench lays the roads again after the call returns: measure until two results agree.
    const end = Date.now() + waitSec * 1000;
    let last = null, now, settled = false;
    while (!settled && Date.now() < end) {
      await sleep(5000);
      now = roadResult(await snippet("roads", { ...args, action: "check" }, 120));
      settled = last !== null && last === now.off;
      last = now.off;
    }
    const { worst: _, ...before } = first;
    return { ok: true, limit, before, after: now, settled, note: (settled ? "" : `still changing after ${waitSec} s, check again; `) + "not saved yet (kim_world action save)" };
  }

  // ---------- several scripts ----------

  async function run({ files = [], stopIf, timeoutSec = 120 } = {}) {
    const list = files.map((f) => typeof f === "string" ? { file: f } : f);
    if (!list.length) return { ok: false, error: "files is empty" };
    const missing = list.filter((f) => !f.file || !existsSync(f.file));
    if (missing.length) return { ok: false, error: "not found, nothing was run: " + missing.map((f) => f.file).join(", ") };
    const stop = stopIf ? new RegExp(stopIf, "i") : null, steps = [];
    for (const f of list) {
      const t0 = Date.now();
      let r;
      try { r = await ctx.exec({ file: f.file, arg: f.arg || "", timeoutSec }); }
      catch (e) { r = { ok: false, error: e.message }; }
      const line = (r.output || []).find((l) => /^\s*error\b/i.test(l) || stop?.test(l));
      const step = { file: basename(f.file), sec: Math.round((Date.now() - t0) / 100) / 10, ...r };
      if (r.ok && line) { step.ok = false; step.stoppedBy = line; }
      steps.push(step);
      if (!step.ok) return { ok: false, stoppedAt: step.file, notRun: list.slice(steps.length).map((x) => basename(x.file)), steps };
    }
    return { ok: true, steps };
  }

  return { world, save, terrain, roads, run };
}
