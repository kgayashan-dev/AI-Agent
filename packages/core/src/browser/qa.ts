import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SiteFeature } from '../types.js';
import { APPEARANCE_SCRIPT, AppearanceFinding } from './appearance.js';

export type QaCheckId =
  | 'page_loads'
  | 'page_content'
  | 'navigation'
  | 'images'
  | 'runtime_errors'
  | 'responsive'
  | 'palette'
  | 'readable_text'
  | 'mobile_navigation'
  | 'buttons'
  | 'contact_form'
  | 'interactive_elements'
  | 'product_catalogue'
  | 'category_filter'
  | 'cart_add'
  | 'cart_quantity'
  | 'cart_remove'
  | 'checkout'
  | 'todo_list';

/** One independently observed outcome. A check that did not run is never reported as passed. */
export interface QaCheck {
  id: QaCheckId;
  page: string;
  status: 'passed' | 'failed' | 'not_executed';
  detail: string;
}

export interface BrowserQaReport {
  available: boolean;
  status: 'passed' | 'failed' | 'not_executed';
  passed: boolean;
  checks: QaCheck[];
  pagesTested: string[];
  consoleErrors: string[];
  brokenImages: string[];
  emptySections: string[];
  failures: string[];
  interactionChecks: {
    hasProducts: boolean;
    productCount: number;
    filterTested: boolean;
    cartTested: boolean;
    cartCountBefore: number;
    cartCountAfter: number;
    quantityTested: boolean;
    removeTested: boolean;
    checkoutTested: boolean;
  };
  mobileOverflow: boolean;
  /** A readable colour for each element whose text could not be told apart from its background. */
  contrastFixes?: Array<{ selector: string; color: string }>;
  /** Signs that something looks wrong. Undefined when this was not measured. They do not affect `passed`. */
  appearance?: AppearanceFinding[];
  /** Buttons that were clicked and did nothing. */
  deadButtons?: Array<{ page: string; label: string }>;
  screenshots: string[];
  notes: string;
  durationMs: number;
}

