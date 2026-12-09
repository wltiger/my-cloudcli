@echo off
rem Build while the running cloudcli keeps serving, then restart it through start-cloudcli.bat.
rem The server builds first: it is staged in dist-server.next and swapped in only once it
rem compiles, so its usual failure (a type error) leaves everything untouched. The client
rem build rewrites dist/ in place, so a failure there can leave the served page half-updated.
rem "neq 0", not "errorlevel 1": a killed npm exits -1, which "errorlevel 1" (= 1 or more) misses
cd /d "%~dp0"
call npm run build:server
if %errorlevel% neq 0 goto failed
call npm run build:client
if %errorlevel% neq 0 goto failed
call "%~dp0start-cloudcli.bat"
exit /b
:failed
echo.
echo Build failed - cloudcli was not restarted.
pause
exit /b 1
