@echo off
set "TARGET_DIR=D:\code\opensource\claudecodeui"
set "START_CMD=cloudcli"
set "WORKSPACES_ROOT=D:\code"
set "LOG_DIR=%USERPROFILE%\.cloudcli\logs"
cd /d "%TARGET_DIR%"
if errorlevel 1 (
    echo dir not found
    pause
    exit /b 1
)
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
rem 1. take over: an older launcher loop rereads launcher.owner before every restart and stops
rem    once it holds another id, so it cannot bring the old server back
set "LAUNCH_ID=%RANDOM%%RANDOM%%RANDOM%"
>"%LOG_DIR%\launcher.owner" echo %LAUNCH_ID%
rem 2. stop the running cloudcli (cloudcli-guard.ps1 lifts its kill protection first) and wait
rem    for the port; if it survives, do not start a second one
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cloudcli-guard.ps1" -Mode stop-old
if %errorlevel% neq 0 (
    echo.
    echo The running cloudcli could not be stopped - not starting another one.
    pause
    exit /b 1
)
set "QUICK_EXITS=0"
:start_server
set "OWNER="
set /p OWNER=<"%LOG_DIR%\launcher.owner"
if not "%OWNER%"=="%LAUNCH_ID%" goto replaced
rem protect this window's server from outside kills; runs in the background (no -WindowStyle
rem Hidden: it shares this console and would hide it) and exits once the plugins are covered.
rem Started first so its PowerShell start-up overlaps the clock read below.
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cloudcli-guard.ps1" -Mode protect -LogFile "%LOG_DIR%\cloudcli.log"
set "START_EPOCH="
for /f %%a in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "START_EPOCH=%%a"
rem cloudcli is a .cmd shim: without "call" this bat never gets control back
call %START_CMD%
set "EXIT_CODE=%errorlevel%"
rem 3. append how it ended to the server's log (the server writes start / crash stack / exit there itself)
rem    -1 = Stop-Process, 1 = taskkill /F or crash, 134 = node fatal error (out of memory)
set "NOW="
set "EPOCH="
for /f "tokens=1,2" %%a in ('powershell -NoProfile -Command "$n=[DateTime]::UtcNow; $n.ToString('yyyy-MM-ddTHH:mm:ss.fffZ',[Globalization.CultureInfo]::InvariantCulture)+' '+[DateTimeOffset]::new($n).ToUnixTimeSeconds()"') do (
    set "NOW=%%a"
    set "EPOCH=%%b"
)
if not defined NOW set "NOW=(time unknown)"
>>"%LOG_DIR%\cloudcli.log" echo %NOW% launcher: cloudcli exited code=%EXIT_CODE%
rem 4. restart unless it stopped normally (0) or a newer launcher took over; give up after
rem    5 runs in a row that each ended within a minute of starting (a longer run resets the count)
if "%EXIT_CODE%"=="0" exit /b 0
set "OWNER="
set /p OWNER=<"%LOG_DIR%\launcher.owner"
if not "%OWNER%"=="%LAUNCH_ID%" goto replaced
rem a run whose length is unknown counts as quick, so a failing clock cannot keep the loop going
set "RAN_FOR=0"
if defined START_EPOCH if defined EPOCH set /a "RAN_FOR=EPOCH-START_EPOCH"
if %RAN_FOR% geq 60 set "QUICK_EXITS=0"
if %RAN_FOR% lss 60 set /a "QUICK_EXITS+=1"
if %QUICK_EXITS% geq 5 goto give_up
>>"%LOG_DIR%\cloudcli.log" echo %NOW% launcher: restarting in 5 s (ran %RAN_FOR% s, quick exits in a row %QUICK_EXITS%/5)
echo.
echo cloudcli exited with code %EXIT_CODE% - restarting in 5 s (close this window to stop)
powershell -NoProfile -Command "Start-Sleep -Seconds 5"
goto start_server
:replaced
>>"%LOG_DIR%\cloudcli.log" echo %NOW% launcher: replaced by a newer launcher, not restarting
exit /b 0
:give_up
>>"%LOG_DIR%\cloudcli.log" echo %NOW% launcher: gave up after 5 runs in a row that each ended within a minute
echo.
echo cloudcli exited with code %EXIT_CODE% within a minute of starting, 5 times in a row - not restarting.
pause
exit /b 1
