import crypto from 'node:crypto';
import { ProjectKind, ProjectSpecification, SiteFeature } from '../types.js';
import { isBareRequest, isGoAhead } from './intent.js';

export { isBareRequest };

/**
 * Builds the persistent project specification from the user's own words.
 *
 * Extraction is deterministic on purpose. The user's statements are also kept verbatim, so a
 * requirement no rule recognises still reaches the code generator instead of being dropped.
 */

const HOME = /^(?:home|homepage|home\s+page|index|main|landing)$/i;
const PAGE_WORDS = [
  'home', 'about', 'about us', 'services', 'contact', 'contact us', 'products', 'product', 'shop', 'store', 'portfolio', 'gallery',
  'pricing', 'blog', 'faq', 'team', 'our team', 'menu', 'testimonials', 'careers', 'news', 'events', 'projects', 'reservations',
  'booking', 'cart', 'checkout', 'login', 'register', 'sign up', 'dashboard', 'support', 'courses', 'rooms', 'clients', 'features',
  'privacy policy', 'terms', 'locations', 'collections', 'categories', 'our story', 'partners', 'resources', 'how it works',
];
const PAGE_SET = new Set(PAGE_WORDS);

const COLORS: Record<string, string> = {
  maroon: '#800000', burgundy: '#800020', crimson: '#dc143c', red: '#c62828', pink: '#d81b60', coral: '#ff7f50', orange: '#ef6c00',
  gold: '#d4af37', golden: '#d4af37', yellow: '#fbc02d', beige: '#f5f5dc', cream: '#fffdd0', ivory: '#fffff0', brown: '#6d4c41',
  olive: '#808000', lime: '#7cb342', green: '#2e7d32', emerald: '#047857', teal: '#00796b', turquoise: '#1abc9c', cyan: '#0097a7',
  blue: '#1565c0', navy: '#0b1f3a', indigo: '#3949ab', purple: '#6a1b9a', violet: '#7c3aed', magenta: '#c2185b', black: '#111111',
  white: '#ffffff', grey: '#6b7280', gray: '#6b7280', silver: '#c0c0c0', charcoal: '#36454f', slate: '#475569', bronze: '#8c5a2b', lavender: '#b7a6e0', mustard: '#d4a017', terracotta: '#c4573a', khaki: '#b5a77a',
};
const COLOR_ALT = `(?:(?:dark|deep|light|pale|soft)[\\s-]+)?(?:${Object.keys(COLORS).join('|')})`;
const STYLE_WORDS =
  /\b(minimal(?:ist|istic)?|modern|corporate|luxur(?:y|ious)|premium|elegant|professional|playful|vintage|retro|futuristic|clean|bold|dark\s+(?:mode|theme)|light\s+(?:mode|theme)|glassmorphism|gradient)\b/gi;

const PURPOSE_WORDS =
  /\b(business|corporate|company|portfolio|blog|restaurant|caf[eé]|bakery|hotel|travel|tourism|school|education|university|clothing|fashion|jewell?ery|furniture|grocery|pharmacy|medical|clinic|hospital|dental|law\s+firm|legal|real\s+estate|construction|photography|music|fitness|gym|salon|spa|church|temple|charity|non-?profit|ngo|agency|consult(?:ing|ancy)|start-?up|saas|finance|fintech|bank(?:ing)?|microfinance|insurance|accounting|logistics|automotive|car\s+rental|e-?commerce|online\s+(?:store|shop)|event|wedding|news|technology|software|personal|gaming|sports|food|pets?|art)\b/i;

