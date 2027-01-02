import path from 'node:path';

import { createFileTreeError } from '@/modules/file-tree/file-tree.service.js';
import type {
  FileTreeConnection,
  FileTreeFileManagerCommand,
  FileTreeMachine,
  FileTreeNode,
  FileTreeRevealServices,
  FileTreeServiceDependencies,
} from '@/shared/types.js';
import { normalizeProjectPath, resolveReadablePath } from '@/shared/utils.js';

/** A double click, or two tabs at once, must not open two windows. */
const REOPEN_AFTER_MS = 1_000;

/** Added by a proxy or tunnel: the browser behind it is somewhere else. */
const FORWARDED_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

type RevealDependencies = {
  fileSystem: Pick<FileTreeServiceDependencies['fileSystem'], 'stat'>;
  projects: FileTreeServiceDependencies['projects'];
  /** Read each time: addresses change with the network. */
  readMachine(): FileTreeMachine;
  platform: NodeJS.Platform;
  now(): number;
  /** Starts the program and resolves once it runs; what it returns later does not matter. */
  launch(command: FileTreeFileManagerCommand): Promise<void>;
};

/** An address without what differs between two ways to write the same one. */
function normalizeAddress(address: string): string {
  return address.toLowerCase().replace(/^::ffff:/, '').replace(/%.*$/, '');
}

/**
 * Whether the browser runs on this very machine, so that a window opened here
 * is one its user sees. All three must hold: the connection comes from this
 * machine, nothing says it was passed on, and the page was asked for by one of
 * this machine's own names (a tunnel keeps its public one). Exported for the
 * File Tree tests, which go through the addresses one by one.
 */
export function isLocalConnection(connection: FileTreeConnection, machine: FileTreeMachine): boolean {
  const ownAddresses = machine.addresses.map(normalizeAddress);
  const isOwnAddress = (address: string): boolean => (
    address === '::1' || /^127(\.\d{1,3}){3}$/.test(address) || ownAddresses.includes(address)
  );

  if (!isOwnAddress(normalizeAddress(connection.remoteAddress ?? ''))) {
    return false;
  }
  if (FORWARDED_HEADERS.some((header) => connection.headers[header] !== undefined)) {
    return false;
  }
  const host = String(connection.headers.host ?? '').toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^\[(.*)\]$/, '$1');
  return host === 'localhost' || host === machine.hostname.toLowerCase() || isOwnAddress(host);
}

/**
 * The program that shows a file or folder on each system. None of them runs the
 * file. The Windows arguments are already quoted and must be passed on as they
 * are: `explorer` reads its own command line, and quoting `/select,"…"` once
 * more makes it open the wrong folder for a path with a space or a comma.
 * Exported for the File Tree tests, which cover the systems they do not run on.
 */
export function readFileManagerCommand(
  platform: NodeJS.Platform,
  targetPath: string,
  type: FileTreeNode['type'],
): FileTreeFileManagerCommand {
  if (platform === 'win32') {
    // By its full path: a server started as a service may not have it in PATH.
    const command = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe');
    return { command, args: [type === 'file' ? `/select,"${targetPath}"` : `"${targetPath}"`] };
  }
  if (platform === 'darwin') {
    // A folder can be an app, which a plain `open` would start.
    return { command: 'open', args: type === 'file' ? ['-R', targetPath] : ['-a', 'Finder', targetPath] };
  }
  return { command: 'xdg-open', args: [type === 'file' ? path.posix.dirname(targetPath) : targetPath] };
}

/**
 * Creates the two calls behind "Show in file manager" in the chat and in the
 * Files tab. Used by the File Tree composition root.
 */
export function createFileTreeRevealService(dependencies: RevealDependencies): FileTreeRevealServices {
  /** When each path was last opened. */
  const openedAt = new Map<string, number>();

  function isAvailable(connection: FileTreeConnection): boolean {
    const machine = dependencies.readMachine();
    return machine.hasDesktop && isLocalConnection(connection, machine);
  }

  return {
    readFileManagerStatus: (connection) => ({ available: isAvailable(connection) }),

    async revealInFileManager({ projectId, targetPath, connection }) {
      if (!isAvailable(connection)) {
        throw createFileTreeError(
          'The file manager only opens for a browser on this computer',
          403,
          'FILE_MANAGER_NOT_AVAILABLE',
        );
      }
      const projectRoot = await dependencies.projects.getProjectPathById(projectId);
      if (!projectRoot) {
        throw createFileTreeError('Project not found', 404, 'PROJECT_NOT_FOUND');
      }
      const resolvedPath = resolveReadablePath(projectRoot, targetPath);
      let type: FileTreeNode['type'];
      try {
        type = (await dependencies.fileSystem.stat(resolvedPath)).isDirectory() ? 'directory' : 'file';
      } catch {
        throw createFileTreeError('File not found', 404, 'FILE_NOT_FOUND');
      }

      const now = dependencies.now();
      for (const [openedPath, time] of openedAt) {
        if (now - time >= REOPEN_AFTER_MS) {
          openedAt.delete(openedPath);
        }
      }
      const key = normalizeProjectPath(resolvedPath);
      if (openedAt.has(key)) {
        return { success: true, opened: false };
      }
      // Noted before the start, so a second request meanwhile finds it.
      openedAt.set(key, now);
      try {
        await dependencies.launch(readFileManagerCommand(dependencies.platform, resolvedPath, type));
      } catch (error) {
        openedAt.delete(key);
        throw createFileTreeError(
          `The file manager did not start: ${error instanceof Error ? error.message : String(error)}`,
          500,
          'FILE_MANAGER_FAILED',
        );
      }
      return { success: true, opened: true };
    },
  };
}
