/**
 * Moves a site made before the application had its own stylesheet to the present design. The page
 * content is rearranged into the blocks that the stylesheet knows, by rule and not by a model, so
 * no word of it can get lost.
 */
const WHOLE_LOOK = /\b(?:re-?design|re-?style|moderni[sz]e|revamp|face-?lift|make-?over)\b|\bnew\s+(?:look|design|style|layout)\b|\b(?:improve|enhance|upgrade|update|refresh|fix|polish|change)\s+(?:(?:the|its|this|my|our|overall|whole|entire|visual|current|website'?s?|site'?s?|page)\s+)*(?:ui|look|design|appearance|styling|layout)\b|\b(?:look|looks|looking)\s+(?:(?:much|more|a\s+lot|really|very|far)\s+)*(?:better|nicer|good|great|modern|professional|beautiful|premium|attractive|clean(?:er)?)\b/i;
const PART = /\b(?:button|form|menu|nav(?:igation|bar)?|header|footer|logo|card|section|gallery|picture|image|photo|title|heading|link|table|cart)s?\b/i;
const MORE = /\b(?:add|include|insert|remove|delete|replace|rename|write|create)\b/i;

/** Whether a request is about the look of the whole site, not about one part of it. */
export function wantsNewDesign(request: string): boolean {
  const sentence = request.split(/[.!?\n]+/).find((s) => WHOLE_LOOK.test(s));
  return Boolean(sentence) && !PART.test(sentence!);
}

/** Whether such a request asks for anything beyond the look. */
export const onlyNewDesign = (request: string) => wantsNewDesign(request) && !MORE.test(request);

/** A picture drawn by the application, now or in an earlier version. */
export const isArtwork = (svg: string) => /<svg[^>]*\bdata-artwork="/.test(svg) || (/<linearGradient id="bg"/.test(svg) && /<rect width="100%" height="100%" fill="url\(#bg\)"\/>/.test(svg));

/** Runs in an empty browser page. The site's own code is parsed there but never run. */
const ARRANGE = `((source) => {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const main = doc.querySelector('main');
  if (!main) return null;
  const words = () => main.textContent.replace(/\\s+/g, '');
  const sorted = (s) => [...s].sort().join('');
  const before = sorted(words());
  const pictures = main.querySelectorAll('img').length;
  const grouped = '.grid, [class*="-grid"], .cards, ul, ol, form, table, nav, .filters, [id="products"], [id="cart"]';
  const isItem = (el) => /^(DIV|ARTICLE)$/.test(el.tagName) && !el.querySelector('form, section') && el.querySelector('h2, h3, h4, img, blockquote, cite') && el.querySelector('p, h3, h4, h2');
  const alike = (a, b) => a.tagName === b.tagName && a.className === b.className;

  // Items of one kind that follow each other become cards in a grid.
  for (const parent of [main, ...main.querySelectorAll('section, div')]) {
    if (parent.closest(grouped)) continue;
    const children = [...parent.children];
    for (let i = 0; i < children.length; i++) {
      let end = i;
      while (end + 1 < children.length && isItem(children[i]) && isItem(children[end + 1]) && alike(children[i], children[end + 1])) end++;
      if (end === i) continue;
      const items = children.slice(i, end + 1);
      for (const item of items) {
        item.classList.add('card');
        const picture = item.querySelector(':scope > img');
        if (picture) item.prepend(picture);
      }
      if (parent.tagName === 'DIV' && items.length === children.length) parent.classList.add('grid');
      else {
        const grid = doc.createElement('div');
        grid.className = 'grid';
        items[0].before(grid);
        grid.append(...items);
      }
      i = end;
    }
  }

  // Text with one picture stands beside it.
  for (const section of main.querySelectorAll(':scope > section')) {
    const children = [...section.children];
    const images = children.filter((el) => el.tagName === 'IMG');
    const text = children.filter((el) => el.tagName !== 'IMG');
    if (images.length !== 1 || text.length < 2 || !text.every((el) => /^(H[1-4]|P|A|BUTTON|UL|BLOCKQUOTE)$/.test(el.tagName))) continue;
    const beside = doc.createElement('div');
    beside.append(...text);
    if (section.classList.contains('hero')) beside.className = 'hero-text';
    else if (section.classList.contains('page-hero')) continue;
    else section.classList.add('split');
    section.prepend(beside);
  }

  // Styles written into the page would compete with the new design.
  for (const el of main.querySelectorAll('[style]')) if (!/display\\s*:\\s*none/i.test(el.getAttribute('style'))) el.removeAttribute('style');
  if (sorted(words()) !== before || main.querySelectorAll('img').length !== pictures) return null;
  return main.outerHTML;
})`;

/** Arranges the main content of every page. Pages that cannot be arranged safely stay as they are. */
export async function arrangePages(pages: Map<string, string>): Promise<Map<string, string>> {
  const { chromium } = await import('playwright');
  // Without Chromium nothing can be arranged, and the tests that follow report the same problem.
  const browser = await chromium.launch({ headless: true, chromiumSandbox: process.platform !== 'linux' }).catch(() => null);
  if (!browser) return new Map();
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const tab = await context.newPage();
    const out = new Map<string, string>();
    for (const [file, html] of pages) {
      const main = (await tab.evaluate(`${ARRANGE}(${JSON.stringify(html)})`)) as string | null;
      if (!main) continue;
      const next = html.replace(/<main\b[\s\S]*<\/main>/i, () => main).replace(/\s*<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
      if (next !== html) out.set(file, next);
    }
    return out;
  } finally {
    await browser.close();
  }
}
