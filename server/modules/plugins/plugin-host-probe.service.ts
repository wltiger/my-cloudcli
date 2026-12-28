/**
 * Runs inside the plugin process before its own code: a signal 0 probe refused
 * with EPERM proves that the process exists, so it reports "alive".
 */
const HOST_PROBE_FIX = `
const kill = process.kill;
process.kill = (pid, signal) => {
  try {
    return kill.call(process, pid, signal);
  } catch (error) {
    if (signal === 0 && error.code === 'EPERM') return true;
    throw error;
  }
};
`;

/**
 * Extra node arguments for every plugin server, used by plugin-process.service.
 *
 * cloudcli-guard.ps1 denies PROCESS_TERMINATE on the server process, and on
 * Windows node asks for that right even for signal 0. A plugin that watches its
 * host with `process.kill(hostPid, 0)` therefore got EPERM, took the host for
 * dead and exited: the terminal plugin did so within 5 seconds.
 *
 * A data: URL needs no file next to the build output, and an argument, unlike
 * NODE_OPTIONS, does not leak into the shells a plugin opens.
 */
export const HOST_PROBE_NODE_ARGS = process.platform === 'win32'
  ? ['--import', `data:text/javascript,${encodeURIComponent(HOST_PROBE_FIX)}`]
  : [];
