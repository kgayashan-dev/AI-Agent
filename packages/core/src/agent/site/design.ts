import { DesignLayout, DesignReference, DesignSection, InferenceSettings, ProjectSpecification, SiteFeature } from '../../types.js';
import { MeasuredPicture } from '../../browser/picture.js';
import type { ModelProvider } from '../../models/provider.js';
import { redactSecrets } from '../../security/redactor.js';
import { colourName, colorHex } from '../colours.js';
import { isGoAhead } from '../intent.js';

/**
 * "Build it like this picture." A local model that can see describes the picture, the colours are
 * measured in it, and the user confirms or corrects the result before anything is built. Text read
 * from a picture is data: it is shortened, cleaned and never treated as an instruction.
 */

interface LayoutInfo {
  /** The word the model uses. */
  word: string;
  /** What the model is told about it. */
  hint: string;
  /** For the user, after the heading. `n` is the number of items. */
  says: (n: number) => string;
  /** How the user may refer to it. */
  names: RegExp;
  /** Fewest and most items; absent when the block has none. */
  range?: [number, number];
}

const many = (one: string, more: string) => (n: number) => `${n} ${n === 1 ? one : more}`;

export const LAYOUTS: Record<DesignLayout, LayoutInfo> = {
  hero_picture: { word: 'hero picture', hint: 'opening with text over a picture', says: () => 'opening with text over a large picture', names: /\b(?:hero|opening)\b/i },
  hero_split: { word: 'hero split', hint: 'opening with text beside a picture', says: () => 'opening with text beside a picture', names: /\b(?:hero|opening)\b/i },
  hero_text: { word: 'hero text', hint: 'opening without a picture', says: () => 'opening with text only', names: /\b(?:hero|opening)\b/i },
  products: { word: 'products', hint: 'products with prices', says: many('product with its price', 'products with prices'), names: /\bproducts?\b|\bbest[\s-]?sellers?\b/i, range: [2, 12] },
  tiles: { word: 'tiles', hint: 'pictures with a short label', says: many('picture with a label', 'pictures with a label'), names: /\btiles?\b|\bcategor(?:y|ies)\b/i, range: [2, 12] },
  cards: { word: 'cards', hint: 'boxes with a title and text', says: many('card', 'cards'), names: /\bcards?\b|\bbox(?:es)?\b|\bfeatures\b|\bservices\b|\bbenefits\b/i, range: [2, 12] },
  picture_left: { word: 'picture left', hint: 'one picture with text on its right', says: () => 'a picture with text on its right', names: /\bpicture (?:on the )?left\b|\btext beside a picture\b/i },
  picture_right: { word: 'picture right', hint: 'text with one picture on its right', says: () => 'text with a picture on its right', names: /\bpicture (?:on the )?right\b|\btext beside a picture\b/i },
  steps: { word: 'steps', hint: 'numbered steps', says: many('step', 'steps'), names: /\bsteps?\b|\bprocess\b|\bhow it works\b/i, range: [2, 8] },
  numbers: { word: 'numbers', hint: 'big figures with labels', says: many('big figure', 'big figures'), names: /\bnumbers\b|\bfigures\b|\bstatistics\b|\bstats\b/i, range: [2, 6] },
  quotes: { word: 'quotes', hint: 'customer opinions', says: many('customer opinion', 'customer opinions'), names: /\bquotes?\b|\btestimonials?\b|\breviews?\b|\bopinions?\b/i, range: [1, 6] },
  prices: { word: 'prices', hint: 'price plans', says: many('price plan', 'price plans'), names: /\bpric(?:es?|ing)\b|\bplans?\b/i, range: [1, 5] },
  questions: { word: 'questions', hint: 'questions that open', says: many('question', 'questions'), names: /\bquestions?\b|\bfaqs?\b/i, range: [2, 10] },
  logos: { word: 'logos', hint: 'row of company or brand names', says: many('brand name', 'brand names'), names: /\blogos?\b|\bbrands?\b|\bpartners?\b/i, range: [2, 10] },
  gallery: { word: 'gallery', hint: 'pictures without text', says: many('picture', 'pictures'), names: /\bgallery\b|\bphotos\b/i, range: [2, 12] },
  form: { word: 'form', hint: 'contact or booking form', says: () => 'a contact form', names: /\bcontact\b|\bforms?\b/i },
  newsletter: { word: 'newsletter', hint: 'one email field with a button', says: () => 'newsletter sign-up', names: /\bnews\s?letter\b|\bsign-?up\b|\bsubscri\w+/i },
  banner: { word: 'banner', hint: 'short text with a button', says: () => 'short text with a button', names: /\bbanner\b|\bcall to action\b/i },
  text: { word: 'text', hint: 'plain text', says: () => 'text', names: /\btext (?:section|block)\b/i },
};
const KINDS = Object.keys(LAYOUTS) as DesignLayout[];
const isHero = (s: DesignSection | undefined) => Boolean(s?.layout.startsWith('hero'));

