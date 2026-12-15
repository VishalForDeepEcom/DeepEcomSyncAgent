#Requires -RunAsAdministrator
param(
	[Parameter(Mandatory = $false)]
	[string]$TaskName = "DeepEcomSyncAgent"
)

$ErrorActionPreference = "Continue"

Write-Host "=== Agent boot checklist ===" -ForegroundColor Cyan

$winlogon = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
$auto = [string]$winlogon.AutoAdminLogon
Write-Host ("AutoAdminLogon : {0}" -f $(if ($auto -eq "1") { "ON ($($winlogon.DefaultUserName))" } else { "OFF" }))

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) {
	Write-Host "Scheduled task : MISSING ($TaskName)" -ForegroundColor Red
} else {
	$info = Get-ScheduledTaskInfo -TaskName $TaskName
	Write-Host "Scheduled task : $($task.State)  last=$($info.LastRunTime)  result=$($info.LastTaskResult)"
}

$node = Get-Command node -ErrorAction SilentlyContinue
Write-Host ("Node           : {0}" -f $(if ($node) { $node.Source } else { "MISSING" }))

$pkg = "C:\sync-agent\package.json"
if (-not (Test-Path $pkg)) {
	# fall back to script parent
	$pkg = Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")).Path "package.json"
}
Write-Host ("package.json   : {0}" -f $(if (Test-Path $pkg) { $pkg } else { "MISSING" }))

$envFile = Join-Path (Split-Path $pkg) ".env"
Write-Host (".env           : {0}" -f $(if (Test-Path $envFile) { "present" } else { "MISSING" }))

$log = Join-Path (Split-Path $pkg) "logs\agent-boot.log"
Write-Host ("Boot log       : {0}" -f $(if (Test-Path $log) { $log } else { "none yet" }))
if (Test-Path $log) {
	Write-Host "---- last 20 log lines ----"
	Get-Content $log -Tail 20
}

Write-Host ""
Write-Host "If AutoAdminLogon is OFF, run: .\vm\Enable-AutoLogon.ps1"
Write-Host "If task is MISSING, run:       .\vm\Install-AgentStartupTask.ps1"
Write-Host "Force start now:              Start-ScheduledTask -TaskName DeepEcomSyncAgent"
