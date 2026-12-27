@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0.."

if not exist "node_modules\electron\dist\electron.exe" (
  echo [agent-desk] Downloading Electron runtime...
  call node node_modules\electron\install.js || (
    echo [agent-desk] Electron runtime install failed.
    pause
    exit /b 1
  )
)

if not exist "out\main\index.js" (
  echo [agent-desk] Building...
  call node_modules\.bin\electron-vite.cmd build || (
    echo [agent-desk] Build failed.
    pause
    exit /b 1
  )
)

start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
