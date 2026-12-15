#Requires -RunAsAdministrator
param(
	[Parameter(Mandatory = $false)]
	[string]$TaskName = "DeepEcomSyncAgent"
)

$ErrorActionPreference = "Stop"

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $existing) {
	Write-Host "Task '$TaskName' was not found."
	exit 0
}

Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Scheduled task '$TaskName' removed."
