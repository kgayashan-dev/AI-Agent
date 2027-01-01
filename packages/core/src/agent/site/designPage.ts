import { DesignLayout, DesignReference, DesignSection, InferenceSettings, ProjectPicture, ProjectSpecification } from '../../types.js';
import type { ModelProvider } from '../../models/provider.js';
import { redactSecrets, wrapUntrustedContent } from '../../security/redactor.js';
import { buildSpecContextSummary, pageTitle } from '../spec.js';
import { navMarkup, SitePlan } from './contract.js';
import { LAYOUTS } from './design.js';

/**
 * The home page of a site that follows a design. The model only writes the texts, as JSON; the
 * application checks them and sets up the page. So the sections, their order and the number of items
 * are those the user confirmed, whatever a small model makes of them.
 */

interface ItemText {
  title: string;
  text: string;
  price: string;
  category: string;
}
export interface SectionText {
  heading: string;
  text: string;
  button: string;
  items: ItemText[];
}

/** The parts of an item each block shows. */
const ITEM_FIELDS: Partial<Record<DesignLayout, Array<[keyof ItemText, string]>>> = {
  products: [['title', 'product name'], ['price', 'a number such as 24.50'], ['category', 'one lower-case word; use two to four different ones in the section']],
  tiles: [['title', 'one to three words']],
  cards: [['title', 'two to four words'], ['text', 'one or two sentences']],
  steps: [['title', 'two to four words'], ['text', 'one sentence']],
  numbers: [['title', 'the figure, such as 12 or 98%'], ['text', 'what it counts, in one to three words']],
  quotes: [['text', 'what the customer says, one or two sentences'], ['title', 'name of the customer']],
  prices: [['title', 'name of the plan'], ['price', 'price with its period'], ['text', 'what it includes, one sentence']],
  questions: [['title', 'the question'], ['text', 'the answer, one or two sentences']],
  logos: [['title', 'made-up name']],
  gallery: [['title', 'what the picture shows, two to five words']],
};
const NEEDS_TEXT: ReadonlySet<DesignLayout> = new Set(['hero_picture', 'hero_split', 'hero_text', 'picture_left', 'picture_right', 'form', 'newsletter', 'banner', 'text']);
const NEEDS_BUTTON: ReadonlySet<DesignLayout> = new Set(['hero_picture', 'hero_split', 'hero_text', 'newsletter', 'banner']);

function sectionTask(s: DesignSection, i: number): string {
  const fields = ITEM_FIELDS[s.layout];
  const parts = [
    s.heading ? '' : '"heading": two to six words',
    NEEDS_TEXT.has(s.layout) ? `"text": ${/picture_|^text$/.test(s.layout) ? 'two or three sentences' : 'one sentence'}` : '',
    NEEDS_BUTTON.has(s.layout) ? '"button": two to four words' : '',
    fields ? `"items": exactly ${s.items}, each with ${fields.map(([k, hint]) => `"${k}" (${hint})`).join(', ')}` : '',
  ].filter(Boolean);
  return `- "${i + 1}", ${LAYOUTS[s.layout].hint}: ${parts.join(', ')}`;
}

