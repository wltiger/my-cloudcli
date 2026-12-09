# Kill protection for the CloudCLI server started by start-cloudcli.bat (see entry 45 of
# docs/fork-customizations.md).
#
#   -Mode protect   Run in the background by the launcher right before it starts cloudcli.
#                   Waits for the cloudcli node.exe that the launcher's cmd.exe starts, then
#                   for its plugin servers, and denies PROCESS_TERMINATE to Everyone on each,
#                   so a non-elevated Stop-Process / taskkill / Task Manager gets "Access is
#                   denied". The owner keeps WRITE_DAC, so -Mode stop-old can lift it again.
#                   Ctrl+C and closing the window still work (the console, not a kill, ends it).
#   -Mode stop-old  Run by the launcher before it starts a new server: closes the double-clicked
#                   launcher window that runs the old server, lifts the protection from the old
#                   server and its plugins and stops them; exits 1 if any of them survives (e.g.
#                   it was started elevated), so the launcher does not start a second server.
#                   Other launcher loops notice the takeover through launcher.owner (see the bat).
#
# The *Match parameters exist so tests can aim at fake processes instead of the real server.
param(
    [Parameter(Mandatory = $true)][ValidateSet('protect', 'stop-old')][string]$Mode,
    [string]$LogFile = "$env:USERPROFILE\.cloudcli\logs\cloudcli.log",
    [string]$ServerMatch = '*@cloudcli-ai\cloudcli*',
    [string]$PluginMatch = '*\.claude-code-ui\plugins\*',
    [string]$LauncherMatch = '*start-cloudcli*'
)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
public static class CloudcliProcessDacl {
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll")] static extern uint SetSecurityInfo(IntPtr handle, int type, uint info, IntPtr owner, IntPtr group, byte[] dacl, IntPtr sacl);
    // Returns 0 on success, otherwise a Win32 error code.
    public static uint Set(int pid, string sddl) {
        RawAcl acl = new RawSecurityDescriptor(sddl).DiscretionaryAcl;
        byte[] buffer = new byte[acl.BinaryLength];
        acl.GetBinaryForm(buffer, 0);
        IntPtr handle = OpenProcess(0x40000 /* WRITE_DAC */, false, pid);
        if (handle == IntPtr.Zero) return (uint)Marshal.GetLastWin32Error();
        uint result = SetSecurityInfo(handle, 6 /* SE_KERNEL_OBJECT */, 4 /* DACL_SECURITY_INFORMATION */, IntPtr.Zero, IntPtr.Zero, buffer, IntPtr.Zero);
        CloseHandle(handle);
        return result;
    }
}
'@

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$protectedSddl = "D:(D;;0x1;;;WD)(A;;0x1FFFFF;;;$user)(A;;0x1FFFFF;;;SY)"
$openSddl = "D:(A;;0x1FFFFF;;;$user)(A;;0x1FFFFF;;;SY)"
$launcherPid = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId

function Write-LauncherLog([string]$text) {
    $now = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture)
    try { Add-Content -LiteralPath $LogFile -Value "$now launcher: $text" -Encoding Ascii } catch { }
}

function Get-ChildProcess([int]$parentPid) {
    @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$parentPid")
}

if ($Mode -eq 'protect') {
    # The launcher's cmd.exe runs cloudcli in the foreground, so the server is its node.exe child.
    $server = $null
    $deadline = (Get-Date).AddSeconds(60)
    while (-not $server -and (Get-Date) -lt $deadline) {
        $server = Get-ChildProcess $launcherPid | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like $ServerMatch } | Select-Object -First 1
        if (-not $server) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $server) { Write-LauncherLog 'kill protection skipped: no server process appeared within 60 s'; exit 0 }

    $result = [CloudcliProcessDacl]::Set($server.ProcessId, $protectedSddl)
    if ($result -ne 0) { Write-LauncherLog "kill protection failed for pid=$($server.ProcessId) (error $result)"; exit 0 }

    # Plugin servers report ready within 10 s of being spawned at boot; protect each one seen
    # in the next 30 s. Plugins enabled later, and session children, are deliberately left alone.
    $plugins = @{}
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        foreach ($plugin in Get-ChildProcess $server.ProcessId | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like $PluginMatch }) {
            if (-not $plugins.ContainsKey($plugin.ProcessId)) {
                $plugins[$plugin.ProcessId] = [CloudcliProcessDacl]::Set($plugin.ProcessId, $protectedSddl)
            }
        }
        Start-Sleep -Seconds 1
    }
    $pluginsOk = @($plugins.Values | Where-Object { $_ -eq 0 }).Count
    Write-LauncherLog "kill protection on pid=$($server.ProcessId) and $pluginsOk of $($plugins.Count) plugin processes"
    exit 0
}

# stop-old
$all = @(Get-CimInstance Win32_Process)
$byPid = @{}
foreach ($process in $all) { $byPid[[int]$process.ProcessId] = $process }
$servers = @($all | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like $ServerMatch })
$serverPids = @($servers | ForEach-Object { [int]$_.ProcessId })
# Close the double-clicked launcher window running an old server before stopping the server: it
# may run an older copy of start-cloudcli.bat without the owner check, and cmd would then resume
# that edited file at a stale offset. A window still building has no server child and is left alone.
foreach ($server in $servers) {
    $window = $byPid[[int]$server.ParentProcessId]
    if ($window -and $window.Name -eq 'cmd.exe' -and $window.ProcessId -ne $launcherPid -and $window.CommandLine -like $LauncherMatch) {
        Stop-Process -Id $window.ProcessId -Force -ErrorAction SilentlyContinue
    }
}
# Plugins of the old server, or orphaned by an earlier kill; never those of a dev server.
$plugins = @($all | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like $PluginMatch -and ($serverPids -contains [int]$_.ParentProcessId -or -not $byPid.ContainsKey([int]$_.ParentProcessId)) })
foreach ($process in $servers + $plugins) {
    [void][CloudcliProcessDacl]::Set($process.ProcessId, $openSddl)
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 3
$survivors = @(($servers + $plugins) | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
if ($survivors.Count -gt 0) {
    Write-Output "Could not stop the running CloudCLI (pid $(($survivors | ForEach-Object { $_.ProcessId }) -join ', ')). If it was started as administrator, close its window or stop it from an elevated prompt, then run this again."
    exit 1
}
exit 0
