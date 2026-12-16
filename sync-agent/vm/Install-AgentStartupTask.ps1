#Requires -RunAsAdministrator
param(
	[Parameter(Mandatory = $false)]
	[string]$AgentRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,

	[Parameter(Mandatory = $false)]
	[string]$TaskName = "DeepEcomSyncAgent",

	[Parameter(Mandatory = $false)]
	[string]$UserName = $env:USERNAME
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path (Join-Path $AgentRoot "package.json"))) {
	throw "package.json not found under AgentRoot: $AgentRoot"
}

$launcher = Join-Path $PSScriptRoot "Start-Agent.cmd"
if (-not (Test-Path $launcher)) {
	throw "Missing launcher: $launcher"
}

$npmCmd = "C:\Program Files\nodejs\npm.cmd"
if (-not (Test-Path $npmCmd)) {
	$node = Get-Command node -ErrorAction SilentlyContinue
	if (-not $node) { throw "Node.js not found. Install Node 20+ first." }
	$npmCmd = Join-Path (Split-Path $node.Source) "npm.cmd"
}

# Rewrite launcher with a restart loop — if the agent crashes mid-run (Tally down,
# Playwright error, etc.) it comes back without Stop/Start VM.
$launcherBody = @"
@echo off
setlocal
cd /d "$AgentRoot"
if not exist "logs" mkdir "logs"

:loop
echo ==== %DATE% %TIME% boot start ====>> "logs\agent-boot.log"
rem Prefer local node_modules (scheduled-task PATH is often incomplete).
"$npmCmd" run start >> "logs\agent-boot.log" 2>&1
if errorlevel 1 (
  echo ==== %DATE% %TIME% npm run start failed — trying node --import tsx ====>> "logs\agent-boot.log"
  "C:\Program Files\nodejs\node.exe" --import tsx src/index.ts >> "logs\agent-boot.log" 2>&1
)
echo ==== %DATE% %TIME% exited ERRORLEVEL=%ERRORLEVEL% — restarting in 15s ====>> "logs\agent-boot.log"
timeout /t 15 /nobreak >nul
goto loop
"@
Set-Content -Path $launcher -Value $launcherBody -Encoding ASCII

# Run via cmd.exe so the console stays attached to the interactive session.
$action = New-ScheduledTaskAction `
	-Execute "C:\Windows\System32\cmd.exe" `
	-Argument "/c `"$launcher`"" `
	-WorkingDirectory $AgentRoot

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $UserName
# Give the desktop + network a moment after auto-logon.
$trigger.Delay = "PT45S"

$settings = New-ScheduledTaskSettingsSet `
	-AllowStartIfOnBatteries `
	-DontStopIfGoingOnBatteries `
	-StartWhenAvailable `
	-RestartCount 999 `
	-RestartInterval (New-TimeSpan -Minutes 1) `
	-ExecutionTimeLimit ([TimeSpan]::Zero) `
	-MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
	-UserId $UserName `
	-LogonType Interactive `
	-RunLevel Limited

Register-ScheduledTask `
	-TaskName $TaskName `
	-Action $action `
	-Trigger $trigger `
	-Settings $settings `
	-Principal $principal `
	-Description "Start DeepEcom sync-agent at logon (Playwright needs interactive desktop)" `
	-Force | Out-Null

Write-Host "Scheduled task '$TaskName' installed."
Write-Host "  AgentRoot : $AgentRoot"
Write-Host "  User      : $UserName"
Write-Host "  Launcher  : $launcher"
Write-Host "  Trigger   : At logon + 45s delay"
Write-Host "  Logs      : $AgentRoot\logs\agent-boot.log"
Write-Host ""
Write-Host "Test now (do not wait for reboot):"
Write-Host "  Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "  Get-Content $AgentRoot\logs\agent-boot.log -Tail 40"