export function contentPrompt(spec: ProjectSpecification, plan: SitePlan, design: DesignReference, open: number[], problems: string[], pictures: ProjectPicture[] = []): string {
  const seen = design.sections.map((s, i) => `${i + 1}. ${s.heading || '(no heading)'}${s.labels.length > 0 ? `: ${s.labels.join('; ')}` : ''}`).join('\n');
  return [
    `Write the texts for the home page of the website "${plan.siteName}". The page is laid out already; only the words are missing.`,
    buildSpecContextSummary(spec),
    `The headings and item titles of the page, top to bottom. They were read from a picture:\n${wrapUntrustedContent('picture', redactSecrets(seen))}`,
    `Reply with one JSON object. Its keys are the section numbers, its values are objects with these fields:\n${open.map((i) => sectionTask(design.sections[i], i)).join('\n')}`,
    'Keep the item titles, prices and figures given above, in their order. Write specific, realistic words for this site. No lorem ipsum, no "Product 1", no HTML.',
    pictures.length > 0 ? `The user has pictures of: ${pictures.map((p) => p.description.slice(0, 120)).filter(Boolean).join('; ')}. Use these words as item titles where they fit.` : '',
    problems.length > 0 ? `An earlier answer had these problems:\n${problems.slice(0, 8).map((p) => `- ${p.slice(0, 300)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

const plain = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v) : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : '').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f`*{}]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** Ends a text that is too long after its last whole sentence. */
function prose(v: unknown, max: number): string {
  const text = plain(v, 4000).replace(/["“”]\s+["“”]/g, ' ');
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(...['. ', '! ', '? '].map((e) => cut.lastIndexOf(e)));
  return end > 40 ? cut.slice(0, end + 1).trim() : `${cut.replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}.`;
}

const PRICE = /(?:^|\s|[-–:(])((?:[$€£¥₹]|[A-Z]{2,3}\s?|Rs\.?\s?|රු\.?\s?)?\s?\d[\d.,]*\s?(?:[$€£]|[A-Z]{3}\b)?(?:\s*(?:\/|per|a|for)\s*[\w ]+)?)\)?$/;

/** What was read from the picture for one item: "Wool coat $149.00", "12k teams", or only a title. */
export function readLabel(label: string, layout: DesignLayout): Partial<ItemText> {
  if (!label) return {};
  if (layout === 'numbers') {
    const figure = label.match(/^([^\p{L}\s]*\d\S*(?:\s[a-z]{1,2}\b)?)\s*(.*)$/iu);
    return figure ? { title: figure[1], ...(figure[2] ? { text: figure[2] } : {}) } : { text: label };
  }
  const said = layout === 'quotes' ? label.match(/^["“”]([^"“”]+)["“”]\s*[-–—,]?\s*(\p{L}.*)$/u) : null;
  if (said) return { text: said[1].trim(), title: said[2].trim() };
  if (layout === 'quotes') return label.length > 24 ? { text: label.replace(/^["“”]+|["“”]+$/g, '') } : { title: label };
  const turned = /^(?:products|prices)$/.test(layout) ? label.match(/^([^()]*\d[^()]*?)\s*\(([^()\d]+)\)$/) : null;
  if (turned) return { title: turned[2].trim(), price: turned[1].trim() };
  const price = /^(?:products|prices)$/.test(layout) ? label.match(PRICE) : null;
  const title = price ? label.slice(0, price.index).replace(/[\s\-–:,(]+$/, '') : label;
  return price && title ? { title, price: price[1].trim() } : { title: label };
}

/** The currency of the products in the picture, as it is written before a price. */
export function currencyOf(design: DesignReference): string {
  for (const s of design.sections.filter((x) => x.layout === 'products')) {
    for (const l of s.labels) {
      const mark = readLabel(l, 'products').price?.match(/[$€£¥₹]|Rs\.?|රු\.?|\b[A-Z]{2,3}\b/)?.[0];
      if (mark) return /[$€£¥₹]/.test(mark) ? mark : `${mark} `;
    }
  }
  return '$';
}

/** The reference code writes dollars; a design in another currency keeps its own. */
export const inCurrency = (script: string, design: DesignReference) => script.replaceAll("$'", () => `${currencyOf(design)}'`);

const FILLER = /lorem ipsum|^(?:product|item|service|title|name|card|category|plan|question|customer|brand)\s*(?:\d+|name|[a-c])?$/i;

/** Takes what is usable from an answer and lists what is still missing. */
export function readContent(raw: string, design: DesignReference, open: number[]): { texts: Map<number, SectionText>; problems: string[] } {
  const texts = new Map<number, SectionText>();
  let d: Record<string, any> = {};
  try {
    d = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, any>;
  } catch {
    return { texts, problems: ['The answer was not complete JSON'] };
  }
  // Some models wrap the sections once more, or answer with a list.
  const source = d.sections ?? d;
  const problems: string[] = [];
  for (const i of open) {
    const s = design.sections[i];
    const own = Array.isArray(source) ? source[open.indexOf(i)] : source[String(i + 1)] ?? source[`section ${i + 1}`];
    const wrong = (what: string) => problems.push(`Section ${i + 1}: ${what}`);
    if (!own || typeof own !== 'object') {
      wrong('missing');
      continue;
    }
    const before = problems.length;
    const fields = ITEM_FIELDS[s.layout] ?? [];
    const items = (Array.isArray(own.items) ? own.items : []).slice(0, s.items).map((e: Record<string, unknown> | string, n: number): ItemText => {
      const o = typeof e === 'string' ? { title: e } : e ?? {};
      // What could be read in the picture stays; a customer's words are the text of an opinion, not its title.
      const seen = readLabel(s.labels[n] ?? '', s.layout);
      const price = seen.price ?? plain(o.price, 40);
      return {
        title: seen.title ?? plain(o.title, 80), text: seen.text ?? prose(o.text, 320),
        price: s.layout === 'products' ? price.replace(/,(?=\d{2}\b)/, '.').replace(/[^\d.]/g, '').replace(/^\.+/, '') : price, category: plain(o.category, 24).toLowerCase(),
      };
    });
    const text: SectionText = { heading: s.heading || plain(own.heading, 90), text: prose(own.text, 480), button: plain(own.button, 32), items };
    if (!text.heading && s.layout !== 'logos' && s.layout !== 'numbers') wrong('"heading" is missing');
    if (NEEDS_TEXT.has(s.layout) && text.text.length < 12) wrong('"text" is missing');
    if (NEEDS_BUTTON.has(s.layout) && !text.button) wrong('"button" is missing');
    if (fields.length > 0 && items.length < s.items) wrong(`has ${items.length} of ${s.items} items`);
    items.forEach((item: ItemText, n: number) => {
      const bad = fields.filter(([k]) => !item[k] || (k === 'title' && FILLER.test(item[k])) || (s.layout === 'products' && k === 'price' && !(Number(item[k]) > 0)) || (s.layout === 'numbers' && k === 'title' && !/\d/.test(item[k])));
      if (bad.length > 0) wrong(`item ${n + 1} lacks a real "${bad.map(([k]) => k).join('", "')}"`);
    });
    if (design.filters && s.layout === 'products' && new Set(items.map((x: ItemText) => x.category)).size < 2) wrong('all items have the same "category"');
    if (problems.length === before) texts.set(i, text);
  }
  return { texts, problems };
}

/** Asks for the texts, and then only for those that were missing. Null when some are still missing at the end. */
export async function writeContent(
  provider: ModelProvider, settings: InferenceSettings, spec: ProjectSpecification, plan: SitePlan, pictures: ProjectPicture[], earlier: string[], signal?: AbortSignal,
): Promise<{ texts: SectionText[] } | { problems: string[] }> {
  const design = spec.design!;
  const done = new Map<number, SectionText>();
  let problems = earlier;
  for (let attempt = 0; attempt < 3; attempt++) {
    const open = design.sections.map((_s, i) => i).filter((i) => !done.has(i));
    let raw = '';
    for await (const chunk of provider.chatStream([
      { role: 'system', content: 'You write the words for websites. Reply with JSON only.' },
      { role: 'user', content: contentPrompt(spec, plan, design, open, problems, pictures) },
    ], [], { ...settings, format: 'json' }, signal)) {
      if (chunk.type === 'text') raw += chunk.text ?? '';
      else if (chunk.type === 'error') throw new Error(chunk.error || 'Model inference error');
    }
    const answer = readContent(raw, design, open);
    for (const [i, t] of answer.texts) done.set(i, t);
    problems = answer.problems;
    if (done.size === design.sections.length) return { texts: design.sections.map((_s, i) => done.get(i)!) };
  }
  return { problems };
}

// ---- the page ----------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
const TAKEN = /^(?:products|cart.*|contact-form|form-status|newsletter-.*|site-nav|menu-toggle|name|email|message|checkout.*|top)$/;

/** The ids of the sections, from their position and kind, so that they can be checked later. */
export function sectionIds(design: DesignReference): string[] {
  const used = new Set<string>();
  return design.sections.map((s) => {
    const base = slug(s.heading) || s.layout.replace(/_/g, '-');
    let id = TAKEN.test(base) ? `section-${base}` : base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

const stem = (w: string) => w.replace(/(?:ies|es|s)$/, '');
const wordsOf = (s: string) => (s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map(stem);

/** Where a menu entry or a button leads: to the section it is about. */
function targetFor(label: string, design: DesignReference, ids: string[], from = -1, plan?: SitePlan): string {
  const said = wordsOf(label);
  const page = plan?.pages.slice(1).find((p) => wordsOf(pageTitle(p)).some((w) => said.includes(w)));
  if (page) return page;
  const first = (test: (s: DesignSection) => boolean) => design.sections.findIndex((s, i) => i !== from && test(s));
  const rank = [
    first((s) => wordsOf(s.heading).some((w) => said.includes(w))),
    first((s) => s.labels.some((l) => wordsOf(l).some((w) => said.includes(w)))),
    first((s) => LAYOUTS[s.layout].names.test(label)),
    /\b(?:book|contact|talk|call|visit|touch|reserve|quote)\b/i.test(label) ? first((s) => s.layout === 'form') : -1,
    first((s) => s.layout === 'products'),
    first((s) => /^(?:form|prices|newsletter)$/.test(s.layout)),
  ].find((i) => i >= 0);
  const next = from + 1 < design.sections.length ? from + 1 : Math.min(1, design.sections.length - 1);
  return `#${ids[rank ?? next]}`;
}

const picture = (alt: string, kind: string, n: number) => `<img src="assets/images/${kind}-${slug(alt) || n + 1}.svg" alt="${esc(alt)}">`;

function renderSection(s: DesignSection, t: SectionText, i: number, design: DesignReference, ids: string[], plan: SitePlan, contactHere: boolean): string {
  const h = i === 0 ? 'h1' : 'h2';
  const heading = t.heading ? `<${h}>${esc(t.heading)}</${h}>` : '';
  const text = t.text ? `<p>${esc(t.text)}</p>` : '';
  const lead = t.text ? `<p class="lead">${esc(t.text)}</p>` : '';
  const button = t.button ? `<a class="btn" href="${targetFor(t.button, design, ids, i, plan)}">${esc(t.button)}</a>` : '';
  const columns = `columns-${s.columns}`;
  const open = (classes: string) => `<section id="${ids[i]}" class="${classes}">`;
  // Light and tinted bands take turns. The opening and the banner have colours of their own.
  const band = `band ${i % 2 === 0 ? 'band-tint' : 'band-plain'}`;
  const each = (render: (item: ItemText, n: number) => string) => t.items.map(render).join('\n          ');
  const block = (inner: string, classes = band) => `${open(classes)}\n        ${[heading, inner].filter(Boolean).join('\n        ')}\n      </section>`;

  switch (s.layout) {
    case 'hero_picture': return `${open('hero hero-cover')}\n        ${picture(t.heading, 'hero', i)}\n        <div class="hero-text">${heading}${text}${button}</div>\n      </section>`;
    case 'hero_split': return `${open('hero')}\n        <div class="hero-text">${heading}${text}${button}</div>\n        ${picture(t.heading, 'hero', i)}\n      </section>`;
    case 'hero_text': return `${open('hero hero-plain')}\n        ${heading}${text}${button}\n      </section>`;
    case 'picture_left':
    case 'picture_right': {
      const parts = [`<div>${heading}${text}</div>`, picture(t.heading, 'picture', i)];
      return `${open(`split ${band}${s.layout === 'picture_left' ? ' picture-first' : ''}`)}\n        ${parts.join('\n        ')}\n      </section>`;
    }
    case 'products': {
      const first = design.sections.findIndex((x) => x.layout === 'products') === i;
      const categories = Array.from(new Set(t.items.map((x) => slug(x.category) || 'other')));
      const filters = first && design.filters ? `<div class="filters"><button type="button" class="filter-btn active" data-filter="all">All</button>${categories.map((c) => `<button type="button" class="filter-btn" data-filter="${c}">${c[0].toUpperCase()}${c.slice(1)}</button>`).join('')}</div>\n        ` : '';
      const cart = plan.owner.shopping_cart === plan.pages[0];
      return block(`${filters}<div${first ? ' id="products"' : ''} class="product-grid ${columns}">
          ${each((x, n) => {
            const price = Number(x.price).toFixed(2);
            return `<article class="product-card" data-id="p${i + 1}-${n + 1}" data-name="${esc(x.title)}" data-price="${price}" data-category="${slug(x.category) || 'other'}">${picture(x.title, 'product', n)}<h3>${esc(x.title)}</h3><p class="price">${currencyOf(design)}${price}</p>${cart ? '<button type="button" class="btn add-to-cart">Add to Cart</button>' : ''}</article>`;
          })}
        </div>`);
    }
    case 'tiles': return block(`<div class="tiles ${columns}">\n          ${each((x, n) => `<figure class="tile">${picture(x.title, 'tile', n)}<figcaption>${esc(x.title)}</figcaption></figure>`)}\n        </div>`);
    case 'gallery': return block(`<div class="tiles ${columns}">\n          ${each((x, n) => `<figure class="tile">${picture(x.title, 'gallery', n)}</figure>`)}\n        </div>`);
    case 'cards': return block(`<div class="grid ${columns}">\n          ${each((x) => `<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`)}\n        </div>`);
    case 'prices': {
      const to = design.sections.findIndex((x, n) => n !== i && /^(?:form|newsletter)$/.test(x.layout));
      const choose = (x: ItemText) => (to < 0 ? '' : `<a class="btn" href="#${ids[to]}">Choose ${esc(x.title)}</a>`);
      return block(`<div class="grid ${columns}">\n          ${each((x) => `<article class="card"><h3>${esc(x.title)}</h3><p class="price">${esc(x.price)}</p><p>${esc(x.text)}</p>${choose(x)}</article>`)}\n        </div>`);
    }
    case 'quotes': return block(`<div class="grid ${columns}">\n          ${each((x) => `<figure class="card"><blockquote><p>${esc(x.text)}</p></blockquote><figcaption>${esc(x.title)}</figcaption></figure>`)}\n        </div>`);
    case 'steps': return block(`<ol class="steps ${columns}">\n          ${each((x) => `<li><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></li>`)}\n        </ol>`);
    case 'numbers': return block(`<ul class="numbers ${columns}">\n          ${each((x) => `<li><strong>${esc(x.title)}</strong> ${esc(x.text)}</li>`)}\n        </ul>`);
    case 'logos': return block(`<ul class="logos">\n          ${each((x) => `<li>${esc(x.title)}</li>`)}\n        </ul>`);
    case 'questions': return block(each((x) => `<details><summary>${esc(x.title)}</summary><p>${esc(x.text)}</p></details>`).replace(/\n {10}/g, '\n        '));
    case 'form': return contactHere && design.sections.findIndex((x) => x.layout === 'form') === i
      ? block(`${lead}\n        <form id="contact-form" novalidate>
          <label for="name">Name</label><input id="name" name="name" type="text" autocomplete="name" required>
          <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
          <label for="message">Message</label><textarea id="message" name="message" required></textarea>
          <button type="submit" class="btn">Send Message</button>
          <p id="form-status" role="status" aria-live="polite"></p>
        </form>`)
      : block(`${lead}\n        <a class="btn" href="${plan.owner.contact_form ?? plan.pages[0]}">Contact us</a>`);
    case 'newsletter': return block(`${lead}\n        <form id="newsletter-${i + 1}" class="newsletter" data-thanks="Thank you for signing up." novalidate>
          <label for="newsletter-email-${i + 1}">Email</label>
          <input id="newsletter-email-${i + 1}" name="email" type="email" autocomplete="email" required>
          <button type="submit" class="btn">${esc(t.button)}</button>
          <p role="status" aria-live="polite"></p>
        </form>`);
    case 'banner': return `${open('cta')}\n        ${heading}${text}${button}\n      </section>`;
    default: return block(text);
  }
}

const CART = `<section id="cart" class="cart band band-plain">
        <h2>Your Cart (<span id="cart-count">0</span>)</h2>
        <ul id="cart-items" class="cart-items"></ul>
        <p>Total: $<span id="cart-total">0.00</span></p>CHECKOUT
      </section>`;

/** Sets up the complete page. Every word from the model or the picture is escaped. */
export function renderDesignPage(spec: ProjectSpecification, plan: SitePlan, texts: SectionText[]): string {
  const design = spec.design!;
  const ids = sectionIds(design);
  const shop = plan.owner.shopping_cart === plan.pages[0];
  const contactHere = plan.owner.contact_form === plan.pages[0];
  const sections = design.sections.map((s, i) => renderSection(s, texts[i], i, design, ids, plan, contactHere));
  if (shop) {
    const last = design.sections.map((s) => s.layout).lastIndexOf('products');
    sections.splice(last + 1, 0, CART.replace('$', () => currencyOf(design)).replace('CHECKOUT', plan.owner.checkout === plan.pages[0] ? '\n        <button type="button" id="checkout-btn" class="btn">Checkout</button>\n        <p id="checkout-message" role="status" aria-live="polite"></p>' : ''));
  }
  const entries = design.navigation.filter((n) => !/^(?:cart|basket|home)\b/i.test(n)).map((n) => `<a href="${targetFor(n, design, ids)}">${esc(n)}</a>`);
  if (shop) entries.push('<a href="#cart">Cart</a>');
  // With more pages, their links are added when the page is written.
  const menu = entries.join('\n        ') || navMarkup(plan, plan.pages[0]);
  const nav = menu ? `\n      <button id="menu-toggle" class="menu-toggle" type="button" aria-controls="site-nav" aria-expanded="false" aria-label="Menu">&#9776;</button>\n      <nav id="site-nav" class="site-nav" aria-label="Main">\n        ${menu}\n      </nav>` : '';
  const name = esc(plan.siteName);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <title>${name}</title>
</head>
<body>
    <header class="site-header">
      <a class="logo" href="${plan.pages[0]}">${name}</a>${nav}
    </header>
    <main${design.centred ? ' class="centred"' : ''}>
      ${sections.join('\n      ')}
    </main>
    <footer class="site-footer">
      <p><strong>${name}</strong></p>
      <p>&copy; ${new Date().getFullYear()} ${name}</p>
    </footer>
</body>
</html>
`;
}

/** Compares a page with the design the user confirmed. */
export function checkDesignPage(html: string, design: DesignReference): string[] {
  const ids = sectionIds(design);
  const at = ids.map((id) => html.search(new RegExp(`<section\\b[^>]*\\bid=["']${id}["']`)));
  const out: string[] = [];
  design.sections.forEach((s, i) => {
    const name = `section ${i + 1} (${s.heading || LAYOUTS[s.layout].word})`;
    if (at[i] < 0) return void out.push(`${name} of the design is missing`);
    if (at.slice(0, i).some((p) => p > at[i])) out.push(`${name} is not in the place it has in the design`);
    if (!LAYOUTS[s.layout].range) return;
    const body = html.slice(at[i]).split('</section>')[0];
    const count = (body.match(/<(?:article|figure|details|li)\b/g) ?? []).length;
    if (count < s.items) out.push(`${name} has ${count} of ${s.items} items`);
  });
  return out;
}
