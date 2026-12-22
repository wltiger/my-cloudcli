import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import express, { type NextFunction, type Request, type Response } from 'express';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import providerRouter from '@/modules/providers/provider.routes.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import type { IProvider } from '@/shared/interfaces.js';
import type { BackgroundTaskSummary, WorkflowAgentActivity } from '@/shared/types.js';
import { AppError, IS_PLATFORM } from '@/shared/utils.js';

async function withProviderServer(
  run: (baseUrl: string, workspacePath: string) => Promise<void>,
): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(os.tmpdir(), 'provider-routes-'));

  closeConnection();
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  await writeFile(process.env.DATABASE_PATH, '');
  await initializeDatabase();

  const app = express().use(express.json()).use('/api/providers', providerRouter);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`, path.join(tempDirectory, 'workspace'));
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

test('session creation route names a CloudCLI session from the initial message', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    const response = await fetch(`${baseUrl}/api/providers/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'codex',
        projectPath: workspacePath,
        initialMessage: 'abcd  efg\nhij klm nop',
      }),
    });
    const payload = await response.json() as {
      data: { sessionId: string; sessionName: string };
    };

    assert.equal(response.status, 201);
    assert.equal(payload.data.sessionName, 'abcd efg hij klm');
    assert.equal(
      sessionsDb.getSessionById(payload.data.sessionId)?.custom_name,
      'abcd efg hij klm',
    );
  });
});

