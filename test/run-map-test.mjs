// node test/run-map-test.mjs : the map tools on a made-up terrain, and server.mjs over stdio against a fake Net API.
// Never touches Workbench: the fake listens on a free port of its own. The snippets themselves are not run here.
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { makeMapTools } from "../map.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), dir = mkdtempSync(join(tmpdir(), "kim-map-test-"));
let failed = 0;
const check = (what, ok, detail) => { console.log((ok ? "ok   " : "FAIL ") + what + (ok ? "" : "  " + JSON.stringify(detail)?.slice(0, 900))); if (!ok) failed++; };
const refuses = async (what, p, re) => { let e = null, r; try { r = await p; if (r && r.ok === false) e = r.error; } catch (x) { e = x.message; } check(what, e !== null && re.test(e), e ?? r); };

// 4x3 tiles of 128 cells, 2 m, terrain starting at -100,-50. Lopsided on purpose: swapped rows and columns must show.
const N = 128, TX = 4, TY = 3, M = 2, X0 = -100, Z0 = -50, W = TX * N + 1, H = TY * N + 1;
function fake() {
  const ground = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) ground[r * W + c] = c * 0.25 + r * 0.01;
  const f = { ground, open: "$MyMap:MyMap.ent", dirty: false, log: "", opened: [], road: [], swap: false, saveWorks: true };
  const call = async (api, a) => {
    if (api === "GetTerrainInfo") return { resolutionX: N * TX, resolutionY: N * TY, tilesX: TX, tilesY: TY, unitScale: M };
    if (api === "GetSurfaceMaterials") return { materials: ["Grass_03.emat"] };
    if (api === "GetTileHeightmap") { const h = []; for (let r = 0; r <= N; r++) for (let c = 0; c <= N; c++) { const [rr, cc] = f.swap ? [c, r] : [r, c]; h.push(ground[Math.min(a.tileY * N + rr, H - 1) * W + a.tileX * N + cc]); } return { heightMap: h }; }
    if (api === "ExportSurfaceMasks") { writeFileSync(join(a.exportDirectory, "Grass_03.png"), "x"); return { success: true }; }
    if (api === "KimMCP_Editor") { f.opened.push(a.path); f.open = a.path; return { status: "ok", result: true }; }
    throw new Error("unknown " + api);
  };
  f.ctx = {
    call, rawCall: call, sleep: async () => {}, title: () => "World Editor - x.ent" + (f.dirty ? "*" : ""), logText: () => f.log,
    snippet: async (name, a) => {
      if (name === "world") { if (a.action === "save" && f.saveWorks) f.dirty = false; return { ok: true, output: [f.open] }; }
      if (name === "roads") { const off = f.road.length > 1 ? f.road.shift() : f.road[0]; return { ok: true, output: ["roads=2", "points=50", "off=" + off, "worst 1.25 3 10.5 20.5 -1.25 ROAD_BIG 1"] }; }
      if (a.action === "bounds") return { ok: true, output: [f.open, `${X0} 0 ${Z0}`, "0 0 0"] };
      if (a.action === "heights") { const p = a.points.split(" ").map(Number), out = []; for (let i = 0; i < p.length; i += 2) { const c = (p[i] - X0) / M, r = (p[i + 1] - Z0) / M; out.push(c < 0 || r < 0 || c >= W || r >= H ? "none" : String(ground[Math.round(r) * W + Math.round(c)])); } return { ok: true, output: out }; }
      const b = readFileSync(a.file), size = 8 + a.cells * 4; let n = 0;
      for (let o = 0; o < b.length; o += size, n++) { const x = b.readInt32LE(o), y = b.readInt32LE(o + 4); for (let i = 0; i < a.cells; i++) ground[(y * N + Math.floor(i / N)) * W + x * N + i % N] = b.readFloatLE(o + 8 + i * 4); }
      f.dirty = true;
      return { ok: true, output: [String(n)] };
    },
  };
  f.tools = makeMapTools(f.ctx);
  return f;
}

