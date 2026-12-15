#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Enable Windows auto-logon so EC2 Stop→Start brings up a desktop without RDP.
  The DeepEcomSyncAgent scheduled task then starts at logon.

.NOTES
  Stores DefaultPassword in the Winlogon registry (plain text). Acceptable for a
  dedicated sync VM; prefer Sysinternals Autologon for LSA-secret storage if you
  want stronger protection: https://learn.microsoft.com/sysinternals/downloads/autologon
#>
param(
	[Parameter(Mandatory = $false)]
	[string]$UserName = $env:USERNAME,

	[Parameter(Mandatory = $false)]
	[string]$Domain = $env:USERDOMAIN
)

$ErrorActionPreference = "Stop"

Write-Host "Enabling auto-logon for user '$UserName'."
Write-Host "Password is stored under Winlogon (see script notes)."
$secure = Read-Host -AsSecureString -Prompt "Password for $UserName"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
	$password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
	[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

if ([string]::IsNullOrEmpty($password)) {
	throw "Password cannot be empty."
}

$winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"

Set-ItemProperty -Path $winlogon -Name "AutoAdminLogon" -Value "1" -Type String
Set-ItemProperty -Path $winlogon -Name "DefaultUserName" -Value $UserName -Type String
Set-ItemProperty -Path $winlogon -Name "DefaultPassword" -Value $password -Type String

# Clear domain for local accounts; set if domain-joined.
if ($Domain -and $Domain -ne $env:COMPUTERNAME -and $Domain -ne ".") {
	Set-ItemProperty -Path $winlogon -Name "DefaultDomainName" -Value $Domain -Type String
} else {
	Set-ItemProperty -Path $winlogon -Name "DefaultDomainName" -Value $env:COMPUTERNAME -Type String
}

# Avoid counting down and skipping auto-logon after a few boots.
Remove-ItemProperty -Path $winlogon -Name "AutoLogonCount" -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Auto-logon enabled for '$UserName'."
Write-Host "Test: restart the VM (or Stop + Start from the SPA), wait a few minutes,"
Write-Host "then check the SPA chip for 'Agent ready' — no RDP required."
Write-Host ""
Write-Host "Disable later with: .\vm\Disable-AutoLogon.ps1"
