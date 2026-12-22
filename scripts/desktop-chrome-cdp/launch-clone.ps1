<#
# @zettly-code DW-DESKTOP-CHROME-CDP-002
# @purpose Launch an isolated full-copy Chrome clone with CDP without touching the owner's live profile.
# @bug-fix CDP-PROFILE-CORRUPTION-001
# @root-cause A junction clone shared the live Default profile under a different Local State and rewrote the original Preferences on exit.
# @fix Copy Local State and the Default profile, strip Singleton locks, launch with --remote-debugging-port concurrently.
# @tests tests/rollout-rule-sync.test.cjs
#>
<#
.SYNOPSIS
  Launch an isolated full-copy Chrome clone with CDP on port 9222.
  Runs concurrently with the owner's Chrome. NEVER touches the original
  profile files and NEVER junctions/symlinks the live Default profile.
  See docs/guides/desktop-chrome-cdp.md for the full runbook.
.PARAMETER Url
  Page to open in the clone window.
.PARAMETER Port
  CDP port (default 9222).
.EXAMPLE
  powershell -File scripts/desktop-chrome-cdp/launch-clone.ps1 -Url https://chatgpt.com
#>
param(
  [string]$Url = "https://chatgpt.com",
  [int]$Port = 9222
)
$ErrorActionPreference = "Stop"

$clone = Join-Path $env:LOCALAPPDATA "opencode-remote-chrome-userdata"
$src = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data"

New-Item -ItemType Directory -Force $clone | Out-Null
Copy-Item (Join-Path $src "Local State") (Join-Path $clone "Local State") -Force
Copy-Item (Join-Path $src "Default") (Join-Path $clone "Default") -Recurse -Force
# Strip copied singleton/lock files so the clone can start independently.
foreach ($lock in @("SingletonLock", "SingletonCookie", "SingletonSocket")) {
  Remove-Item (Join-Path $clone "Default\$lock") -Force -ErrorAction SilentlyContinue
}

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) { $chrome = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" }
if (-not (Test-Path $chrome)) { throw "chrome.exe not found in the standard install paths" }

$proc = Start-Process -FilePath $chrome -ArgumentList @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=`"$clone`"",
  "--profile-directory=Default",
  "--no-first-run",
  "--window-position=960,0",
  "--window-size=960,1040",
  $Url
) -PassThru
Write-Output "LAUNCHED_PID=$($proc.Id) CLONE=$clone PORT=$Port"

$deadline = (Get-Date).AddSeconds(40)
$ok = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 1500
  try {
    $v = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 3
    Write-Output "CDP_OK Browser=$($v.Browser)"
    $ok = $true
    break
  } catch { Write-Output "CDP_NOT_YET $($_.Exception.Message)" }
}
if (-not $ok) { throw "CDP endpoint did not respond on port $Port within 40s" }
$list = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 5
foreach ($t in $list) { Write-Output "TARGET type=$($t.type) title=$($t.title) url=$($t.url)" }
Write-Output "DONE_LAUNCH_CLONE"
