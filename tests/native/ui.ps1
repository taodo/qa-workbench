# Real Windows UI input for the native smoke test.
#   -Mode action : click Extensions menu, then the "QA Workbench" item (the extension's toolbar action)
#   -Mode shot   : save a screenshot of the Chrome window to -Out
#   -Mode dump  : print every button / text / menu item name in the Chrome window and its popups (for the permission prompt)
#   -Mode click : click the button named -Name (exact, case-insensitive) anywhere in the Chrome window, popups included
#   -Mode toolbar : click the PINNED extension button on the toolbar (name starts with -Name, default "QA Workbench")
#   -Mode hover : rest the mouse on that pinned button for 2 s and save the screen area under the window top (-Height px, default 220) to -Out: shows the tooltip
#   -Mode burst : capture -Count frames (default 20) every -IntervalMs (default 100) of a -Width x -Height (default 120 x 56) area centred on the pinned button (name starts with -Name), 1:1 pixels, to "<Out>-NN.png".
#                 The mouse is parked away from the icon first (a hovered button changes colour).
#   -Height N with -Mode shot : save only the top N pixels of the window (the toolbar strip)
param([Parameter(Mandatory)][int]$ChromePid, [ValidateSet('action', 'shot', 'dump', 'click', 'toolbar', 'hover', 'burst')][string]$Mode, [string]$Out, [string]$Name, [int]$Height = 0, [int]$Width = 0, [int]$Count = 20, [int]$IntervalMs = 100)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @'
using System;using System.Runtime.InteropServices;
public class Mouse{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);
[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int cmd);
[DllImport("user32.dll")]public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")]public static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
public static uint ForegroundPid(){uint p;GetWindowThreadProcessId(GetForegroundWindow(),out p);return p;}
// Windows refuses SetForegroundWindow from a background process unless the process just received input: tap Alt first.
public static void Raise(IntPtr h){keybd_event(0x12,0,0,UIntPtr.Zero);keybd_event(0x12,0,2,UIntPtr.Zero);ShowWindow(h,9);BringWindowToTop(h);SetForegroundWindow(h);}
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
$handle = [IntPtr]$win.Current.NativeWindowHandle
for ($i = 0; $i -lt 10 -and [Mouse]::ForegroundPid() -ne $ChromePid; $i++) { [Mouse]::Raise($handle); Start-Sleep -Milliseconds 300 }
# Safety: never click or capture unless the test Chrome really is in front (the machine may have other windows open).
if ([Mouse]::ForegroundPid() -ne $ChromePid) { throw "Test Chrome (pid $ChromePid) could not be brought to the foreground; foreground pid is $([Mouse]::ForegroundPid())" }
Start-Sleep -Milliseconds 400
if ($Mode -eq 'shot') {
  $r = $win.Current.BoundingRectangle
  $h = if ($Height -gt 0) { [Math]::Min([int]$Height, [int]$r.Height) } else { [int]$r.Height }
  $bmp = New-Object System.Drawing.Bitmap([int]$r.Width, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $bmp.Size)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  "saved $Out"; exit 0
}
if ($Mode -eq 'dump') {
  foreach ($e in $win.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)) {
    $t = $e.Current.ControlType.ProgrammaticName -replace 'ControlType\.', ''
    if ($t -in 'Button', 'MenuItem', 'Text', 'CheckBox', 'Hyperlink' -and $e.Current.Name) { "$t|$($e.Current.Name)" }
  }
  exit 0
}
if ($Mode -eq 'click') {
  $hit = $null
  foreach ($e in $win.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)) {
    $t = $e.Current.ControlType.ProgrammaticName
    if ($t -in 'ControlType.Button', 'ControlType.MenuItem' -and $e.Current.Name -ieq $Name) { $hit = $e; break }
  }
  if (-not $hit) { throw "Button '$Name' not found" }
  ClickEl $hit; "clicked: $Name"; exit 0
}
if ($Mode -eq 'burst') {
  $label = if ($Name) { $Name } else { 'QA Workbench' }
  $btn = Find $win $label $true
  if (-not $btn) { throw "Pinned toolbar button '$label' not found (is the extension pinned?)" }
  $b = $btn.Current.BoundingRectangle; $r = $win.Current.BoundingRectangle
  $w = if ($Width -gt 0) { $Width } else { 120 }; $h = if ($Height -gt 0) { $Height } else { 56 }
  $x = [int]($b.X + $b.Width / 2 - $w / 2); $y = [int]($b.Y + $b.Height / 2 - $h / 2)
  [Mouse]::SetCursorPos([int]($r.X + 200), [int]($r.Y + 500)) | Out-Null
  Start-Sleep -Milliseconds 500
  for ($i = 0; $i -lt $Count; $i++) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
    $bmp.Save(($Out + '-' + $i.ToString('00') + '.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    if ($i -lt $Count - 1) { Start-Sleep -Milliseconds $IntervalMs }
  }
  "burst: $Count frames of $w x $h at $x,$y (button: $($btn.Current.Name))"; exit 0
}
if ($Mode -eq 'toolbar' -or $Mode -eq 'hover') {
  $label = if ($Name) { $Name } else { 'QA Workbench' }
  $btn = Find $win $label $true
  if (-not $btn) { throw "Pinned toolbar button '$label' not found (is the extension pinned?)" }
  if ($Mode -eq 'toolbar') { ClickEl $btn; "clicked toolbar: $($btn.Current.Name)"; exit 0 }
  $b = $btn.Current.BoundingRectangle
  [Mouse]::SetCursorPos([int]($b.X + $b.Width / 2), [int]($b.Y + $b.Height / 2)) | Out-Null
  Start-Sleep -Milliseconds 2200
  $r = $win.Current.BoundingRectangle
  $h = if ($Height -gt 0) { $Height } else { 220 }
  $bmp = New-Object System.Drawing.Bitmap([int]$r.Width, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $bmp.Size)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  "button: $($btn.Current.Name)"; exit 0
}
$menu = Find $win 'Extensions menu'
if (-not $menu) { throw 'Extensions menu button not found' }
ClickEl $menu
$item = $null
for ($i = 0; $i -lt 20 -and -not $item; $i++) { Start-Sleep -Milliseconds 300; $item = Find $win 'QA Workbench' $true }
if (-not $item) { throw 'QA Workbench item not found in the Extensions menu' }
"clicking: $($item.Current.Name)"
ClickEl $item