{
  const f = fake(), t = f.tools, file = join(dir, "g.f32");
  let r = await t.terrain({ action: "read", tiles: "1 0 2 1", file });
  check("read a 2x2 region", r.ok && r.width === 257 && r.height === 257 && r.origin[0] === X0 + 256 && Math.abs(r.lowest - 32) < 1e-3, r);
  const g = new Float32Array(new Uint8Array(readFileSync(file)).buffer);
  check("cells are where they belong", Math.abs(g[200 * 257 + 30] - ((128 + 30) * 0.25 + 2)) < 1e-3, g[200 * 257 + 30]);
  r = await t.terrain({ action: "read", area: [X0 + 300, Z0 + 10, X0 + 310, Z0 + 20], file: join(dir, "a.f32") });
  check("area in metres finds the tile", r.ok && r.tiles.join() === "1,0,1,0", r);
  await refuses("heights with roads are not written", t.terrain({ action: "write", file, world: "MyMap" }), /withRoads/);
  const meta = JSON.parse(readFileSync(file + ".json", "utf-8")); meta.withRoads = false; writeFileSync(file + ".json", JSON.stringify(meta));
  await refuses("wrong world is not written", t.terrain({ action: "write", file, world: "OTHER" }), /not OTHER/);
  await refuses("world must be named", t.terrain({ action: "write", file }), /name the world/);
  g[200 * 257 + 30] = 77; writeFileSync(file, Buffer.from(g.buffer));
  r = await t.terrain({ action: "write", file, world: "MyMap", dryRun: true });
  check("dry run writes nothing", r.dryRun && r.tiles === 4 && !f.dirty, r);
  const old = f.ground.slice();
  r = await t.terrain({ action: "write", file, world: "MyMap" });
  const changed = [...f.ground.keys()].filter((i) => f.ground[i] !== old[i]);
  check("one changed cell lands in one place", r.ok && r.written === 4 && changed.join() === String(200 * W + 128 + 30), [r, changed.slice(0, 5)]);
  check("no temp file left", !readdirSync(tmpdir()).some((x) => x.startsWith(`kim-mcp-tiles-${process.pid}-`)));
  g[5] = NaN; writeFileSync(file, Buffer.from(g.buffer));
  await refuses("a broken height is refused", t.terrain({ action: "write", file, world: "MyMap" }), /NaN/);
  const bin = Buffer.alloc(8 + N * N * 4); bin.writeInt32LE(9, 0); writeFileSync(join(dir, "t.bin"), bin);
  await refuses("a tile outside is refused", t.terrain({ action: "write", file: join(dir, "t.bin"), world: "MyMap" }), /outside/);
  await refuses("tiles outside are not read", t.terrain({ action: "read", tiles: "0 0 9 0" }), /within/);
  f.swap = true;
  await refuses("swapped rows and columns are noticed", t.terrain({ action: "read", tiles: "1 0", file }), /check failed/);
  r = await t.terrain({ action: "heights", points: `${X0} ${Z0} 99999 0` });
  check("heights, none off the map", r.heights[0][2] === 0 && r.heights[1][2] === null, r);
  r = await t.terrain({ action: "exportMasks", dir: join(dir, "masks") });
  check("export masks", r.ok && r.files.join() === "Grass_03.png", r);
}
{
  const f = fake(), t = f.tools;
  f.dirty = true;
  await refuses("no reopen with unsaved changes", t.world({ action: "reopen" }), /unsaved/);
  check("nothing was opened", !f.opened.length, f.opened);
  let r = await t.world({ action: "save" });
  check("save is checked by the title", r.ok && !f.dirty, r);
  r = await t.world({ action: "reopen" });
  check("reopen goes through another world", r.ok && f.opened.length === 2 && /MpTest/.test(f.opened[0]) && f.opened[1] === "$MyMap:MyMap.ent", [r, f.opened]);
  f.dirty = true; f.saveWorks = false;
  await refuses("a save that did nothing is reported", t.world({ action: "save", timeoutSec: 0.2 }), /still ends/);
}
{
  const f = fake(), t = f.tools;
  f.road = [12];
  let r = await t.roads({});
  check("road check", r.off === 12 && r.worst[0].road === "ROAD_BIG 1" && r.worst[0].groundMinusRoad === -1.25, r);
  f.road = [12, 9, 4, 0, 0, 7];
  r = await t.roads({ action: "redo" });
  check("waits until the ground has settled", r.settled && r.before.off === 12 && r.after.off === 0, r);
}