test('session creation records the composer selection on the new row', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    const response = await fetch(`${baseUrl}/api/providers/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'codex',
        projectPath: workspacePath,
        initialMessage: 'hello',
        model: 'gpt-5.4',
        effort: 'high',
        // Codex has no plan mode, so this one is not recorded.
        permissionMode: 'plan',
      }),
    });
    const payload = await response.json() as { data: { sessionId: string } };
    const row = sessionsDb.getSessionById(payload.data.sessionId);

    assert.equal(response.status, 201);
    assert.equal(row?.model, 'gpt-5.4');
    assert.equal(row?.effort, 'high');
    assert.equal(row?.permission_mode, null);
  });
});

test('conversation search streams title matches before transcript results', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    sessionsDb.createAppSession(
      'title-only-session',
      'codex',
      workspacePath,
      'Release planning notes',
    );
    const transcriptPath = path.join(path.dirname(workspacePath), 'codex-search.jsonl');
    await writeFile(transcriptPath, `${JSON.stringify({
      type: 'event_msg',
      timestamp: '2026-08-12T09:00:00.000Z',
      payload: {
        type: 'user_message',
        kind: 'plain',
        message: 'Release planning also appears in this conversation.',
      },
    })}\n`);
    sessionsDb.createSession(
      'transcript-session',
      'codex',
      workspacePath,
      'Unrelated session',
      undefined,
      undefined,
      transcriptPath,
    );

    const response = await fetch(
      `${baseUrl}/api/providers/search/sessions?q=release%20planning&limit=50`,
    );
    const eventStream = await response.text();
    const titleEventIndex = eventStream.indexOf('event: title-results');
    const conversationEventIndex = eventStream.indexOf('event: result');
    const doneEventIndex = eventStream.indexOf('event: done');

    assert.equal(response.status, 200);
    assert.ok(titleEventIndex >= 0);
    assert.ok(conversationEventIndex > titleEventIndex);
    assert.ok(doneEventIndex > titleEventIndex);

    const titleDataLine = eventStream
      .slice(titleEventIndex, conversationEventIndex)
      .split('\n')
      .find((line) => line.startsWith('data: '));
    assert.ok(titleDataLine);

    const titlePayload = JSON.parse(titleDataLine.slice('data: '.length)) as {
      titleResults: Array<{
        sessionId: string;
        sessionTitle: string;
        provider: string;
      }>;
    };
    assert.equal(titlePayload.titleResults.length, 1);
    assert.equal(titlePayload.titleResults[0]?.sessionId, 'title-only-session');
    assert.equal(titlePayload.titleResults[0]?.sessionTitle, 'Release planning notes');
    assert.equal(titlePayload.titleResults[0]?.provider, 'codex');
  });
});

test('reasoning effort is persisted and returned with the active session model', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    sessionsDb.createAppSession('effort-session', 'codex', workspacePath);

    const updateResponse = await fetch(
      `${baseUrl}/api/providers/codex/sessions/effort-session/active-effort`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ effort: 'ultra' }),
      },
    );
    const updatePayload = await updateResponse.json() as {
      data: { effort: string; sessionId: string };
    };

    assert.equal(updateResponse.status, 200);
    assert.equal(updatePayload.data.effort, 'ultra');
    assert.equal(sessionsDb.getSessionById('effort-session')?.effort, 'ultra');

    const readResponse = await fetch(
      `${baseUrl}/api/providers/codex/sessions/effort-session/active-model`,
    );
    const readPayload = await readResponse.json() as {
      data: { effort: string | null; sessionId: string };
    };

    assert.equal(readResponse.status, 200);
    assert.equal(readPayload.data.sessionId, 'effort-session');
    assert.equal(readPayload.data.effort, 'ultra');
  });
});

test('permission mode is persisted per session and seeds the project selection', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    sessionsDb.createAppSession('mode-session', 'codex', workspacePath);
    const postMode = (permissionMode: string) => fetch(
      `${baseUrl}/api/providers/codex/sessions/mode-session/active-permission-mode`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ permissionMode }),
      },
    );

    // Codex has no plan mode.
    assert.equal((await postMode('plan')).status, 400);
    assert.equal((await postMode('acceptEdits')).status, 200);
    assert.equal(sessionsDb.getSessionById('mode-session')?.permission_mode, 'acceptEdits');
    // A Claude URL cannot store Claude's plan mode on this Codex session.
    const crossProvider = await fetch(
      `${baseUrl}/api/providers/claude/sessions/mode-session/active-permission-mode`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ permissionMode: 'plan' }) },
    );
    assert.equal(crossProvider.status, 400);
    assert.equal(sessionsDb.getSessionById('mode-session')?.permission_mode, 'acceptEdits');

    const readResponse = await fetch(
      `${baseUrl}/api/providers/codex/sessions/mode-session/active-model`,
    );
    const readPayload = await readResponse.json() as { data: { permissionMode: string | null } };
    assert.equal(readPayload.data.permissionMode, 'acceptEdits');

    const projectResponse = await fetch(
      `${baseUrl}/api/providers/codex/project-selection?workspacePath=${encodeURIComponent(workspacePath)}`,
    );
    const projectPayload = await projectResponse.json() as { data: { permissionMode: string | null } };
    assert.equal(projectResponse.status, 200);
    assert.equal(projectPayload.data.permissionMode, 'acceptEdits');

    assert.equal((await fetch(`${baseUrl}/api/providers/codex/project-selection`)).status, 400);
  });
});

test('model routes expose immutable defaults and full custom model CRUD', async () => {
  await withProviderServer(async (baseUrl) => {
    const initialResponse = await fetch(`${baseUrl}/api/providers/codex/models`);
    const initialPayload = await initialResponse.json() as {
      data: {
        cache?: unknown;
        models: {
          OPTIONS: Array<{ recordId?: number; value: string; isCustom: boolean }>;
        };
      };
    };
    assert.equal(initialResponse.status, 200);
    assert.equal('cache' in initialPayload.data, false);
    const predefined = initialPayload.data.models.OPTIONS[0];
    assert.equal(predefined.isCustom, false);
    assert.equal(predefined.recordId, undefined);

    const createResponse = await fetch(`${baseUrl}/api/providers/codex/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'Gateway GPT', id: 'gateway/gpt' }),
    });
    const createPayload = await createResponse.json() as {
      data: { model: { recordId: number; value: string; label: string; isCustom: boolean } };
    };
    assert.equal(createResponse.status, 201);
    assert.equal(createPayload.data.model.isCustom, true);
    const customRecordId = createPayload.data.model.recordId;

    const updateResponse = await fetch(
      `${baseUrl}/api/providers/codex/models/${customRecordId}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'Gateway GPT Updated', id: 'gateway/gpt-v2' }),
      },
    );
    const updatePayload = await updateResponse.json() as {
      data: { model: { value: string; label: string } };
    };
    assert.equal(updateResponse.status, 200);
    assert.equal(updatePayload.data.model.value, 'gateway/gpt-v2');
    assert.equal(updatePayload.data.model.label, 'Gateway GPT Updated');

    const immutableResponse = await fetch(
      `${baseUrl}/api/providers/codex/models/999999`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'Changed', id: 'changed' }),
      },
    );
    const immutablePayload = await immutableResponse.json() as { error: { code: string } };
    assert.equal(immutableResponse.status, 404);
    assert.equal(immutablePayload.error.code, 'MODEL_NOT_FOUND');

    const deleteResponse = await fetch(
      `${baseUrl}/api/providers/codex/models/${customRecordId}`,
      { method: 'DELETE' },
    );
    const deletePayload = await deleteResponse.json() as {
      data: { models: { OPTIONS: Array<{ recordId: number }> } };
    };
    assert.equal(deleteResponse.status, 200);
    assert.equal(
      deletePayload.data.models.OPTIONS.some((option) => option.recordId === customRecordId),
      false,
    );
  });
});

test('the fork route refuses a request with no anchor', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    sessionsDb.createAppSession('fork-source', 'claude', workspacePath, 'Wire up the sidebar');
    sessionsDb.assignProviderSessionId('fork-source', 'claude-native-1');

    const missingAnchorResponse = await fetch(
      `${baseUrl}/api/providers/sessions/fork-source/fork-at-anchor`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '[Fork] Wire up the sidebar' }),
      },
    );
    const missingAnchorPayload = await missingAnchorResponse.json() as {
      error: { code: string };
    };
    assert.equal(missingAnchorResponse.status, 400);
    assert.equal(missingAnchorPayload.error.code, 'ANCHOR_REQUIRED');
  });
});

test('the fork-name route answers with a name the project has not used', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    sessionsDb.createAppSession('fork-source', 'claude', workspacePath, 'Retry');
    sessionsDb.createAppSession('earlier-fork', 'claude', workspacePath, '[Fork] Retry');

    const response = await fetch(
      `${baseUrl}/api/providers/sessions/fork-source/fork-name`,
    );
    const payload = await response.json() as { data: { suggestedName: string } };

    assert.equal(response.status, 200);
    assert.equal(payload.data.suggestedName, '[Fork] Retry (2)');
  });
});

/**
 * The Antigravity grant route writes into `~/.gemini/config/projects/`, a
 * directory the Antigravity IDE also owns, so every case here runs against a
 * throwaway home rather than the one the developer is signed into.
 */
async function withAntigravityHome(
  run: (baseUrl: string, projectPath: string, readGrants: () => Promise<string[]>) => Promise<void>,
): Promise<void> {
  await withProviderServer(async (baseUrl, workspacePath) => {
    const homeDir = path.join(path.dirname(workspacePath), 'home');
    const recordsDir = path.join(homeDir, '.gemini', 'config', 'projects');
    await mkdir(recordsDir, { recursive: true });

    const originalHomeDir = os.homedir;
    (os as any).homedir = () => homeDir;
    try {
      await run(baseUrl, workspacePath, async () => {
        const files = await readdir(recordsDir);
        const grants: string[] = [];
        for (const file of files) {
          const record = JSON.parse(await readFile(path.join(recordsDir, file), 'utf8')) as {
            permissionGrants?: { permissionGrants?: { allow?: string[] } };
          };
          grants.push(...(record.permissionGrants?.permissionGrants?.allow ?? []));
        }
        return grants;
      });
    } finally {
      (os as any).homedir = originalHomeDir;
    }
  });
}

const postGrant = (baseUrl: string, provider: string, body: unknown) => fetch(
  `${baseUrl}/api/providers/${provider}/permissions/grants`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  },
);

test('granting an Antigravity action reports the project it landed in', async () => {
  await withAntigravityHome(async (baseUrl, projectPath, readGrants) => {
    const response = await postGrant(baseUrl, 'antigravity', {
      projectPath,
      rule: 'command(npm run build)',
    });
    const payload = await response.json() as {
      data: { provider: string; projectId: string; rule: string; alreadyAllowed: boolean };
    };

    assert.equal(response.status, 200);
    assert.equal(payload.data.provider, 'antigravity');
    assert.equal(payload.data.rule, 'command(npm run build)');
    assert.equal(payload.data.alreadyAllowed, false);
    assert.ok(payload.data.projectId, 'the route must name the record the grant applies in');
    assert.deepEqual(await readGrants(), ['command(npm run build)']);
  });
});

test('granting the same action again says so instead of duplicating it', async () => {
  await withAntigravityHome(async (baseUrl, projectPath, readGrants) => {
    await postGrant(baseUrl, 'antigravity', { projectPath, rule: 'command(npm run build)' });
    const response = await postGrant(baseUrl, 'antigravity', {
      projectPath,
      rule: 'command(npm run build)',
    });
    const payload = await response.json() as { data: { alreadyAllowed: boolean } };

    assert.equal(response.status, 200);
    assert.equal(payload.data.alreadyAllowed, true);
    assert.deepEqual(await readGrants(), ['command(npm run build)']);
  });
});

test('a bare command is refused before anything is written', async () => {
  await withAntigravityHome(async (baseUrl, projectPath, readGrants) => {
    const response = await postGrant(baseUrl, 'antigravity', { projectPath, rule: 'npm run build' });
    const payload = await response.json() as { error: { code: string } };

    assert.equal(response.status, 400);
    assert.equal(payload.error.code, 'ANTIGRAVITY_INVALID_GRANT_RULE');
    assert.deepEqual(await readGrants(), []);
  });
});

test('a wildcard or partial rule is refused — agy matches the whole action', async () => {
  await withAntigravityHome(async (baseUrl, projectPath, readGrants) => {
    for (const rule of ['Bash(npm:*)', 'command()', 'commandx(npm)', 'command(npm) --force']) {
      const response = await postGrant(baseUrl, 'antigravity', { projectPath, rule });
      const payload = await response.json() as { error: { code: string } };

      assert.equal(response.status, 400, `rule ${rule} must be refused`);
      assert.equal(payload.error.code, 'ANTIGRAVITY_INVALID_GRANT_RULE');
    }

    assert.deepEqual(await readGrants(), []);
  });
});

test('a grant with no project says which field is missing', async () => {
  await withAntigravityHome(async (baseUrl) => {
    const missingPath = await postGrant(baseUrl, 'antigravity', { rule: 'command(npm run build)' });
    assert.equal(missingPath.status, 400);
    assert.equal((await missingPath.json() as { error: { code: string } }).error.code, 'PROJECT_PATH_REQUIRED');

    const missingRule = await postGrant(baseUrl, 'antigravity', { projectPath: 'D:/code/demo' });
    assert.equal(missingRule.status, 400);
    assert.equal((await missingRule.json() as { error: { code: string } }).error.code, 'PERMISSION_RULE_REQUIRED');
  });
});

test('no other provider pre-grants permissions', async () => {
  await withAntigravityHome(async (baseUrl, projectPath) => {
    for (const provider of ['claude', 'codex', 'cursor', 'opencode']) {
      const response = await postGrant(baseUrl, provider, {
        projectPath,
        rule: 'command(npm run build)',
      });
      const payload = await response.json() as { error: { code: string } };

      assert.equal(response.status, 400, `${provider} must refuse the grant route`);
      assert.equal(payload.error.code, 'PROVIDER_PERMISSION_GRANTS_UNSUPPORTED');
    }
  });
});

// ---------------------------------------------------------------------------
// Antigravity media — one image a tool result recorded
// ---------------------------------------------------------------------------

/**
 * Lays out one conversation's media directory under a temporary home and serves
 * the real router over HTTP. The security boundary has to be tested here: an
 * attacker crafts a request directly and never goes through the session reader.
 */
async function withAntigravityMediaServer(
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(os.tmpdir(), 'agy-media-'));
  const originalHomedir = os.homedir;

  closeConnection();
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  await writeFile(process.env.DATABASE_PATH, '');
  await initializeDatabase();
  (os as any).homedir = () => tempDirectory;

  const conversationDir = path.join(tempDirectory, '.gemini', 'antigravity-cli', 'brain', 'conv-media');
  const mediaDir = path.join(conversationDir, '.tempmediaStorage');
  await mkdir(mediaDir, { recursive: true });
  await writeFile(path.join(mediaDir, 'shot.png'), 'not-really-a-png');
  await writeFile(path.join(mediaDir, 'notes.txt'), 'text');
  await writeFile(path.join(mediaDir, 'evil.svg'), '<svg onload="alert(1)"/>');
  // Screenshots the model saved itself, linked from its prose.
  await writeFile(path.join(conversationDir, '01-guide.png'), 'root-png');
  await mkdir(path.join(conversationDir, 'scratch', 'shots'), { recursive: true });
  await writeFile(path.join(conversationDir, 'scratch', 'shots', 'deep.png'), 'deep-png');
  await writeFile(path.join(conversationDir, 'scratch', 'notes.txt'), 'text');
  await mkdir(path.join(tempDirectory, 'outside'), { recursive: true });
  await writeFile(path.join(tempDirectory, 'outside', 'secret.png'), 'secret');
  // A link inside the conversation that leads out of it. A junction needs no
  // elevation on Windows; elsewhere the type is ignored and this is a symlink.
  await symlink(path.join(tempDirectory, 'outside'), path.join(conversationDir, 'linked'), 'junction');

  const app = express().use(express.json()).use('/api/providers', providerRouter);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    (os as any).homedir = originalHomedir;
    // Before the rm: the open connection holds the db file, and on Windows an
    // open file cannot be unlinked.
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

test('an image stored for a conversation is served with its image content type', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/shot.png`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
  });
});

