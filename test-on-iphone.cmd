@echo off
setlocal
cd /d "%~dp0app"
rem Keep this project's CLI login and temporary state inside its ignored cache.
set "__UNSAFE_EXPO_HOME_DIRECTORY=%~dp0.cache\expo-home"
set "TEMP=%~dp0.cache\tmp"
set "TMP=%~dp0.cache\tmp"
set "EXPO_NO_TELEMETRY=1"
if not exist "%TEMP%" mkdir "%TEMP%"
set "NODE_EXE=node"
if not exist "node_modules\expo\bin\cli" (
  echo Dependencies are missing. Please ask for setup help.
  pause
  exit /b 1
)
if /i "%~1"=="--check" (
  echo Checking Node, project config and TypeScript without login or server...
  "%NODE_EXE%" -e "const fs=require('fs'); const p=require('./package.json'); const a=require('./app.json'); console.log('Node',process.version,'Expo',p.dependencies.expo,'App',a.expo.version); for(const f of ['index.ts','App.tsx','src/data.ts','src/notifications.ts','src/domain.ts']) { if(!fs.existsSync(f)) process.exit(1); }"
  if errorlevel 1 exit /b 1
  "%NODE_EXE%" node_modules\typescript\bin\tsc --noEmit
  exit /b
)
echo iPhone test preview - not a standalone installation.
echo Use the SAME Expo account in this terminal and in iPhone Expo Go.
echo Login credentials stay on your PC. Do not send passwords in chat.
echo.
"%NODE_EXE%" node_modules\expo\bin\cli whoami
if errorlevel 1 (
  "%NODE_EXE%" node_modules\expo\bin\cli login
  if errorlevel 1 (
    echo Login failed or cancelled. No test server was started.
    pause
    exit /b 1
  )
)
echo Connect this PC and iPhone to the SAME Wi-Fi.
echo Scan the QR code below with the iPhone Camera. Keep this window open.
"%NODE_EXE%" node_modules\expo\bin\cli start --go --lan
pause
