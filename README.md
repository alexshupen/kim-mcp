# Kim MCP

Extra Arma Reforger Workbench tools for MCP clients (Claude Code and others), made to run **in the background**: Workbench can stay minimized while an AI agent starts play mode, reads the player's state, takes screenshots and stops play.

It works next to [enfusion-mcp](https://github.com/Articulated7/enfusion-mcp) and fills a few gaps (reliable stop, numeric state, engine screenshots).

한국어 설명은 아래에 있어요.

> **See also: [Arsenal Patch](https://github.com/alexshupen/arsenal-patch)**, a tool with a window that adds every clothing and weapon item of a server's mods to the arsenal. / 서버 모드의 옷과 무기를 전부 아스널에 나오게 하는 도구는 [arsenal-patch 저장소](https://github.com/alexshupen/arsenal-patch)에 있어요.

## Tools

| Tool | What it does |
|---|---|
| `kim_play` | Opens World Editor (and optionally a world), starts play mode, confirms a player is controlled. |
| `kim_state` | Editor mode plus player character state (position, stance, weapon raised, ADS, sprint, free look, 3rd person, lean) and camera position/angles, as numbers. |
| `kim_shot` | Engine screenshot of the 3D view (no HUD), saved to `$profile:KimMCP\`. PNG if Python + Pillow is installed, BMP otherwise. |
| `kim_stop` | Stops play mode and **checks** that it really stopped. |
| `kim_menu` | Runs a World/Script Editor menu item, e.g. `Build>Compile and Reload Scripts`. Game menu items are blocked (they can deadlock Workbench). |

## Requirements

- Arma Reforger Tools (Workbench), Windows
- [Node.js](https://nodejs.org/) 18 or newer. No npm packages needed.
- Optional: Python with Pillow, for PNG screenshots

## Install

1. **Copy the handler scripts into a development addon** (a test project of yours, not a mod you publish):

   ```powershell
   powershell -ExecutionPolicy Bypass -File install.ps1 -Addon "C:\path\to\your\dev-addon"
   ```

   This copies `handlers\*.c` to `<addon>\Scripts\WorkbenchGame\KimMCP\`.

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

- **"Script Authorization Required" dialog:** on the first play after each Workbench start, vanilla scripts can trigger this dialog. It cannot be clicked from the background, so `kim_play` times out with a hint. Click it once yourself.
- New or changed handler `.c` files need a script compile (restarting Workbench is enough).
- Different port: set the `KIMMCP_PORT` environment variable.

---

## 한국어

Arma Reforger Workbench를 **백그라운드에서** 다루는 MCP 도구예요. Workbench를 최소화해 둔 상태에서도 AI가 플레이 시작, 캐릭터 상태 읽기, 스크린샷, 플레이 정지를 할 수 있어요.

### 설치

1. **핸들러 스크립트를 개발용 애드온에 복사:** `install.ps1 -Addon "개발용 애드온 경로"`
   > **주의:** Workshop에 올리는 모드에는 절대 넣지 마세요. 플레이어에게 같이 배포돼요.
2. **Workbench에서 File > Options > Net API > Enabled 켜기** (포트 5775). 그다음 Workbench를 재시작해요.
3. **MCP 클라이언트에 등록:** 위의 `.mcp.json` 예시처럼 `node <경로>/server.mjs`를 추가해요.

### 알아둘 점

- Workbench를 켤 때마다 첫 플레이에서 **"Script Authorization Required" 창**이 뜰 수 있어요. 이 창은 백그라운드에서 누를 수 없으니 직접 한 번 눌러주세요.
- PNG 스크린샷을 받으려면 Python + Pillow가 필요해요. 없으면 BMP로 저장돼요.

## Credits

The Workbench Net API wire format in `server.mjs` was written with reference to [enfusion-mcp](https://github.com/Articulated7/enfusion-mcp) (MIT License, Copyright (c) 2025 enfusion-mcp contributors).

Not affiliated with Bohemia Interactive or the enfusion-mcp project.

## License

MIT