test('a media request cannot climb out of the conversation directory', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    // An attacker crafts these directly, so the reader's own filtering is not
    // the boundary — this route is.
    for (const fileName of [
      '..%2F..%2F..%2Foutside%2Fsecret.png',
      '..%5C..%5C..%5Coutside%5Csecret.png',
      '..%2Fsecret.png',
    ]) {
      const response = await fetch(
        `${baseUrl}/api/providers/antigravity/media/conv-media/${fileName}`,
      );
      assert.equal(response.status, 404, `traversal via ${fileName} must 404`);
    }

    // A conversation id that is not a single segment is rejected too.
    const escaped = await fetch(
      `${baseUrl}/api/providers/antigravity/media/..%2Foutside/shot.png`,
    );
    assert.equal(escaped.status, 404);
  });
});

test('a non-image file in the media directory is not served', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    const text = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/notes.txt`);
    assert.equal(text.status, 404);

    // SVG is excluded: serving another application's SVG inline is an XSS
    // surface, whatever the upload path allows elsewhere.
    const svg = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/evil.svg`);
    assert.equal(svg.status, 404);
  });
});

test('a missing image 404s, so the frontend can show a placeholder', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/gone.png`);
    assert.equal(response.status, 404);
  });
});

test('an image anywhere in the conversation directory is served by its path there', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    const media = (filePath: string) => fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/${filePath}`);

    const root = await media('01-guide.png');
    assert.equal(root.status, 200);
    assert.equal(await root.text(), 'root-png');

    const deep = await media('scratch/shots/deep.png');
    assert.equal(deep.status, 200);
    assert.equal(deep.headers.get('content-type'), 'image/png');
    assert.equal(await deep.text(), 'deep-png');

    // The bare name every tool-result thumbnail already uses still means the
    // `.tempmediaStorage` file, and the full path reaches the same one.
    assert.equal(await (await media('shot.png')).text(), 'not-really-a-png');
    assert.equal(await (await media('.tempmediaStorage/shot.png')).text(), 'not-really-a-png');

    assert.equal((await media('scratch/notes.txt')).status, 404);
  });
});

