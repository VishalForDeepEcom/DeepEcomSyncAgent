# Sync agent on the Windows EC2 VM

Goal: **Start VM** in the SPA → Windows auto-logs on → scheduled task starts
`npm run start` → SPA shows **Agent ready** (no RDP).

## Prerequisites (already done if the agent ran jobs once)

- Node.js 20+ on the VM
- `sync-agent` at e.g. `C:\sync-agent` with working `.env` (queue mode)
- Playwright Chromium installed
- Manual `npm run start` already proven

## One-time setup on the VM (RDP once)

Open **PowerShell as Administrator**:

```powershell
cd C:\sync-agent

# 1) Scheduled task: start agent at Windows logon
.\vm\Install-AgentStartupTask.ps1 -AgentRoot "C:\sync-agent"

# 2) Auto-logon: so Stop→Start creates a desktop without RDP
.\vm\Enable-AutoLogon.ps1
# enter the Windows password for the current user when prompted

# 3) Sanity check
.\vm\Test-AgentBoot.ps1
```

Optional: start the agent now without reboot:

```powershell
Start-ScheduledTask -TaskName DeepEcomSyncAgent
```

Then confirm the SPA chip shows **Agent ready**.

## Boot test (no RDP)

1. In the SPA: **Stop VM** → wait until stopped  
2. **Start VM** → wait 2–5 minutes  
3. Chip should go: starting → waiting for agent → **Agent ready**  
4. Do **not** RDP unless it fails (RDP is only for debugging)

## Disable later

```powershell
.\vm\Disable-AutoLogon.ps1
.\vm\Uninstall-AgentStartupTask.ps1
```

## Notes

- Playwright needs an **interactive desktop**. Auto-logon + “at logon” task is required.
- `Enable-AutoLogon.ps1` stores the password under Winlogon (plain text). Fine for a
  dedicated sync VM; use [Sysinternals Autologon](https://learn.microsoft.com/sysinternals/downloads/autologon) if you prefer LSA secrets.
- If the agent does not come up after Start VM, RDP in and run `.\vm\Test-AgentBoot.ps1`,
  then check Task Scheduler → `DeepEcomSyncAgent` history.
