# Copy the KimMCP handler scripts into a dev addon (default C:\test\test).
# Dev addon only: never copy these into a release addon.
param([string]$Addon = "C:\test\test")
$dst = Join-Path $Addon "Scripts\WorkbenchGame\KimMCP"
New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item (Join-Path $PSScriptRoot "handlers\*.c") $dst -Force
Get-ChildItem $dst | Select-Object Name, Length
