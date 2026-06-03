@echo off
title Liberty Furniture — RavenDB Search Demo
color 0A

echo.
echo  ==========================================
echo   Liberty Furniture - RavenDB Search Demo
echo  ==========================================
echo.

:: ── Check Node.js ──────────────────────────────────────────────
where node >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo  [ERROR] Node.js is not installed.
    echo  Download it from https://nodejs.org and try again.
    echo.
    pause
    exit /b 1
)

:: ── Check RavenDB is reachable ─────────────────────────────────
echo  Checking RavenDB at http://127.0.0.1:8010 ...
powershell -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:8010' -UseBasicParsing -TimeoutSec 3 | Out-Null; Write-Host '  [OK] RavenDB is running.' } catch { Write-Host '  [WARN] RavenDB did not respond - make sure it is running.' }"
echo.

:: ── Start proxy ────────────────────────────────────────────────
echo  Starting CORS proxy on http://localhost:5500 ...
start "RavenDB Demo Proxy" cmd /k "node "%~dp0proxy.js""

:: ── Wait for proxy to boot ─────────────────────────────────────
timeout /t 2 /nobreak >nul

:: ── Open browser ───────────────────────────────────────────────
echo  Opening demo in browser...
start "" "http://localhost:5500"

echo.
echo  Demo is running at http://localhost:5500
echo  Close the proxy window to stop the server.
echo.
pause