test('a deeper media path cannot climb out of the conversation directory either', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    for (const filePath of [
      'scratch/..%2F..%2F..%2F..%2F..%2Foutside%2Fsecret.png',
      'scratch%2F..%2F..%2F..%2F..%2F..%2Foutside%2Fsecret.png',
      'scratch/shots%5C..%5C..%5Cdeep.png',
      'C:%2Fsecret.png',
      'scratch/C:secret.png',
      '%2Foutside%2Fsecret.png',
      'scratch//shots/deep.png',
      '',
    ]) {
      const response = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/${filePath}`);
      assert.equal(response.status, 404, `${filePath || 'an empty path'} must 404`);
    }

    // Every segment is clean here; only the real path shows where it leads.
    const linked = await fetch(`${baseUrl}/api/providers/antigravity/media/conv-media/linked/secret.png`);
    assert.equal(linked.status, 404, 'a link out of the conversation must 404');
  });
});

test('another provider has no media route', async () => {
  await withAntigravityMediaServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/providers/claude/media/conv-media/shot.png`);
    assert.equal(response.status, 400);
  });
});

test('the refresh route returns the catalog of a provider with nothing to list again', async () => {
  await withProviderServer(async (baseUrl) => {
    type CatalogPayload = { success: boolean; data: { provider: string; models: { OPTIONS: unknown[]; DEFAULT: string } } };
    const read = await (await fetch(`${baseUrl}/api/providers/cursor/models`)).json() as CatalogPayload;

    const response = await fetch(`${baseUrl}/api/providers/cursor/models/refresh`, { method: 'POST' });
    const refreshed = await response.json() as CatalogPayload;

    assert.equal(response.status, 200);
    assert.equal(refreshed.success, true);
    assert.equal(refreshed.data.provider, 'cursor');
    assert.deepEqual(refreshed.data.models, read.data.models);
    assert.equal('BEDROCK' in refreshed.data.models, false);
  });
});

