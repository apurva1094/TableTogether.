@echo off
setlocal
set "ROOT=%~dp0"
echo ==========================================
echo   TableTogether - First Time Setup
echo ==========================================

if not exist "%ROOT%server\.env" (
  set "OLD_ENV=%USERPROFILE%\Downloads\TableTogether-repaired\tabletogether_work_revised\server\.env"
  if exist "%USERPROFILE%\Downloads\TableTogether-repaired\tabletogether_work_revised\server\.env" (
    echo Copying your existing private server configuration...
    copy /Y "%USERPROFILE%\Downloads\TableTogether-repaired\tabletogether_work_revised\server\.env" "%ROOT%server\.env" >nul
  ) else (
    echo No existing server/.env was found.
    copy "%ROOT%server\.env.example" "%ROOT%server\.env" >nul
    echo A template has been created at server\.env.
    echo You must add your MongoDB URI and JWT secret before starting.
    start notepad "%ROOT%server\.env"
    pause
    exit /b 1
  )
)

echo.
echo Installing backend packages...
cd /d "%ROOT%server"
call npm install
if errorlevel 1 goto failed

echo.
echo Installing frontend packages...
cd /d "%ROOT%client"
call npm install
if errorlevel 1 goto failed

echo.
echo Setup finished. Double-click START_TABLETOGETHER.bat to launch the app.
pause
exit /b 0

:failed
echo.
echo Installation failed. Check the error above and confirm Node.js and internet access are available.
pause
exit /b 1