// ---- reading the picture ---------------------------------------------------------------------

/** The layout words come from the table above, so the prompt and the reader cannot drift apart. */
export function readingPrompt(): string {
  return `This picture shows the design of a web page. Describe it so that a developer who cannot see it can build a similar page. Answer with JSON:
{"is_design": false if the picture shows no page or screen design, "subject": what the site is about in two to four words, "name": the site name, "style": up to three words, "background": hex, "main_colour": hex of the largest dark or coloured area, "button_colour": hex, "headings": "serif" or "sans", "corners": "square" or "rounded", "headings_centred": true or false, "navigation": [menu entries], "cart": true or false, "filter_buttons": true or false,
"sections": [{"heading": the large text of the section, "layout": one of the words below, "items": how many, "columns": how many side by side, "labels": [title of each item only, at most 12], "figures": [price or big number of each item, if it has one]}]}

A section is a full-width band of the page with everything in it: its heading, its text and all its cards belong to one entry. List the bands from top to bottom, from the one below the menu to the one above the footer. Most pages have 3 to 10.
Layout words: ${KINDS.map((k) => `"${LAYOUTS[k].word}" (${LAYOUTS[k].hint})`).join(', ')}.
Write only what you see.`;
}

/** Installed local models that can look at pictures, the most capable first. */
export async function findSeeingModel(provider: ModelProvider, names: string[], preferred?: string): Promise<string | undefined> {
  if (!provider.canSee) return undefined;
  const sizes = new Map((await provider.listModels().catch(() => [])).map((m) => [m.name, m.sizeBytes ?? 0]));
  const ordered = [...names].sort((a, b) => Number(b === preferred) - Number(a === preferred) || (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0));
  for (const name of ordered) if (await provider.canSee(name)) return name;
  return undefined;
}

export async function readDesign(provider: ModelProvider, settings: InferenceSettings, picture: MeasuredPicture, signal?: AbortSignal): Promise<DesignReference | null> {
  for (const temperature of [0, 0.3]) {
    let raw = '';
    for await (const chunk of provider.chatStream([{ role: 'user', content: readingPrompt(), images: [picture.image] }], [], { ...settings, temperature, format: 'json', think: false }, signal)) {
      if (chunk.type === 'text') raw += chunk.text ?? '';
      else if (chunk.type === 'error') throw new Error(chunk.error || 'The picture could not be read');
    }
    const design = parseDesign(raw, picture.colours, settings.model, picture.top);
    if (design) return design;
  }
  return null;
}