test('the custom-only route restricts a provider catalog to its custom models', async () => {
  await withProviderServer(async (baseUrl) => {
    type Catalog = {
      OPTIONS: Array<{ value: string; isCustom: boolean }>;
      DEFAULT: string;
      CUSTOM_MODELS_ONLY?: boolean;
    };
    const readCatalog = async (provider: string): Promise<Catalog> => {
      const response = await fetch(`${baseUrl}/api/providers/${provider}/models`);
      return (await response.json() as { data: { models: Catalog } }).data.models;
    };
    const putCustomOnly = async (provider: string, body: unknown) => {
      const response = await fetch(`${baseUrl}/api/providers/${provider}/models/custom-only`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        payload: await response.json() as {
          data?: { provider: string; models: Catalog };
          error?: { code: string };
        },
      };
    };

    const builtIn = await readCatalog('codex');
    assert.equal(builtIn.CUSTOM_MODELS_ONLY, false);
    assert.ok(builtIn.OPTIONS.length > 0);

    for (const [model, id] of [['Gateway One', 'gateway/one'], ['Gateway Two', 'gateway/two']]) {
      const created = await fetch(`${baseUrl}/api/providers/codex/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, id }),
      });
      assert.equal(created.status, 201);
    }

    const enabled = await putCustomOnly('codex', { enabled: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.payload.data?.provider, 'codex');
    assert.deepEqual(
      enabled.payload.data?.models.OPTIONS.map((option) => option.value),
      ['gateway/one', 'gateway/two'],
    );
    assert.equal(enabled.payload.data?.models.DEFAULT, 'gateway/one');
    assert.equal(enabled.payload.data?.models.CUSTOM_MODELS_ONLY, true);
    // Persisted, and scoped to the one provider.
    assert.deepEqual(await readCatalog('codex'), enabled.payload.data?.models);
    assert.equal((await readCatalog('cursor')).CUSTOM_MODELS_ONLY, false);

    for (const invalid of [{}, { enabled: 'true' }, { enabled: 1 }, []]) {
      const rejected = await putCustomOnly('codex', invalid);
      assert.equal(rejected.status, 400, JSON.stringify(invalid));
      assert.equal(rejected.payload.error?.code, 'INVALID_CUSTOM_MODELS_ONLY');
    }
    assert.equal((await readCatalog('codex')).CUSTOM_MODELS_ONLY, true);

    const disabled = await putCustomOnly('codex', { enabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.payload.data?.models.DEFAULT, builtIn.DEFAULT);
    assert.equal(
      disabled.payload.data?.models.OPTIONS.length,
      builtIn.OPTIONS.length + 2,
    );
  });
});

test('custom model routes accept, validate, and return reasoning-effort levels', async () => {
  await withProviderServer(async (baseUrl) => {
    const postModel = async (provider: string, body: unknown) => {
      const response = await fetch(`${baseUrl}/api/providers/${provider}/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        payload: await response.json() as {
          data?: {
            model: { recordId: number; effort?: unknown };
            models: { OPTIONS: Array<{ value: string; effort?: unknown }> };
          };
          error?: { code: string; message?: string };
        },
      };
    };

    const created = await postModel('claude', {
      model: 'My Custom Model',
      id: 'my-custom-model',
      effort: { values: [' low ', 'high'], default: 'high' },
    });
    const expectedEffort = { default: 'high', values: [{ value: 'low' }, { value: 'high' }] };
    assert.equal(created.status, 201);
    assert.deepEqual(created.payload.data?.model.effort, expectedEffort);

    const catalogResponse = await fetch(`${baseUrl}/api/providers/claude/models`);
    const catalogPayload = await catalogResponse.json() as {
      data: { models: { OPTIONS: Array<{ value: string; effort?: unknown }>; EFFORT_LEVELS?: string[] } };
    };
    assert.deepEqual(
      catalogPayload.data.models.OPTIONS.find((option) => option.value === 'my-custom-model')?.effort,
      expectedEffort,
    );
    // The model library's toggles come from here, not from the built-in models.
    assert.deepEqual(
      catalogPayload.data.models.EFFORT_LEVELS,
      ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'],
    );

    // OpenCode's allowed levels do not depend on which upstream providers the
    // machine running the tests has connected.
    const openCodeModel = await postModel('opencode', {
      model: 'Router model',
      id: 'openrouter/router-model',
      effort: { values: ['none', 'high'] },
    });
    assert.equal(openCodeModel.status, 201, JSON.stringify(openCodeModel.payload));
    assert.deepEqual(openCodeModel.payload.data?.model.effort, { values: [{ value: 'none' }, { value: 'high' }] });

    // A PATCH from a client that predates effort metadata keeps the levels.
    const renameResponse = await fetch(
      `${baseUrl}/api/providers/claude/models/${created.payload.data?.model.recordId}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'Renamed', id: 'my-custom-model' }),
      },
    );
    const renamePayload = await renameResponse.json() as { data: { model: { effort?: unknown } } };
    assert.equal(renameResponse.status, 200);
    assert.deepEqual(renamePayload.data.model.effort, expectedEffort);

    const invalidPayloads: Array<{ provider: string; effort: unknown; code: string }> = [
      { provider: 'claude', effort: { values: ['low', 'low'] }, code: 'INVALID_MODEL_EFFORT' },
      { provider: 'claude', effort: { values: ['low', ''] }, code: 'INVALID_MODEL_EFFORT' },
      { provider: 'claude', effort: { values: ['low'], default: 'high' }, code: 'INVALID_MODEL_EFFORT' },
      { provider: 'claude', effort: { values: ['turbo'] }, code: 'INVALID_MODEL_EFFORT' },
      { provider: 'claude', effort: 'high', code: 'INVALID_MODEL_EFFORT' },
      { provider: 'cursor', effort: { values: ['low'] }, code: 'MODEL_EFFORT_NOT_SUPPORTED' },
    ];
    for (const [index, invalid] of invalidPayloads.entries()) {
      const rejected = await postModel(invalid.provider, {
        model: `Invalid ${index}`,
        id: `invalid-${index}`,
        effort: invalid.effort,
      });
      assert.equal(rejected.status, 400, JSON.stringify(invalid));
      assert.equal(rejected.payload.error?.code, invalid.code, JSON.stringify(invalid));
    }

    // An oversized list is refused by its length, before any entry is walked:
    // the JSON parser accepts bodies of up to 50 MB.
    const oversized = await postModel('claude', {
      model: 'Oversized',
      id: 'oversized',
      effort: { values: Array.from({ length: 33 }, (_, index) => `level-${index}`) },
    });
    assert.equal(oversized.status, 400);
    assert.equal(oversized.payload.error?.code, 'INVALID_MODEL_EFFORT');
    assert.match(oversized.payload.error?.message ?? '', /at most 32 effort levels/);
  });
});

test('custom model routes store, switch, clear and validate the system prompt source', async () => {
  await withProviderServer(async (baseUrl) => {
    type PromptFields = { systemPromptAgent?: string; systemPrompt?: string };
    type ModelBody = {
      data?: {
        model: PromptFields & { recordId: number };
        models: { OPTIONS: Array<PromptFields & { value: string }> };
      };
      error?: { code: string };
    };
    const sendModel = async (method: string, route: string, body: unknown) => {
      const response = await fetch(`${baseUrl}/api/providers/${route}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, payload: await response.json() as ModelBody };
    };
    const readCatalogOption = async (value: string) => {
      const response = await fetch(`${baseUrl}/api/providers/claude/models`);
      const payload = await response.json() as { data: { models: { OPTIONS: Array<PromptFields & { value: string }> } } };
      return payload.data.models.OPTIONS.find((option) => option.value === value);
    };

    const withAgent = await sendModel('POST', 'claude/models', {
      model: 'Agent model',
      id: 'agent-model',
      systemPromptAgent: ' dispatch-coder ',
    });
    assert.equal(withAgent.status, 201);
    assert.equal(withAgent.payload.data?.model.systemPromptAgent, 'dispatch-coder');
    assert.equal(withAgent.payload.data?.model.systemPrompt, undefined);
    const agentOption = await readCatalogOption('agent-model');
    assert.equal(agentOption?.systemPromptAgent, 'dispatch-coder');
    assert.equal(agentOption !== undefined && 'systemPrompt' in agentOption, false);

    // A PATCH switches the model from the agent to a multi-line custom prompt.
    const prompt = 'You are a coder.\n\n- Be brief.\r\n- Ask nothing.';
    const switched = await sendModel(
      'PATCH',
      `claude/models/${withAgent.payload.data?.model.recordId}`,
      { model: 'Agent model', id: 'agent-model', systemPrompt: prompt },
    );
    assert.equal(switched.status, 200);
    assert.equal(switched.payload.data?.model.systemPrompt, prompt);
    assert.equal(switched.payload.data?.model.systemPromptAgent, undefined);
    assert.equal((await readCatalogOption('agent-model'))?.systemPrompt, prompt);

    // A PATCH naming neither field clears both.
    const cleared = await sendModel(
      'PATCH',
      `claude/models/${withAgent.payload.data?.model.recordId}`,
      { model: 'Agent model', id: 'agent-model' },
    );
    assert.equal(cleared.status, 200);
    const clearedOption = await readCatalogOption('agent-model');
    assert.equal(clearedOption !== undefined && 'systemPrompt' in clearedOption, false);
    assert.equal(clearedOption !== undefined && 'systemPromptAgent' in clearedOption, false);

    // Whitespace-only values are "not set".
    const blank = await sendModel('POST', 'claude/models', {
      model: 'Blank',
      id: 'blank-model',
      systemPromptAgent: '   ',
      systemPrompt: '\n\t',
    });
    assert.equal(blank.status, 201);
    assert.equal(blank.payload.data?.model.systemPromptAgent, undefined);
    assert.equal(blank.payload.data?.model.systemPrompt, undefined);

    const limit = await sendModel('POST', 'claude/models', {
      model: 'At limit',
      id: 'at-limit',
      systemPrompt: 'x'.repeat(50_000),
    });
    assert.equal(limit.status, 201);
    assert.equal(limit.payload.data?.model.systemPrompt?.length, 50_000);

    const rejected: Array<{ body: Record<string, unknown>; code: string }> = [
      {
        body: { systemPromptAgent: 'dispatch-coder', systemPrompt: 'You are a coder.' },
        code: 'MODEL_SYSTEM_PROMPT_CONFLICT',
      },
      { body: { systemPrompt: 'x'.repeat(50_001) }, code: 'MODEL_SYSTEM_PROMPT_TOO_LONG' },
      { body: { systemPromptAgent: 'has space' }, code: 'MODEL_INVALID_AGENT_NAME' },
      { body: { systemPromptAgent: '../etc/passwd' }, code: 'MODEL_INVALID_AGENT_NAME' },
      { body: { systemPromptAgent: 'a'.repeat(65) }, code: 'MODEL_INVALID_AGENT_NAME' },
    ];
    for (const [index, { body, code }] of rejected.entries()) {
      const response = await sendModel('POST', 'claude/models', {
        model: `Rejected ${index}`,
        id: `rejected-${index}`,
        ...body,
      });
      assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
      assert.equal(response.payload.error?.code, code);
    }

    const updateRejected = await sendModel(
      'PATCH',
      `claude/models/${withAgent.payload.data?.model.recordId}`,
      { model: 'Agent model', id: 'agent-model', systemPromptAgent: 'a', systemPrompt: 'b' },
    );
    assert.equal(updateRejected.status, 400);
    assert.equal(updateRejected.payload.error?.code, 'MODEL_SYSTEM_PROMPT_CONFLICT');
  });
});