const WEB = /\b(web\s*-?\s*sites?|web\s*-?\s*apps?|web\s+applications?|web\s*-?\s*pages?|landing\s+pages?|e-?commerce|online\s+(?:store|shop)|storefront|html|site)\b/i;
const WEB_SINHALA = /වෙබ්\s*(?:අඩවි|සයිට්|පිටු)/;
const OTHER_STACK =
  /\b(c#|\.net|asp\.net|dapper|entity\s+framework|react\s+native|expo|next\.js|vue|angular|svelte|django|flask|fastapi|express|nest\.?js|spring|laravel|php|rust|golang|kotlin|swift|t-?sql|sql\s+server|stored\s+procedures?|python|typescript|react|cli|command[\s-]line|backend|api)\b/i;
const FILE_RE = /(?<![\w/.-])(?:[\w-]+\/)*[\w.-]+\.(?:html?|css|jsx?|tsx?|mjs|cjs|py|cs|csproj|sql|json|md|svg|razor|aspx|java|go|rs|php|sh|ya?ml|txt)\b/gi;
const NOT_A_FILE = /^(?:node|next|vue|nest|express|three|d3|chart|alpine|asp)\.(?:js|ts)$/i;

const uniq = (items: string[]): string[] => Array.from(new Set(items.map((s) => s.trim()).filter(Boolean)));

export function colorHex(name: string): string | undefined {
  const [, shade, base] = name.toLowerCase().match(/^(?:(dark|deep|light|pale|soft) )?(.+)$/) ?? [];
  const hex = COLORS[base];
  if (!hex || !shade) return hex;
  const [towards, share] = shade === 'dark' ? [0, 0.4] : shade === 'deep' ? [0, 0.2] : [255, 0.6];
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + towards * share).toString(16).padStart(2, '0')).join('');
}

function pageFile(name: string): string | null {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9\s&-]/g, ' ')
    .replace(/^(?:\s*(?:and|the|a|an|with|including|include|like|such\s+as|namely|pages?|consists?\s+of|of|has|have|must|should|i\s+need|need|want|please|add|create|also|separate|new)\b)+/g, '')
    .replace(/\b(?:pages?|screens?|etc|too|also|please|section)\b\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  if (HOME.test(clean)) return 'index.html';
  const base = clean.replace(/\s+us$/, '');
  if (!PAGE_SET.has(clean) && !PAGE_SET.has(base)) return null;
  return `${base.replace(/&/g, 'and').replace(/\s+/g, '-')}.html`;
}

/** Splits "Home, About, Services and Contact" and keeps the entries that name pages. */
function pagesInList(segment: string): string[] {
  return segment
    .split(/,|;|\/|\||\n|&|\band\b|\bplus\b/i)
    .map(pageFile)
    .filter((f): f is string => Boolean(f));
}

const LIST_START = /^.*(?:\b(?:with|include|includes|including|has|have|having|need|needs|want|add|create|make|build|of|are|like)\b|:)\s*/i;
/** Words that describe pages in general, or parts of a page, rather than name one. */
const NO_PAGE_NAME = new RegExp(`^(?:an?|the|two|three|four|five|six|\\d+|all|every|each|some|more|other|new|nice|simple|responsive|beautiful|separate|extra|different|web|html|single|landing|full|first|second|last|next|forms?|filters?|cart|basket|checkout|buttons?|menu bar|navigation|footer|header|images?|pictures?|photos?|colou?rs?|${COLOR_ALT})\\b|\\b(?:forms?|scheme|style|design|theme|colou?rs?|web\\s*-?sites?|sites?|web\\s*-?apps?|apps?)$`, 'i');

/**
 * Names in a list of pages that the fixed vocabulary does not know, such as "Home, Tours and Contact
 * pages". A page the user named must never be dropped in silence.
 */
function unusualPages(sentence: string): string[] {
  const lists: string[][] = [];
  const split = (s: string) => s.split(/,|;|\/|\||&|\band\b|\bplus\b/i).map((x) => x.trim()).filter(Boolean);
  for (const m of sentence.matchAll(/\bpages\b/gi)) {
    const before: string[] = [];
    for (const item of split(sentence.slice(0, m.index)).reverse()) {
      const name = item.replace(LIST_START, '').trim();
      if (name.split(/\s+/).length > 3 || !name) break;
      before.unshift(name);
      if (name !== item) break;
    }
    const after: string[] = [];
    const rest = sentence.slice(m.index! + 5).match(/^\s*(?::|\(|for\b|called\b|named\b|are\b|like\b|such\s+as\b)\s*(.*)$/i)?.[1] ?? '';
    for (const item of split(rest.split(/[)]|\b(?:with|in|using|that|which|where|so)\b/i)[0])) {
      if (item.split(/\s+/).length > 3) break;
      after.push(item);
    }
    lists.push(before, after);
  }
  return lists.flatMap((list) => {
    // "Business website, maroon and white, Home, About": what stands before Home describes the site.
    const names = list.slice(Math.max(0, list.findIndex((n) => pageFile(n) === 'index.html')));
    if (names.length < 2 || !names.some((n) => pageFile(n))) return [];
    // A lower-case word at the end of the list may be something else: "responsive, home and contact pages".
    return names.filter((n, i) => !pageFile(n) && !NO_PAGE_NAME.test(n) && !n.match(STYLE_WORDS) && (/^\p{Lu}/u.test(n) || (i > 0 && i < names.length - 1)))
      .map((n) => n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean).map((n) => `${n}.html`);
  });
}

