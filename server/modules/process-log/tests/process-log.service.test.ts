import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

import { startProcessLog } from '../process-log.service.js';

const tempDirectories: string[] = [];
after(() => {
  for (const directory of tempDirectories) fs.rmSync(directory, { recursive: true, force: true });
});

function createTempLogPath(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'process-log-'));
  tempDirectories.push(directory);
  // A missing logs/ directory is created on first write.
  return path.join(directory, 'logs', 'cloudcli.log');
}

test('records start, the uncaught error stack and the exit code in order', () => {
  const logFilePath = createTempLogPath();
  const processEvents = new EventEmitter();

  startProcessLog({ port: 4321, appRoot: os.tmpdir(), logFilePath, processEvents });
  processEvents.emit('uncaughtExceptionMonitor', new Error('boom'), 'unhandledRejection');
  processEvents.emit('exit', 1);

  const lines = fs.readFileSync(logFilePath, 'utf8');
  // head= is "unknown" outside a git checkout, a short sha inside one (TEMP may sit in a repo).
  assert.match(lines, new RegExp(`pid=${process.pid} start port=4321 head=\\S+\\n`));
  assert.match(lines, /uncaught \(unhandledRejection\): Error: boom\n\s+at /);
  assert.match(lines, /exit code=1\n$/);
  assert.ok(lines.indexOf(' start ') < lines.indexOf(' uncaught ') && lines.indexOf(' uncaught ') < lines.indexOf(' exit '));
});

test('a non-Error rejection reason is still written', () => {
  const logFilePath = createTempLogPath();
  const processEvents = new EventEmitter();

  startProcessLog({ port: 1, appRoot: os.tmpdir(), logFilePath, processEvents });
  processEvents.emit('uncaughtExceptionMonitor', 'plain reason', 'unhandledRejection');

  assert.match(fs.readFileSync(logFilePath, 'utf8'), /uncaught \(unhandledRejection\): 'plain reason'\n/);
});

test('a thrown value String() cannot convert is written without throwing', () => {
  const logFilePath = createTempLogPath();
  const processEvents = new EventEmitter();

  startProcessLog({ port: 1, appRoot: os.tmpdir(), logFilePath, processEvents });
  // A throw from the listener would replace Node's own crash (exit code 7).
  assert.doesNotThrow(() => processEvents.emit('uncaughtExceptionMonitor', Object.create(null), 'uncaughtException'));

  assert.match(fs.readFileSync(logFilePath, 'utf8'), /uncaught \(uncaughtException\): \[Object: null prototype\] \{\}\n/);
});

test('a Symbol stack or a custom inspect never throws or runs user code', () => {
  const logFilePath = createTempLogPath();
  const processEvents = new EventEmitter();
  const symbolStack = new Error('odd');
  Object.defineProperty(symbolStack, 'stack', { value: Symbol('stack') });
  let customInspectRan = false;
  const customInspected = { [Symbol.for('nodejs.util.inspect.custom')]: () => { customInspectRan = true; return 'x'; } };

  startProcessLog({ port: 1, appRoot: os.tmpdir(), logFilePath, processEvents });
  assert.doesNotThrow(() => processEvents.emit('uncaughtExceptionMonitor', symbolStack, 'uncaughtException'));
  processEvents.emit('uncaughtExceptionMonitor', customInspected, 'uncaughtException');

  assert.equal(customInspectRan, false);
  assert.match(fs.readFileSync(logFilePath, 'utf8'), /uncaught \(uncaughtException\): \[Error: odd/);
});

test('an unwritable log path never throws into the server', () => {
  const blocker = createTempLogPath();
  fs.mkdirSync(path.dirname(path.dirname(blocker)), { recursive: true });
  // A file where the logs/ directory should be makes every write fail.
  fs.writeFileSync(path.dirname(blocker), 'not a directory');
  const processEvents = new EventEmitter();

  assert.doesNotThrow(() => {
    startProcessLog({ port: 1, appRoot: os.tmpdir(), logFilePath: blocker, processEvents });
    processEvents.emit('exit', 0);
  });
});