test('custom model routes refuse the system prompt fields for non-Claude providers only', async () => {
  await withProviderServer(async (baseUrl) => {
    const postModel = async (provider: string, body: Record<string, unknown>) => {
      const response = await fetch(`${baseUrl}/api/providers/${provider}/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        payload: await response.json() as {
          data?: { model: Record<string, unknown> };
          error?: { code: string };
        },
      };
    };

    for (const provider of ['codex', 'cursor', 'opencode', 'antigravity']) {
      for (const field of [
        { systemPromptAgent: 'dispatch-coder' },
        { systemPrompt: 'You are a coder.' },
      ]) {
        const response = await postModel(provider, {
          model: 'Nope',
          id: `${provider}-nope-${Object.keys(field)[0]}`,
          ...field,
        });
        assert.equal(response.status, 400, `${provider} ${JSON.stringify(field)}`);
        assert.equal(response.payload.error?.code, 'MODEL_SYSTEM_PROMPT_UNSUPPORTED_PROVIDER');
      }

      const plain = await postModel(provider, { model: 'Plain', id: `${provider}-plain` });
      assert.equal(plain.status, 201, provider);
      assert.equal('systemPrompt' in (plain.payload.data?.model ?? {}), false);
    }

    // The endpoint fields keep their pre-existing, provider-agnostic behaviour.
    const endpoint = await postModel('codex', {
      model: 'Gateway',
      id: 'gateway-endpoint',
      baseUrl: 'http://localhost:11434',
      apiKey: 'sk-local-123',
      contextWindow: 262_144,
    });
    assert.equal(endpoint.status, 201);
    assert.equal(endpoint.payload.data?.model.baseUrl, 'http://localhost:11434');
    assert.equal(endpoint.payload.data?.model.apiKey, 'sk-local-123');
    assert.equal(endpoint.payload.data?.model.contextWindow, 262_144);
  });
});

test('the running-sessions route reports a session held open for background work', async () => {
  // The client polls this route to keep every tab's activity map in step, so
  // a session whose turn ended but whose agent is still running has to be in
  // the payload — flagged as background work, with the tasks to show and stop.
  const tasks: BackgroundTaskSummary[] = [{
    taskId: 'a73dc7a6442f7c415',
    toolUseId: 'toolu_013sUz4iWcNjN6BskVkHUCAr',
    taskType: 'local_agent',
    description: 'Investigate the flaky test',
    startedAt: 1_700_000_000_000,
  }];
  const realListProviders = providerRegistry.listProviders;
  providerRegistry.listProviders = () => [{
    id: 'claude',
    runtime: { listBackgroundWork: () => [{ sessionId: 'held-session', tasks }] },
  } as unknown as IProvider];

  try {
    await withProviderServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/providers/sessions/running`);
      const payload = await response.json() as { data: { sessions: unknown[] } };

      assert.equal(response.status, 200);
      assert.deepEqual(payload.data.sessions, [{
        sessionId: 'held-session',
        provider: 'claude',
        startedAt: 1_700_000_000_000,
        lastSeq: 0,
        background: true,
        canInterrupt: false,
        tasks,
      }]);
    });
  } finally {
    providerRegistry.listProviders = realListProviders;
  }
});

