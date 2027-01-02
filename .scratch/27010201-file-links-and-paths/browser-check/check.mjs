import { chromium } from 'playwright-core'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const base = path.dirname(fileURLToPath(import.meta.url)); const WEB = process.env.WEB, API = process.env.API;
const exe = 'C:/Users/shaojiaxing/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe';
const mode = process.argv[2] ?? 'desktop';
let failed = 0; const ok = (name, cond, extra = '') => { if (!cond) failed += 1; console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${cond ? '' : extra}`); };
const login = await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'testuser', password: 'testpass123' }) })).json();
const auth = { Authorization: `Bearer ${login.token}` };
const sid = '11111111-2222-4333-8444-555555555555';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const mobile = mode === 'mobile';
const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1400, height: 900 }, hasTouch: mobile, isMobile: mobile, permissions: ['clipboard-read', 'clipboard-write'], locale: 'zh-CN' });
await context.addInitScript(([t]) => { localStorage.setItem('auth-token', t); localStorage.setItem('userLanguage', 'zh-CN'); }, [login.token]);
const page = await context.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let socket = null; let appSid = sid;
await page.routeWebSocket(/\/ws(\?|$)/, (ws) => { const server = ws.connectToServer(); socket = ws; ws.onMessage((m) => server.send(m)); server.onMessage((m) => ws.send(m)); });
const reveals = [];
await page.route('**/reveal', (route) => { reveals.push(route.request().postDataJSON()); return route.fulfill({ json: { success: true, opened: true } }); });
const shot = (name) => page.screenshot({ path: path.join(base, `${mode}-${name}.png`) });
await page.goto(`${WEB}/session/${sid}`);
await page.getByText('外面的报告').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
await shot('chat');
const header = async () => (await page.locator('p[title]').first().getAttribute('title')).replaceAll('\\', '/');
const native = async () => page.locator('p[title]').first().getAttribute('title');
const closeEditor = async () => { const b = page.getByTitle(/^(关闭|Close)$/).first(); if (await b.count()) await b.click(); await page.waitForTimeout(150); };
const openAndRead = async (locator) => { const pages = context.pages().length; await (mobile ? locator.tap() : locator.click()); await page.waitForTimeout(900); const p = await header().catch(() => null); ok('  no new tab', context.pages().length === pages); return p; };

if (mode === 'desktop' || mobile) {
  const images = await page.locator('.chat-message img').evaluateAll((els) => els.map((e) => [e.src.slice(0, 5), e.naturalWidth]));
  ok('two local images shown', images.filter(([s, w]) => s === 'blob:' && w === 40).length === 2, JSON.stringify(images));
  ok('empty link is text', await page.locator('a', { hasText: '备注' }).count() === 0);
}
if (mode === 'desktop') {
  page.setDefaultTimeout(8000);
  let p = await openAndRead(page.getByRole('link', { name: '外面的报告' })); ok('codex link', p?.endsWith('/outside/报告 一, 最终.md'), p);
  ok('native slashes in header', (await native())?.includes('\\')); await shot('editor'); await closeEditor();
  p = await openAndRead(page.getByRole('link', { name: '代码' }).first()); ok('agy link', p?.endsWith('/project/src/foo.ts'), p);
  ok('agy line 36', (await page.locator('.cm-activeLine').first().textContent())?.includes('line36')); await closeEditor();
  p = await openAndRead(page.locator('code', { hasText: 'src/foo.ts:50' })); ok('inline path', p?.endsWith('/project/src/foo.ts'), p);
  ok('inline line 50', (await page.locator('.cm-activeLine').first().textContent())?.includes('line50')); await closeEditor();
  p = await openAndRead(page.locator('code', { hasText: '~/.claude/CLAUDE.md' })); ok('home path', p?.endsWith('/home/.claude/CLAUDE.md'), p); await closeEditor();
  p = await openAndRead(page.locator('code', { hasText: 'src/gone.ts' })); ok('missing file says so', /not found/i.test(await page.locator('.cm-content').first().textContent()), p); await closeEditor();
  p = await openAndRead(page.getByRole('link', { name: '共享' })); ok('network path refused', /network path/i.test(await page.locator('.cm-content').first().textContent())); await closeEditor();
  ok('command is not clickable', await page.locator('code[role=button]', { hasText: 'npm run dev' }).count() === 0);
  ok('branch is not clickable', await page.locator('code[role=button]', { hasText: 'feat/foo' }).count() === 0);

  // Menu
  await page.locator('code', { hasText: 'src/foo.ts:50' }).click({ button: 'right' });
  await page.getByRole('menu').getByText(/src\\foo\.ts$/).waitFor({ timeout: 5000 });
  const items = await page.getByRole('menuitem').allTextContents(); ok('four items', items.length === 4, items.join('|')); await shot('menu');
  await page.getByRole('menuitem', { name: '复制绝对路径' }).click(); await page.waitForTimeout(200);
  let clip = await page.evaluate(() => navigator.clipboard.readText()); ok('absolute copied', /^[a-z]:\\.*\\project\\src\\foo\.ts$/i.test(clip), clip);
  await page.locator('code', { hasText: 'src/foo.ts:50' }).click({ button: 'right' }); await page.getByRole('menu').getByText(/src\\foo\.ts$/).waitFor();
  await page.getByRole('menuitem', { name: '复制相对路径' }).click(); await page.waitForTimeout(200);
  clip = await page.evaluate(() => navigator.clipboard.readText()); ok('relative copied', clip === 'src\\foo.ts', clip);
  await page.getByRole('link', { name: '外面的报告' }).click({ button: 'right' }); await page.getByRole('menu').getByText(/最终\.md$/).waitFor();
  ok('no relative path outside', await page.getByRole('menuitem', { name: '复制相对路径' }).isDisabled());
  await page.getByRole('menuitem', { name: '在资源管理器中显示' }).click(); await page.waitForTimeout(300);
  ok('reveal asks for the path', reveals[0]?.path?.endsWith('outside\\报告 一, 最终.md'), JSON.stringify(reveals));
  await page.locator('code', { hasText: 'src/gone.ts' }).click({ button: 'right' }); await page.getByText('没找到这个文件').waitFor();
  ok('missing: three greyed', await page.locator('[role=menuitem][disabled]').count() === 3); await page.keyboard.press('Escape');
  ok('escape closes', await page.getByRole('menu').count() === 0);
  // Selected text: the quote menu wins.
  await page.locator('code', { hasText: 'src/foo.ts:50' }).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await page.locator('code', { hasText: 'src/foo.ts:50' }).click({ button: 'right' }); await page.waitForTimeout(300);
  ok('quote menu with a selection', await page.getByRole('menuitem', { name: '复制绝对路径' }).count() === 0 && await page.getByText('在回复中引用').count() > 0);
  await page.keyboard.press('Escape'); await page.evaluate(() => getSelection().removeAllRanges());

  // Preview
  await openAndRead(page.locator('code', { hasText: 'docs/guide.md' })); await page.getByTitle(/预览|Preview markdown/).first().click();
  const preview = page.locator('.prose', { hasText: '占位' }).last(); await page.waitForTimeout(600);
  ok('preview image', await preview.locator('img').evaluate((e) => e.naturalWidth) === 40); await shot('preview');
  await preview.getByRole('link', { name: '去安装' }).click(); await page.waitForTimeout(400);
  ok('heading scrolled to', await preview.getByRole('heading', { name: '安装 步骤' }).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; }));
  ok('address unchanged', page.url().endsWith(`/session/${sid}`), page.url());
  p = await openAndRead(preview.getByRole('link', { name: '下一篇' })); ok('preview link', p?.endsWith('/docs/next.md'), p);
  await closeEditor(); await openAndRead(page.locator('code', { hasText: 'docs/guide.md' })); await page.getByTitle(/预览|Preview markdown/).first().click(); await page.waitForTimeout(300);
  p = await openAndRead(page.locator('.prose', { hasText: '占位' }).last().getByRole('link', { name: '代码第 36 行' })); ok('preview line link', p?.endsWith('/src/foo.ts') && (await page.locator('.cm-activeLine').first().textContent())?.includes('line36'), p);
  await closeEditor();

  // Unsaved changes: the question is asked, and Cancel keeps the file.
  await openAndRead(page.locator('code', { hasText: 'docs/guide.md' })); await page.locator('.cm-content').first().click(); await page.keyboard.type('改过'); await page.waitForTimeout(200);
  await page.getByTitle(/预览|Preview markdown/).first().click(); await page.waitForTimeout(400); let asked = ''; page.once('dialog', (d) => { asked = d.message(); void d.dismiss(); });
  await page.locator('.prose', { hasText: '占位' }).last().getByRole('link', { name: '下一篇' }).click(); await page.waitForTimeout(700);
  ok('unsaved changes are asked about', asked !== '', asked); ok('cancel keeps the file', (await header())?.endsWith('/docs/guide.md'));
  page.once('dialog', (d) => void d.accept()); await closeEditor();

  // Folder
  await page.locator('code', { hasText: 'docs/' }).first().click(); await page.waitForTimeout(1500);
  ok('folder opened in the tree', await page.getByText('next.md').count() > 0); await shot('tree');
  await page.getByText('foo.ts').count(); await page.getByText('guide.md', { exact: true }).first().click({ button: 'right' }); await page.waitForTimeout(300);
  ok('tree menu has the item', await page.getByRole('menuitem', { name: '在资源管理器中显示' }).count() === 1); await shot('tree-menu'); await page.keyboard.press('Escape');
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/tab/i.test(k)) localStorage.removeItem(k); });
  await page.goto(`${WEB}/session/${sid}`); await page.getByRole('button', { name: /^(聊天|Chat)$/ }).first().click().catch(() => page.getByRole('tab', { name: /聊天|Chat/ }).first().click()); await page.getByText('外面的报告').first().waitFor(); await page.waitForTimeout(1000);
}
const q = (id, text, extra = {}) => JSON.stringify({ kind: 'permission_request', sessionId: appSid, requestId: id, toolName: 'AskUserQuestion', input: { questions: [{ header: id, question: `${text}\n\n- 先看 \`src/foo.ts\`\n- 再决定`, options: [{ label: `好 ${id}`, description: '说明文字 `docs/`' }, { label: `不好 ${id}`, description: '另一个说明' }] }] }, ...extra });
const visibleQ = async () => (await page.locator('[role=radiogroup]:visible').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')?.split('\n')[0])));
if (mode === 'desktop' || mobile) {
  socket.send(q('q1', '第一组问题')); socket.send(q('q2', '第二组问题')); await page.waitForTimeout(900);
  ok('one group shown', JSON.stringify(await visibleQ()) === '["第一组问题"]', JSON.stringify(await visibleQ()));
  const next = page.getByText('还有 1 组提问，点这里看下一组').locator('visible=true'); ok('line below', await next.count() === 1); await shot('question');
  const sub = await page.getByRole('button', { name: /Submit/ }).boundingBox(); ok('submit on screen', sub && sub.y + sub.height <= (mobile ? 844 : 900), JSON.stringify(sub));
  await page.getByText('不好 q1').click(); await next.click(); await page.waitForTimeout(200);
  ok('second group', JSON.stringify(await visibleQ()) === '["第二组问题"]');
  ok('keyboard is in it', await page.evaluate(() => document.activeElement?.textContent?.includes('第二组问题')));
  await page.getByText('还有 1 组提问，点这里看下一组').locator('visible=true').click(); await page.waitForTimeout(200);
  ok('pick kept', await page.locator('button:visible', { hasText: '不好 q1' }).locator('svg').count() === 1);
  ok('one usage button', await page.getByRole('button', { name: /token/i }).count() <= 1, String(await page.getByRole('button', { name: /token/i }).count()));
  ok('path in an option is plain', await page.locator('[role=radiogroup] code[role=button]').count() === 0);
  { const inText = page.locator('code[role=button]:visible', { hasText: /^src\/foo\.ts$/ }).last(); const p = await openAndRead(inText); ok('path in the question opens', p?.endsWith('/src/foo.ts'), p); await closeEditor(); ok('question still there', JSON.stringify(await visibleQ()) === '["第一组问题"]'); }
  if (!mobile) {
    await page.locator('code[role=button]:visible', { hasText: /^src\/foo\.ts$/ }).last().click({ button: 'right' }); await page.getByRole('menu').getByText(/src\\foo\.ts$/).waitFor(); ok('menu on a path in the question', await page.getByRole('menuitem').count() === 4); await page.keyboard.press('Escape');
    ok('escape did not skip the question', JSON.stringify(await visibleQ()) === '["第一组问题"]');
    await page.getByTitle('Fullscreen').locator('visible=true').last().click(); await page.getByRole('dialog').waitFor(); await page.getByRole('dialog').locator('code[role=button]').first().click(); await page.waitForTimeout(900);
    ok('fullscreen question is left for the file', await page.getByRole('dialog').count() === 0 && (await header())?.endsWith('/src/foo.ts')); await closeEditor();
  }
}
if (mobile) {
  socket.send(JSON.stringify({ kind: 'permission_resolved', sessionId: appSid, requestId: 'q1' })); socket.send(JSON.stringify({ kind: 'permission_resolved', sessionId: appSid, requestId: 'q2' })); await page.waitForTimeout(500);
  const cdp = await context.newCDPSession(page);
  const target = page.locator('code', { hasText: 'src/foo.ts:50' }); await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); const b = await target.boundingBox(); const pt = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await page.waitForTimeout(750);
  ok('long press opens the menu', await page.getByRole('menu').count() === 1); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(700);
  ok('menu stays after letting go', await page.getByRole('menu').count() === 1); ok('file not opened', await page.locator('.cm-editor').count() === 0); await shot('menu');
  const box = await page.getByRole('menu').boundingBox(); ok('menu inside the screen', box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, JSON.stringify(box));
  ok('nothing selected', await page.evaluate(() => String(getSelection()) === ''));
  await page.getByRole('menuitem', { name: '复制绝对路径' }).tap(); await page.waitForTimeout(300); const clip = await page.evaluate(() => navigator.clipboard.readText()); ok('copied on the phone', clip.endsWith('\\project\\src\\foo.ts'), clip);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pt.x, y: pt.y - 60 }] }); await page.waitForTimeout(700); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  ok('scrolling opens nothing', await page.getByRole('menu').count() === 0);
  const p = await openAndRead(page.getByRole('link', { name: '外面的报告' })); ok('tap opens the file', p?.endsWith('/outside/报告 一, 最终.md'), p); await shot('editor');
}
if (mode === 'offline') {
  socket.send(q('q1', '第一组问题')); await page.waitForTimeout(600); await page.getByText('不好 q1').click();
  await page.routeWebSocket(/\/ws(\?|$)/, (ws) => ws.close()); await socket.close({ code: 1006 }).catch(() => socket.close()); await page.waitForTimeout(700);
  ok('submit greyed', await page.getByRole('button', { name: /Submit/ }).isDisabled()); ok('says reconnecting', await page.getByText('正在重连，连上后才能提交或跳过。').count() === 1); ok('pick kept', await page.locator('button', { hasText: '不好 q1' }).locator('svg').count() === 1); await shot('offline');
}
ok('no page errors', errors.length === 0, errors.join(' || '));
console.log(failed ? `${failed} FAILED` : 'ALL OK'); await browser.close();
