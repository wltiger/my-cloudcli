import cascadiaMonoUrl from '@/modules/plugins/fonts/CascadiaMono.woff2';

const TERMINAL_PLUGIN = 'web-terminal';

/** Long enough for 210 KB on a phone, short enough not to look like a hang. */
const FONT_TIMEOUT_MS = 3000;

/** One attempt per page: a font that shows up later would no longer match the widths open terminals measured. */
let fontReady: Promise<void> | undefined;

async function registerCascadiaMono(): Promise<void> {
  try {
    const face = new FontFace('Cascadia Mono', `url(${cascadiaMonoUrl})`, { weight: '200 700' });
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('timed out')), FONT_TIMEOUT_MS);
    });
    document.fonts.add(await Promise.race([face.load(), timeout]));
  } catch (error) {
    console.warn('[Plugins] Terminal font not loaded, using the fonts of this device:', error);
  }
}

/**
 * Gives the terminal plugin the same font on every device; PluginTabContent
 * waits for it before mounting, because xterm measures its cells only once.
 *
 * The plugin's font list starts with "Cascadia Mono", which Windows has. A
 * phone has none of the monospace fonts listed first and falls through to a
 * proportional Chinese font, so the page provides that name itself. Never
 * rejects: without the font the terminal opens as before.
 */
export function loadTerminalFont(pluginName: string): Promise<void> {
  if (pluginName !== TERMINAL_PLUGIN) return Promise.resolve();
  fontReady ??= registerCascadiaMono();
  return fontReady;
}
