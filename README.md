# Kim MCP

Extra Arma Reforger Workbench tools for MCP clients (Claude Code and others), made to run **in the background**: Workbench can stay minimized while an AI agent starts play mode, reads the player's state, takes screenshots and stops play.

It works next to [enfusion-mcp](https://github.com/Articulated7/enfusion-mcp) and adds what an agent needs to build and test mods by itself: instant code execution, background input, vehicles, characters, per-frame recording and dialog handling.

한국어 설명은 아래에 있어요.

> **[MODDING_GUIDE.md](MODDING_GUIDE.md)**: our working notes for Reforger modding (work order, engine facts, Workbench gotchas, release checklist). Paths and the `tools\` scripts in it are from our own PC and are not in this repository. / 모드 작업 순서와 주의점을 모은 작업 노트예요. 안의 경로와 `tools\` 스크립트는 저희 PC 기준이라 이 저장소에는 없어요.

> **See also: [Arsenal Patch](https://github.com/alexshupen/arsenal-patch)**, a tool with a window that adds every clothing and weapon item of a server's mods to the arsenal. / 서버 모드의 옷과 무기를 전부 아스널에 나오게 하는 도구는 [arsenal-patch 저장소](https://github.com/alexshupen/arsenal-patch)에 있어요.

## Tools

**Workbench and code**

| Tool | What it does |
|---|---|
| `kim_launch` | Starts a Workbench project (`dev`, `release` or a .gproj path), waits for the Net API, returns the real Workbench pid. |
| `kim_workbench` | Which Workbench owns the Net API port, and its own `console.log` (two Workbenches = two log folders). |
| `kim_exec` | Runs Enforce Script written on the spot, at once (`ScriptModule.CompileScript`, no reload). A syntax error comes back as text and breaks nothing. `keep` keeps per-frame code alive. |
| `kim_compile` | Reloads scripts in the background and returns the script errors (`file,line: message`) from this Workbench's log. |
| `kim_menu` | Runs a World/Script Editor menu item. Game menu items are blocked (they can deadlock Workbench). |
| `kim_find` / `kim_read` | Lists / reads files of the game's virtual file system, base game `.pak` files included. |
| `kim_import` | Registers FBX/PNG/... files in an addon (.meta + .xob/.edds build); already registered files are rebuilt. |
| `kim_grep` | Searches text in game scripts (base game included): `file:line: text`, or `def` for class/method definitions. ~5600 files in ~4 s. |

**Play mode**

| Tool | What it does |
|---|---|
| `kim_play` / `kim_stop` | Starts play (optionally a world) and stops it, both checked. |
| `kim_state` | Mode plus player state (position, stance, weapon raised, ADS, sprint, free look, 3rd person, lean) and camera, as numbers. |
| `kim_input` | Background input through the game's own InputManager: `hold` (CharacterForward, CarThrust, CarSteering, CharacterAimRight, ...) and one-frame `tap` (CharacterCrouch, SwitchCameraType, ...). No window focus. |
| `kim_spawn` / `kim_teleport` | Spawns a prefab (in front of the player or at a position) / moves the player or their vehicle. |
| `kim_vehicle` | Enter the nearest vehicle (pilot/cargo/turret), exit, or read speed, rpm, gear, throttle, steering, wheel contact, health. |
| `kim_char` | Health, bleeding, faction, stance, weapon, inventory; give items; heal. |
| `kim_sample` | One line per frame for N seconds (vehicle or character + rendered camera) into the `kim_log` buffer. |
| `kim_log` / `kim_flag` | In-memory log lines from dev scripts (`KimMCP_Log.Add`), readable at once; runtime debug flags without a recompile. |
| `kim_aim` | What the view centre hits (point, distance, entity). |
| `kim_perf` | fps, frame time, entity/vehicle/character count around a point, top prefabs. |
| `kim_gamemode` | Game mode, factions, spawn points, the player's faction. |
| `kim_shot` / `kim_burst` | Engine screenshot / screenshots every N ms joined into a GIF (needs Python + Pillow). |
| `kim_ai` | AI groups for mission tests: spawn a group, give it a move waypoint (`wpRadius` = arrival radius), read every group (members, leader, waypoint distance), clear. |
| `kim_inspect` | One entity (player, their vehicle, what you aim at, or nearest by prefab name): class, prefab, position, children, every component, prefab attributes. |
| `kim_watch` | Event log: NEW, GONE, DEAD, HEALTH, ENTER/EXIT vehicle for characters and vehicles around a point, into `kim_log` (tag KIMWATCH). |
| `kim_topview` | Edit mode: World Editor camera straight down over a point, then a screenshot. |

**Map work (edit mode, in the background)**

| Tool | What it does |
|---|---|
| `kim_world` | World path and unsaved changes, save (checked), open, reopen from disk. Opening is refused while there are unsaved changes. |
| `kim_terrain` | Terrain info and materials, ground height at points, read tiles into a float32 grid, write tiles from a file, export every surface mask as PNG. |
| `kim_roads` | Counts road spline points more than 0.3 m off the ground; `fit` moves them onto it, `redo` lets the roads shape the ground again. Then measures until the result is stable. |
| `kim_run` | Runs several script files in a row and stops at the first problem. |
| `kim_colormap` | Terrain Tool > Import satellite map, with "Render roads", and waits for the finish line in the log. |
| `kim_mask` | Priority Surface Mask Import for one or more layers, saving in between. |
| `kim_ui` | Workbench's own windows: list controls, press buttons/tabs/check boxes, set text, context menus, picture of one window. Your mouse stays yours and Workbench can stay behind other windows. |

**Dialogs.** While a call runs, Workbench dialogs are checked every 1.5 s: "Script Authorization Required" is answered **Yes** (this request only) when its script and method are listed in `auth-allow.txt`, OK-only notices and the vanilla "Resources are leaking" assert are closed, and any other dialog ends the call at once with its text, for you to answer.

## Requirements

- Arma Reforger Tools (Workbench), Windows
- [Node.js](https://nodejs.org/) 18 or newer. No npm packages needed.
- Optional: Python with Pillow, for PNG screenshots

## Install

1. **Copy the scripts into a development addon** (a test project of yours, not a mod you publish):

   ```powershell
   powershell -ExecutionPolicy Bypass -File install.ps1 -Addon "C:\path\to\your\dev-addon"
   ```

   This copies `handlers\*.c` to `<addon>\Scripts\WorkbenchGame\KimMCP\` and `game\*.c` (log buffer, input driver) to `<addon>\Scripts\Game\KimMCP\`.

   > **Warning:** never put these scripts in an addon you publish to the Workshop. They would ship to players.

2. **Turn on the Workbench Net API:** File > Options > Net API > Enabled (port 5775). Restart Workbench and open the dev addon, so the new scripts compile.

3. **Register the server** in your MCP client. For Claude Code, add to `.mcp.json` in your project folder:

   ```json
   {
     "mcpServers": {
       "kim-mcp": {
         "type": "stdio",
         "command": "node",
         "args": ["C:/path/to/kim-mcp/server.mjs"]
       }
     }
   }
   ```

   Quick test without a client: `node server.mjs call kim_state`

## Known limits

- **`kim_exec` runs any code you send** inside Workbench. Keep the handlers in a dev addon and the Net API local.
- A runtime NULL access in `kim_exec` code opens a modal "Virtual machine exception" dialog that you close yourself (Continue/Ignore, not Debug). Null-check pointers.
- `kim_compile` with a script error fails the whole WorkbenchGame module, handlers included, until Workbench restarts. Try code with `kim_exec` first.
- New handler `.c` files need a Workbench restart; edits to existing ones compile with `kim_compile`.
- `kim_input` toggles (SwitchCameraType) need a one-frame press, which `tap` does; a 150-300 ms press sometimes fired twice. `CarSteering` +0.5 read back as -0.5 in `kim_vehicle`.
- **AI needs a mission world.** Groups only get members where the world has an AIWorld, and only move where it has a navmesh (Coop_CombatOps_Arland works, MpTest does not). Do not spawn `SCR_AIWorld` at runtime: no navmesh, and Workbench crashed on the next world load.
- Worlds with a deploy screen (Combat Ops, Capture & Hold) stay at that screen with no player. `kim_play` reports `inPlay: true`; AI and world tools still work, player tools need a deploy.
- After a Workbench crash its `CrashReporter.exe` keeps port 5775 open. `kim_launch` says so; stop CrashReporter.exe, then launch again.
- **Terrain heights that are read include road beds; heights that are written must not**, or road shoulders pile up twice. `kim_terrain write` refuses a grid marked `withRoads`. It changes the open world but does not save it.
- **`kim_colormap` cannot be undone by not saving:** Workbench writes the new colour map to disk by itself. Back up the world folder first.
- **`kim_mask` overwrites the surface.** Back up the world folder or run `kim_terrain exportMasks` first. The `default` layer is refused.
- `kim_colormap` and `kim_mask` refuse a world with unsaved changes (`kim_world` save first). Tested on Workbench 1.9.0.42 with a 16 km map (2026-12-22): colour map 82 s, 91 s per mask, nothing else on screen disturbed. `test/` has a mock window for changes to these tools. The Terrain Tool stays switched on afterwards.
- `kim_ui` never touches other programs, "Script Authorization Required", "Virtual machine exception" or anything named Publish. A new dialog can take the keyboard for a moment, then it goes back to your window. A minimized World Editor is opened behind your other windows.
- `kim_ui`, `kim_colormap` and `kim_mask` rely on the English Workbench labels (seen in 1.9.0.42).
- Different port: set the `KIMMCP_PORT` environment variable.

---

## 한국어

Arma Reforger Workbench를 **백그라운드에서** 다루는 MCP 도구예요. Workbench를 최소화해 둔 상태에서도 AI가 플레이 시작, 캐릭터 상태 읽기, 스크린샷, 플레이 정지를 할 수 있어요.

### 설치

1. **핸들러 스크립트를 개발용 애드온에 복사:** `install.ps1 -Addon "개발용 애드온 경로"`
   > **주의:** Workshop에 올리는 모드에는 절대 넣지 마세요. 플레이어에게 같이 배포돼요.
2. **Workbench에서 File > Options > Net API > Enabled 켜기** (포트 5775). 그다음 Workbench를 재시작해요.
3. **MCP 클라이언트에 등록:** 위의 `.mcp.json` 예시처럼 `node <경로>/server.mjs`를 추가해요.

### 도구

- **Workbench와 코드:** `kim_launch`(벤치 실행), `kim_exec`(즉석 코드 실행, 문법 에러가 나도 안전), `kim_compile`(백그라운드 컴파일 + 에러 목록), `kim_find`/`kim_read`(게임 파일 검색·읽기), `kim_import`(FBX/PNG 등록과 빌드), `kim_grep`(게임 코드 텍스트 검색, `def`로 정의만)
- **플레이:** `kim_play`/`kim_stop`, `kim_state`, `kim_input`(창 포커스 없이 입력), `kim_spawn`/`kim_teleport`, `kim_vehicle`(탑승·운전 상태), `kim_char`(체력·장비·아이템 지급), `kim_sample`(프레임마다 기록), `kim_log`/`kim_flag`, `kim_aim`, `kim_perf`, `kim_gamemode`, `kim_shot`/`kim_burst`(GIF), `kim_topview`(맵 위에서 내려다본 사진)
- **맵 작업(편집 모드, 백그라운드):** `kim_world`(월드 저장·열기·다시 열기), `kim_terrain`(지형 정보, 높이 읽기·쓰기, 마스크 내보내기), `kim_roads`(도로가 땅에서 0.3 m 넘게 뜬 곳 세기, `fit`/`redo`로 맞추기), `kim_run`(스크립트 여러 개를 차례로, 첫 오류에서 멈춤), `kim_colormap`(컬러맵 가져오기), `kim_mask`(표면 마스크 가져오기), `kim_ui`(Workbench 창의 버튼·탭·입력칸을 마우스 없이 조작)
- **미션·스크립트 테스트:** `kim_ai`(AI 분대 생성·이동 명령·상태·삭제), `kim_inspect`(엔티티의 컴포넌트와 속성 보기), `kim_watch`(등장·사라짐·사망·체력·탑승 이벤트 기록)

### 알아둘 점

- **창 자동 처리:** "Script Authorization Required" 창은 `auth-allow.txt`에 적힌 스크립트와 메서드일 때만 **Yes**를 눌러요. OK만 있는 알림 창과 vanilla 누수 경고도 닫아요. 그 밖의 창은 바로 내용을 알려주고 멈춰요.
- **`kim_exec`는 보낸 코드를 그대로 실행해요.** 개발용 애드온에만 설치하세요.
- `kim_exec` 코드에서 NULL에 접근하면 "Virtual machine exception" 창이 떠요. Continue/Ignore를 누르세요(Debug는 누르지 마세요).
- **AI는 미션 월드에서만 움직여요.** AIWorld와 길찾기 데이터가 있어야 해요(Coop_CombatOps_Arland는 되고 MpTest는 안 돼요). `SCR_AIWorld`를 실행 중에 스폰하지 마세요. Workbench가 크래시 났어요.
- 디플로이 화면이 있는 월드는 플레이어 없이 멈춰 있어요. AI·월드 도구는 그대로 쓸 수 있어요.
- Workbench가 크래시 나면 `CrashReporter.exe`가 포트 5775를 잡고 있어요. 그 프로세스를 끄고 다시 실행하세요.
- **읽은 지형 높이에는 도로 바닥이 들어 있고, 쓸 때는 도로 없는 높이를 넣어야 해요.** 그대로 다시 쓰면 도로 어깨가 두 번 쌓여요. `kim_terrain write`는 `withRoads` 표시가 있는 파일을 거절해요. 쓴 뒤 저장은 따로 해야 해요.
- **`kim_colormap`은 저장을 안 해도 되돌릴 수 없어요.** Workbench가 결과를 스스로 디스크에 저장하니, 월드 폴더를 먼저 백업하세요.
- **`kim_mask`는 그 표면을 덮어써요.** 먼저 월드 폴더를 백업하거나 `kim_terrain exportMasks`를 돌리세요. `default` 레이어는 거절해요.
- `kim_colormap`과 `kim_mask`는 저장 안 된 변경이 있으면 거절해요. Workbench 1.9.0.42와 16 km 맵에서 확인했어요(2026-12-22, 컬러맵 82초, 마스크 1장 91초). 끝나도 Terrain Tool은 켜진 채로 남아요.
- `kim_ui`는 다른 프로그램 창, "Script Authorization Required", "Virtual machine exception", Publish가 들어간 버튼을 건드리지 않아요. 새 창이 뜰 때 키보드 포커스가 잠깐 넘어갔다가 돌아올 수 있어요. 최소화된 World Editor는 다른 창들 뒤에 열려요.
- 화면 조작 도구 3개는 Workbench의 영어 이름(1.9.0.42 기준)을 찾아서 움직여요.
- PNG 스크린샷과 GIF에는 Python + Pillow가 필요해요.

## Credits

The Workbench Net API wire format in `server.mjs` was written with reference to [enfusion-mcp](https://github.com/Articulated7/enfusion-mcp) (MIT License, Copyright (c) 2025 enfusion-mcp contributors).

Not affiliated with Bohemia Interactive or the enfusion-mcp project.

## License

MIT
