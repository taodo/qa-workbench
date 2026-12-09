# Real Windows UI input for the native smoke test.
#   -Mode action : click Extensions menu, then the "QA Workbench" item (the extension's toolbar action)
#   -Mode shot   : save a screenshot of the Chrome window to -Out
param([Parameter(Mandatory)][int]$ChromePid, [ValidateSet('action', 'shot')][string]$Mode, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @'
using System;using System.Runtime.InteropServices;
public class Mouse{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);
[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
public static void Click(int x,int y){SetCursorPos(x,y);System.Threading.Thread.Sleep(200);mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}}
'@
$A = [System.Windows.Automation.AutomationElement]
function Find($scope, $name, [bool]$prefix = $false) {
  $all = $scope.FindAll('Descendants', (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
  foreach ($e in $all) { $n = $e.Current.Name; if ($(if ($prefix) { $n.StartsWith($name) } else { $n -eq $name })) { return $e } }
  return $null
}
function ClickEl($e) { $r = $e.Current.BoundingRectangle; [Mouse]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) }
$win = $A::RootElement.FindFirst('Children', (New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $ChromePid)))
if (-not $win) { throw "No window for pid $ChromePid" }
[Mouse]::SetForegroundWindow([IntPtr]$win.Current.NativeWindowHandle) | Out-Null
Start-Sleep -Milliseconds 600
if ($Mode -eq 'shot') {
  $r = $win.Current.BoundingRectangle
  $bmp = New-Object System.Drawing.Bitmap([int]$r.Width, [int]$r.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $bmp.Size)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  "saved $Out"; exit 0
}
$menu = Find $win 'Extensions menu'
if (-not $menu) { throw 'Extensions menu button not found' }
ClickEl $menu
$item = $null
for ($i = 0; $i -lt 20 -and -not $item; $i++) { Start-Sleep -Milliseconds 300; $item = Find $win 'QA Workbench' $true }
if (-not $item) { throw 'QA Workbench item not found in the Extensions menu' }
"clicking: $($item.Current.Name)"
ClickEl $item
