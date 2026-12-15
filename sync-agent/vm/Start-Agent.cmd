@echo off
setlocal
cd /d "%~dp0.."
if not exist "logs" mkdir "logs"

:loop
echo ==== %DATE% %TIME% boot start ====>> "logs\agent-boot.log"
"C:\Program Files\nodejs\npm.cmd" run start >> "logs\agent-boot.log" 2>&1
echo ==== %DATE% %TIME% exited ERRORLEVEL=%ERRORLEVEL% — restarting in 15s ====>> "logs\agent-boot.log"
timeout /t 15 /nobreak >nul
goto loop