export function extractPagesFromPrompt(prompt: string): string[] {
  const pages = (prompt.match(/(?<![\w/.-])[\w-]+\.html?\b/gi) || []).map((f) => f.toLowerCase());
  const text = prompt.replace(FILE_RE, ' ');
  for (const sentence of text.split(/[.!?\n](?:\s|$)/)) {
    // "contact form" / "about 5 products" name a feature or a quantity, not a page.
    const s = sentence.replace(/\bcontact\s+(?:forms?|details|information|number)\b/gi, ' ').replace(/\babout\s+\d+/gi, ' ');
    const listed = pagesInList(s.replace(/[()[\]:]/g, ','));
    if (/\bpages?\b|\bnav(?:igation)?\b|\bmenu\b/i.test(s)) {
      pages.push(...inOrder(s, [...listed, ...unusualPages(s)]));
      for (const m of s.matchAll(/\b((?:[\w-]+\s+){1,3})pages?\b/gi)) {
        const words = m[1].trim().split(/\s+/);
        for (let n = Math.min(3, words.length); n >= 1; n--) {
          const f = pageFile(words.slice(-n).join(' '));
          if (f) {
            pages.push(f);
            break;
          }
        }
      }
    } else if (listed.length >= 3) {
      pages.push(...listed); // "Home, About, Services, Contact" with no other words
    }
  }
  return uniq(pages);
}

/** Pages in the order in which the user names them. */
function inOrder(sentence: string, files: string[]): string[] {
  const at = (f: string) => (f === 'index.html' ? -1 : sentence.toLowerCase().search(new RegExp(`\\b${f.replace(/\.html$/, '').replace(/-/g, '\\W+(?:and\\W+)?')}`)));
  return [...files].sort((a, b) => at(a) - at(b));
}

function removedPages(prompt: string, known: string[] = []): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/\b(?:remove|delete|drop|without|exclude|get\s+rid\s+of|no\s+need\s+for|don'?t\s+(?:need|want))\s+(?:the\s+|a\s+|an\s+|any\s+)?([\w\s,&-]{3,60}?)\s+pages?\b/gi)) {
    const named = m[1].toLowerCase().split(/,|&|\band\b/).map((n) => `${n.trim().replace(/\s+/g, '-')}.html`);
    out.push(...pagesInList(m[1]), ...named.filter((f) => known.includes(f)));
  }
  return uniq(out).filter((p) => p !== 'index.html');
}

export function extractColors(prompt: string): string[] {
  return uniq((prompt.match(new RegExp(`\\b(${COLOR_ALT})\\b`, 'gi')) || []).map((c) => c.toLowerCase().replace('golden', 'gold').replace('gray', 'grey').replace(/[\s-]+/g, ' ')));
}

