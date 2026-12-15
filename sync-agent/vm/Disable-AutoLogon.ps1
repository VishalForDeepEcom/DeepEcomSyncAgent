#Requires -RunAsAdministrator
$ErrorActionPreference = "Stop"

$winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"

Set-ItemProperty -Path $winlogon -Name "AutoAdminLogon" -Value "0" -Type String
Remove-ItemProperty -Path $winlogon -Name "DefaultPassword" -ErrorAction SilentlyContinue

Write-Host "Auto-logon disabled. DefaultPassword removed from Winlogon."
