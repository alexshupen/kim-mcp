# Handles Workbench's Qt dialogs in the background through UI Automation (no focus, no clicks on screen).
#  - "Script Authorization Required": presses "Yes" (this request only, never "Yes to All") when the script
#    AND method match a line of auth-allow.txt; anything else is left for the user.
#  - Notice boxes whose only button is OK ("already registered", "Reimport failed", ...): pressed, text reported.
#  - Anything else with buttons: left alone and reported as blocking.
# Prints JSON: [{ title, text, action: "authorized" | "ok" | "blocking" }]
param([int]$ProcessId, [switch]$DryRun)

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class KimWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static List<IntPtr> Top(uint pid) {
    var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (p == pid && IsWindowVisible(h) && c.ToString().StartsWith("Qt")) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
}
"@

$A = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$main = '^(Enfusion Workbench|World Editor|Script Editor|Resource Manager|Arma Reforger Workbench)'

$allow = @()
$allowFile = Join-Path $PSScriptRoot "auth-allow.txt"
if (Test-Path $allowFile) {
  $allow = Get-Content $allowFile | Where-Object { $_ -and -not $_.StartsWith("#") } | ForEach-Object {
    $p = $_.Split("|"); @{ script = $p[0].Trim(); method = $p[1].Trim() }
  }
}

function Press($el, $name) {
  $b = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $_.Current.ControlType -eq $CT::Button -and $_.Current.Name -eq $name } | Select-Object -First 1
  if (-not $b) { return $false }
  if (-not $DryRun) { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
  return $true
}

$out = @()
foreach ($h in [KimWin]::Top([uint32]$ProcessId)) {
  try { $w = $A::FromHandle($h) } catch { continue }
  $title = $w.Current.Name
  if ($title -match $main) { continue }
  $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $text = (($all | Where-Object { $_.Current.ControlType -eq $CT::Text } | ForEach-Object { $_.Current.Name }) -join " ") -replace "\s+", " "
  $buttons = @($all | Where-Object { $_.Current.ControlType -eq $CT::Button } | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
  if ($buttons.Count -eq 0) { continue } # progress windows and the like

  $action = "blocking"
  if ($title -eq "Script Authorization Required") {
    if ($text -match "script '([^':]+)(?::\d+)?'.*method '([^']+)'") {
      $s = $Matches[1]; $m = $Matches[2]
      if ($allow | Where-Object { $_.script -eq $s -and $_.method -eq $m }) {
        if (Press $w "Yes") { $action = "authorized" }
      }
    }
  } elseif ($buttons.Count -eq 1 -and $buttons[0] -eq "OK") {
    if (Press $w "OK") { $action = "ok" }
  }
  $out += [pscustomobject]@{ title = $title; text = $text.Trim(); action = $action; buttons = ($buttons -join "/") }
}
ConvertTo-Json -InputObject @($out) -Compress
