@echo off
setlocal
cd /d "%~dp0.."
if not exist "logs" mkdir "logs"
echo ==== %DATE% %TIME% boot start ====>> "logs\agent-boot.log"
where node >> "logs\agent-boot.log" 2>&1
where npm >> "logs\agent-boot.log" 2>&1
"C:\Program Files\nodejs\npm.cmd" run start >> "logs\agent-boot.log" 2>&1
echo ==== %DATE% %TIME% exited ERRORLEVEL=%ERRORLEVEL% ====>> "logs\agent-boot.log"
endlocal
