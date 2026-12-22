# Controls Workbench's own Qt windows in the background: no focus change, no mouse movement.
# Started by ui.mjs, which keeps it for a while: starting it costs 2-3 s, a request then only milliseconds.
# Each input line is { "pid": <Workbench process>, "request": "<json text>" }, each output line one JSON answer.
# request: { action, window, name, type, within, nth, contains, deep, ... }. A pid that is not Workbench is refused.
#
# Script Authorization and script-exception dialogs are refused here: only dialogs.ps1 + auth-allow.txt answer those.
param([string]$TestProcessName)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Drawing, System.Web.Extensions

# The .NET UI Automation wrapper always pulls the target window to the front (AutoSetFocus), so the COM
# interface is used instead. Its interop assembly is made from Windows' own type library, once per version of
# ui.cs, together with the compiled helper: the first call takes a few seconds, later ones start at once.
$srcFile = Join-Path $PSScriptRoot "ui.cs"
$sha = [Security.Cryptography.SHA256]::Create()
$key = ([BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($srcFile))) -replace "-").Substring(0, 16)
$dir = Join-Path $env:TEMP "kim-mcp-ui-$key"
$uia = Join-Path $dir "Interop.UIA.dll"; $dll = Join-Path $dir "KimUi.dll"
if (-not (Test-Path $dll)) {
  $tmp = Join-Path $env:TEMP ("kim-mcp-ui-build-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory $tmp | Out-Null
  Add-Type -TypeDefinition @"
using System; using System.Reflection; using System.Reflection.Emit; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public class KimTlb : ITypeLibImporterNotifySink {
  [DllImport("oleaut32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void LoadTypeLibEx(string f, int kind, out ITypeLib lib);
  public void ReportEvent(ImporterEventKind k, int c, string m) { }
  public Assembly ResolveRef(object l) { return null; }
  public static void Make(string file) {
    ITypeLib lib; LoadTypeLibEx("UIAutomationCore.dll", 2, out lib);
    var a = new TypeLibConverter().ConvertTypeLibToAssembly(lib, file, TypeLibImporterFlags.None, new KimTlb(), null, null, "KimUia", new Version(1, 0));
    a.Save(System.IO.Path.GetFileName(file));
  }
}
"@
  Push-Location $tmp; [Environment]::CurrentDirectory = $tmp
  try {
    [KimTlb]::Make((Join-Path $tmp "Interop.UIA.dll"))
    Add-Type -TypeDefinition ([IO.File]::ReadAllText($srcFile)) -ReferencedAssemblies (Join-Path $tmp "Interop.UIA.dll"), System.Drawing, System.Web.Extensions -OutputAssembly (Join-Path $tmp "KimUi.dll")
  } finally { Pop-Location; [Environment]::CurrentDirectory = $PSScriptRoot }
  try { Move-Item $tmp $dir } catch { if (-not (Test-Path $dll)) { throw } } # another call built it first
}
[Reflection.Assembly]::LoadFrom($uia) | Out-Null
[Reflection.Assembly]::LoadFrom($dll) | Out-Null

# TestProcessName exists for test/run-ui-test.mjs only; the server never passes it.
$allowed = if ($TestProcessName) { "^" + [regex]::Escape($TestProcessName) + "$" } else { "^ArmaReforgerWorkbench" }
$in = New-Object IO.StreamReader ([Console]::OpenStandardInput()), (New-Object System.Text.UTF8Encoding $false)
while ($null -ne ($line = $in.ReadLine())) {
  $m = ConvertFrom-Json $line
  [Console]::Out.WriteLine([KimUi]::Run([int]$m.pid, $allowed, [string]$m.request))
  [Console]::Out.Flush()
}
[Environment]::Exit(0) # do not wait for a worker thread that still sits in a modal dialog
