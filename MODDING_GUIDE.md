# Arma Reforger modding guide (how we work)

Written after "Kim Amugae's Camera" shipped (2026-12-17). Read this before starting a new mod.

## 1. Folders

- Dev addon for experiments: `C:\test\test` (holds test worlds: MpTest, HD2Test, terrains).
- Each release mod gets its own clean addon: `C:\test\<ModName>`, holding only the mod's files.
- Planning, notes, GIFs, workshop text: `D:\Kims_works\arma_works\` (one PLAN.md per mod, plus a WORKSHOP.md).
- Test tools: `D:\Kims_works\arma_works\tools\` (see section 5).
- Script prefix = mod name (`KimAmugaeCamera_...`) on every class, modded member and file. This avoids clashes with other mods.
- Layout/resource GUIDs copied from the dev addon stay the same, so never load the dev addon and the release addon together.

## 2. Work order (every change)

Everything below runs in the background with kim-mcp (section 4b); the Workbench window can stay behind.

1. Edit the `.c` files with the Write/Edit tools. PowerShell 5 `Set-Content -Encoding utf8` adds a BOM that breaks Enforce Script ("quoted string not closed").
2. Unsure about an API? Try it first with `kim_exec` (instant, a syntax error breaks nothing). Read vanilla code with `kim_read`.
3. `kim_launch` if no Workbench runs, then `kim_compile`: it returns script errors as `file,line`.
4. `kim_play`, set up with `kim_spawn` / `kim_teleport` / `kim_char give`, drive with `kim_input` (SwitchCameraType tap for 3rd person).
5. Check with numbers: `kim_state`, `kim_vehicle`, `kim_sample` + `kim_log`. Pictures: `kim_shot`, `kim_burst` (GIF) for the user.
6. `kim_exec unkeep:true` if a sampler ran, then `kim_stop`.

If the user says they will test it themselves: compile only, then tell them which keys to press.
Before running any program other than the Reforger tools, tell the user.

## 3. Engine facts learned the hard way

- Modding pattern: `modded class` on vanilla classes (CharacterCamera3rdPersonBase, CharacterControllerComponent, SCR_PlayerController). Keep the vanilla path intact and only branch for your mode.
- Reuse `TraceParam` objects as members instead of making one per frame.
- JSON: use `JsonLoadContext` / `JsonSaveContext` (`SCR_Json*` are obsolete). Server files go in `$profile:<Name>.json`; write defaults when the file is missing.
- Server -> client settings: RPC on modded `SCR_PlayerController.OnControlledEntityChanged` (`[RplRpc(Reliable, Server)]` ask, `[RplRpc(Reliable, Owner)]` reply). On a listen-server host set the values directly. In single player (replication not running) ignore server rules.
- `CharacterControllerComponent.SetHeadingAngle` turns the body only on the owner's machine. Other players see it late. A real fix would sync yaw by RPC; we accepted the gap.
- Settings tab: add a tab to the game Settings menu with your own layout. Esc stops Workbench play, so open the menu from script to check it: `GetGame().GetMenuManager().OpenMenu(ChimeraMenuPreset.SettingsSuperMenu)` (temporary file, delete afterwards).
- Spinbox arrows in menus ignore `mouse_event` clicks; SendInput clicks (mp.py) work.
- Mod settings modules (`ModuleGameSettings`) do not survive on their own: the game loads ReforgerGameSettings.conf in the main menu, where Workshop mods are not loaded, logs `Unknown keyword/data '<Module>'`, and the next settings save writes the file without it. Players then start from the defaults on every join. Mirror the values to your own `$profile:<Mod>_User.json` and restore them into the module once per game start (see KimAmugaeCamera_Settings.c RestoreFile/SaveFile).
- Hand gadgets: `IsGadgetInHands()`, `IsGadgetRaisedModeWanted()` (looking through), held one via `SCR_GadgetManagerComponent.GetGadgetManager(owner).GetHeldGadgetComponent()`; binoculars = `SCR_BinocularsComponent`.

## 4. Workbench gotchas

- Launch a release project with both addon folders, or it fails with "Missing Addon":
  `ArmaReforgerWorkbenchSteamDiag.exe -addonsDir "C:\Program Files (x86)\Steam\steamapps\common\Arma Reforger\addons,C:\test" -gproj "C:\test\<ModName>\addon.gproj"`
- A "Script Authorization Required" dialog may appear; the user clicks it.
- "Assertion failed: Resources are leaking" on reload came from vanilla PacejkaPlotTool, not our mod: Ignore.
- Script Editor shows "Reload" for files changed on disk: Yes to All.
- Workbench play does not lock the OS cursor. Snap the cursor back to the viewport center before every scripted mouse move, or input stops reaching the game and it looks frozen.
- Workbench windows are often minimized; restore with EnumWindows + ShowWindow(9) + SetForegroundWindow (wekey.ps1 does this). Only send a key after checking the right window is in front: an Esc that lands in the Claude app stops the session.
- `wb_stop` can report "Edit Mode Restored" while play keeps running. Check with a screenshot.
- CLI `mod_build` timed out with no output; use Workbench instead.
- NET API (all MCP `wb_*` and `kim_*` tools) needs File > Options > General > Net API > Enabled (port 5775). Port 5776 is the script language server, not the NET API.
- Compile with `kim_compile` ("Build>Reload Scripts" underneath; "Compile and Reload Scripts" is not a real item). It reads
  the right Workbench's log and closes the "Resources are leaking" assert (PacejkaPlotTool, or the KimMCP handler that
  started the reload) by itself.
- `WorldEditor.GetApi()` stays non-null during play, so it cannot tell edit from play. Check for a controlled player entity instead (kim_state `playing`).

## 4b. Kim MCP (`kim-mcp\`): background tools beside enfusion-mcp

Install into the dev addon only: `powershell -ExecutionPolicy Bypass -File kim-mcp\install.ps1` (handlers to `C:\test\test\Scripts\WorkbenchGame\KimMCP\`, log buffer + input driver to `Scripts\Game\KimMCP\`). Never into a release addon. Registered for this folder in `.mcp.json`; a running Claude session keeps the old tool list until its MCP server restarts. Full list in `kim-mcp\README.md`. CLI test: `node kim-mcp\server.mjs call <tool> '<json>'` or `@file.json`.
- `kim_exec` = eval: `ScriptModule.CompileScript` compiles the text into a child of the WorkbenchGame module, so errors come back as text. Never use a full reload to try code: one script error fails the WorkbenchGame module and every KimMCP handler is gone until a Workbench restart (2026-12-22). A NULL access at run time opens a modal "Virtual machine exception" dialog the user must close: null-check. `file:` runs a whole .c file. Reusable scripts live in `kim-mcp\snippets\` (tools like kim_spawn are snippets with a `key=value` arg prelude).
- `kim_input`: `InputManager.SetActionValue` every frame from `KimMCP_Drive` (Game module). Verified in the background: CharacterForward (7.6 m in 2 s), CharacterAimRight, CharacterCrouch, SwitchCameraType, CarThrust (engine starts by itself). Toggles need a one-frame press (default `tap`); 150-300 ms presses fired twice. `ActivateAction` returned true but did nothing.
- Vehicles: `CompartmentAccessComponent.GetInVehicle(veh, slot, true, -1, ECloseDoorAfterActions.INVALID, false)` teleports into the seat. `CarSteering` +0.5 reads back as steer -0.5.
- Dev scripts can log with `KimMCP_Log.Add(tag, text)` (read at once with `kim_log`; console.log lags 1-2 min) and read `KimMCP_Log.Flag(name)` (set with `kim_flag`). Only in dev-only files: the release must not reference KimMCP classes (`tools\publish_prep.ps1` checks).
- Dialogs: every 1.5 s during a call. "Script Authorization Required" gets Yes only for pairs in `kim-mcp\auth-allow.txt` (arsenal LoadContainer on first play; texture import FileExists and WorkbenchConsoleModule FileIO.FindFiles / FileIO.OpenFile for `kim_grep`, all three added with the user's OK). Exec code opens files for reading only. Add new pairs only with the user's OK. The leak assert ("Enfusion engine", Korean buttons 중단/다시 시도/무시) is closed by its Ignore button name; OK-only notices are closed; anything else stops the call with its text.
- `kim_import`: `ResourceManager.RegisterResourceFile`; a registered file is rebuilt by its built path (x.edds / x.xob). Rebuilding by the source path or registering twice pops "Reimport failed!".
- `kim_topview` (edit mode): `WorldEditorAPI.SetCamera(pos, dir)` then an engine screenshot.
- Mission/script tools: `kim_grep` (vanilla script search, `def` = definitions only, ~5600 files in ~4 s), `kim_inspect` (entity components + prefab values; final prefabs inherit nearly all values, `*` marks the ones the file sets itself), `kim_watch` (NEW/GONE/DEAD/HEALTH/ENTER/EXIT into `kim_log`, tag KIMWATCH; a newer watch stops the older one; `kim_exec unkeep` before `kim_stop`), `kim_ai` (spawn group, move, state, clear).
- AI: group entities have no bounds, so find groups through AI characters (`AIControlComponent` → agent → parent group). Groups get members only in worlds with an AIWorld, and move only with a navmesh: use `worlds/MP/Coop_CombatOps_Arland.ent` (load ~3 min). MpTest has none. Spawning `SCR_AIWorld` at run time gave members that never moved, and Workbench crashed on the next world load (2026-12-22). Waypoint arrival radius is `wpRadius`, not `radius` (search radius): radius 150 made a 50 m move "complete" at once. Verified: a fire team walked 50 m in ~16 s.
- Deploy-screen worlds (Combat Ops, Capture & Hold) stay without a player: `Game.InPlayMode()` is true, `kim_state` shows `inPlay`. AI/world tools work; player tools need a deploy. After a Workbench crash `CrashReporter.exe` keeps port 5775; `kim_launch` says so, stop it, relaunch.
- Map tools (v0.3.0, edit mode, checked on Workbench 1.9.0.42 with the 16 km map, 2026-12-22): `kim_world` (save/open/reopen), `kim_terrain` (heights, mask export), `kim_roads` (points off the ground; `fit` repairs them), `kim_colormap` (~82 s), `kim_mask` (~91 s per mask), `kim_ui` (Workbench's own windows), `kim_run` (several scripts, stops at the first problem). The user's mouse and front window stay theirs.
  - **Back up the world folder before `kim_colormap` or `kim_mask`.** The colour map is written to disk by itself, so closing without saving does not undo it. `kim_mask` overwrites the surface.
  - Heights read with road beds must not be written back: road shoulders pile up twice. `kim_terrain write` refuses such a file.
  - After roadwork: `kim_roads` check, `fit` if points are off, `kim_world` save, then `kim_colormap` (bakes the roads in and clears grass on them).
  - A fresh Workbench has no World Editor window and `kim_world open` refuses. First `kim_exec` with `ctx.Out("" + Workbench.OpenModule(WorldEditor));`, wait ~25 s.
  - `kim_terrain exportMasks` needed a new permission (`ResourceInfo.c | WorkbenchAPI.ExportSurfaceMasks`), added to `auth-allow.txt` with the user's OK.
- Still blocked: Game menu items through ExecuteAction ("Game>Play Game" deadlocked Workbench), Publish from the dev Workbench.

## 5. Test tools (`tools\`)

Coordinates are in a 1456x819 frame (screen 2560x1440).
- `wekey.ps1 -title X [-vk N -sc N -shift]`: front a window by title prefix (trailing `$` = exact) and send a key only if it is really in front. F5 play: `-title 'World Editor' -vk 0x74 -sc 0x3F`. Compile: `-title 'Script Editor' -vk 0x76 -sc 0x41 -shift`. `-vk 0` = focus only.
- `win.ps1 [-Focus prefix]`: list or front Workbench windows.
- `mp.py cmd ...`: input driver. `click:X,Y`, `hold:w+shift:SECS`, `turn:DX:SECS`, `look:DX:DY:SECS` (+dy = look down), `tpv`, `sleep:S`, `shot:PATH:x0,y0,x1,y1`. Stop play: `click:496,26 sleep:0.6 click:515,39`.
- `rec.py out.gif x0 y0 x1 y1 secs width speed`: record a GIF (10 fps).
- `grabwin.py`: capture the "Arma Reforger" client window (MP client).
- `rulesrun.ps1 -tag X`: one MP capture run (host + client).
- `thumb.py`: build a 1280x720 workshop thumbnail.
- `rec60.py OUTDIR x0 y0 x1 y1 secs`: 55-60 fps capture (dxcam). Writes contact sheets (24 labelled frames), a motion plot
  (per-frame image shift + jerk; spikes = pops; unreliable for pure orbit on the tiled floor), and a 30 fps GIF.
  Use it for any "camera pops" check; 10 fps GIFs hide one-frame pops.
- `recrun.py OUTDIR secs mp-cmd ...`: rec60 on the play viewport (maximized World Editor) while mp.py drives input.
- `focuspid.ps1 PID [title]`: front a window by process id AND title (two Workbenches share titles).
- mp.py extras: `tap:KEY[:N]`, `down:KEY`, `up:KEY`, `rmb:SECS`; it refuses to send input unless a World Editor window is
  in front (on 2026-12-18 a Script Editor was in front and keys typed into a .c file; undone, never saved).
- Per-frame debugging: a temporary `KimAmugaeCamera_ZDebug.c` printing KAMDBG lines (backup in the session scratchpad).
  console.log lines can lag real time by 10-15 s; sync on an event, not the clock.

- Arsenal Patch (own repo: `arsenal-patch\`, github.com/alexshupen/arsenal-patch): builds an addon that adds every clothing/weapon
  prefab of a server's mods that no entity catalog has. GUI: `ArsenalPatch.bat`. ROKA output: `C:\test\ROKA_ArsenalPatch`.

Multiplayer check: MpTest world (`{96A8AF57260A7392}worlds/MP/MpTest/MpTest.ent`), host in Workbench plus a client window at 1280x760 at (0,0). For "does the server rule work" proof, show allowed vs restricted side by side, not a single screenshot.

## 6. Release checklist

Start with `powershell -ExecutionPolicy Bypass -File tools\publish_prep.ps1` (dry run: dev vs release diff, test-only references, BOM, debug switches). `-Label updateN -Apply` backs up the release and copies.

1. Clean up: remove test/debug scripts and stale comments, reuse allocations.
2. Copy scripts + layouts into the release addon, open it in its own Workbench project, compile clean, play-test once, check the Settings tab.
3. Write WORKSHOP.md as plain text (the Publish form does not take tables or markdown). Include: inspirations (with "not affiliated" line) and that it was made with AI (Claude).
4. Thumbnail 1280x720.
5. Workbench > Link (user logs in to the Bohemia account themselves), then Workbench > Publish Project. Project Name max 30 characters.
6. First publish as Unlisted, subscribe in the game, check, then switch to Public and bump the version.
7. Server addon request form (Korean community server): keep it very short; size = addon size, dependencies = none unless real ones.
