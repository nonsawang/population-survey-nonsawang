@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo ==============================================
echo   Remote Card Reader Station (E-Form Bridge)
echo ==============================================
echo Keep this window open while reading cards from phone/iPad.
echo Press Ctrl+C to stop.
echo.
node scripts\remote-card-station.cjs %*
pause