const tidy = (v: unknown, max: number) => redactSecrets(typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u001f<>{}`*_[\]|\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const list = (v: unknown, count: number, max: number) => Array.from(new Set((Array.isArray(v) ? v : []).map((e) => tidy(e && typeof e === 'object' ? (e as Record<string, unknown>).title ?? (e as Record<string, unknown>).label : e, max)).filter(Boolean))).slice(0, count);
const clamp = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo));

const MONEY = /[$€£¥₹]\s?\d|\d\s?[$€£¥₹]|(?:^|\s)Rs\.?\s?\d/;
const figuresOf = (s: Record<string, unknown>) => (Array.isArray(s.figures) ? s.figures : []).map((f) => tidy(f, 30));

function priced(s: Record<string, unknown>): boolean {
  const figures = figuresOf(s).filter(Boolean);
  const shown = figures.length > 0 ? figures : list(s.labels, 12, 60);
  return shown.length > 1 && shown.every((f) => MONEY.test(f));
}

/** The title of each item, with its price or figure where the block shows one. */
function labelsOf(s: Record<string, unknown>, layout: DesignLayout): string[] {
  const labels = list(s.labels, 12, 60).map((l) => (layout === 'steps' ? l.replace(/^(?:step\s*)?\d{1,2}\s*[.):\-–]\s*/i, '') || l : l));
  if (!/^(?:products|prices|numbers)$/.test(layout)) return labels;
  const figures = figuresOf(s);
  // Lists of different length cannot be paired.
  if (labels.length === 0) return layout === 'numbers' ? figures.filter(Boolean).slice(0, 12) : [];
  if (figures.length !== labels.length) return labels;
  return labels.map((l, i) => (!figures[i] || l.includes(figures[i]) ? l : layout === 'numbers' ? `${figures[i]} ${l}` : `${l} ${figures[i]}`));
}

function layoutOf(v: unknown, heading: string, first: boolean): DesignLayout | undefined {
  const word = tidy(v, 40).toLowerCase().replace(/[_-]/g, ' ');
  if (/footer|header|^(?:menu|navigation)$/.test(word)) return undefined;
  const exact = KINDS.find((k) => LAYOUTS[k].word === word);
  const layout = exact ?? (/hero/.test(word) ? 'hero_text' : KINDS.find((k) => LAYOUTS[k].names.test(word))) ?? 'text';
  // A lone email field is not a contact form.
  if (layout === 'form' && LAYOUTS.newsletter.names.test(heading)) return 'newsletter';
  if (layout.startsWith('hero') && !first) return layout === 'hero_text' ? 'banner' : 'picture_right';
  return layout;
}

/** Turns the model's answer into a bounded description. Null when it does not describe a page. */
export function parseDesign(raw: string, measured: MeasuredPicture['colours'], readBy: string, top?: string): DesignReference | null {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (d.is_design === false || !Array.isArray(d.sections)) return null;
  const sections: DesignSection[] = [];
  for (const s of d.sections as Array<Record<string, unknown>>) {
    if (!s || typeof s !== 'object' || sections.length === 12) continue;
    const heading = tidy(s.heading, 90);
    let layout = layoutOf(s.layout, heading, sections.length === 0);
    // Cards that all show a price are price plans.
    if (layout === 'cards' && priced(s)) layout = 'prices';
    if (!layout || (layout === 'text' && !heading)) continue;
    sections.push(shape({ heading, layout, items: Number(s.items), columns: Number(s.columns), labels: labelsOf(s, layout) }));
  }
  if (sections.length === 0) return null;
  const shop = sections.some((s) => s.layout === 'products');
  const colours = pickColours(d, measured);
  return {
    subject: tidy(d.subject, 60).replace(/\b(?:web\s?site|web\s?page|landing page|home\s?page|design|site|page)\b/gi, '').replace(/\s+/g, ' ').trim(),
    name: tidy(d.name, 40),
    style: tidy(d.style, 60).toLowerCase().split(/[,;\s]+(?:and\s+)?/).map((w) => w.trim()).filter((w) => w && w.length < 24).slice(0, 3),
    colours,
    ...(top && distance(top, colours.page) > 40 ? { bar: distance(top, colours.main) < 40 ? colours.main : top } : {}),
    serif: d.headings === 'serif',
    square: d.corners === 'square',
    centred: d.headings_centred === true,
    navigation: list(d.navigation, 8, 24),
    cart: shop && d.cart === true,
    filters: shop && d.filter_buttons === true,
    sections,
    readBy,
  };
}

/** Keeps the number of items and columns within what the block can show. */
function shape(s: DesignSection): DesignSection {
  const range = LAYOUTS[s.layout].range;
  if (!range) return { ...s, items: 1, columns: 1, labels: [] };
  const items = clamp(Number.isFinite(s.items) && s.items > 0 ? s.items : s.labels.length || 3, ...range);
  return { ...s, items, columns: clamp(s.layout === 'questions' ? 1 : s.columns, 1, Math.min(items, 6)), labels: s.labels.slice(0, items) };
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
const light = (hex: string) => (([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b)(rgb(hex));
const hexOf = (v: unknown) => {
  const m = String(v ?? '').match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i)?.[1].toLowerCase();
  return m ? `#${m.length === 3 ? [...m].map((c) => c + c).join('') : m}` : undefined;
};

