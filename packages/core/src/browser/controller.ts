import { ExecutionBroker } from '../tools/registry.js';

export function registerBrowserTools(broker: ExecutionBroker): void {
  broker.register({
    definition: {
      name: 'browser_inspect',
      description:
        'Open a URL in a headless Chromium browser (via Playwright if installed) to inspect title, console errors, accessibility tree, and optionally take a screenshot.',
      category: 'browser',
      mutating: false,
      networkAccess: true,
      requiresApprovalByDefault: true,
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to open (e.g. http://localhost:3000)' },
          screenshotPath: { type: 'string', description: 'Optional path to save PNG screenshot' },
        },
        required: ['url'],
      },
    },
    describeAction: (args) => {
      const urlStr = String(args.url || '');
      const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(urlStr);
      return {
        operation: 'Browser inspect',
        commandOrAction: `browser_inspect ${urlStr}`,
        reason: `Inspect web page at ${urlStr}`,
        expectedChanges: args.screenshotPath ? `Saves screenshot to ${args.screenshotPath}` : 'Read-only DOM/console inspection',
        securityImplications: isLocal ? 'Localhost development server' : 'External network request',
        reversible: true,
      };
    },
    handler: async (args) => {
      let playwright: { chromium: { launch: (opts: { headless: boolean }) => Promise<unknown> } };
      try {
        const modName = 'playwright';
        playwright = (await import(modName)) as typeof playwright;
      } catch {
        return {
          result: {
            ok: false,
            output: '',
            error:
              'Playwright is not installed. Run "npx playwright install chromium" during setup to enable browser automation.',
            durationMs: 0,
          },
        };
      }

      const browser = (await playwright.chromium.launch({ headless: true })) as {
        newPage: () => Promise<{
          on: (event: string, cb: (arg: { type?: () => string; text?: () => string; message?: string }) => void) => void;
          goto: (url: string, opts: { waitUntil: string; timeout: number }) => Promise<void>;
          title: () => Promise<string>;
          accessibility: { snapshot: () => Promise<unknown> };
          screenshot: (opts: { path: string; fullPage: boolean }) => Promise<void>;
        }>;
        close: () => Promise<void>;
      };

      try {
        const page = await browser.newPage();
        const consoleErrors: string[] = [];
        page.on('console', (msg) => {
          if (msg.type?.() === 'error') consoleErrors.push(msg.text?.() || 'console error');
        });
        page.on('pageerror', (err) => {
          consoleErrors.push(err.message || 'pageerror');
        });

        await page.goto(String(args.url), { waitUntil: 'networkidle', timeout: 15000 });
        const title = await page.title();
        const axTree = await page.accessibility.snapshot().catch(() => null);
        if (args.screenshotPath) {
          await page.screenshot({ path: String(args.screenshotPath), fullPage: true });
        }

        const out = [
          `Title: ${title}`,
          `Console Errors (${consoleErrors.length}): ${consoleErrors.join('; ') || 'None'}`,
          `Accessibility Snapshot:\n${JSON.stringify(axTree, null, 2).slice(0, 6000)}`,
        ].join('\n\n');

        return {
          result: { ok: true, output: out, durationMs: 0 },
          untrustedSource: `browser:${args.url}`,
        };
      } finally {
        await browser.close();
      }
    },
  });
}
