import assert from 'node:assert/strict';

import { afterEach, beforeEach, test, vi } from 'vitest';

let loadFace: () => Promise<unknown>;
let faces: FakeFontFace[];
let added: unknown[];

class FakeFontFace {
  constructor(readonly family: string, readonly source: string) { faces.push(this); }
  load() { return loadFace().then(() => this); }
}

/** The module keeps one attempt per page, so every test gets its own copy. */
async function loadTerminalFontOnFreshPage() {
  vi.resetModules();
  return (await import('@/modules/plugins/terminalFont')).loadTerminalFont;
}

beforeEach(() => {
  loadFace = () => Promise.resolve();
  faces = [];
  added = [];
  vi.stubGlobal('FontFace', FakeFontFace);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: (face: unknown) => added.push(face) } });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'fonts');
});

test('the terminal plugin gets the bundled font under the name its font list starts with', async () => {
  const loadTerminalFont = await loadTerminalFontOnFreshPage();
  await loadTerminalFont('web-terminal');
  assert.equal(faces[0].family, 'Cascadia Mono');
  assert.match(faces[0].source, /CascadiaMono.*\.woff2/);
  assert.deepEqual(added, faces);
});

test('other plugins do not download the font', async () => {
  const loadTerminalFont = await loadTerminalFontOnFreshPage();
  await loadTerminalFont('cloudcli-plugin-agent-usage');
  assert.equal(faces.length, 0);
});

test('opening the terminal again does not load the font again', async () => {
  const loadTerminalFont = await loadTerminalFontOnFreshPage();
  await loadTerminalFont('web-terminal');
  await loadTerminalFont('web-terminal');
  assert.equal(faces.length, 1);
});

test('a font that fails to load does not keep the terminal closed', async () => {
  loadFace = () => Promise.reject(new Error('offline'));
  const loadTerminalFont = await loadTerminalFontOnFreshPage();
  await loadTerminalFont('web-terminal');
  assert.equal(added.length, 0);
});

test('a font that arrives too late is left out, so an open terminal keeps the widths it measured', async () => {
  vi.useFakeTimers();
  let arrive = () => {};
  loadFace = () => new Promise<void>((resolve) => { arrive = resolve; });
  const loadTerminalFont = await loadTerminalFontOnFreshPage();
  const ready = loadTerminalFont('web-terminal');
  await vi.advanceTimersByTimeAsync(3000);
  await ready;
  arrive();
  await vi.advanceTimersByTimeAsync(0);
  assert.equal(added.length, 0);
});