function extractFiles(prompt: string): string[] {
  return uniq((prompt.match(FILE_RE) || []).map((f) => f.replace(/^\.\//, '')).filter((f) => !NOT_A_FILE.test(f)));
}

function extractPurpose(prompt: string, answering: boolean): string | undefined {
  const forWhat = prompt.match(
    /\bfor\s+(?:a|an|my|our|the|his|her|their)\s+([\p{L}][\p{L}\s'&-]{2,48}?)(?=\s*(?:[.,;:!?\n]|$|\b(?:with|using|that|which|where|and|called|named|having|including|in|use|project|web\s*site|site)\b))/iu,
  );
  if (forWhat && !/^(?:web|site|page|project|zip|desktop|mobile|download|user|home|contact|following|same)\b/i.test(forWhat[1])) return forWhat[1].trim();
  const typed = prompt.match(PURPOSE_WORDS);
  if (!typed) return undefined;
  if (answering) return typed[1].toLowerCase();
  return new RegExp(`${typed[1].replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:\\s+[\\w-]+){0,3}\\s+(?:web|site|store|shop|app|brand|company|landing|platform|page)`, 'i').test(prompt) ||
    /e-?commerce|online/i.test(typed[1])
    ? typed[1].toLowerCase()
    : undefined;
}

function extractName(prompt: string): string | undefined {
  const m =
    prompt.match(/\b(?:called|named|titled|brand\s+name\s+is|company\s+name\s+is|business\s+name\s+is|name\s+is|name\s*:)\s+["“']?([A-Z0-9][\w&'-]*(?:\s+(?:(?:and|of|the)\s+){0,2}[A-Z0-9&][\w&'-]*){0,4})/) ||
    prompt.match(/["“]([A-Z][\w&' -]{1,40})["”]/);
  return m?.[1].trim();
}

const FEATURE_RULES: Array<[SiteFeature, RegExp]> = [
  ['contact_form', /\b(contact|enquiry|inquiry|feedback|booking|registration|reservation|sign-?up)\s+forms?\b|\bforms?\b/i],
  ['category_filter', /\bfilter(?:s|ing|able)?\b|\bby\s+category\b/i],
  ['shopping_cart', /\b(shopping\s+)?(?:cart|basket)\b/i],
  ['checkout', /\bcheck-?\s?out\b/i],
  ['product_catalogue', /\b(e-?commerce|online\s+(?:store|shop)|product\s+(?:list|grid|catalog(?:ue)?|cards?)|products?\b)/i],
  ['todo_list', /\bto-?\s?do(?:\s+(?:list|app))?\b|\btask\s+(?:list|manager|tracker)\b/i],
  // "Interactive contact form" describes the form, which has its own test.
  ['interactive_elements', /\binteractive(?!\s+(?:\w+\s+)?(?:forms?|cart|to-?do|website|site)\b)|\bmodal|\bdropdown|\btabs\b|\baccordion|\bcarousel|\bslider|\banimation/i],
];

export function extractFeatures(prompt: string): { add: SiteFeature[]; remove: SiteFeature[] } {
  const negated = (prompt.match(/\b(?:no|without|remove|delete|drop|don'?t\s+(?:need|want)|do\s+not\s+(?:need|want|add))\s+[^.,;\n]{0,50}/gi) || [])
    .map((s) => s.replace(/\b(?:but|instead|and\s+add)\b.*/i, ''))
    .join(' | ');
  const add: SiteFeature[] = [];
  const remove: SiteFeature[] = [];
  for (const [feature, re] of FEATURE_RULES) {
    if (negated && re.test(negated)) {
      // "remove the item button in the cart" edits the cart; only "remove the cart" drops it.
      const target = new RegExp(`\\b(?:no|without|remove|delete|drop|want|need|add)\\s+(?:the\\s+|a\\s+|any\\s+)?(?:\\w+\\s+)?(?:${re.source})`, 'i');
      if (target.test(negated)) {
        remove.push(feature);
        continue;
      }
    }
    if (re.test(prompt)) add.push(feature);
  }
  if (/\be-?commerce\b|\bonline\s+(?:store|shop)\b/i.test(prompt) && !remove.includes('shopping_cart')) {
    add.push('shopping_cart', 'checkout');
  }
  return { add: Array.from(new Set(add)), remove };
}

/** Text files the project must contain, derived from pages, explicit file names and features. */
function deriveFiles(spec: ProjectSpecification, explicit: string[]): string[] {
  if (spec.kind !== 'website') return uniq([...spec.requiredFiles, ...explicit]);
  if (spec.singleFile) return [explicit.find((f) => /\.html?$/i.test(f)) || spec.requiredPages[0] || 'index.html'];
  const has = (re: RegExp) => [...explicit, ...spec.requiredFiles].find((f) => re.test(f));
  const css = has(/\.css$/i) || 'style.css';
  const js = has(/\.js$/i) || 'script.js';
  const extras = uniq([...spec.requiredFiles, ...explicit]).filter((f) => !/\.(?:html?|css|js|svg|png|jpe?g|webp)$/i.test(f));
  return uniq([...spec.requiredPages, css, js, ...spec.requiredAssets, ...extras]);
}

export function mergeProjectSpecification(
  existing: ProjectSpecification | undefined,
  userPrompt: string,
  projectId?: string,
): ProjectSpecification {
  const now = new Date().toISOString();
  const text = userPrompt.trim();
  const gathering = Boolean(existing && !existing.projectId);
  const summary: string[] = [];
  const explicitFiles = extractFiles(text);
  const prevKind: ProjectKind | undefined = existing?.kind;
  const looksWeb = WEB.test(text) || WEB_SINHALA.test(text) || explicitFiles.some((f) => /\.html?$/i.test(f));
  const kind: ProjectKind =
    prevKind ?? (looksWeb && !(OTHER_STACK.test(text) && !/\bhtml\b/i.test(text)) ? 'website' : looksWeb || !OTHER_STACK.test(text) && /\b(page|to-?do|calculator|game|store|shop|portfolio)\b/i.test(text) && explicitFiles.every((f) => /\.(?:html?|css|js)$/i.test(f)) ? 'website' : 'software');

  const spec: ProjectSpecification = existing
    ? structuredClone(existing)
    : {
        id: `spec_${crypto.randomUUID().slice(0, 8)}`,
        kind,
        objective: text,
        functionalRequirements: [],
        nonFunctionalRequirements: ['Works offline with local assets only'],
        features: [],
        techStack: [],
        requiredPages: [],
        requiredFiles: [],
        requiredTests: [],
        colors: [],
        visualDesignPreferences: [],
        requiredAssets: [],
        userApprovedDecisions: [],
        outstandingClarifications: [],
        acceptanceCriteria: [],
        statements: [],
        singleFile: false,
        wantsZip: false,
        clarificationRounds: 0,
        changes: [],
        implementationState: 'understanding_requirements',
        updatedAt: now,
      };
  // Specifications saved by earlier versions lack the newer fields.
  for (const key of ['features', 'colors', 'statements', 'changes', 'requiredTests'] as const) {
    if (!Array.isArray(spec[key])) (spec as unknown as Record<string, unknown>)[key] = [];
  }
  spec.kind ??= kind;
  spec.clarificationRounds ??= 0;
  spec.implementationState ??= 'incomplete';
  if (projectId) spec.projectId = projectId;

  const purpose = extractPurpose(text, gathering && !spec.purpose);
  if (purpose && purpose !== spec.purpose && (!spec.purpose || gathering)) {
    spec.purpose = purpose;
    summary.push(`purpose: ${purpose}`);
  }
  const name = extractName(text);
  if (name && name !== spec.projectName) {
    spec.projectName = name;
    summary.push(`name: ${name}`);
  }

  // "Olive Court" and "Blue Lagoon" are names, not colour schemes.
  const colors = extractColors(spec.projectName ? text.replaceAll(spec.projectName, ' ') : text);
  if (colors.length > 0 && colors.join() !== spec.colors.join()) {
    const additive = spec.colors.length > 0 && /\b(also|add|as\s+well|accent)\b/i.test(text) && !/\b(change|replace|instead|switch)\b/i.test(text);
    // "change red to navy" and "navy instead of red" both mention the colour that is going away.
    const dropped = Array.from(
      text.matchAll(new RegExp(`(?:\\bfrom\\s+|\\binstead\\s+of\\s+|\\breplace\\s+(?:the\\s+)?|\\bchange\\s+(?:the\\s+)?|\\bnot\\s+)(${COLOR_ALT})\\b`, 'gi')),
    ).map((m) => m[1].toLowerCase().replace(/[\s-]+/g, ' '));
    // "Change the green" also means the dark green.
    const goes = (c: string) => dropped.some((d) => c === d || c.endsWith(` ${d}`));
    const next = colors.filter((c) => !dropped.includes(c));
    spec.colors = uniq(additive ? [...spec.colors, ...next] : dropped.length > 0 ? [...next, ...spec.colors.filter((c) => !goes(c))] : next);
    summary.push(`colours: ${spec.colors.join(' and ')}`);
  }
  const styles = uniq((text.match(STYLE_WORDS) || []).map((s) => s.toLowerCase()));
  if (styles.some((s) => !spec.visualDesignPreferences.includes(s))) {
    spec.visualDesignPreferences = uniq([...spec.visualDesignPreferences, ...styles]);
    summary.push(`style: ${styles.join(', ')}`);
  }

  spec.singleFile =
    spec.singleFile ||
    (!existing && /\b(single|self-contained|one\s+(?:html\s+)?file|standalone)\b/i.test(text) && explicitFiles.filter((f) => /\.html?$/i.test(f)).length <= 1 &&
      !explicitFiles.some((f) => /\.(?:css|js)$/i.test(f)));

  if (spec.kind === 'website') {
    const drop = removedPages(text, spec.requiredPages);
    const found = extractPagesFromPrompt(text).filter((p) => !drop.includes(p));
    const pages = uniq([...spec.requiredPages, ...found]).filter((p) => !drop.includes(p));
    if (found.length > 0 && !spec.singleFile && !pages.includes('index.html')) pages.unshift('index.html');
    const added = pages.filter((p) => !spec.requiredPages.includes(p));
    const gone = spec.requiredPages.filter((p) => !pages.includes(p));
    if (added.length > 0) summary.push(`pages: ${added.join(', ')}`);
    if (gone.length > 0) {
      summary.push(`removed pages: ${gone.join(', ')}`);
      spec.requiredFiles = spec.requiredFiles.filter((f) => !gone.includes(f));
    }
    spec.requiredPages = pages;

    const { add, remove } = extractFeatures(text);
    const features = Array.from(new Set([...spec.features, ...add])).filter((f) => !remove.includes(f));
    if (features.includes('checkout') && !features.includes('shopping_cart') && !remove.includes('shopping_cart')) features.push('shopping_cart');
    if (features.includes('shopping_cart') && !features.includes('product_catalogue')) features.push('product_catalogue');
    const newFeatures = features.filter((f) => !spec.features.includes(f));
    if (newFeatures.length > 0) summary.push(`features: ${newFeatures.join(', ').replace(/_/g, ' ')}`);
    if (remove.length > 0) summary.push(`removed features: ${remove.join(', ').replace(/_/g, ' ')}`);
    spec.features = features;
    const count = text.match(/\b(\d{1,2}|two|three|four|five|six|eight|ten|twelve)\s+(?:[\w-]+\s+){0,2}(?:products?|items)\b/i);
    if (count) {
      const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12 };
      spec.minProducts = words[count[1].toLowerCase()] ?? Number(count[1]);
    }
    if (!/\bhtml5?\b/i.test(spec.techStack.join())) spec.techStack = ['HTML5', 'CSS3', 'JavaScript'];
  } else {
    spec.techStack = uniq([...spec.techStack, ...(text.match(new RegExp(OTHER_STACK.source, 'gi')) || [])]);
  }

  const zip = /\b(zip|archive|downloadable|package\s+(?:it|the|everything|this))\b/i.test(text);
  if (zip && !spec.wantsZip) {
    spec.wantsZip = true;
    summary.push('deliver as ZIP');
  }
  if (gathering && isGoAhead(text)) spec.userApprovedDecisions = uniq([...spec.userApprovedDecisions, `Approved: "${text.slice(0, 120)}"`]);

  const explicitText = explicitFiles.filter((f) => !/\.(?:svg|png|jpe?g|webp)$/i.test(f));
  const explicitAssets = explicitFiles.filter((f) => /\.(?:svg|png|jpe?g|webp)$/i.test(f));
  spec.requiredAssets = uniq([...spec.requiredAssets, ...explicitAssets]);
  spec.requiredFiles = deriveFiles(spec, spec.kind === 'website' ? explicitText : [...explicitText, ...explicitAssets]);

  if (text && !(gathering && isGoAhead(text) && text.length < 30)) spec.statements = [...spec.statements, text];
  if (existing) spec.changes = [...spec.changes, { at: now, message: text, summary }];
  spec.objective = describeObjective(spec);
  spec.functionalRequirements = describeFunctional(spec);
  spec.nonFunctionalRequirements = uniq([
    ...spec.nonFunctionalRequirements,
    ...(spec.kind === 'website' ? ['Responsive at desktop (1280px) and mobile (390px) widths'] : []),
  ]);
  spec.acceptanceCriteria = describeAcceptance(spec);
  spec.requiredTests = spec.kind === 'website' ? ['Browser checks at 1280px and 390px'] : spec.requiredTests;
  spec.outstandingClarifications = missingInformation(spec);
  spec.updatedAt = now;
  return spec;
}

function describeObjective(spec: ProjectSpecification): string {
  const first = spec.statements[0] || spec.objective;
  if (spec.kind !== 'website') return first;
  const bare = isBareRequest(first);
  if (!bare) return first;
  return [`Website${spec.projectName ? ` "${spec.projectName}"` : ''}`, spec.purpose ? `for: ${spec.purpose}` : ''].filter(Boolean).join(' ');
}

const FEATURE_TEXT: Record<SiteFeature, string> = {
  contact_form: 'Contact form that rejects invalid input and confirms a valid submission (demonstration only, nothing is sent)',
  category_filter: 'Category filter that shows only matching products and can be reset',
  shopping_cart: 'Shopping cart with add, quantity change, removal and correct totals',
  checkout: 'Simulated checkout with an order confirmation',
  product_catalogue: 'Product catalogue with names, prices and add-to-cart buttons',
  todo_list: 'Task list: add a task, mark it done, delete it',
  interactive_elements: 'Interactive elements that visibly respond to the user',
};

function describeFunctional(spec: ProjectSpecification): string[] {
  return uniq([
    ...(spec.requiredPages.length > 1 ? [`Working navigation between ${spec.requiredPages.join(', ')}`] : []),
    ...spec.features.map((f) => FEATURE_TEXT[f]),
  ]);
}

function describeAcceptance(spec: ProjectSpecification): string[] {
  if (spec.kind !== 'website') return ['Every requested file exists, is complete and passes a syntax check'];
  return [
    'Every required file exists and is complete',
    'Every page loads without script errors, broken images or empty sections',
    ...(spec.requiredPages.length > 1 ? ['Navigation reaches every page from every page'] : []),
    ...spec.features.map((f) => FEATURE_TEXT[f]),
    ...(spec.colors.length > 0 ? [`The palette is visible in the rendered pages: ${spec.colors.join(', ')}`] : []),
  ];
}

function missingInformation(spec: ProjectSpecification): string[] {
  if (spec.kind !== 'website') return [];
  const out: string[] = [];
  if (!spec.purpose && spec.features.length === 0) out.push('purpose');
  if (spec.requiredPages.length === 0 && !spec.singleFile) out.push('pages');
  if (spec.colors.length === 0 && spec.visualDesignPreferences.length === 0) out.push('design');
  return out;
}

/**
 * Enough to start building? A detailed first message starts at once; a bare one is answered with
 * questions, and once the user has answered twice, sensible defaults fill what is left.
 */
export function isSpecificationReady(spec: ProjectSpecification, latest: string): boolean {
  if (spec.kind !== 'website') return !isBareRequest(latest) || spec.requiredFiles.length > 0;
  if (spec.statements.every(isBareRequest) && !isGoAhead(latest)) return false;
  if (isGoAhead(latest) && spec.clarificationRounds > 0) return true;
  if (spec.singleFile || /\bhtml\b/i.test(latest) || spec.wantsZip) return true;
  const missing = missingInformation(spec);
  if (missing.length === 0) return true;
  if (spec.requiredPages.length > 0 && spec.purpose) return true;
  if (spec.features.some((f) => f === 'todo_list')) return true;
  if (spec.features.length >= 2 && !missing.includes('purpose') && spec.requiredPages.length + spec.colors.length > 0) return true;
  return spec.clarificationRounds >= 2 && missing.length <= 2 && !isBareRequest(latest);
}

/** Fills only what the user left open, once building starts, and records that it did. */
export function applyDefaults(spec: ProjectSpecification): ProjectSpecification {
  const next = structuredClone(spec);
  if (next.kind === 'website') {
    const chosen: string[] = [];
    if (next.requiredPages.length === 0) {
      const oneView = next.singleFile || next.features.includes('todo_list') || (!next.purpose && next.statements.some((s) => /\bhtml\b|\bapp\b/i.test(s)));
      next.requiredPages = oneView || next.features.includes('shopping_cart') ? ['index.html'] : ['index.html', 'about.html', 'services.html', 'contact.html'];
      chosen.push(`pages: ${next.requiredPages.join(', ')}`);
    }
    if (next.requiredPages.includes('contact.html') && !next.features.includes('contact_form') && !next.changes.some((c) => c.summary.some((s) => /removed features:.*contact/.test(s)))) {
      next.features.push('contact_form');
      chosen.push('contact form on the contact page');
    }
    if (chosen.length > 0) next.userApprovedDecisions = uniq([...next.userApprovedDecisions, ...chosen.map((c) => `Default chosen by NEXORA: ${c}`)]);
    next.requiredFiles = deriveFiles(next, next.requiredFiles);
    next.functionalRequirements = describeFunctional(next);
    next.acceptanceCriteria = describeAcceptance(next);
  }
  next.outstandingClarifications = [];
  return next;
}

const QUESTIONS: Record<string, string> = {
  purpose: '**Purpose**: what is it for? For example a business, a portfolio or an online shop.',
  pages: '**Pages**: which pages do you need? For example Home, About, Services and Contact.',
  design: '**Look**: any colours or style you want?',
};

/** Asks only for what is still open and repeats back what is already settled. */
export function buildClarificationReply(spec: ProjectSpecification): string {
  const known = [
    spec.projectName ? `name: ${spec.projectName}` : '',
    spec.purpose ? `purpose: ${spec.purpose}` : '',
    spec.requiredPages.length > 0 ? `pages: ${spec.requiredPages.map(pageTitle).join(', ')}` : '',
    spec.colors.length > 0 ? `colours: ${spec.colors.join(' and ')}` : '',
    spec.visualDesignPreferences.length > 0 ? `style: ${spec.visualDesignPreferences.join(', ')}` : '',
    spec.features.length > 0 ? `features: ${spec.features.join(', ').replace(/_/g, ' ')}` : '',
    spec.pictures?.length ? `your pictures: ${spec.pictures.map((p) => p.description || 'one without a description').join(', ')}` : '',
  ].filter(Boolean);
  const open = spec.outstandingClarifications.map((k) => `- ${QUESTIONS[k]}`);
  if (spec.features.length === 0) open.push('- **Features**: anything interactive, such as a contact form or a shopping cart?');
  return [
    known.length > 0 ? `Noted so far: ${known.join('; ')}.` : 'Yes, I can build that for you.',
    `${known.length > 0 ? 'To finish the plan, tell me' : 'A few details will help me get it right'}:`,
    open.join('\n'),
    'You can answer in one message, or say **go ahead** and I will choose sensible defaults.',
  ].join('\n\n');
}

export function pageTitle(file: string): string {
  if (/^index\.html?$/i.test(file)) return 'Home';
  return file
    .replace(/\.html?$/i, '')
    .split(/[-_]/)
    .map((w) => (w === 'faq' ? 'FAQ' : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Everything a code generator must respect. Later user statements override earlier ones. */
export function buildSpecContextSummary(spec: ProjectSpecification): string {
  return [
    `Objective: ${spec.objective}`,
    spec.projectName ? `Name: ${spec.projectName}` : '',
    spec.purpose ? `Purpose: ${spec.purpose}` : '',
    spec.requiredPages.length > 0 ? `Pages: ${spec.requiredPages.map((p) => `${pageTitle(p)} (${p})`).join(', ')}` : '',
    spec.requiredFiles.length > 0 ? `Files: ${spec.requiredFiles.join(', ')}` : '',
    spec.colors.length > 0 ? `Colours: ${spec.colors.map((c) => (colorHex(c) ? `${c} (${colorHex(c)})` : c)).join(', ')}` : '',
    spec.visualDesignPreferences.length > 0 ? `Style: ${spec.visualDesignPreferences.join(', ')}` : '',
    spec.functionalRequirements.length > 0 ? `Required behaviour:\n${spec.functionalRequirements.map((r) => `- ${r}`).join('\n')}` : '',
    spec.statements.length > 0
      ? `The user's own words, oldest first (later ones override earlier ones):\n${spec.statements.slice(-12).map((s) => `- ${s.slice(0, 1200)}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
