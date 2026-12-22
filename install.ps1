# Copy the KimMCP scripts into a dev addon (default C:\test\test).
# handlers\ -> Scripts\WorkbenchGame\KimMCP (Net API handlers)
# game\     -> Scripts\Game\KimMCP (log buffer that mod debug scripts can call)
# Dev addon only: never copy these into a release addon.
# New FILES need a Workbench restart before they compile; edits to existing ones reload normally.
param([string]$Addon = "C:\test\test")
$wb = Join-Path $Addon "Scripts\WorkbenchGame\KimMCP"
$gm = Join-Path $Addon "Scripts\Game\KimMCP"
New-Item -ItemType Directory -Force $wb, $gm | Out-Null
Copy-Item (Join-Path $PSScriptRoot "handlers\*.c") $wb -Force
Copy-Item (Join-Path $PSScriptRoot "game\*.c") $gm -Force
Get-ChildItem $wb, $gm | Select-Object Directory, Name, Length
