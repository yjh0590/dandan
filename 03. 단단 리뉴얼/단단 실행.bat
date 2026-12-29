@echo off
cd /d "%~dp0"
if exist node_modules\electron\dist\electron.exe goto run
call npm install
call npx install-electron
:run
start "" node_modules\electron\dist\electron.exe .
