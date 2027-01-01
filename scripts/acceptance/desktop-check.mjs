// Opens the real Electron app on its own port and data folder and takes screenshots.
// Usage: node scripts/acceptance/desktop-check.mjs <outDir> [--session ID] [--say TEXT] [--picture FILE=DESCRIPTION]... [--design FILE] [--then TEXT]... [--port N]
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const outDir = path.resolve(args[0]);
const port = opt('port', '4360');
for (const key of ['NEXORA_DATA_DIR', 'NEXORA_WORKSPACE_DIR']) if (!process.env[key]) throw new Error(`${key} must point to a test folder`);
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/desktop');
await fs.mkdir(outDir, { recursive: true });

// Attached over the debugging port: Playwright's own Electron launcher hangs with an ESM main process.
const debugPort = Number(port) + 1000;
const child = spawn(createRequire(path.join(appDir, 'package.json'))('electron'), [appDir, `--user-data-dir=${path.join(process.env.NEXORA_DATA_DIR, 'electron')}`, `--remote-debugging-port=${debugPort}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], {
  cwd: appDir, env: { ...process.env, NEXORA_PORT: port }, stdio: 'ignore',
});
const connect = async () => {
  for (let i = 0; i < 40; i++) {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`, { timeout: 3000 }).catch(() => null);
    const page = browser?.contexts()[0]?.pages()[0];
    if (page) return { browser, page };
    await browser?.close();
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('The desktop window did not open');
};
let browser;
try {
  const opened = await connect();
  browser = opened.browser;
  const { page } = opened;
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  const session = opt('session');
  if (session) await page.evaluate((id) => localStorage.setItem('nexora.activeSessionId', id), session);
  await page.reload();
  await page.waitForTimeout(2500);
  const bridge = await page.evaluate(() => Object.keys(window.nexoraDesktop ?? {}));
  await page.screenshot({ path: path.join(outDir, 'desktop-open.png') });
  const say = opt('say');
  if (say) {
    const pictures = args.flatMap((a, i) => (args[i - 1] === '--picture' ? [a.split('=')] : []));
    if (pictures.length > 0) {
      await page.locator('input[type=file]').setInputFiles(pictures.map(([file]) => file));
      await page.getByLabel(`What picture ${pictures.length} shows`).waitFor();
      for (const [i, [, text]] of pictures.entries()) if (text !== undefined) await page.getByLabel(`What picture ${i + 1} shows`).fill(text);
    }
    await page.locator('#composer').fill(say);
    const design = args[args.indexOf('--design') + 1];
    if (args.includes('--design')) {
      await page.locator('input[type=file]').setInputFiles(design);
      const use = page.getByLabel(`Use of picture ${pictures.length + 1}`);
      console.log('Chosen by the window before the user did anything:', await use.inputValue());
      await use.selectOption('design');
    }
    if (pictures.length > 0 || args.includes('--design')) await page.screenshot({ path: path.join(outDir, 'desktop-pictures.png') });
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached', timeout: 15 * 60_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, 'desktop-reply.png') });
    for (const [i, next] of args.flatMap((a, n) => (args[n - 1] === '--then' ? [a] : [])).entries()) {
      await page.locator('#composer').fill(next);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await page.waitForTimeout(500);
      await page.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached', timeout: 15 * 60_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(outDir, `desktop-reply-${i + 2}.png`) });
    }
  }
  console.log(JSON.stringify({ bridge, problems, chat: (await page.getByRole('region', { name: 'Conversation', exact: true }).innerText()).slice(-1500) }, null, 2));
} finally {
  await browser?.close().catch(() => {});
  child.kill();
}
