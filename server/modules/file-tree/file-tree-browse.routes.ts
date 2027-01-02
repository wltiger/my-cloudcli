import express from 'express';
import type { Request } from 'express';

import { createRouteHandler, readBody, readProjectId, readRequiredString } from '@/modules/file-tree/file-tree.routes.js';
import type {
  FileTreeBrowseServices,
  FileTreeConnection,
  FileTreeLogger,
  FileTreeRevealServices,
} from '@/shared/types.js';

const DEFAULT_SEARCH_LIMIT = 50;
const MAXIMUM_SEARCH_LIMIT = 500;

function readSearchLimit(value: unknown): number {
  const limit = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;
  return limit > 0 ? Math.min(limit, MAXIMUM_SEARCH_LIMIT) : DEFAULT_SEARCH_LIMIT;
}

function readConnection(request: Request): FileTreeConnection {
  return { remoteAddress: request.socket.remoteAddress, headers: request.headers };
}

/**
 * Builds the router for on-demand project reads: one folder at a time, a
 * project-wide search, and the file a chat message refers to; and for showing
 * a file in this machine's own file manager. Mounted by the File Tree
 * composition root under `/api/file-tree`.
 */
export function createFileTreeBrowseRouter(
  services: FileTreeBrowseServices,
  revealServices: FileTreeRevealServices,
  logger: FileTreeLogger,
): express.Router {
  const router = express.Router();

  router.get('/projects/:projectId/directory', createRouteHandler(async (request, response) => {
    response.json(await services.listDirectory({
      projectId: readProjectId(request),
      directoryPath: typeof request.query.path === 'string' && request.query.path ? request.query.path : null,
      showHidden: request.query.showHidden === 'true',
    }));
  }, logger));

  router.get('/projects/:projectId/search', createRouteHandler(async (request, response) => {
    response.json(await services.searchFiles({
      projectId: readProjectId(request),
      // An empty query is valid: it lists the files closest to the project root.
      query: typeof request.query.query === 'string' ? request.query.query : '',
      match: request.query.match === 'path' ? 'path' : 'name',
      limit: readSearchLimit(request.query.limit),
      refresh: request.query.refresh === 'true',
    }));
  }, logger));

  router.get('/projects/:projectId/resolve', createRouteHandler(async (request, response) => {
    response.json(await services.resolveFileReference({
      projectId: readProjectId(request),
      reference: readRequiredString(request.query.reference, 'reference'),
    }));
  }, logger));

  router.get('/file-manager', createRouteHandler((request, response) => {
    response.json(revealServices.readFileManagerStatus(readConnection(request)));
  }, logger));

  router.post('/projects/:projectId/reveal', createRouteHandler(async (request, response) => {
    response.json(await revealServices.revealInFileManager({
      projectId: readProjectId(request),
      targetPath: readRequiredString(readBody(request).path, 'path'),
      connection: readConnection(request),
    }));
  }, logger));

  return router;
}
