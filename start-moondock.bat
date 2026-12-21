@echo off
title MoonDock Dev Launcher
cd /d "%~dp0"
echo ==========================================
echo   MoonDock Dev Launcher
echo ==========================================
echo.
if exist "node_modules" goto :run
echo [1/2] Installing npm dependencies...
call npm install
if errorlevel 1 goto :err
:run
echo [Start] Launching MoonDock desktop window ^(port 1420^)...
echo         First Rust build takes ~15-30s, please keep this window open.
echo.
call npm run tauri dev
if errorlevel 1 goto :err
echo.
echo [Done] MoonDock exited.
pause
exit /b 0
:err
echo.
echo [Error] Launch failed. Check the error message above.
pause
exit /b 1