// server.mjs itself: tool list, and kim_run stopping, through a fake Net API.
const ran = [];
const srv = createServer({ allowHalfOpen: true }, (s) => {
  const parts = [];
  s.on("data", (d) => parts.push(d)); s.on("error", () => {});
  s.on("end", () => {
    const b = Buffer.concat(parts); let o = 4; const str = () => { const n = b.readInt32LE(o); const v = b.toString("utf-8", o + 4, o + 4 + n); o += 4 + n; return v; };
    str(); str(); const q = JSON.parse(str());
    ran.push(q.code ?? q.APIFunc);
    const a = q.code?.includes("SYNTAX") ? { status: "compileError", error: "bad", errorLine: 2 } : { status: "ok", called: true, output: q.code?.includes("COMPLAIN") ? "fine\nerror: no road" : "value 7 " + q.arg };
    const p = (x) => { const t = Buffer.from(x), l = Buffer.alloc(4); l.writeInt32LE(t.length); return Buffer.concat([l, t]); };
    s.end(Buffer.concat([p("Ok"), p(JSON.stringify(a))]));
  });
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const port = srv.address().port;
if (port === 5775) throw new Error("that is Workbench's port");
const child = spawn("node", [join(HERE, "..", "server.mjs")], { env: { ...process.env, KIMMCP_PORT: String(port) }, stdio: ["pipe", "pipe", "inherit"] });
let buf = "", id = 0; const wait = {};
child.stdout.setEncoding("utf-8").on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait[m.id]?.(m.result ?? m); } });
const rpc = (method, params) => new Promise((ok) => { wait[++id] = ok; child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const tool = async (name, a) => { const r = await rpc("tools/call", { name, arguments: a }); try { return JSON.parse(r.content[0].text); } catch { return r; } };

const list = (await rpc("tools/list")).tools;
const mine = ["kim_ui", "kim_colormap", "kim_mask", "kim_world", "kim_terrain", "kim_roads", "kim_run"];
check(`tools/list (${list.length} tools) has the new ones`, mine.every((n) => list.find((t) => t.name === n)?.inputSchema.type === "object"), list.map((t) => t.name));
const c = (n, text) => { const f = join(dir, n); writeFileSync(f, text); return f; };
const good = c("good.c", "GOOD"), complain = c("complain.c", "COMPLAIN"), syntax = c("syntax.c", "SYNTAX");
let r = await tool("kim_run", { files: [{ file: good, arg: "abc" }, good] });
check("kim_run runs all, with arg", r.ok && r.steps.length === 2 && r.steps[0].output[0] === "value 7 abc", r);
r = await tool("kim_run", { files: [good, complain, good] });
check("kim_run stops at an error line", !r.ok && r.stoppedAt === "complain.c" && r.notRun.join() === "good.c", r);
r = await tool("kim_run", { files: [syntax, good] });
check("kim_run stops at a compile error", !r.ok && r.stoppedAt === "syntax.c" && r.steps[0].errorLine === 3, r);
r = await tool("kim_run", { files: [good, good], stopIf: "value 7" });
check("kim_run stopIf", !r.ok && r.steps.length === 1, r);
const n = ran.length;
r = await tool("kim_run", { files: [good, join(dir, "none.c")] });
check("kim_run with a missing file runs nothing", !r.ok && ran.length === n, r);
r = await tool("kim_ui", { action: "windows" });
check("kim_ui refuses a port owner that is not Workbench", r.ok === false && /refused/.test(r.error), r);
r = await tool("kim_world", { action: "open", world: "x.ent" });
check("kim_world without a World Editor window opens nothing", !JSON.stringify(ran).includes("KimMCP_Editor") && /no World Editor window/.test(JSON.stringify(r)), r);

child.kill(); srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