export interface BrowserQaOptions {
  /** Pages that must load and be reachable. Defaults to index.html. */
  pages?: string[];
  features?: SiteFeature[];
  minProducts?: number;
  /** Requested palette, as #rrggbb. */
  palette?: Array<{ name: string; hex: string }>;
  /** Shorthand for the complete set of shop features. */
  requireEcommerceChecks?: boolean;
  timeoutMs?: number;
  /** Multiplies every time limit, for a second look on a busy computer. */
  patience?: number;
  signal?: AbortSignal;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

function emptyReport(notes: string, startedAt: number): BrowserQaReport {
  return {
    available: false,
    status: 'not_executed',
    passed: false,
    checks: [],
    pagesTested: [],
    consoleErrors: [],
    brokenImages: [],
    emptySections: [],
    failures: [notes],
    interactionChecks: {
      hasProducts: false,
      productCount: 0,
      filterTested: false,
      cartTested: false,
      cartCountBefore: 0,
      cartCountAfter: 0,
      quantityTested: false,
      removeTested: false,
      checkoutTested: false,
    },
    mobileOverflow: false,
    screenshots: [],
    notes,
    durationMs: Date.now() - startedAt,
  };
}

/** Serves one directory read-only on a random loopback port. Symlinks may not leave it. */
async function serveDirectory(dir: string): Promise<{ baseUrl: string; close: () => void }> {
  const root = await fs.realpath(dir);
  const server = http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent((req.url || '/').split(/[?#]/)[0]).replace(/^\/+/, '') || 'index.html';
      const full = await fs.realpath(path.resolve(root, rel));
      if (full !== root && !full.startsWith(root + path.sep)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      const data = await fs.readFile(full);
      res.writeHead(200, { 'Content-Type': MIME_MAP[path.extname(full).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Helpers evaluated inside the page under test. */
const PAGE_LIB = `
  const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.01 && r.width > 0 && r.height > 0;
  };
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.value || el.id || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40);
`;

const CATALOGUE_LIB = `${PAGE_LIB}
  const CARD = '.product-card, [data-product], .product, .card[data-category], article.product, .product-item';
  const getProducts = () => {
    const all = Array.from(document.querySelectorAll(CARD)).filter(visible);
    return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
  };
  const getId = (el) => el.getAttribute('data-id') || el.getAttribute('data-product-id') || el.querySelector('[data-id]')?.getAttribute('data-id') || el.id || '';
  const getCategory = (el) => (el.getAttribute('data-category') || '').trim().toLowerCase();
  const money = (t) => {
    const m = String(t || '').replace(/,(?=\\d{3}\\b)/g, '').match(/[0-9]+(?:\\.[0-9]+)?/);
    return m ? parseFloat(m[0]) : NaN;
  };
  const getPrice = (el) => {
    const attr = parseFloat(el.getAttribute('data-price') || '');
    if (!Number.isNaN(attr)) return attr;
    return money((el.querySelector('.price, .product-price, [data-price]') || el).textContent);
  };
  const first = (sel) => document.querySelector(sel);
  const COUNT = '#cart-count, .cart-count, [data-cart-count], #cartCount, .cart-badge, #cart-counter, .cart-counter, .cart-qty';
  const TOTAL = '#cart-total, .cart-total, [data-cart-total], #cartTotal, .total-price, #total';
  const ENTRY = '.cart-item, [data-cart-item], #cart-items > li, #cart-items > div, #cart-items > tr, .cart-items > li, .cart-items > div';
  const CART = '#cart, .cart, .cart-drawer, .cart-modal, .cart-sidebar, .cart-section, .shopping-cart, #cart-items, .cart-items, #cart-section';
  const readCount = () => { const el = first(COUNT); if (!el) return -1; const n = parseInt((el.textContent || '').replace(/[^0-9]/g, ''), 10); return Number.isNaN(n) ? 0 : n; };
  const readTotal = () => { const el = first(TOTAL); return el ? (money(el.textContent) || 0) : NaN; };
  const entries = () => { const all = Array.from(document.querySelectorAll(ENTRY)); return all.filter((el) => !all.some((o) => o !== el && o.contains(el)) && !/empty/i.test(el.className) && !/^\\s*(your\\s+)?(cart|basket)\\s+is\\s+empty/i.test(el.textContent || '')); };
  const addButton = (p) => p.querySelector('.add-to-cart, [data-add-to-cart]') || Array.from(p.querySelectorAll('button')).find((b) => /add\\s*to\\s*(cart|bag|basket)/i.test(b.textContent || ''));
  const cartControl = (re, cls) => Array.from(document.querySelectorAll('button, [role="button"], a')).find((b) => b.closest(CART) && (cls.some((c) => b.classList.contains(c)) || re.test((b.getAttribute('aria-label') || '').trim()) || re.test((b.textContent || '').trim())));
`;

interface PageLike {
  goto: (url: string, o?: unknown) => Promise<{ ok: () => boolean; status: () => number } | null>;
  evaluate: (script: string) => Promise<any>;
  on: (ev: string, cb: (arg: any) => void) => void;
  url: () => string;
  setViewportSize: (s: { width: number; height: number }) => Promise<void>;
  screenshot: (o: { path: string; fullPage: boolean }) => Promise<unknown>;
  waitForTimeout: (ms: number) => Promise<void>;
  close: () => Promise<void>;
  locator: (sel: string) => any;
}

export async function runWebsiteBrowserQa(
  projectDir: string,
  screenshotDir?: string,
  options: BrowserQaOptions = {},
): Promise<BrowserQaReport> {
  const startedAt = Date.now();
  let playwright: any;
  try {
    const mod = 'playwright';
    playwright = await import(mod);
  } catch {
    return emptyReport('Playwright is not installed; browser QA was not executed.', startedAt);
  }

  let browser: any;
  try {
    // Generated code is untrusted: keep Chromium's own sandbox on (Playwright turns it off by default).
    browser = await playwright.chromium.launch({
      headless: true,
      chromiumSandbox: process.platform !== 'linux',
      args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
  } catch (err) {
    return emptyReport(`Chromium could not start; browser QA was not executed (${(err as Error).message.split('\n')[0]}).`, startedAt);
  }

  const site = await serveDirectory(projectDir);
  const timeoutMs = options.timeoutMs ?? 90_000 * (options.patience ?? 1);
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  try {
    // A generated infinite loop must not hang the task, so the whole session has a deadline.
    return await Promise.race([
      inspectSite(browser, site.baseUrl, screenshotDir, options, startedAt),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Browser QA exceeded ${Math.round(timeoutMs / 1000)}s; the page may contain an endless loop.`)), timeoutMs);
        onAbort = () => reject(new Error('Browser QA cancelled.'));
        if (options.signal?.aborted) onAbort();
        options.signal?.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } catch (err) {
    const message = (err as Error).message.split('\n')[0];
    const report = emptyReport(message, startedAt);
    return options.signal?.aborted ? report : { ...report, available: true, status: 'failed', notes: message };
  } finally {
    clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    await browser.close().catch(() => {});
    site.close();
  }
}

async function inspectSite(
  browser: any,
  baseUrl: string,
  screenshotDir: string | undefined,
  options: BrowserQaOptions,
  startedAt: number,
): Promise<BrowserQaReport> {
  const features = new Set<SiteFeature>(
    options.requireEcommerceChecks ? ['product_catalogue', 'category_filter', 'shopping_cart', 'checkout'] : options.features || [],
  );
  const pages = options.pages && options.pages.length > 0 ? options.pages : ['index.html'];
  const report = emptyReport('', startedAt);
  report.available = true;
  report.failures = [];
  const add = (id: QaCheckId, page: string, ok: boolean | null, detail: string) => {
    report.checks.push({ id, page, status: ok === null ? 'not_executed' : ok ? 'passed' : 'failed', detail });
  };

  const patience = options.patience ?? 1;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', acceptDownloads: false });
  await context.route('**/*', (route: any) => {
    const url: string = route.request().url();
    return url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:') ? route.continue() : route.abort();
  });
  await context.routeWebSocket(/.*/, (ws: any) => ws.close());

  const open = async (file: string) => {
    const page: PageLike = await context.newPage();
    const errors: string[] = [];
    const dialogs: string[] = [];
    page.on('console', (msg: any) => {
      if (msg.type() === 'error') errors.push(String(msg.text()).slice(0, 240));
    });
    page.on('pageerror', (err: any) => errors.push(String(err?.message || 'Page error').slice(0, 240)));
    page.on('dialog', (d: any) => {
      dialogs.push(d.message() || '');
      d.accept().catch(() => {});
    });
    const res = await page.goto(baseUrl + file, { waitUntil: 'load', timeout: 15_000 * patience });
    await page.waitForTimeout(80);
    return { page, errors, dialogs, status: res?.status() ?? 0 };
  };

  if (screenshotDir) await fs.mkdir(screenshotDir, { recursive: true });
  const linkedFrom = new Map<string, string[]>();
  const catalogueSize = new Map<string, number>();
  const formPages: Array<{ file: string; index: number }> = [];
  let paletteSeen: number[][] = [];
  const looks: AppearanceFinding[] = [];
  let looked = 0;
  const look = async (page: PageLike, file: string, screen: AppearanceFinding['screen']) => {
    const found = (await page.evaluate(`(() => { ${PAGE_LIB} ${APPEARANCE_SCRIPT} })()`)) as Array<Pick<AppearanceFinding, 'kind' | 'items'>>;
    looks.push(...found.map((f) => ({ page: file, screen, ...f })));
    looked++;
  };

  // Pages are independent, so they are inspected side by side.
  await Promise.all(pages.map(async (file) => {
    const { page, errors, dialogs, status } = await open(file);
    try {
      if (status !== 200) {
        add('page_loads', file, false, `${file} did not load (HTTP ${status})`);
        return;
      }
      add('page_loads', file, true, 'HTTP 200');
      report.pagesTested.push(file);

      const audit = (await page.evaluate(`(() => { ${PAGE_LIB}
        const main = document.querySelector('main') || document.body;
        const words = (main.innerText || '').trim().split(/\\s+/).filter(Boolean).length;
        const empty = [];
        for (const sel of ['nav', 'footer', 'main', 'section', '.hero']) {
          for (const el of document.querySelectorAll(sel)) {
            const dynamic = el.id || el.querySelector('[id]');
            if (!el.textContent.trim() && !el.querySelector('img,svg,input,canvas,video') && !(sel === 'section' && dynamic)) empty.push('Empty <' + el.tagName.toLowerCase() + '>' + (el.className ? ' .' + String(el.className).split(' ')[0] : ''));
          }
        }
        const rgb = (c) => { const m = c.match(/[\\d.]+/g); return m && (m.length < 4 || Number(m[3]) > 0.2) ? m.slice(0, 3).map(Number) : null; };
        const seen = {};
        for (const el of Array.from(document.querySelectorAll('body, body *')).slice(0, 1500)) {
          if (!visible(el)) continue;
          const s = getComputedStyle(el);
          for (const c of [s.backgroundColor, s.color, s.borderTopColor, ...(s.backgroundImage.match(/rgba?\\([^)]*\\)/g) || [])]) { const v = rgb(c); if (v) seen[v.join(',')] = v; }
        }
        // Text in (nearly) the colour of its background is invisible to a visitor.
        const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const backdrop = (el) => {
          for (let e = el; e; e = e.parentElement) {
            const s = getComputedStyle(e);
            if (s.backgroundImage !== 'none' || (e !== el && s.position === 'absolute')) return null;
            const m = s.backgroundColor.match(/[\\d.]+/g);
            if (m && (m.length < 4 || Number(m[3]) > 0.9)) return { rgb: m.slice(0, 3).map(Number), from: e };
          }
          return { rgb: [255, 255, 255], from: document.body };
        };
        const unreadable = [];
        const fixes = [];
        const simple = (e) => { const c = Array.from(e.classList).find((n) => /^[\\w-]+$/.test(n)); return /^[\\w-]+$/.test(e.id) ? '#' + e.id : e.tagName.toLowerCase() + (c ? '.' + c : ''); };
        for (const el of document.querySelectorAll('h1,h2,h3,h4,p,a,button,li,label,span,td,th')) {
          if (!visible(el) || el.disabled || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const behind = backdrop(el);
          const fg = rgb(getComputedStyle(el).color);
          if (!behind || !fg) continue;
          const bg = behind.rgb;
          const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
          if ((hi + 0.05) / (lo + 0.05) >= 2) continue;
          // A bare "button" may look different elsewhere, so name the part of the page it is in.
          const part = behind.from === el ? el.parentElement?.closest('[id], [class], form, header, footer, main') : behind.from;
          fixes.push({ selector: (part && part !== document.body ? simple(part) + ' ' : '') + simple(el), color: lum(bg) < 0.18 ? '#ffffff' : '#1a1a1a' });
          unreadable.push('"' + label(el) + '" (' + el.tagName.toLowerCase() + ' in ' + (el.closest('section,header,footer,nav')?.className || 'page') + ', rgb(' + fg + ') on rgb(' + bg + '))');
        }
        // Text that starts or ends outside the window is cut off. Wholly hidden skip links are fine.
        const cut = Array.from(document.querySelectorAll('h1,h2,h3,p,a,button,label,li')).filter((el) => {
          if (!visible(el) || !el.textContent.trim() || getComputedStyle(el).position === 'fixed') return false;
          const range = document.createRange(); range.selectNodeContents(el);
          const r = range.getBoundingClientRect();
          return (r.left < -4 && r.right > 0) || (r.right > innerWidth + 4 && r.left < innerWidth);
        }).map((el) => '"' + label(el) + '"');
        return {
          cut: Array.from(new Set(cut)).slice(0, 4),
          controls: Array.from(document.querySelectorAll('input, select, textarea, button, canvas')).filter((el) => visible(el) && !el.closest('nav, header')).length,
          fixes, unreadable,
          words, empty: Array.from(new Set(empty)),
          heading: Boolean(document.querySelector('h1, h2')),
          broken: Array.from(document.images).filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src') || '(no src)'),
          links: Array.from(document.querySelectorAll('a[href]')).map((a) => a.href),
          navLinks: document.querySelectorAll('nav a[href], header a[href]').length,
          cards: document.querySelectorAll('.product-card, [data-product], .product, .card[data-category], article.product, .product-item').length,
          forms: Array.from(document.forms).filter((f) => f.querySelector('textarea, input[type="email"]')).length,
          colors: Object.values(seen),
        };
      })()`)) as { cut: string[]; controls: number; fixes: Array<{ selector: string; color: string }>; unreadable: string[]; words: number; empty: string[]; heading: boolean; broken: string[]; links: string[]; navLinks: number; cards: number; forms: number; colors: number[][] };

      const isApp = features.has('todo_list');
      // A shop, a form or a calculator is content in its own right, even with few words.
      const thin = audit.words < (isApp || audit.cards > 0 || audit.forms > 0 || audit.controls > 1 ? 3 : 25) || !audit.heading;
      add('page_content', file, audit.empty.length === 0 && !thin, audit.empty.length > 0 ? audit.empty.join(', ') : thin ? `Too little content (${audit.words} words${audit.heading ? '' : ', no heading'})` : `${audit.words} words`);
      report.emptySections.push(...audit.empty.map((e) => (pages.length > 1 ? `${file}: ${e}` : e)));
      add('readable_text', file, audit.unreadable.length === 0, audit.unreadable.length === 0 ? 'All text stands out from its background' : `Text cannot be read against its background: ${audit.unreadable.slice(0, 4).join('; ')}`);
      for (const fix of audit.fixes) if (!report.contrastFixes?.some((f) => f.selector === fix.selector)) (report.contrastFixes ??= []).push(fix);
      add('images', file, audit.broken.length === 0, audit.broken.length === 0 ? 'All images loaded' : `Broken image: ${audit.broken.join(', ')}`);
      report.brokenImages.push(...audit.broken);
      paletteSeen = paletteSeen.concat(audit.colors);
      catalogueSize.set(file, audit.cards);
      for (let i = 0; i < audit.forms; i++) formPages.push({ file, index: i });
      linkedFrom.set(file, audit.links.filter((l) => l.startsWith(baseUrl)).map((l) => l.slice(baseUrl.length).split(/[?#]/)[0] || 'index.html'));

      if (screenshotDir) {
        const shot = path.join(screenshotDir, `${file.replace(/\.html?$/i, '').replace(/[^\w-]/g, '_')}-desktop.png`);
        await page.screenshot({ path: shot, fullPage: true });
        report.screenshots.push(shot);
      }

      await look(page, file, 'desktop');

      // Links styled as actions and plain buttons must do something when clicked.
      const dead = await findDeadButtons(page, dialogs, baseUrl + file, features);
      if (dead.dead.length > 0) (report.deadButtons ??= []).push(...dead.dead.map((l) => ({ page: file, label: l })));
      add('buttons', file, dead.dead.length === 0, dead.dead.length === 0 ? `${dead.tested} button(s) respond` : `Button(s) do nothing when clicked: ${dead.dead.map((d) => `"${d}"`).join(', ')}`);
      if (features.has('interactive_elements')) {
        add('interactive_elements', file, dead.responsive > 0 ? true : null, dead.responsive > 0 ? `${dead.responsive} control(s) changed the page: ${dead.names.slice(0, 4).join(', ')}` : 'No interactive control on this page');
      }

      await page.goto(baseUrl + file, { waitUntil: 'load', timeout: 15_000 * patience });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(80);
      const overflow = (await page.evaluate(`(() => {
        const w = window.innerWidth;
        // overflow-x:hidden hides the scrollbar, not the clipped content, so measure elements as well.
        const wide = Array.from(document.querySelectorAll('body *')).filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.right <= w + 8 || r.left >= w) return false;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return false;
          return getComputedStyle(el).position !== 'fixed';
        }).slice(0, 3).map((el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''));
        return { scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > w + 8, wide };
      })()`)) as { scroll: boolean; wide: string[] };
      await look(page, file, 'phone');
      if (audit.cut.length > 0) add('responsive', file, false, `Text is cut off at the edge of a desktop window (1280px): ${audit.cut.join(', ')}`);
      const overflows = overflow.scroll || overflow.wide.length > 0;
      if (overflows) report.mobileOverflow = true;
      add('responsive', file, !overflows, overflows ? `Mobile viewport (390px) has horizontal overflow${overflow.wide.length > 0 ? ` from ${overflow.wide.join(', ')}` : ''}` : 'Fits 390px');
      if (pages.length > 1) {
        const menu = (await page.evaluate(`(async () => { ${PAGE_LIB}
          const targets = ${JSON.stringify(pages.filter((p) => p !== file))};
          const reachable = () => targets.filter((t) => Array.from(document.querySelectorAll('a[href]')).some((a) => a.getAttribute('href').replace(/^\\.?\\//, '') === t && a.closest('nav, header') && visible(a)));
          if (reachable().length === targets.length) return { ok: true, how: 'links visible' };
          const button = Array.from(document.querySelectorAll('header button, nav button')).find(visible);
          if (!button) return { ok: false, how: 'the links are hidden and there is no menu button' };
          button.click();
          await tick(400);
          const ok = reachable().length === targets.length;
          button.click();
          await tick(400);
          return { ok, how: ok ? 'menu button opens the links' : 'the menu button does not show the links' };
        })()`)) as { ok: boolean; how: string };
        add('mobile_navigation', file, menu.ok, menu.ok ? menu.how : `On a phone (390px) ${menu.how}`);
      }
      else {
        // A page on its own can have a menu as well, with links to its sections.
        const menu = (await page.evaluate(`(async () => { ${PAGE_LIB}
          const button = document.getElementById('menu-toggle');
          const links = Array.from(document.querySelectorAll('#site-nav a[href]'));
          if (!button || links.length === 0) return null;
          if (!visible(button)) return links.every(visible);
          button.click();
          await tick(400);
          const ok = links.every(visible);
          button.click();
          return ok;
        })()`)) as boolean | null;
        if (menu !== null) add('mobile_navigation', file, menu, menu ? 'The menu shows its links' : 'On a phone (390px) the menu button does not show the links');
      }
      if (screenshotDir) {
        const shot = path.join(screenshotDir, `${file.replace(/\.html?$/i, '').replace(/[^\w-]/g, '_')}-mobile.png`);
        await page.screenshot({ path: shot, fullPage: true });
        report.screenshots.push(shot);
      }
      const unique = Array.from(new Set(errors));
      add('runtime_errors', file, unique.length === 0, unique.length === 0 ? 'No script errors' : unique.map((e) => `Console error: ${e}`).join('; '));
      report.consoleErrors.push(...unique);
    } finally {
      await page.close();
    }
  }));
  const pageOrder = (f: string) => pages.indexOf(f);
  // What is wrong on a desktop as well is not repeated for the phone.
  if (looked === pages.length * 2) {
    report.appearance = looks
      .filter((l) => l.screen === 'desktop' || !looks.some((d) => d.screen === 'desktop' && d.page === l.page && d.kind === l.kind))
      .sort((a, b) => pageOrder(a.page) - pageOrder(b.page) || a.screen.localeCompare(b.screen));
  }
  report.pagesTested.sort((a, b) => pageOrder(a) - pageOrder(b));
  report.checks.sort((a, b) => pageOrder(a.page) - pageOrder(b.page));
  formPages.sort((a, b) => pageOrder(a.file) - pageOrder(b.file) || a.index - b.index);

  if (pages.length > 1) {
    for (const file of report.pagesTested) {
      const missing = pages.filter((p) => p !== file && !(linkedFrom.get(file) || []).includes(p));
      if (missing.length > 0) {
        add('navigation', file, false, `No link from ${file} to ${missing.join(', ')}`);
        continue;
      }
      if (file !== pages[0]) {
        add('navigation', file, true, 'Links to every page');
        continue;
      }
      // Follow each link with a real click, so hidden or overlaid menus fail.
      const failures: string[] = [];
      await Promise.all(pages.filter((p) => p !== file).map(async (target) => {
        const { page } = await open(file);
        try {
          const link = page.locator(`a[href="${target}"], a[href="./${target}"], a[href="/${target}"]`).filter({ visible: true }).first();
          await link.click({ timeout: 3000 * patience });
          await page.waitForTimeout(120);
          if (!page.url().split(/[?#]/)[0].endsWith(`/${target}`)) failures.push(`clicking the link to ${target} led to ${page.url().slice(baseUrl.length) || 'index.html'}`);
        } catch {
          failures.push(`the link to ${target} cannot be clicked`);
        } finally {
          await page.close();
        }
      }));
      add('navigation', file, failures.length === 0, failures.length === 0 ? `Clicked through to ${pages.length - 1} page(s)` : failures.join('; '));
    }
  }

  if (options.palette && options.palette.length > 0 && report.pagesTested.length > 0) {
    const missing = options.palette.filter(({ hex }) => {
      const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return !paletteSeen.some((c) => Math.hypot(c[0] - want[0], c[1] - want[1], c[2] - want[2]) <= 70);
    });
    add('palette', pages[0], missing.length === 0, missing.length === 0 ? `Rendered palette includes ${options.palette.map((p) => p.name).join(', ')}` : `Requested colour(s) not visible on any page: ${missing.map((m) => `${m.name} (${m.hex})`).join(', ')}`);
  }

  if (features.has('interactive_elements') && !report.checks.some((c) => c.id === 'interactive_elements' && c.status === 'passed')) {
    if (features.has('contact_form')) {
      // A working form is an interactive element; its own check decides.
      report.checks = report.checks.filter((c) => c.id !== 'interactive_elements');
    } else {
      report.checks = report.checks.filter((c) => c.id !== 'interactive_elements');
      add('interactive_elements', pages[0], false, 'No control on any page changes anything visible when used');
    }
  } else {
    report.checks = report.checks.filter((c) => !(c.id === 'interactive_elements' && c.status === 'not_executed'));
  }

  // A form nobody asked for must work as well: a visitor cannot tell which one was requested.
  if (features.has('contact_form') || formPages.length > 0) await testForms(open, formPages, add);
  if (features.has('todo_list')) await testTodo(open, pages[0], add);
  if (features.has('product_catalogue') || features.has('shopping_cart') || features.has('category_filter')) {
    const shop = [...catalogueSize.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? pages[0];
    await testShop(open, shop, features, options.minProducts ?? 2, add, report);
  }

  await context.close();
  const failed = report.checks.filter((c) => c.status === 'failed');
  report.failures = failed.map((c) => (pages.length > 1 ? `[${c.page}] ${c.detail}` : c.detail));
  report.passed = failed.length === 0 && report.pagesTested.length === pages.length && report.checks.every((c) => c.status === 'passed');
  report.status = report.passed ? 'passed' : 'failed';
  report.notes = `${report.checks.filter((c) => c.status === 'passed').length}/${report.checks.length} browser checks passed on ${report.pagesTested.length} page(s) at desktop and mobile widths.`;
  report.durationMs = Date.now() - startedAt;
  return report;
}

type AddCheck = (id: QaCheckId, page: string, ok: boolean | null, detail: string) => void;
type OpenPage = (file: string) => Promise<{ page: PageLike; errors: string[]; dialogs: string[]; status: number }>;

const EMPTY_ALERT = /\b(?:clicked|pressed|button)\b/i;

async function findDeadButtons(
  page: PageLike,
  dialogs: string[],
  url: string,
  features: ReadonlySet<SiteFeature>,
): Promise<{ tested: number; dead: string[]; responsive: number; names: string[] }> {
  // Controls with a dedicated test are left to it: "All" is a no-op until a filter is active.
  const skip = [
    '[disabled]', 'form [type="submit"]', 'form button:not([type])', '[type="reset"]',
    ...(features.has('category_filter') ? ['.filter-btn', '.category-btn', '[data-filter]', 'button[data-category]'] : []),
    ...(features.has('shopping_cart') || features.has('checkout') ? ['#cart *', '.cart *', '[id*="checkout"]', '[class*="checkout"]', '[id*="cart"]', '[class*="cart"]'] : []),
    ...(features.has('todo_list') ? ['.filter-btn', '[data-filter]', '[id*="clear"]', '[class*="clear"]', '[id*="add"]', '[class*="add"]'] : []),
  ].join(', ');
  const probe = `(async () => { ${PAGE_LIB}
    const state = () => document.documentElement.outerHTML + '|' + scrollY + '|' + location.hash + '|' + JSON.stringify({ ...localStorage }) + '|' + Array.from(document.querySelectorAll('details')).map((d) => d.open).join();
    const all = Array.from(document.querySelectorAll('button, [role="button"], summary, input[type="button"]')).filter((b) => visible(b) && !b.matches(${JSON.stringify(skip)})).slice(0, 25);
    const out = [];
    for (let i = 0; i < all.length; i++) {
      const b = all[i];
      if (!visible(b)) continue;
      const name = label(b);
      if (ONLY && !ONLY.includes(name)) continue;
      const before = state();
      b.click();
      await tick(60);
      out.push({ name, changed: state() !== before });
    }
    return out;
  })()`;
  const run = async (only: string[] | null): Promise<Array<{ name: string; changed: boolean }>> => {
    const before = dialogs.length;
    try {
      const res = (await page.evaluate(probe.replace(/ONLY/g, JSON.stringify(only)))) as Array<{ name: string; changed: boolean }>;
      // A pop-up counts only if it says something: 'Button clicked!' is a dead button with a label.
      const said = dialogs.slice(before).join(' ');
      if (said && res.length === 1) res[0].changed ||= !EMPTY_ALERT.test(said) && !UNIMPLEMENTED.test(said) && !said.toLowerCase().includes(res[0].name.toLowerCase());
      return res;
    } catch {
      return (only || ['(navigating control)']).map((name) => ({ name, changed: true })); // The click left the page.
    }
  };
  const firstPass = await run(null);
  const dead: string[] = [];
  for (const r of firstPass.filter((x) => !x.changed)) {
    // Second chance alone on a fresh page: an earlier click may have consumed the effect or shown a dialog.
    await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
    const again = await run([r.name]);
    if (!again.some((a) => a.changed)) dead.push(r.name);
  }
  const alive = firstPass.filter((x) => x.changed).map((x) => x.name);
  return { tested: firstPass.length, dead: Array.from(new Set(dead)), responsive: alive.length, names: alive };
}

const UNIMPLEMENTED = /not\s+(?:yet\s+)?implemented|todo\b|coming\s+soon|placeholder|unavailable/i;

async function testForms(open: OpenPage, formPages: Array<{ file: string; index: number }>, add: AddCheck): Promise<void> {
  if (formPages.length === 0) {
    add('contact_form', 'contact.html', false, 'No form with an email or message field was found on any page');
    return;
  }
  await Promise.all(formPages.map((f) => testForm(open, f.file, f.index, add)));
}

async function testForm(open: OpenPage, file: string, index: number, add: AddCheck): Promise<void> {
  const attempt = async (values: 'empty' | 'bad_email' | 'valid') => {
    const { page, dialogs, errors } = await open(file);
    try {
      const url = page.url();
      const res = (await page.evaluate(`(async () => { ${PAGE_LIB}
        const form = Array.from(document.forms).filter((f) => f.querySelector('textarea, input[type="email"]'))[${index}];
        if (!form || !visible(form)) return { error: 'The form is not visible' };
        const btn = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
        if (!btn) return { error: 'The form has no submit button' };
        const mode = ${JSON.stringify(values)};
        for (const el of form.elements) {
          if (!el.name && !el.id) continue;
          if (['submit', 'button', 'hidden', 'reset', 'fieldset'].includes(el.type)) continue;
          if (mode === 'empty') continue;
          if (el.type === 'checkbox' || el.type === 'radio') { el.checked = true; }
          else if (el.tagName === 'SELECT') { const o = Array.from(el.options).find((x) => x.value && !x.disabled); if (o) el.value = o.value; }
          else {
            const hint = (el.name + ' ' + el.id + ' ' + el.type).toLowerCase();
            el.value = /mail/.test(hint) ? (mode === 'valid' ? 'visitor@example.com' : 'not-an-email')
              : /phone|tel/.test(hint) ? '0771234567' : el.type === 'number' ? (el.min || '2')
              : el.type === 'date' ? '2030-01-15' : el.type === 'time' ? '10:30' : el.type === 'url' ? 'https://example.com'
              : el.tagName === 'TEXTAREA' ? 'This is a test enquiry about your services, please reply.' : 'Test Visitor';
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const text = () => document.body.innerText;
        const before = text();
        btn.click();
        await tick(1300);
        const after = text();
        const seen = new Set(before.split('\\n').map((s) => s.trim()));
        return { fresh: after.split('\\n').map((s) => s.trim()).filter((s) => s && !seen.has(s)).join(' ').slice(0, 300) };
      })()`).catch(() => ({ navigated: true }))) as { error?: string; fresh?: string; navigated?: boolean };
      const left = Boolean(res.navigated) || page.url().split(/[?#]/)[0] !== url.split(/[?#]/)[0] || /\?/.test(page.url());
      return { ...res, left, message: `${dialogs.join(' ')} ${res.fresh ?? ''}`.trim(), errors };
    } finally {
      await page.close();
    }
  };
  const CONFIRMS = /thank|success|sent|received|submitted|confirm|get\s+back|in\s+touch|recorded/i;
  const REJECTS = /please|required|invalid|must|enter\s+(?:a|your)|cannot|error|missing/i;

  const [valid, empty, badEmail] = await Promise.all([attempt('valid'), attempt('empty'), attempt('bad_email')]);
  if (valid.error) return add('contact_form', file, false, valid.error);
  if (valid.left) return add('contact_form', file, false, 'Submitting the form reloads or leaves the page instead of confirming (the submit event is not handled)');
  if (UNIMPLEMENTED.test(valid.message)) return add('contact_form', file, false, `Form submission is unimplemented ("${valid.message.slice(0, 80)}")`);
  if (!CONFIRMS.test(valid.message)) return add('contact_form', file, false, valid.message ? `A valid submission is not confirmed; it shows "${valid.message.slice(0, 100)}"` : 'A valid submission shows no visible confirmation');
  for (const mode of ['empty', 'bad_email'] as const) {
    const bad = mode === 'empty' ? empty : badEmail;
    const what = mode === 'empty' ? 'an empty form' : 'an invalid email address';
    if (bad.left) return add('contact_form', file, false, `Submitting ${what} leaves the page instead of being rejected`);
    if (CONFIRMS.test(bad.message) && !REJECTS.test(bad.message)) return add('contact_form', file, false, `The form accepts ${what}`);
  }
  add('contact_form', file, true, `Rejects empty and invalid input; confirms a valid one with "${valid.message.slice(0, 80)}"`);
}

async function testTodo(open: OpenPage, file: string, add: AddCheck): Promise<void> {
  const { page } = await open(file);
  try {
    const res = (await page.evaluate(`(async () => { ${PAGE_LIB}
      const input = Array.from(document.querySelectorAll('input[type="text"], input:not([type]), textarea')).find(visible);
      if (!input) return 'No text field for a new task';
      const submit = async (text) => {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const btn = (input.form || document).querySelector('button[type="submit"], #add-btn, #add-task, .add-btn, form button') || Array.from(document.querySelectorAll('button')).find((b) => /add|\\+/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        await tick(80);
        return true;
      };
      const rows = (text) => Array.from(document.querySelectorAll('li, [class*="item"], [class*="task"], tr')).filter((el) => visible(el) && (el.textContent || '').includes(text) && !Array.from(el.children).some((c) => c.matches('li, tr') && c.textContent.includes(text)));
      if (!(await submit('Buy milk 7291'))) return 'No button to add a task';
      if (rows('Buy milk 7291').length === 0) return 'Adding a task does not show it in the list';
      await submit('Call Sam 4410');
      if (rows('Buy milk 7291').length === 0 || rows('Call Sam 4410').length === 0) return 'Adding a second task loses the first one';
      const count = document.querySelectorAll('li').length;
      await submit('   ');
      if (document.querySelectorAll('li').length > count) return 'An empty task is accepted';
      const row = rows('Buy milk 7291')[0];
      const toggle = row.querySelector('input[type="checkbox"]') || Array.from(row.querySelectorAll('button')).find((b) => /done|complete|check|✓|✔/i.test((b.textContent || '') + b.className)) || row.querySelector('span, label') || row;
      const look = () => { const r = rows('Buy milk 7291')[0]; if (!r) return 'gone'; const deco = Array.from(r.querySelectorAll('*')).concat(r).map((e) => getComputedStyle(e).textDecorationLine + getComputedStyle(e).opacity).join(); return r.className + deco + (r.querySelector('input[type="checkbox"]')?.checked ?? ''); };
      const before = look();
      toggle.click();
      await tick(80);
      if (look() === before) return 'Marking a task as done changes nothing';
      const target = rows('Buy milk 7291')[0];
      if (target) {
        const del = Array.from(target.querySelectorAll('button, [role="button"], .delete, .remove')).find((b) => /delete|remove|×|✕|✖|🗑|x$/i.test((b.getAttribute('aria-label') || '') + ' ' + b.className + ' ' + (b.textContent || '').trim()));
        if (!del) return 'No control to delete a task';
        del.click();
        await tick(400);
        if (rows('Buy milk 7291').length > 0) return 'Deleting a task does not remove it';
      }
      if (rows('Call Sam 4410').length === 0) return 'Deleting one task also removes another';
      return '';
    })()`)) as string;
    add('todo_list', file, res === '', res || 'Added two tasks, rejected an empty one, completed and deleted one; the other stayed');
  } finally {
    await page.close();
  }
}

async function testShop(
  open: OpenPage,
  file: string,
  features: ReadonlySet<SiteFeature>,
  minProducts: number,
  add: AddCheck,
  report: BrowserQaReport,
): Promise<void> {
  const { page, dialogs } = await open(file);
  const ic = report.interactionChecks;
  try {
    const cat = (await page.evaluate(`(() => { ${CATALOGUE_LIB}
      const ps = getProducts();
      return { count: ps.length, ids: ps.map(getId), prices: ps.map(getPrice) };
    })()`)) as { count: number; ids: string[]; prices: number[] };
    ic.productCount = cat.count;
    ic.hasProducts = cat.count > 0;
    const badId = cat.ids.some((i) => !i) || new Set(cat.ids).size !== cat.ids.length;
    const catalogueIssue =
      cat.count < minProducts ? `Expected at least ${minProducts} visible products, observed ${cat.count}`
      : badId ? `Products need unique data-id values, observed ${JSON.stringify(cat.ids)}`
      : cat.prices.some((p) => !(p > 0)) ? 'Some products have no readable price' : '';
    add('product_catalogue', file, !catalogueIssue, catalogueIssue || `${cat.count} products with unique ids and prices`);

    if (features.has('category_filter')) {
      const issue = (await page.evaluate(`(async () => { ${CATALOGUE_LIB}
        const key = (b) => (b.getAttribute('data-category') || b.getAttribute('data-filter') || b.textContent || '').trim().toLowerCase();
        const btns = Array.from(document.querySelectorAll('[data-category], .filter-btn, .category-btn, [data-filter]')).filter((el) => !el.closest(CARD) && el.tagName !== 'SECTION' && visible(el));
        if (btns.length < 2) return 'Expected at least 2 category filter buttons, observed ' + btns.length;
        const all = btns.find((b) => /^(all|everything)\\b/i.test(key(b)));
        if (!all) return 'No "All" button to reset the category filter';
        const cats = new Set(getProducts().map(getCategory).filter(Boolean));
        if (cats.size < 2) return 'Products need data-category values from at least 2 categories';
        const before = getProducts().length;
        for (const b of btns.filter((x) => x !== all)) {
          b.click();
          await tick(500);
          const shown = getProducts();
          if (shown.length === 0) return 'Category filter "' + key(b) + '" showed 0 matching products';
          if (shown.length >= before) return 'Category filter "' + key(b) + '" was a no-op (still ' + shown.length + ' products)';
          const wrong = shown.filter((p) => getCategory(p) !== key(b));
          if (wrong.length > 0) return 'Category filter "' + key(b) + '" left ' + wrong.length + ' unrelated product(s) visible';
          all.click();
          await tick(500);
          if (getProducts().length !== before) return 'Selecting All did not restore the full catalogue (expected ' + before + ', observed ' + getProducts().length + ')';
        }
        return '';
      })()`)) as string;
      ic.filterTested = issue === '';
      add('category_filter', file, issue === '', issue || 'Each category shows only its own products and All restores the catalogue');
    }

    if (features.has('shopping_cart')) {
      const r = (await page.evaluate(`(async () => { ${CATALOGUE_LIB}
        const out = { add: '', qty: null, remove: null, before: 0, after: 0 };
        const [p1, p2] = getProducts();
        const b1 = p1 && addButton(p1), b2 = p2 && addButton(p2);
        if (!b1 || !b2) { out.add = 'Expected at least 2 products with Add to Cart buttons'; return out; }
        if (!getId(p1) || !getId(p2) || getId(p1) === getId(p2)) { out.add = 'Products missing unique ids, so cart lines cannot be told apart'; return out; }
        const want = getPrice(p1) + getPrice(p2);
        out.before = Math.max(0, readCount());
        b1.click(); await tick(); b2.click(); await tick();
        out.after = readCount() >= 0 ? readCount() : entries().length;
        if (Number.isNaN(readTotal())) out.add = 'No cart total element (#cart-total) found';
        else if (out.after !== out.before + 2) out.add = 'Cart count after adding 2 products: expected ' + (out.before + 2) + ', observed ' + out.after;
        else if (entries().length !== 2) out.add = 'Expected 2 separate cart lines, observed ' + entries().length;
        else if (Math.abs(readTotal() - want) > 0.05) out.add = 'Cart total after adding 2 products: expected ' + want.toFixed(2) + ', observed ' + readTotal().toFixed(2);
        const toggle = Array.from(document.querySelectorAll('#cart-btn, #cartBtn, .cart-btn, [data-cart-toggle], #cart-toggle, .cart-toggle')).find(visible);
        const panel = first('#cart-items, .cart-items');
        if (toggle && panel && !visible(panel)) { toggle.click(); await tick(350); }
        const plus = cartControl(/^(\\+|increase.*)$/i, ['qty-plus', 'increase-qty', 'quantity-plus', 'increase']);
        const t0 = readTotal(), c0 = readCount();
        if (!plus) out.qty = 'Quantity increment (+) control missing in cart';
        else {
          plus.click(); await tick();
          const d = readTotal() - t0;
          const unit = [getPrice(p1), getPrice(p2)];
          if (!unit.some((u) => Math.abs(d - u) <= 0.05)) out.qty = 'Increasing quantity changed the total by ' + d.toFixed(2) + ', expected ' + unit.map((u) => u.toFixed(2)).join(' or ');
          else if (c0 >= 0 && readCount() !== c0 + 1) out.qty = 'Increasing quantity did not raise the cart count by 1';
          else {
            const minus = cartControl(/^(-|−|–|decrease.*)$/i, ['qty-minus', 'decrease-qty', 'quantity-minus', 'decrease']);
            if (!minus) out.qty = 'Quantity decrement (-) control missing in cart';
            else { minus.click(); await tick(); out.qty = Math.abs(readTotal() - t0) > 0.05 ? 'Decreasing quantity did not restore the total (' + t0.toFixed(2) + ' vs ' + readTotal().toFixed(2) + ')' : ''; }
          }
        }
        const e1 = entries().length, t1 = readTotal();
        const rm = cartControl(/remove|delete|^×$|^✕$/i, ['remove-item', 'remove-btn', 'cart-remove']);
        if (!rm) out.remove = 'Remove item button missing in cart';
        else {
          rm.click(); await tick(350);
          if (entries().length !== e1 - 1) out.remove = 'Removing an item did not reduce the cart lines (before ' + e1 + ', after ' + entries().length + ')';
          else if (!(readTotal() < t1)) out.remove = 'Removing an item did not reduce the total';
          else out.remove = '';
        }
        return out;
      })()`)) as { add: string; qty: string | null; remove: string | null; before: number; after: number };
      ic.cartCountBefore = r.before;
      ic.cartCountAfter = r.after;
      ic.cartTested = r.add === '';
      ic.quantityTested = r.qty === '';
      ic.removeTested = r.remove === '';
      add('cart_add', file, r.add === '', r.add || `Two products added as separate lines with the exact total (count ${r.before} to ${r.after})`);
      add('cart_quantity', file, r.qty === null ? null : r.qty === '', r.qty ?? 'Not reached: adding to the cart failed first');
      if (r.qty === '') report.checks[report.checks.length - 1].detail = 'Quantity + and − change the total by exactly one unit price';
      add('cart_remove', file, r.remove === null ? null : r.remove === '', r.remove ?? 'Not reached: adding to the cart failed first');
      if (r.remove === '') report.checks[report.checks.length - 1].detail = 'Removing a line lowers the line count and total';
    }

    if (features.has('checkout')) {
      dialogs.length = 0;
      const c = (await page.evaluate(`(async () => { ${CATALOGUE_LIB}
        if (entries().length === 0) { const p = getProducts()[0]; const b = p && addButton(p); if (b) { b.click(); await tick(); } }
        const btn = Array.from(document.querySelectorAll('#checkout-btn, .checkout-btn, button, a')).find((b) => /check\\s*out|place\\s*order/i.test(b.textContent || ''));
        if (!btn) return { clicked: false, fresh: '' };
        const had = entries().length;
        const seen = new Set(document.body.innerText.split('\\n').map((s) => s.trim()));
        btn.click();
        await tick(400);
        const form = Array.from(document.forms).find((f) => visible(f) && /check|order|pay|ship/i.test(f.id + f.className));
        if (form) {
          for (const el of form.elements) if (el.name || el.id) { if (el.type === 'email') el.value = 'visitor@example.com'; else if (/^(text|tel|)$/.test(el.type) || el.tagName === 'TEXTAREA') el.value = 'Test 12345'; }
          (form.querySelector('[type="submit"], button') || btn).click();
          await tick(400);
        }
        const fresh = document.body.innerText.split('\\n').map((s) => s.trim()).filter((s) => s && !seen.has(s)).join(' ').slice(0, 300);
        return { clicked: true, fresh, had, left: entries().length };
      })()`).catch(() => ({ clicked: true, fresh: '', navigated: true }))) as { clicked: boolean; fresh: string; navigated?: boolean };
      const said = `${dialogs.join(' ')} ${c.fresh}`.trim();
      const ok = c.clicked && !UNIMPLEMENTED.test(said) && /thank|success|confirm|placed|complete|received|order\s*(?:#|number)/i.test(said);
      ic.checkoutTested = ok;
      add('checkout', file, ok,
        !c.clicked ? 'Checkout button not found'
        : UNIMPLEMENTED.test(said) ? `Checkout is unimplemented ("${said.slice(0, 80)}")`
        : ok ? `Order confirmed: "${said.slice(0, 80)}"`
        : 'Checkout shows no order confirmation');
    }
  } finally {
    await page.close();
  }
}