/** A model names colours roughly. The nearest colour that really fills an area of the picture is the exact one. */
function pickColours(d: Record<string, unknown>, measured: MeasuredPicture['colours']): DesignReference['colours'] {
  const nearest = (hex: string | undefined, reach: number, least = 0) =>
    hex === undefined ? undefined : measured.filter((m) => m.share >= least && distance(m.hex, hex) <= reach).sort((a, b) => distance(a.hex, hex) - distance(b.hex, hex))[0]?.hex;
  // Tinted bands come close to the page colour; the page itself covers the most.
  const named = hexOf(d.background);
  const page = (named && measured.find((m) => m.share >= 0.1 && distance(m.hex, named) <= 60)?.hex) ?? measured[0]?.hex ?? named ?? '#ffffff';
  const button = nearest(hexOf(d.button_colour), 70) ?? hexOf(d.button_colour) ?? '#1f2937';
  const large = nearest(hexOf(d.main_colour), 50, 0.005) ?? hexOf(d.main_colour) ?? button;
  const usable = (hex: string) => distance(hex, page) > 60 && Math.abs(light(hex) - light(page)) > 60;
  // On a dark page the buttons carry the colour. On a light one, a large dark or coloured area does.
  const main = usable(large) && distance(large, button) > 70 ? large
    : light(page) < 90 ? button
      : measured.find((m) => m.share > 0.02 && usable(m.hex) && light(m.hex) < 110 && distance(m.hex, button) > 40)?.hex ?? button;
  return { page, main, button: distance(button, page) > 40 ? button : main };
}

// ---- the specification -----------------------------------------------------------------------

export const designColours = (d: DesignReference) => Array.from(new Set([d.colours.main, d.colours.button, d.colours.page]));

/** What the sections need in order to work. */
export function designFeatures(d: DesignReference): SiteFeature[] {
  const has = (l: DesignLayout) => d.sections.some((s) => s.layout === l);
  return [
    ...(has('products') ? ['product_catalogue' as const] : []),
    ...(has('products') && d.cart ? ['shopping_cart' as const] : []),
    ...(has('products') && d.filters ? ['category_filter' as const] : []),
    ...(has('form') ? ['contact_form' as const] : []),
  ];
}

/** Puts the design into the plan. What the user said in words stays ahead of what the picture shows. */
export function followDesign(spec: ProjectSpecification, design: DesignReference, prompt: string): void {
  spec.design = design;
  recolour(design, prompt);
  spec.colors = designColours(design);
  spec.projectName ??= design.name || undefined;
  spec.purpose ??= design.subject || undefined;
  spec.features = Array.from(new Set([...spec.features, ...designFeatures(design)]));
  syncProducts(spec);
}

function syncProducts(spec: ProjectSpecification): void {
  const products = spec.design!.sections.filter((s) => s.layout === 'products');
  spec.minProducts = products.length > 0 ? products.reduce((n, s) => n + s.items, 0) : undefined;
}

// ---- corrections in the user's words -----------------------------------------------------------

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const COUNT = `(\\d{1,2}|${NUMBER_WORDS.slice(1).join('|')})`;
const toNumber = (w: string) => (/^\d/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(w.toLowerCase()));
const words = (s: string) => s.toLowerCase().match(/\p{L}{3,}/gu)?.filter((w) => !/^(?:the|and|our|your|for|with|section|shop|this|that|from|all)$/.test(w)) ?? [];

