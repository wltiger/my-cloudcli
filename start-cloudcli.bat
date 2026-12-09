@echo off
rem 1. kill existing cloudcli, wait for port release, then relaunch
powershell -NoProfile -EncodedCommand RwBlAHQALQBDAGkAbQBJAG4AcwB0AGEAbgBjAGUAIABXAGkAbgAzADIAXwBQAHIAbwBjAGUAcwBzACAAfAAgAFcAaABlAHIAZQAtAE8AYgBqAGUAYwB0ACAAewAgACQAXwAuAEMAbwBtAG0AYQBuAGQATABpAG4AZQAgAC0AbABpAGsAZQAgACcAKgBAAGMAbABvAHUAZABjAGwAaQAtAGEAaQBcAGMAbABvAHUAZABjAGwAaQAqACcAIAAtAG8AcgAgACQAXwAuAEMAbwBtAG0AYQBuAGQATABpAG4AZQAgAC0AbABpAGsAZQAgACcAKgBjAGwAbwB1AGQAYwBsAGkALQBwAGwAdQBnAGkAbgAqACcAIAB9ACAAfAAgAEYAbwByAEUAYQBjAGgALQBPAGIAagBlAGMAdAAgAHsAIABTAHQAbwBwAC0AUAByAG8AYwBlAHMAcwAgAC0ASQBkACAAJABfAC4AUAByAG8AYwBlAHMAcwBJAGQAIAAtAEYAbwByAGMAZQAgAC0ARQByAHIAbwByAEEAYwB0AGkAbwBuACAAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAgAH0AOwAgAFMAdABhAHIAdAAtAFMAbABlAGUAcAAgAC0AUwBlAGMAbwBuAGQAcwAgADMA
rem 2. auto start cloudcli
set "TARGET_DIR=D:\code\opensource\claudecodeui"
set "START_CMD=cloudcli"
set "WORKSPACES_ROOT=D:\code"
cd /d "%TARGET_DIR%"
if errorlevel 1 (
    echo dir not found
    pause
    exit /b 1
)
rem cloudcli is a .cmd shim: without "call" this bat never gets control back
call %START_CMD%
set "EXIT_CODE=%errorlevel%"
rem 3. append how it ended to the server's log (the server writes start / crash stack / exit there itself)
rem    -1 = Stop-Process (e.g. this bat run again), 1 = taskkill /F or crash, 134 = node fatal error (out of memory)
set "LOG_DIR=%USERPROFILE%\.cloudcli\logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
for /f %%t in ('powershell -NoProfile -Command "(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')"') do set "NOW=%%t"
>>"%LOG_DIR%\cloudcli.log" echo %NOW% launcher: cloudcli exited code=%EXIT_CODE%
