# Installs the Stay by your side helper for this Windows account only. No administrator rights needed.
# -Uninstall takes everything away again. -Keys is for tests: which browsers to tell about it.
param(
  [switch]$Uninstall,
  [string]$Folder = (Join-Path $env:LOCALAPPDATA 'StayByYourSide'),
  [string[]]$Keys = @('Google\Chrome', 'Microsoft\Edge', 'Chromium', 'BraveSoftware\Brave-Browser')
)
$ErrorActionPreference = 'Stop'
$name = 'com.stay_by_your_side.helper'
$extension = 'cddngdgffoacojjibflgohemnbpfpklc' # comes from "key" in the extension's manifest.json
$exe = Join-Path $Folder 'StayHelper.exe'
$manifest = Join-Path $Folder "$name.json"

if ($Uninstall) {
  foreach ($k in $Keys) { Remove-Item "HKCU:\Software\$k\NativeMessagingHosts\$name" -ErrorAction SilentlyContinue }
  foreach ($f in $exe, $manifest) { if (Test-Path $f) { Remove-Item $f } }
  if ((Test-Path $Folder) -and -not (Get-ChildItem $Folder)) { Remove-Item $Folder }
  Write-Host 'Removed.'
  exit 0
}

New-Item -ItemType Directory -Force $Folder | Out-Null
if (Test-Path $exe) { Remove-Item $exe } # fails while a browser is using it: close your study room first
Add-Type -Path (Join-Path $PSScriptRoot 'StayHelper.cs') -OutputAssembly $exe -OutputType ConsoleApplication

$about = [ordered]@{ name = $name; description = 'Stay by your side helper'; path = $exe; type = 'stdio'; allowed_origins = @("chrome-extension://$extension/") }
[IO.File]::WriteAllText($manifest, ($about | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
foreach ($k in $Keys) {
  $key = "HKCU:\Software\$k\NativeMessagingHosts\$name"
  New-Item -Path $key -Force | Out-Null
  Set-Item -Path $key -Value $manifest
}
Write-Host "Installed in $Folder"
Write-Host 'Now open your study room, click the extension''s icon, and choose "Also see desktop apps".'
