import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';

import WebSocket from 'ws';

import type { CodexAppServerConnection } from '@/shared/types.js';
import { AppError, readObjectRecord } from '@/shared/utils.js';

import { createCodexProcessEnv, resolveCodexProxyCli } from './codex-cli.js';

let sharedConnection: Promise<CodexAppServerConnection | null> | undefined;
let retryAfter = 0;
let cachedCli: { value: Awaited<ReturnType<typeof resolveCodexProxyCli>>; expiresAt: number } | undefined;
let activeThreads = new Map<string, number>();
let activeThreadsRequest: Promise<Array<{ providerSessionId: string; startedAt: number }>> | undefined;
const threadSubscriptions = new Map<string, { connection: CodexAppServerConnection; readers: number; ready: Promise<unknown> }>();

async function connect(): Promise<CodexAppServerConnection | null> {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const socketPath = path.join(codexHome, 'app-server-control', 'app-server-control.sock');
  // Node cannot stat Codex's Windows AF_UNIX endpoint (EACCES), although the
  // native proxy can connect to it. Check the control directory on Windows.
  if (!existsSync(process.platform === 'win32' ? path.dirname(socketPath) : socketPath)) return null;
  if (!cachedCli || cachedCli.expiresAt <= Date.now()) {
    cachedCli = { value: await resolveCodexProxyCli(), expiresAt: Date.now() + 60_000 };
  }
  const cli = cachedCli.value;
  if (!cli) return null;

  // Codex's proxy opens its local control socket, including AF_UNIX sockets
  // on Windows. ws performs the handshake over its pipes without a TCP port.
  const proxy = spawn(cli.executablePath, ['app-server', 'proxy', '--sock', socketPath], {
    env: createCodexProcessEnv(cli), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  // Stop our proxy when the server shuts down, including when Windows keeps its pipe open after the daemon dies.
  const stopProxy = () => { proxy.kill(); };
  process.once('exit', stopProxy);
  proxy.unref();
  if (proxy.stdin instanceof Socket) proxy.stdin.unref();
  if (proxy.stdout instanceof Socket) proxy.stdout.unref();
  const stream = Duplex.from({ readable: proxy.stdout, writable: proxy.stdin });
  const ws = new WebSocket('ws://localhost/', { createConnection: () => stream, handshakeTimeout: 2000 });
  proxy.on('error', () => ws.terminate());
  proxy.on('exit', () => ws.terminate());
  ws.on('error', () => ws.terminate());

  let nextId = 1;
  const requests = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> }>();
  const notifications = new Set<(method: string, params: unknown) => void>();
  const exits = new Set<(reason: string) => void>();
  ws.on('close', () => {
    process.removeListener('exit', stopProxy);
    stopProxy();
    sharedConnection = undefined;
    threadSubscriptions.clear();
    const reason = 'The shared Codex connection closed.';
    for (const pending of requests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new AppError(reason, { code: 'CODEX_RPC_UNCONFIRMED' }));
    }
    requests.clear();
    for (const listener of exits) listener(reason);
  });
  ws.on('message', (raw) => {
    let message;
    try { message = readObjectRecord(JSON.parse(raw.toString())); } catch { return; }
    if (!message) return;
    // Requests for approval belong to the client driving the terminal turn.
    if (typeof message.method === 'string') {
      if (message.id === undefined) for (const listener of notifications) listener(message.method, message.params);
      return;
    }
    const pending = requests.get(message.id);
    if (!pending) return;
    requests.delete(message.id);
    clearTimeout(pending.timeout);
    if (message.error) {
      pending.reject(new AppError(String(message.error.message), {
        code: 'CODEX_APP_SERVER_ERROR', statusCode: 502, details: { rpcCode: message.error.code, rpcData: message.error.data },
      }));
    } else {
      pending.resolve(message.result);
    }
  });

  const call: CodexAppServerConnection['call'] = (method, params) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) {
      return reject(new AppError('The shared Codex connection is unavailable.', { code: 'CODEX_APP_SERVER_UNAVAILABLE' }));
    }
    const id = nextId++;
    const timeout = setTimeout(() => {
      requests.delete(id);
      reject(new AppError(`The shared Codex server did not answer ${method}.`, { code: 'CODEX_RPC_UNCONFIRMED' }));
      // A dead native proxy can leave its pipes open on Windows. A timed-out status read lets the next poll reconnect.
      if (method === 'thread/read' || method === 'thread/loaded/list') ws.terminate();
    }, method === 'initialize' ? 2000 : 15_000);
    requests.set(id, { resolve, reject, timeout });
    ws.send(JSON.stringify({ id, method, params }));
  });

  try {
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('close', () => reject(new Error('The shared Codex server is unavailable.')));
    });
    await call('initialize', {
      clientInfo: { name: 'cloudcli', title: 'CloudCLI', version: '1' },
      capabilities: { experimentalApi: true },
    });
    ws.send(JSON.stringify({ method: 'initialized', params: {} }));
    return {
      call,
      onNotification: (listener) => {
        notifications.add(listener);
        return () => notifications.delete(listener);
      },
      onExit: (listener) => {
        exits.add(listener);
        return () => exits.delete(listener);
      },
    };
  } catch {
    ws.terminate();
    return null;
  }
}

