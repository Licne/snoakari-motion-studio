@echo off
setlocal
cd /d "%~dp0"
title SnoAkari Motion Studio

where node >nul 2>nul
if errorlevel 1 (
  echo [SnoAkari] Node.js not found. Please install Node.js 20+ from https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [SnoAkari] First launch detected, installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [SnoAkari] npm install failed.
    pause
    exit /b 1
  )
)

echo [SnoAkari] Launching Motion Studio...
node scripts/dev.mjs --open
if errorlevel 1 (
  echo [SnoAkari] Studio exited with an error.
  pause
)
