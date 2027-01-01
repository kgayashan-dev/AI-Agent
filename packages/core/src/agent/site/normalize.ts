import path from 'node:path';
import type { ProjectPicture } from '../../types.js';
import { pageTitle } from '../spec.js';
import { navMarkup, SitePlan } from './contract.js';
import { bestPicture, showPicture, usesPicture } from './pictures.js';

/** Mechanical HTML corrections that need no judgement, so they never cost a model call. */
export function normalizeHtml(html: string, page: string, plan: SitePlan, singleFile: boolean): string {
  let out = html.trim();
  if (!/^<!doctype/i.test(out)) out = `<!DOCTYPE html>\n${out}`;
  if (!/<head[\s>]/i.test(out)) out = out.replace(/<html[^>]*>/i, (m) => `${m}\n<head>\n</head>`);

  // Nothing may load from the internet: the project has to work offline.
  out = out.replace(/[ \t]*<link\b[^>]*href=["'](?:https?:)?\/\/[^"']*["'][^>]*>\s*\n?/gi, '');
  out = out.replace(/[ \t]*<script\b[^>]*src=["'](?:https?:)?\/\/[^"']*["'][^>]*>\s*<\/script>\s*\n?/gi, '');
  // A frame with an online map cannot load offline, and a frame around a picture is a picture.
  out = out.replace(/<iframe\b[^>]*\bsrc=["']([^"']*)["'][^>]*>[\s\S]*?<\/iframe>/gi, (tag, src: string) => {
    const picture = /^(?!(?:https?:)?\/\/).*\.(?:svg|png|jpe?g|gif|webp)$/i.test(src);
    if (!picture && !/^(?:https?:)?\/\//i.test(src)) return tag;
    const map = /map/i.test(src);
    const name = tag.match(/\b(?:title|alt)=["']([^"']+)["']/i)?.[1] ?? (map ? 'Map' : 'Embedded content');
    return `<img src="${picture ? src : `assets/images/${map ? 'map' : 'embedded-content'}.svg`}" alt="${name} (illustration)">`;
  });

  if (!singleFile) {
    out = out.replace(/[ \t]*<link\b[^>]*rel=["']stylesheet["'][^>]*>\s*\n?/gi, '');
    out = out.replace(/[ \t]*<script\b[^>]*\bsrc=["'][^"']*["'][^>]*>\s*<\/script>\s*\n?/gi, '');
  }
  const head: string[] = [];
  if (!/<meta\b[^>]*charset/i.test(out)) head.push('<meta charset="UTF-8">');
  if (!/<meta\b[^>]*name=["']viewport/i.test(out)) head.push('<meta name="viewport" content="width=device-width, initial-scale=1.0">');
  if (!/<title>[^<]+<\/title>/i.test(out)) {
    out = out.replace(/<title>\s*<\/title>\s*/i, '');
    head.push(`<title>${page === plan.pages[0] ? plan.siteName : `${pageTitle(page)} | ${plan.siteName}`}</title>`);
  }
  if (!singleFile) {
    const rel = (f: string) => path.posix.relative(path.posix.dirname(page), f) || f;
    head.push(`<link rel="stylesheet" href="${rel(plan.css)}">`, `<script src="${rel(plan.js)}" defer></script>`);
  }
  if (head.length > 0) out = out.replace(/\s*<\/head>/i, `\n  ${head.join('\n  ')}\n</head>`);

  out = out.replace(/(&copy;|©)(\s*)20\d\d\b/gi, (_m, sign, gap) => `${sign}${gap}${new Date().getFullYear()}`);
  out = fixPageLinks(linkCallToAction(placeProductsId(placeFormIds(placeLateSections(out))), page, plan), plan);
  return closeDocument(out).trimEnd() + '\n';
}

/**
 * Models sometimes end a finished page without </body></html>. Inner pages copy the home page's frame, so
 * all of them would then look cut off. A page with an unclosed block really is cut off and stays as it is.
 */
function closeDocument(html: string): string {
  if (/<\/body>\s*<\/html>\s*$/i.test(html) || !/<body\b/i.test(html) || !/>\s*$/.test(html)) return html;
  const count = (re: RegExp) => (html.match(re) ?? []).length;
  const balanced = ['main', 'section', 'article', 'header', 'footer', 'nav', 'div', 'form', 'ul', 'p', 'a', 'button', 'script', 'style']
    .every((tag) => count(new RegExp(`<${tag}\\b`, 'gi')) === count(new RegExp(`</${tag}\\s*>`, 'gi')));
  return balanced ? `${html.replace(/\s*<\/(?:body|html)>/gi, '').trimEnd()}\n</body>\n</html>` : html;
}

/**
 * Models often put a form's id on the section around it. The script and the browser test both need
 * it on the form itself, and moving an attribute needs no judgement.
 */
function placeFormIds(html: string): string {
  const FORMS: Array<[id: string, field: RegExp]> = [['contact-form', /type=["']email["']|<textarea/i], ['todo-form', /id=["']todo-input["']/i]];
  let out = html;
  for (const [id, field] of FORMS) {
    if (new RegExp(`<form\\b[^>]*\\bid=["']${id}["']`, 'i').test(out)) continue;
    const form = Array.from(out.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)).find((m) => field.test(m[0]))?.[0];
    if (!form) continue;
    const fixed = form.replace(/^<form\b([^>]*)>/i, (_m, attrs: string) => `<form id="${id}"${attrs.replace(/\s+id=["'][^"']*["']/i, '')}>`);
    out = out.replace(form, '\u0000').replace(new RegExp(`\\s+id=["']${id}["']`, 'gi'), '').replace('\u0000', () => fixed);
  }
  return out;
}

/**
 * "Get Started" as a bare button does nothing when clicked. With no id, data attribute or form to
 * give it a behaviour, a link to the page it talks about is what was meant. `dead` names buttons that
 * a browser test has clicked without effect, so their ids and attributes lead nowhere either.
 */
export function linkCallToAction(html: string, page: string, plan: SitePlan, dead: string[] = []): string {
  if (plan.pages.length < 2) return html;
  const forms = Array.from(html.matchAll(/<form\b[\s\S]*?<\/form>/gi)).map((m) => [m.index, m.index + m[0].length]);
  return html.replace(/<button\b([^>]*)>([^<]*)<\/button>/gi, (tag, attrs: string, text: string, at: number) => {
    const phrase = /^\s*(?:(?:get (?:started|in touch|a quote)|learn more|read more|find out more|discover more|explore|browse|shop|see|view|visit|contact|call|talk|reach out|start|try)\b|(order|book|reserve|buy|join|request|subscribe|sign up|apply|donate|schedule|hire)\b)/i.exec(text);
    // Asked for by the user, ordering or booking is a feature. A link would only hide that it is missing.
    const action = phrase?.[1]?.toLowerCase();
    if (action && new RegExp(`\\b${action}`).test(plan.requested) && !plan.pages.some((p) => p.includes(action))) return tag;
    const proven = dead.includes(text.trim().replace(/\s+/g, ' ').slice(0, 40));
    if (!phrase || (!proven && /\b(?:id|data-[\w-]+|onclick|aria-(?:controls|expanded))\s*=/i.test(attrs)) || forms.some(([a, b]) => at > a && at < b)) return tag;
    const others = plan.pages.filter((p) => p !== page);
    const target = others.find((p) => slug(text).includes(slug(pageTitle(p)))) ?? (/\b(?:shop|browse)\b/i.test(text) ? others.find((p) => /product|shop|store|collection/i.test(p)) : undefined) ?? others.find((p) => /contact|book/i.test(p)) ?? others[0];
    return `<a href="${target}"${attrs.replace(/\s*\b(?:type|onclick)=(?:"[^"]*"|'[^']*')/gi, '')}>${text}</a>`;
  });
}

/** A section after the footer, often the cart, belongs at the end of the content. Overlays stay where they are. */
function placeLateSections(html: string): string {
  const main = html.search(/<\/main>/i);
  const footer = html.search(/<\/footer>/i);
  if (main < 0 || footer < main) return html;
  const late: string[] = [];
  const rest = html.slice(footer).replace(/\s*<section\b([^>]*)>(?:(?!<\/?section\b)[\s\S])*<\/section>/gi, (section, attrs: string) => {
    if (/\bhidden\b|modal|dialog|overlay|drawer|popup|toast/i.test(attrs)) return section;
    late.push(section.trim());
    return '';
  });
  if (late.length === 0) return html;
  return `${html.slice(0, main).trimEnd()}\n        ${late.join('\n        ')}\n    ${html.slice(main, footer)}${rest}`;
}

/** The element around the product cards is the catalogue, whether or not the model gave it its id. */
function placeProductsId(html: string): string {
  if (/\bid=["']products["']/i.test(html)) return html;
  return html.replace(/<(div|section|ul)\b([^>]*)>(?=\s*<(?:article|div|li)\b[^>]*class=["'][^"']*\bproduct-card\b)/i, (tag, name: string, attrs: string) =>
    (/\bid=/i.test(attrs) ? tag : `<${name} id="products"${attrs}>`));
}

const slug = (s: string) => s.toLowerCase().replace(/<[^>]*>/g, '').replace(/&amp;/g, 'and').replace(/\bus\b/g, '').replace(/[^a-z0-9]+/g, '');

/** Points "/about", "#about", "about" and "about-us.html" at the page that really exists. */
function fixPageLinks(html: string, plan: SitePlan): string {
  if (plan.pages.length < 2) return html;
  const bySlug = new Map<string, string>();
  for (const p of plan.pages) {
    bySlug.set(slug(pageTitle(p)), p);
    bySlug.set(slug(p.replace(/\.html?$/i, '')), p);
  }
  bySlug.set('home', plan.pages[0]);
  return html.replace(/<a\b([^>]*?)href=(["'])([^"']*)\2([^>]*)>([\s\S]*?)<\/a>/gi, (whole, pre, _q, href: string, post, text: string) => {
    const [target, hash] = href.split('#');
    if (/^(?:https?:|mailto:|tel:|javascript:)/i.test(href) || plan.pages.includes(target.replace(/^\.?\//, ''))) {
      return target.startsWith('/') || target.startsWith('./') ? `<a${pre}href="${target.replace(/^\.?\//, '')}${hash ? `#${hash}` : ''}"${post}>${text}</a>` : whole;
    }
    const inPage = !target && hash && new RegExp(`\\bid=["']${hash.replace(/[^\w-]/g, '')}["']`).test(html);
    if (inPage) return whole;
    const page = bySlug.get(slug(target.replace(/^.*\//, '').replace(/\.\w+$/, ''))) ?? bySlug.get(slug(hash ?? '')) ?? bySlug.get(slug(text));
    if (page) return `<a${pre}href="${page}"${post}>${text}</a>`;
    // A link to a page nobody asked for ("privacy.html") can only be dead. Call-to-action links lead
    // to the contact page or the last page; any other keeps its text without pretending to be a link.
    if (/\.\w{2,5}$/.test(target) && !/\.(?:html?|php|aspx?)$/i.test(target)) return whole;
    const action = plan.pages.find((p) => /contact/i.test(p)) ?? plan.pages[plan.pages.length - 1];
    if (/\b(?:btn|button|cta)\b/i.test(pre + post) && plan.pages.length > 1) return `<a${pre}href="${action}"${post}>${text}</a>`;
    return `<span>${text}</span>`;
  });
}

const block = (html: string, tag: string) => html.match(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'i'))?.[0];

/** Menu links to sections that the home page still has, written for the given page. */
function sectionLinks(home: string, page: string, plan: SitePlan): string[] {
  if (!plan.sectionLinks) return [];
  const nav = block(block(home, 'header') ?? home, 'nav') ?? '';
  const titles = plan.pages.map((p) => pageTitle(p).toLowerCase());
  return Array.from(nav.matchAll(/<a\b[^>]*href=["'][^"'#]*#([\w-]+)["'][^>]*>([^<]+)<\/a>/gi))
    .filter(([, id, label]) => new RegExp(`\\bid=["']${id}["']`).test(home) && !titles.includes(label.trim().toLowerCase()))
    .map(([, id, label]) => `<a href="${page === plan.pages[0] ? '' : plan.pages[0]}#${id}">${label.trim()}</a>`);
}

/** Guarantees the header navigation lists every page, on every page. */
export function ensureNavigation(html: string, page: string, plan: SitePlan, home = html): string {
  if (plan.pages.length < 2) return html;
  const header = block(html, 'header');
  const nav = block(header ?? html, 'nav');
  const markup = `<nav id="site-nav" class="site-nav" aria-label="Main">\n        ${navMarkup(plan, page, sectionLinks(home, page, plan))}\n      </nav>`;
  const toggle = '<button id="menu-toggle" class="menu-toggle" type="button" aria-controls="site-nav" aria-expanded="false" aria-label="Menu">&#9776;</button>';
  const body = (withToggle: boolean) => (withToggle ? `${toggle}\n      ${markup}` : markup);
  if (nav) {
    const clean = html.replace(/[ \t]*<button\b[^>]*id=["']menu-toggle["'][^>]*>[\s\S]*?<\/button>\s*\n?/i, '');
    return clean.replace(nav, () => body(true));
  }
  if (header) return html.replace(/<\/header>/i, `      ${body(true)}\n    </header>`);
  return html.replace(/<body[^>]*>/i, (m) => `${m}\n    <header class="site-header">\n      <a class="logo" href="${plan.pages[0]}">${plan.siteName}</a>\n      ${body(true)}\n    </header>`);
}

/** Builds an inner page from the accepted home page's shell and new main content. */
export function composePage(home: string, main: string, page: string, plan: SitePlan): string {
  const inner = extractMain(main);
  let out = /<main\b/i.test(home)
    ? home.replace(/<main\b[^>]*>[\s\S]*<\/main>/i, () => `<main>\n${inner}\n    </main>`)
    : home.replace(/(<\/header>|<body[^>]*>)[\s\S]*?(?=<footer\b|<\/body>)/i, (_m, start) => `${start}\n    <main>\n${inner}\n    </main>\n    `);
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${pageTitle(page)} | ${plan.siteName}</title>`);
  return ensureNavigation(out, page, plan, home);
}

export function extractMain(text: string): string {
  const main = text.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (main) return main[1].trim();
  const body = text.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  return (body ? body[1] : text)
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<head\b[\s\S]*?<\/head>/gi, '')
    .replace(/<\/?(?:html|body|main)\b[^>]*>/gi, '')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/i, (h) => (/<nav\b/i.test(h) ? '' : h))
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/i, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .trim();
}

export interface ImageNeed {
  file: string;
  title: string;
  variant: 'hero' | 'product' | 'category';
}

/**
 * Rewrites every image to a local SVG path and lists the files that need to exist. The artwork is
 * generated from this list, so a page can never reference a missing image.
 */
export function localizeImages(html: string, existing: ReadonlySet<string>, pictures: ProjectPicture[] = [], once = false): { html: string; needs: ImageNeed[]; copies: ProjectPicture[] } {
  const needs = new Map<string, ImageNeed>();
  const copies = new Set<ProjectPicture>();
  const seen = new Set<string>();
  const taken = new Set(pictures.filter((p) => usesPicture(html, p)).map((p) => p.file));
  let index = 0;
  const out = html.replace(/<img\b[^>]*>/gi, (tag) => {
    index++;
    const src = tag.match(/\bsrc=["']([^"']*)["']/i)?.[1] ?? '';
    const alt = tag.match(/\balt=["']([^"']*)["']/i)?.[1]?.trim() ?? '';
    if (/^data:/i.test(src)) return tag;
    const clean = src.replace(/^\.?\//, '').split(/[?#]/)[0];
    // The model may write the right name with another ending or in another folder.
    const named = pictures.find((p) => p.file === clean) ?? (existing.has(clean) ? undefined : bestPicture(alt, pictures, taken) ?? bestPicture(path.posix.basename(clean).replace(/\.\w+$/, ''), pictures, taken));
    if (named && once && seen.has(named.file)) {
      // The same photo twice on a page looks like a mistake. Something decorative takes its place.
      const file = `assets/images/pattern-${index}.svg`;
      if (!existing.has(file)) needs.set(file, { file, title: `Pattern ${index}`, variant: 'category' });
      return showPicture(tag, { file, source: '', description: '' }).replace(/\balt=(["'])[^"']*\1/i, 'alt=""');
    }
    if (named) {
      seen.add(named.file);
      taken.add(named.file);
      if (!existing.has(named.file)) copies.add(named);
      return showPicture(tag, named);
    }
    if (clean && !/^(?:https?:)?\/\//i.test(src) && existing.has(clean)) return tag;
    const remote = /^(?:https?:)?\/\//i.test(src) || !clean;
    const base = (remote ? alt || `image-${index}` : path.posix.basename(clean).replace(/\.\w+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `image-${index}`;
    const dir = remote || !clean.includes('/') || clean.includes('..') ? 'assets/images' : path.posix.dirname(clean);
    const file = `${dir}/${base}.svg`;
    if (!needs.has(file) && !existing.has(file)) {
      const hint = `${base} ${alt}`.toLowerCase();
      needs.set(file, { file, title: alt || base.replace(/-/g, ' '), variant: /hero|banner|cover/.test(hint) ? 'hero' : /product|item|shirt|dress|shoe|bag/.test(hint) ? 'product' : 'category' });
    }
    // Without a size, a phone or map-pin picture would fill the column.
    const icon = /\b(?:icon|phone|e-?mail|envelope|location|address|map-?pin|marker|clock|facebook|twitter|linkedin|instagram)\b/i.test(`${base} ${alt}`) && !/\bwidth=/i.test(tag);
    if (icon) tag = tag.replace(/<img\b/i, '<img width="48" height="48"');
    const withSrc = /\bsrc=/i.test(tag) ? tag.replace(/\bsrc=["'][^"']*["']/i, `src="${file}"`) : tag.replace(/<img\b/i, `<img src="${file}"`);
    return /\balt=/i.test(withSrc) ? withSrc : withSrc.replace(/<img\b/i, `<img alt="${base.replace(/-/g, ' ')}"`);
  });
  return { html: out, needs: [...needs.values()], copies: [...copies] };
}

const NAVIGATION_CSS = `
/* Navigation: a row on wide screens, a menu button on phones */
#menu-toggle { display: none; visibility: visible; opacity: 1; position: static; background: none; border: 0; color: inherit; font-size: 1.5rem; cursor: pointer; }
#site-nav { display: flex; visibility: visible; opacity: 1; position: static; transform: none; height: auto; max-height: none; flex-wrap: wrap; gap: 1.25rem; margin-left: 0; margin-right: 0; padding-left: 1rem; padding-right: 1rem; }
@media (max-width: 640px) {
  #menu-toggle { display: inline-block; }
  #site-nav { display: none; width: 100%; flex-direction: column; }
  #site-nav.open { display: flex; }
}
`;

/** Removes remote imports and rewrites remote or missing url(...) images in a stylesheet. */
export function normalizeCss(css: string, existing: ReadonlySet<string>, multiPage = true): string {
  const base = `*, *::before, *::after { box-sizing: border-box; }\nimg, svg, video, iframe { max-width: 100%; height: auto; }\n`;
  let out = css.replace(/@import\s+[^;]+;\s*/gi, '');
  out = out.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (m, ref: string) =>
    /^data:|^#/i.test(ref) || existing.has(ref.replace(/^\.?\//, '')) ? m : 'none');
  if (!/box-sizing\s*:\s*border-box/i.test(out)) out = base + '\n' + out;
  if (!/\bimg\b[^{}]*\{[^}]*max-width\s*:\s*100%/i.test(out)) out += '\nimg { max-width: 100%; }\n';
  // The navigation's markup comes from the application, so the rules that open and close it do too.
  // Written once; later edits by the user or the model are kept.
  if (multiPage && !/#menu-toggle/.test(out)) out += NAVIGATION_CSS;
  return out.trim() + '\n';
}
