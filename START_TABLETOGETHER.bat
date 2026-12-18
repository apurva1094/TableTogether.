@echo off
setlocal
set "ROOT=%~dp0"
if not exist "%ROOT%server\.env" (
  echo Missing server\.env. Run SETUP_WINDOWS.bat first.
  pause
  exit /b 1
)
if not exist "%ROOT%server\node_modules" (
  echo Backend packages are missing. Run SETUP_WINDOWS.bat first.
  pause
  exit /b 1
)
if not exist "%ROOT%client\node_modules" (
  echo Frontend packages are missing. Run SETUP_WINDOWS.bat first.
  pause
  exit /b 1
)
start "TableTogether Backend" /D "%ROOT%server" cmd /k "npm run dev"
start "TableTogether Frontend" /D "%ROOT%client" cmd /k "npm run dev"
timeout /t 3 >nul
start "" "http://localhost:5173"