test('the CLI update route refuses while that provider is busy in a session', {
  skip: IS_PLATFORM ? 'platform mode refuses every CLI update before the busy check' : false,
}, async () => {
  // A session held open for background work counts as busy, like a running
  // chat: replacing the CLI under it could break the work it is still doing.
  const realListProviders = providerRegistry.listProviders;
  providerRegistry.listProviders = () => ['claude', 'codex'].map((id) => ({
    id,
    runtime: { listBackgroundWork: () => [{ sessionId: `held-${id}-session`, tasks: [] }] },
  } as unknown as IProvider));

  // The route runs the real service, so the CLI it would update is a stub that
  // only logs its calls: if the busy guard ever broke, this test must not run
  // `claude update` on the developer's own install. PATH holds only the stub's
  // folder, so a broken guard finds neither a `codex` to update nor `npm`.
  const cliDirectory = await mkdtemp(path.join(os.tmpdir(), 'provider-routes-cli-'));
  const callLog = path.join(cliDirectory, 'calls.log');
  const stubPath = path.join(cliDirectory, process.platform === 'win32' ? 'claude.cmd' : 'claude');
  await writeFile(callLog, '');
  await writeFile(
    stubPath,
    process.platform === 'win32'
      ? `@echo off\r\necho %* >> "${callLog}"\r\necho 2.1.200 (Claude Code)\r\n`
      : `#!/bin/sh\necho "$*" >> "${callLog}"\necho "2.1.200 (Claude Code)"\n`,
  );
  await chmod(stubPath, 0o755);
  const previousCliPath = process.env.CLAUDE_CLI_PATH;
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const previousPath = process.env[pathKey];
  process.env.CLAUDE_CLI_PATH = stubPath;
  process.env[pathKey] = cliDirectory;

  try {
    await withProviderServer(async (baseUrl) => {
      const busy = await fetch(`${baseUrl}/api/providers/claude/cli/update`, { method: 'POST' });
      const busyPayload = await busy.json() as { error: { code: string } };
      assert.equal(busy.status, 409);
      assert.equal(busyPayload.error.code, 'PROVIDER_CLI_BUSY');
      assert.equal(await readFile(callLog, 'utf8'), '', 'a refused update never runs the CLI');

      // Codex updates separately from CloudCLI too, so the same guard applies.
      const codex = await fetch(`${baseUrl}/api/providers/codex/cli/update`, { method: 'POST' });
      const codexPayload = await codex.json() as { error: { code: string } };
      assert.equal(codex.status, 409);
      assert.equal(codexPayload.error.code, 'PROVIDER_CLI_BUSY');
    });
  } finally {
    providerRegistry.listProviders = realListProviders;
    if (previousPath === undefined) {
      delete process.env[pathKey];
    } else {
      process.env[pathKey] = previousPath;
    }
    if (previousCliPath === undefined) {
      delete process.env.CLAUDE_CLI_PATH;
    } else {
      process.env.CLAUDE_CLI_PATH = previousCliPath;
    }
    await rm(cliDirectory, { recursive: true, force: true });
  }
});

const WORKFLOW_SESSION_ID = 'claude-workflow-routes-session';
const WORKFLOW_RUN_ID = 'wf_16fbf852-274';
const FINISHED_AGENT_ID = 'aa1e064cf8bd159d6';
const UNREPORTED_AGENT_ID = 'ab89f2cde612a51b1';

/**
 * Writes a workflow run's directory the way a real run leaves it under the
 * session's transcript directory: one `agent-<id>.jsonl` per agent, in the
 * row shape an Agent subagent's transcript has, and the journal beside them.
 */
