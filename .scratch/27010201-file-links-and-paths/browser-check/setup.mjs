// Makes a throw-away home, project and Claude transcript for the browser check.
// Use (Git Bash, from the repo root; never on port 3001, which is the live app):
//   mkdir -p .local/e2e && cp .scratch/27010201-file-links-and-paths/browser-check/*.mjs .local/e2e/
//   node .local/e2e/setup.mjs && cp .local/test-auth.db .local/e2e/e2e.db
//   USERPROFILE="<repo>\.local\e2e\home" HOME=<repo>/.local/e2e/home DATABASE_PATH=<repo>/.local/e2e/e2e.db \
//     SERVER_PORT=3105 HOST=127.0.0.1 ANTHROPIC_API_KEY=fake-key ANTHROPIC_BASE_URL=http://127.0.0.1:9 \
//     npx tsx --tsconfig server/tsconfig.json server/index.ts        # in the background
//   SERVER_PORT=3105 VITE_PORT=5444 HOST=127.0.0.1 npx vite --host 127.0.0.1    # in the background
//   WEB=http://127.0.0.1:5444 API=http://127.0.0.1:3105 node .local/e2e/check.mjs desktop    # or mobile, offline
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
const base = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(base, 'home'), project = path.join(base, 'project'), outside = path.join(base, 'outside');
for (const d of [home, project, outside]) fs.rmSync(d, { recursive: true, force: true });
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
// A 40x40 one-colour PNG.
const png = (r, g, b) => {
  const crc = (buf) => { let c, n, t = []; for (n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of buf) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(40, 0); ihdr.writeUInt32BE(40, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: 40 }, () => Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: 40 }, () => Buffer.from([r, g, b])))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
w(path.join(project, 'src/foo.ts'), Array.from({ length: 60 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join('\n'));
w(path.join(project, 'docs/guide.md'), '# 指南\n\n[下一篇](next.md) · [代码第 36 行](../src/foo.ts#L36) · [去安装](#安装-步骤) · [网页](https://example.com)\n\n![相对图](../shots/a.png)\n\n' + '占位。\n\n'.repeat(60) + '## 安装 步骤\n\n到了。\n');
w(path.join(project, 'docs/next.md'), '# 下一篇\n\n内容在这里。\n');
w(path.join(project, 'shots/a.png'), png(220, 60, 60));
w(path.join(outside, '报告 一, 最终.md'), '# 外面的报告\n\n项目外也能看。\n');
w(path.join(outside, '图 1.png'), png(60, 120, 220));
w(path.join(home, '.claude/CLAUDE.md'), '# 家目录里的 CLAUDE.md\n');
const fwd = (p) => p.replace(/\\/g, '/');
const text = [
  `1. Codex 写法：[外面的报告](<${fwd(outside)}/报告 一, 最终.md>)`,
  `2. agy 写法：[代码](file:///${fwd(project)}/src/foo.ts#L36-L44)`,
  '3. 相对：[src/foo.ts:12](src/foo.ts:12)，行内 `src/foo.ts:50`，文件夹 `docs/`，命令 `npm run dev`，分支 `feat/foo`',
  '4. 家目录：`~/.claude/CLAUDE.md`，不存在：`src/gone.ts`，文档：`docs/guide.md`',
  '5. 空链接：[备注]()，网络路径：[共享](file://host/share/a.md)',
  `\n![外面的图](<${fwd(outside)}/图 1.png>)`,
  `\n![file 图](file:///${fwd(project)}/shots/a.png)`,
].join('\n');
const sid = '11111111-2222-4333-8444-555555555555', cwd = project, ts = '2027-01-02T04:00:0';
const row = (o, i) => JSON.stringify({ parentUuid: null, isSidechain: false, userType: 'external', cwd, sessionId: sid, version: '2.1.263', gitBranch: '', timestamp: `${ts}${i}.000Z`, ...o });
w(path.join(home, '.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`), [
  row({ type: 'user', uuid: 'aaaaaaaa-0000-4000-8000-000000000001', message: { role: 'user', content: '把链接都列出来' } }, 0),
  row({ type: 'assistant', uuid: 'aaaaaaaa-0000-4000-8000-000000000002', parentUuid: 'aaaaaaaa-0000-4000-8000-000000000001', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-4-6', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 20 } } }, 1),
].join('\n') + '\n');
console.log(home, project);