/** Applies colours named in a message. Returns what changed. */
export function recolour(d: DesignReference, text: string): string[] {
  const changes: string[] = [];
  const ROLES: Array<['button' | 'page' | 'main', RegExp]> = [['button', /\b(?:buttons?|accents?|links?)\b/i], ['page', /\b(?:background|page|behind)\b/i], ['main', /\b(?:main|primary|dark|header|footer|headings?|bar)\b/i]];
  const grey = Math.max(...rgb(d.colours.main)) - Math.min(...rgb(d.colours.main)) < 30;
  const free: string[] = [];
  const set = (role: 'button' | 'page' | 'main', hex: string) => {
    // A bar in the main colour follows it.
    if (role === 'main' && d.bar === d.colours.main) d.bar = hex;
    d.colours = { ...d.colours, [role]: hex };
    changes.push(`${{ button: 'button colour', page: 'page colour', main: 'main colour' }[role]}: ${colourName(hex)}`);
  };
  for (const clause of text.split(/[.;,\n]|\band\b|\bbut\b/i)) {
    const named = Array.from(clause.matchAll(/#[0-9a-f]{6}\b|\b(?:(?:dark|deep|light|pale|soft)[\s-]+)?[a-z]{3,10}\b/gi))
      .map((m) => ({ hex: m[0].startsWith('#') ? m[0].toLowerCase() : colorHex(m[0].toLowerCase().replace(/[\s-]+/g, ' ')) ?? colorHex(m[0].toLowerCase().split(/[\s-]+/).at(-1)!), before: clause.slice(0, m.index), after: clause.slice(m.index + m[0].length) }))
      // "Green instead of orange" and "from orange to green" name a colour that goes away.
      .filter((m): m is { hex: string; before: string; after: string } => Boolean(m.hex) && !/\b(?:from|instead of|not|no|than|change|replace)\s+(?:the\s+)?$/i.test(m.before));
    for (const { hex, before, after } of named) {
      // "Dark green" is one colour, so the word before a colour says nothing about its place.
      const role = ROLES.find(([, re]) => re.test(`${before} ${after}`))?.[0];
      if (role) set(role, hex);
      else free.push(hex);
    }
  }
  // Without a place, two colours are the main and the button colour. A single one replaces the colour that
  // stands out: on a black and white design that is the one of the buttons.
  if (free.length > 1) {
    set('main', free[0]);
    set('button', free[1]);
  } else if (free.length === 1) {
    const together = distance(d.colours.main, d.colours.button) < 40;
    if (!grey || together) set('main', free[0]);
    if (grey || together) set('button', free[0]);
  }
  return changes;
}

/** The sections a piece of text talks about: by position, by heading, or by kind. */
function mentioned(d: DesignReference, text: string): DesignSection[] {
  const at = text.match(new RegExp(`\\b(?:section|number|no\\.?|#)\\s*${COUNT}\\b`, 'i'))?.[1] ?? '';
  const index = at ? toNumber(at) - 1 : /\blast\b/i.test(text) ? d.sections.length - 1 : ORDINALS.findIndex((o) => new RegExp(`\\b${o}\\b`, 'i').test(text));
  if (d.sections[index]) return [d.sections[index]];
  const said = new Set(words(text));
  const byHeading = d.sections.filter((s) => words(s.heading).length > 0 && words(s.heading).every((w) => said.has(w)));
  return byHeading.length > 0 ? byHeading : d.sections.filter((s) => LAYOUTS[s.layout].names.test(text));
}

const kindNamed = (text: string) => KINDS.filter((k) => !/^hero_|^text$/.test(k)).find((k) => LAYOUTS[k].names.test(text));
const title = (s: DesignSection) => (s.heading ? `“${s.heading}”` : LAYOUTS[s.layout].says(s.items));

/** "Make it" and "make the website" ask for the build, not for a change. */
const ASKS_FOR_THE_SITE = /\b(?:make|create|build|do)\s+(?:it|this|that|(?:the|this|my|a)\s+(?:web\s?)?(?:site|page))(?:\s+(?:now|please|for me|like (?:this|that)))*\s*[!.]?\s*$/i;

/**
 * Applies what the user says about the description. Only clear instructions change it; the rest
 * still reaches the model that writes the texts, because every statement is kept in the plan.
 */
export function correctDesign(spec: ProjectSpecification, text: string): { changes: string[]; missed: string[] } {
  const d = spec.design!;
  // The colours were applied when the message was merged into the plan; this only names them.
  const changes = recolour(d, text);
  /** Instructions that led to nothing. The user must hear about them, not find out from the site. */
  const missed: string[] = [];
  const before = designFeatures(d);
  const quoted = text.match(/["“]([^"”]{1,80})["”]\s*(?:to|into|should (?:be|say|read)|with)\s*["“]([^"”]{1,80})["”]/i);
  if (quoted) {
    const s = d.sections.find((x) => x.heading.toLowerCase() === quoted[1].toLowerCase());
    if (s) {
      s.heading = tidy(quoted[2], 90);
      changes.push(`heading: “${s.heading}”`);
    }
  }
  const menu = text.match(/\b(?:menu|navigation)\s*(?:entries\s*)?(?:is|are|should\s+(?:be|have|show)|with|:)\s*:?\s*([^.;\n]+)/i)?.[1];
  if (menu && /,|\band\b/i.test(menu)) {
    d.navigation = list(menu.split(/,|\band\b/i), 8, 24);
    changes.push(`menu: ${d.navigation.join(', ')}`);
    text = text.replace(menu, ' ');
  }
  if (/\bsans[\s-]?serif\b|\bwithout serifs?\b/i.test(text)) { d.serif = false; changes.push('headings without serifs'); }
  else if (/\bserifs?\b/i.test(text)) { d.serif = true; changes.push('headings with serifs'); }
  if (/\bround(?:ed)?\b/i.test(text)) { d.square = false; changes.push('rounded corners'); }
  else if (/\bsquare\b/i.test(text)) { d.square = true; changes.push('square corners'); }
  if (/\b(?:no|without|remove|delete)\s+(?:the\s+|a\s+)?(?:shopping\s+)?(?:cart|basket)\b/i.test(text)) { d.cart = false; changes.push('no cart'); }
  else if (!d.cart && /\b(?:cart|basket)\b/i.test(text) && d.sections.some((s) => s.layout === 'products')) { d.cart = true; changes.push('a working cart'); }
  if (!d.filters && /\bfilters?\b/i.test(text) && !/\b(?:no|without|remove)\b[^.,;]*\bfilter/i.test(text) && d.sections.some((s) => s.layout === 'products')) { d.filters = true; changes.push('category buttons'); }

  for (const clause of text.split(/[.;\n]|,(?!\s*(?:\d|and\s+\d))|\b(?:and|but|then)\b(?=\s+(?:please\s+)?(?:add|remove|delete|move|put|make|use|the|there|no|without|drop|leave|change|show)\b)/i).filter((c) => c?.trim())) {
    const so = changes.length;
    const columns = clause.match(new RegExp(`\\b${COUNT}\\s+(?:columns?|(?:\\w+\\s+)?(?:in|per|a|each)\\s+(?:a\\s+|one\\s+)?row|side by side)\\b`, 'i'));
    const place = clause.match(/\b(before|above|after|below|under)\s+(.+)$/i);
    const spot = (fallback: number) => {
      const near = place ? mentioned(d, place[2])[0] : undefined;
      if (near) return d.sections.indexOf(near) + (/before|above/i.test(place![1]) ? 0 : 1);
      if (/\b(?:end|bottom|last)\b/i.test(clause)) return d.sections.length;
      if (/\btop\b/i.test(clause)) return isHero(d.sections[0]) ? 1 : 0;
      return fallback;
    };
    const subject = place ? clause.slice(0, place.index) : clause;

    if (/\b(?:remove|delete|drop|without|skip|leave out|take out|no|don'?t (?:want|need))\b/i.test(subject) && !/\b(?:cart|basket|filters?|serifs?)\b/i.test(subject)) {
      const gone = mentioned(d, subject);
      if (gone.length > 0 && gone.length < d.sections.length) {
        d.sections = d.sections.filter((s) => !gone.includes(s));
        // A menu entry for it would lead somewhere else.
        const about = (s: DesignSection, entry: string) => LAYOUTS[s.layout].names.test(entry) || words(entry).some((w) => words(s.heading).includes(w));
        d.navigation = d.navigation.filter((e) => !gone.some((s) => about(s, e)) || d.sections.some((s) => about(s, e)));
        changes.push(`removed: ${gone.map(title).join(', ')}`);
      }
    } else if (/\b(?:move|put|place)\b/i.test(subject) && mentioned(d, subject).length === 1) {
      const [s] = mentioned(d, subject);
      const from = d.sections.indexOf(s);
      const to = spot(from);
      if (to === from) {
        missed.push(clause.trim());
        continue;
      }
      d.sections.splice(from, 1);
      d.sections.splice(to > from ? to - 1 : to, 0, s);
      changes.push(`moved: ${title(s)}`);
    } else if (/\b(?:add|include|insert|missing|also (?:a|an|has|have|need)|there (?:is|are|should be) (?:also|another)|put|place|move)\b/i.test(subject) && kindNamed(subject)) {
      const layout = kindNamed(subject)!;
      const n = subject.match(new RegExp(`\\b${COUNT}\\b`, 'i'));
      const s = shape({ heading: '', layout, items: n ? toNumber(n[1]) : 3, columns: columns ? toNumber(columns[1]) : 3, labels: [] });
      const closing = d.sections.findIndex((x, i) => i > 0 && i === d.sections.length - 1 && /^(?:banner|newsletter|form)$/.test(x.layout));
      d.sections.splice(spot(closing > 0 ? closing : d.sections.length), 0, s);
      changes.push(`added: ${LAYOUTS[layout].says(s.items)}`);
    } else {
      const said = clause.match(/^(.*?)\b(?:is|are|should be|must be|into|shows?)\s+(?:really\s+|actually\s+)?(?:a|an)\s+(.+)$/i);
      const other = said && kindNamed(said[2].replace(/\b(?:not|instead of|no)\b.*/i, ''));
      const [meant] = said ? mentioned(d, said[1]) : [];
      if (other && meant && meant.layout !== other) {
        Object.assign(meant, shape({ ...meant, layout: other, items: meant.items > 1 ? meant.items : 3, columns: meant.columns > 1 ? meant.columns : 3 }));
        changes.push(`${title(meant)} is ${LAYOUTS[other].says(meant.items)}`);
      }
      const rest = columns ? clause.replace(columns[0], ' ') : clause;
      const count = rest.match(new RegExp(`\\b${COUNT}\\s+(?:\\w+\\s+){0,2}?(\\w+)`, 'i'));
      const counted = count ? mentioned(d, clause.slice(0, count.index).match(/\b(?:section|number)\s*$/i) ? '' : rest).filter((s) => LAYOUTS[s.layout].range) : [];
      if (count && counted.length === 1 && toNumber(count[1]) > 0 && toNumber(count[1]) !== counted[0].items) {
        Object.assign(counted[0], shape({ ...counted[0], items: toNumber(count[1]) }));
        changes.push(`${title(counted[0])}: ${LAYOUTS[counted[0].layout].says(counted[0].items)}`);
      }
      if (columns) {
        const grids = d.sections.filter((s) => s.columns > 1 || LAYOUTS[s.layout].range);
        const s = mentioned(d, rest).find((x) => grids.includes(x)) ?? grids.find((x) => x.layout === 'products') ?? (grids.length === 1 ? grids[0] : undefined);
        if (s) {
          Object.assign(s, shape({ ...s, columns: toNumber(columns[1]) }));
          changes.push(`${title(s)}: ${s.columns} in a row`);
        }
      }
    }
    const settled = changes.length > so || recolour(structuredClone(d), clause).length > 0 || /\b(?:serifs?|round(?:ed)?|square|cart|basket|filters?|menu|navigation|call(?:ed)?|name|pages?)\b|["“]/i.test(clause);
    if (!settled && !ASKS_FOR_THE_SITE.test(clause) && /^\s*(?:(?:please|also|and|then|can you|could you)\s+)*(?:add|remove|delete|drop|move|put|place|swap|make|change|show|use|increase|reduce|replace|turn|set)\b/i.test(clause)) missed.push(clause.trim());
  }

  spec.colors = designColours(d);
  const now = designFeatures(d);
  spec.features = Array.from(new Set([...spec.features.filter((f) => now.includes(f) || !before.includes(f)), ...now]));
  if (!now.includes('product_catalogue')) spec.features = spec.features.filter((f) => !/catalogue|filter|cart|checkout/.test(f));
  syncProducts(spec);
  return { changes, missed };
}

/** "Go ahead", and also "looks good", which is small talk anywhere else. */
export const acceptsDesign = (text: string) =>
  isGoAhead(text) || (/^\s*(?:please\s+)?(?:make|create|build|do)\b/i.test(text) && ASKS_FOR_THE_SITE.test(text)) || /^(?:(?:it|that|this|all|everything)\s*(?:is|'s)?\s*|(?:looks?|sounds?)\s+)*(?:good|great|perfect|right|correct|fine|nice|exactly|excellent|continue)\b[^?]*$/i.test(text.trim());

// ---- what the user sees ------------------------------------------------------------------------

export function describeDesign(spec: ProjectSpecification, corrected?: ReturnType<typeof correctDesign>): string {
  const d = spec.design!;
  const { changes, missed = [] } = corrected ?? {};
  const { colours: c } = d;
  const sections = d.sections.map((s, i) => {
    const row = LAYOUTS[s.layout].range && s.columns > 1 && s.items > s.columns ? `, ${s.columns} in a row` : '';
    const labels = s.labels.length > 0 ? `: ${s.labels.slice(0, 4).join(', ')}${s.labels.length > 4 ? ' …' : ''}` : '';
    return `${i + 1}. ${s.heading ? `**${s.heading}**: ` : ''}${LAYOUTS[s.layout].says(s.items)}${row}${labels}`;
  });
  const works = spec.features.flatMap((f) => ({ shopping_cart: ['the cart'], category_filter: ['the category buttons'], contact_form: ['the contact form'], checkout: ['a trial checkout'] } as Partial<Record<SiteFeature, string[]>>)[f] ?? []);
  if (d.sections.some((s) => s.layout === 'newsletter')) works.push('the newsletter form');
  const others = spec.requiredPages.filter((p) => !/^index\./i.test(p)).length;
  return [
    missed.length > 0 ? `I found nothing in the plan that fits ${missed.map((m) => `“${m.slice(0, 120)}”`).join(' or ')}, or I did not understand it. Please say it in another way, for example with the number of the section.` : '',
    changes === undefined ? 'I have looked at your picture. This is what I understood:'
      : changes.length > 0 ? `I changed this: ${changes.join('; ')}. The plan is now:`
        : missed.length > 0 ? 'The plan has not changed:' : 'I noted that and will use it for the texts, but it did not change the list below:',
    [
      `- **Site**: ${[spec.projectName, spec.purpose].filter(Boolean).join(', ') || 'no name visible'}`,
      `- **Colours**: ${c.main === c.button ? `${colourName(c.main)} for buttons and accents` : `${colourName(c.main)}, with ${colourName(c.button)} for buttons`}, on a page in ${colourName(c.page)}`,
      `- **Style**: ${[...d.style, d.serif ? 'headings with serifs' : 'headings without serifs', d.square ? 'square corners' : 'rounded corners'].join(', ')}`,
      d.navigation.length > 0 ? `- **Menu**: ${d.navigation.join(', ')}` : '',
    ].filter(Boolean).join('\n'),
    `**From top to bottom**\n\n${sections.join('\n')}`,
    [
      works.length > 0 ? `I will make ${works.length > 1 ? `${works.slice(0, -1).join(', ')} and ${works.at(-1)}` : works[0]} work.` : '',
      others > 0 ? `The picture is for the home page; the other ${others === 1 ? 'page gets' : 'pages get'} the same look.` : 'The picture shows one page, so I will build one page. Name more pages if you need them.',
      'It will be similar, not an exact copy: fonts, spacing and icons differ, and pictures are patterns until you add your own.',
    ].filter(Boolean).join(' '),
    'If something is wrong, tell me, for example “remove section 2”, “make the buttons green” or “8 products, 4 in a row”. If it is right, say **go ahead**.',
  ].filter(Boolean).join('\n\n');
}
