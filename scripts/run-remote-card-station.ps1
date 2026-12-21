param(
  [string]$Station = "",
  [string]$Label = "",
  [int]$Ttl = 90,
  [switch]$NoAutoPush
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  Remote Card Reader Station (E-Form Bridge)" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "1) Ensure E-Form Agent is running on this PC"
Write-Host "2) Plug in 1 USB Smart Card reader"
Write-Host "3) Keep this window open while using phone/iPad"
Write-Host ""

$argsList = @("scripts/remote-card-station.cjs", "--ttl=$Ttl")
if ($Station -ne "") { $argsList += "--station=$Station" }
if ($Label -ne "") { $argsList += "--label=$Label" }
if ($NoAutoPush) { $argsList += "--no-auto-push" }

& node @argsList