async function writeWorkflowRun(projectDirectory: string): Promise<string> {
  const sessionPath = path.join(projectDirectory, `${WORKFLOW_SESSION_ID}.jsonl`);
  await mkdir(projectDirectory, { recursive: true });
  await writeFile(sessionPath, `${JSON.stringify({ type: 'user', uuid: 'u1', sessionId: WORKFLOW_SESSION_ID, timestamp: '2026-08-21T10:32:10.000Z', message: { role: 'user', content: 'audit the frontend' } })}\n`, 'utf8');

  const runDir = path.join(projectDirectory, WORKFLOW_SESSION_ID, 'subagents', 'workflows', WORKFLOW_RUN_ID);
  await mkdir(runDir, { recursive: true });

  const agentRows = (agentId: string) => [
    { parentUuid: null, isSidechain: true, agentId, type: 'user', uuid: `${agentId}-u1`, timestamp: '2026-08-21T10:32:20.000Z', message: { role: 'user', content: 'You are the analysis step of a code-quality audit.' } },
    { parentUuid: `${agentId}-u1`, isSidechain: true, agentId, type: 'assistant', uuid: `${agentId}-a1`, timestamp: '2026-08-21T10:32:25.000Z', message: { role: 'assistant', model: 'claude-opus-4-1', content: [{ type: 'tool_use', id: `toolu_${agentId}_1`, name: 'Grep', input: { pattern: 'useSidebar' } }] } },
    { parentUuid: `${agentId}-a1`, isSidechain: true, agentId, type: 'user', uuid: `${agentId}-u2`, timestamp: '2026-08-21T10:32:26.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${agentId}_1`, content: 'src/modules/sidebar/useSidebar.ts' }] } },
    { parentUuid: `${agentId}-u2`, isSidechain: true, agentId, type: 'assistant', uuid: `${agentId}-a2`, timestamp: '2026-08-21T10:32:40.000Z', message: { role: 'assistant', model: 'claude-opus-4-1', content: [{ type: 'text', text: 'One hook owns the sidebar.' }] } },
  ];
  for (const agentId of [FINISHED_AGENT_ID, UNREPORTED_AGENT_ID]) {
    await writeFile(path.join(runDir, `agent-${agentId}.jsonl`), `${agentRows(agentId).map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
    await writeFile(path.join(runDir, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', spawnDepth: 1 }), 'utf8');
  }
  const journal = [
    { type: 'started', key: 'v2:one', agentId: FINISHED_AGENT_ID, label: 'audit:sidebar', phase: 'Audit' },
    { type: 'started', key: 'v2:two', agentId: UNREPORTED_AGENT_ID, label: 'synthesize', phase: 'Synthesize' },
    { type: 'result', key: 'v2:one', agentId: FINISHED_AGENT_ID, result: { area: 'sidebar' } },
  ];
  await writeFile(path.join(runDir, 'journal.jsonl'), `${journal.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');

  return sessionPath;
}

test('the workflow agent route reads an agent\'s timeline and status from its run directory', async () => {
  await withProviderServer(async (baseUrl, workspacePath) => {
    const sessionPath = await writeWorkflowRun(workspacePath);
    const now = new Date().toISOString();
    sessionsDb.createSession(WORKFLOW_SESSION_ID, 'claude', workspacePath, 'Workflow session', now, now, sessionPath);

    const agentUrl = (runId: string, agentId: string) =>
      `${baseUrl}/api/providers/sessions/${WORKFLOW_SESSION_ID}/workflows/${runId}/agents/${agentId}`;

    // The SDK streams none of an agent's rows to the parent, so its transcript
    // is the only record of what it did — read on demand, capped like an
    // Agent card's, and settled by the journal beside it.
    const finishedResponse = await fetch(agentUrl(WORKFLOW_RUN_ID, FINISHED_AGENT_ID));
    const finished = (await finishedResponse.json() as { data: WorkflowAgentActivity }).data;
    assert.equal(finishedResponse.status, 200);
    assert.deepEqual(finished.agent, { id: FINISHED_AGENT_ID, label: 'audit:sidebar', model: 'claude-opus-4-1', status: 'completed' });
    assert.equal(finished.activityCount, 2);
    assert.deepEqual(finished.activity.map((entry) => entry.kind), ['tool', 'text']);
    assert.equal(finished.activity[0]?.toolName, 'Grep');
    assert.deepEqual(finished.activity[0]?.toolInput, { pattern: 'useSidebar' });
    assert.deepEqual(finished.activity[0]?.toolResult, { content: 'src/modules/sidebar/useSidebar.ts', isError: false });
    assert.equal(finished.activity[1]?.content, 'One hook owns the sidebar.');

    // A `started` with no `result` or `failed`, and no live run of the session
    // to still be working in: nothing can report for it any more.
    const unreportedResponse = await fetch(agentUrl(WORKFLOW_RUN_ID, UNREPORTED_AGENT_ID));
    const unreported = (await unreportedResponse.json() as { data: WorkflowAgentActivity }).data;
    assert.equal(unreportedResponse.status, 200);
    assert.equal(unreported.agent.status, 'stopped');
    assert.equal(unreported.agent.label, 'synthesize');

    // Both ids name a file under the session directory, so neither may carry
    // anything but the harness's own shapes — not even a well-formed
    // directory that happens to exist.
    for (const [runId, agentId, code] of [
      [`${WORKFLOW_RUN_ID}%2F..`, FINISHED_AGENT_ID, 'INVALID_WORKFLOW_RUN_ID'],
      ['subagents', FINISHED_AGENT_ID, 'INVALID_WORKFLOW_RUN_ID'],
      [WORKFLOW_RUN_ID, '..%2Fjournal', 'INVALID_WORKFLOW_AGENT_ID'],
      [WORKFLOW_RUN_ID, 'aa1e064cf8bd159d', 'INVALID_WORKFLOW_AGENT_ID'],
    ] as const) {
      const response = await fetch(agentUrl(runId, agentId));
      const payload = await response.json() as { error: { code: string } };
      assert.equal(response.status, 400, `${runId}/${agentId}`);
      assert.equal(payload.error.code, code);
    }

    const missingResponse = await fetch(agentUrl(WORKFLOW_RUN_ID, 'a0000000000000000'));
    const missing = await missingResponse.json() as { error: { code: string } };
    assert.equal(missingResponse.status, 404);
    assert.equal(missing.error.code, 'WORKFLOW_AGENT_NOT_FOUND');
  });
});

test('a custom model id may contain spaces, but no other whitespace', async () => {
  await withProviderServer(async (baseUrl) => {
    const postModel = async (id: string) => {
      const response = await fetch(`${baseUrl}/api/providers/claude/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'Gateway model', id }),
      });
      return {
        status: response.status,
        payload: await response.json() as { error?: { code: string } },
      };
    };

    // The name an OpenAI-compatible gateway lists is the name it accepts.
    const created = await postModel('Claude Sonnet 5.5');
    assert.equal(created.status, 201);

    const catalogResponse = await fetch(`${baseUrl}/api/providers/claude/models`);
    const catalogPayload = await catalogResponse.json() as {
      data: { models: { OPTIONS: Array<{ value: string }> } };
    };
    assert.ok(catalogPayload.data.models.OPTIONS.some((option) => option.value === 'Claude Sonnet 5.5'));

    for (const brokenId of ['two\nlines', 'tab\tseparated', 'no\u00a0break']) {
      const refused = await postModel(brokenId);
      assert.equal(refused.status, 400, JSON.stringify(brokenId));
      assert.equal(refused.payload.error?.code, 'INVALID_MODEL_ID');
    }
  });
});
