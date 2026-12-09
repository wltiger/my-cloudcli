import { execFileSync } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';

import { getDatabasePath } from '@/modules/database/index.js';

type ProcessLogOptions = {
  port: number;
  appRoot: string;
  // Tests point these at a temp file and a plain EventEmitter.
  logFilePath?: string;
  processEvents?: EventEmitter;
};

// HEAD of the checkout at boot. Not necessarily the code that runs: a start
// without a build runs whatever `dist-server/` was last built from.
function readHead(appRoot: string): string {
  try {
    const output = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: appRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    return output.trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Appends a start line now, the stack of any uncaught error, and the exit code
 * to `<database dir>/logs/cloudcli.log`, so a server that vanished can be told
 * apart later: a stack means it crashed; only the launcher's exit code means it
 * was killed or hit a Node fatal error such as out of memory (134); nothing at
 * all means the machine or the console window died.
 * Only observes: `uncaughtExceptionMonitor` leaves Node's crash-and-exit as is.
 * Returns the log file path.
 *
 * Used by the server entrypoint (`server/index.ts`) once at boot.
 */
export function startProcessLog(options: ProcessLogOptions): string {
  const logFilePath = options.logFilePath
    ?? path.join(path.dirname(getDatabasePath()), 'logs', 'cloudcli.log');
  const processEvents = options.processEvents ?? process;

  const writeLine = (text: string) => {
    // Logging must never be the thing that takes the server down.
    try {
      fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
      fs.appendFileSync(logFilePath, `${new Date().toISOString()} pid=${process.pid} ${text}\n`);
    } catch {
      // ignore
    }
  };

  writeLine(`start port=${options.port} head=${readHead(options.appRoot)}`);
  processEvents.on('uncaughtExceptionMonitor', (error: unknown, origin: string) => {
    // A throw here would replace Node's own crash (exit code 7, original error
    // lost), so all formatting stays inside the try: String() throws on
    // Object.create(null), a template throws on a Symbol stack, and a custom
    // inspect would run user code.
    try {
      const stack = error instanceof Error ? error.stack : undefined;
      const detail = typeof stack === 'string' ? stack : inspect(error, { customInspect: false });
      writeLine(`uncaught (${origin}): ${detail}`);
    } catch {
      writeLine(`uncaught (${origin}): (the thrown value could not be formatted)`);
    }
  });
  processEvents.on('exit', (code: number) => {
    writeLine(`exit code=${code}`);
  });

  return logFilePath;
}