async function getSharedConnection(): Promise<CodexAppServerConnection | null> {
  if (!sharedConnection && Date.now() < retryAfter) return null;
  const attempt = sharedConnection ??= connect();
  const connection = await attempt;
  if (!connection) {
    if (sharedConnection === attempt) sharedConnection = undefined;
    retryAfter = Date.now() + 5_000;
  }
  return connection;
}

async function readThreadStatus(connection: CodexAppServerConnection, threadId: string): Promise<string | undefined> {
  try {
    const result = readObjectRecord(await connection.call('thread/read', { threadId, includeTurns: false }));
    return result?.thread?.status?.type;
  } catch {
    return undefined;
  }
}

/** Used by the Codex runtime to find threads already loaded by the local daemon. */
export async function findSharedCodexThread(threadId: string): Promise<{ connection: CodexAppServerConnection; active: boolean } | null> {
  const connection = await getSharedConnection();
  if (!connection) return null;
  const status = await readThreadStatus(connection, threadId);
  return status === 'active' || status === 'idle' ? { connection, active: status === 'active' } : null;
}

/** Used by the Codex runtime to include terminal turns in the running-session snapshot. */
export function listActiveCodexThreads(): Promise<Array<{ providerSessionId: string; startedAt: number }>> {
  activeThreadsRequest ??= (async () => {
    const connection = await getSharedConnection();
    const next = new Map<string, number>();
    if (connection) {
      let cursor: string | undefined;
      do {
        const page = readObjectRecord(await connection.call('thread/loaded/list', { cursor }).catch(() => null));
        if (!Array.isArray(page?.data)) break;
        await Promise.all(page.data.filter((id): id is string => typeof id === 'string').map(async (id) => {
          if (await readThreadStatus(connection, id) === 'active') next.set(id, activeThreads.get(id) ?? Date.now());
        }));
        cursor = typeof page.nextCursor === 'string' && page.nextCursor !== cursor ? page.nextCursor : undefined;
      } while (cursor);
    }
    activeThreads = next;
    return Array.from(next, ([providerSessionId, startedAt]) => ({ providerSessionId, startedAt }));
  })().finally(() => { activeThreadsRequest = undefined; });
  return activeThreadsRequest;
}

/** Keeps a native thread subscribed while a shared run or its insertion receipt needs events. */
export async function subscribeSharedCodexThread(connection: CodexAppServerConnection, threadId: string): Promise<() => Promise<void>> {
  let subscription = threadSubscriptions.get(threadId);
  if (!subscription || subscription.connection !== connection) {
    subscription = { connection, readers: 0, ready: connection.call('thread/resume', { threadId, excludeTurns: true }) };
    threadSubscriptions.set(threadId, subscription);
  }
  subscription.readers += 1;
  const current = subscription;
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    current.readers -= 1;
    if (current.readers > 0 || threadSubscriptions.get(threadId) !== current) return;
    threadSubscriptions.delete(threadId);
    await connection.call('thread/unsubscribe', { threadId }).catch(() => {});
  };
  try {
    await current.ready;
    return release;
  } catch (error) {
    await release();
    throw error;
  }
}
