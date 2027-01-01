import { classNames } from './markup.js';

/**
 * Every new site starts from this stylesheet. A small model writes weak CSS, so the application sets
 * colours, type and layout, and the model only adds rules for what is not covered here.
 *
 * The file has three parts: the design settings (custom properties), the base styles in a cascade
 * layer, and the styles for this site. Rules outside a layer always win over rules inside one, so
 * an added rule works without having to outweigh the base.
 */

export type DesignTokens = Array<[name: string, value: string]>;

export interface DesignInput {
  /** Requested colours, in the order the user named them. */
  palette: Array<{ name: string; hex: string }>;
  purpose: string;
  siteName: string;
  /** Everything the user wrote about the project, in lower case. */
  requested: string;
  preferences: string[];
  /** Colours and shapes of a design the user wants to follow. They are used as they are. */
  look?: { page: string; main: string; button: string; bar?: string; serif: boolean; square: boolean };
}

// ---- colour arithmetic -----------------------------------------------------------------------

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
/** `share` of `b` in `a`. */
export const mix = (a: string, b: string, share: number) => toHex(rgb(a).map((v, i) => v * (1 - share) + rgb(b)[i] * share));

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const INK = '#1b1d22';
const readableOn = (background: string) => (contrast('#ffffff', background) >= contrast(INK, background) ? '#ffffff' : INK);

/** Moves a colour towards black or white until it can be read on every given background. */
function readable(colour: string, backgrounds: string[], ratio: number): string {
  const towards = readableOn(backgrounds[0]) === '#ffffff' ? '#ffffff' : '#000000';
  for (let share = 0; share < 1; share += 0.05) {
    const c = mix(colour, towards, share);
    if (backgrounds.every((b) => contrast(c, b) >= ratio)) return c;
  }
  return towards;
}

/** The colour itself, or the nearest shade of it that text can be read on. */
function ground(colour: string): string {
  const towards = readableOn(colour) === '#ffffff' ? '#000000' : '#ffffff';
  for (let share = 0; share < 0.5; share += 0.02) {
    const c = mix(colour, towards, share);
    if (contrast(readableOn(c), c) >= 4.5) return c;
  }
  return colour;
}

const isGrey = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex)) < 24;
const isNeutralLight = (hex: string) => luminance(hex) >= 0.5 && Math.max(...rgb(hex)) - Math.min(...rgb(hex)) < 52;

// ---- design settings -------------------------------------------------------------------------

const PALETTES = {
  food: ['#8a3b1e', '#c9842b', '#fffaf3'],
  health: ['#0f5e63', '#d9694c', '#f8fbfb'],
  formal: ['#1e3a5f', '#b07d2b', '#ffffff'],
  nature: ['#2f5d3a', '#d08a2e', '#fbfcf8'],
  technical: ['#26408f', '#0f9484', '#ffffff'],
  style: ['#2f2c30', '#b0644a', '#faf8f5'],
} as const;

const SUBJECTS: Array<[RegExp, keyof typeof PALETTES]> = [
  [/restaurant|caf[eé]|bakery|food|grocery|hotel|coffee|catering|\btea\b/i, 'food'],
  [/medical|clinic|hospital|dental|pharmacy|health|spa\b|yoga|fitness|gym/i, 'health'],
  [/law|legal|financ|bank|insurance|account|consult|corporate|business|company|real estate|logistics/i, 'formal'],
  [/garden|farm|nature|charity|non-?profit|ngo|school|education|pets?|travel|tourism/i, 'nature'],
  [/tech|software|saas|start-?up|gaming|app|task|tool|calculator/i, 'technical'],
  [/fashion|cloth|jewel|wedding|photo|salon|furniture|\bart\b|music|portfolio|personal|event/i, 'style'],
];

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const GEOMETRIC = 'Avenir, "Avenir Next", Montserrat, Corbel, "URW Gothic", system-ui, sans-serif';
const ROUNDED = 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, "Arial Rounded MT Bold", system-ui, sans-serif';

/** The settings for a followed design: each colour has the place it has in the picture. */
function lookTokens(look: NonNullable<DesignInput['look']>): DesignTokens {
  const surface = look.page;
  const dark = luminance(surface) < 0.2;
  const primary = ground(look.main);
  const button = ground(look.button);
  const alt = dark ? mix(surface, '#ffffff', 0.04) : mix(surface, primary, 0.05);
  const card = dark ? mix(surface, '#ffffff', 0.09) : mix(surface, '#ffffff', 0.75);
  const grounds = [surface, alt, card];
  const text = readable(dark ? '#e6e8ec' : mix(INK, primary, 0.08), grounds, 10);
  const control = grounds.every((g) => contrast(button, g) >= 1.4) ? button : readable(button, grounds, 3);
  // A large coloured area opens the page only where the design has one: black, grey and the button colour stay out.
  const coloured = !dark && primary !== button && !isGrey(primary);
  const heroBg = coloured ? primary : surface;
  const onHero = coloured ? readableOn(heroBg) : text;
  const heroButton = [button, onHero].find((c) => contrast(c, heroBg) >= 1.8) ?? onHero;
  const footerBg = dark ? mix(surface, '#000000', 0.35) : primary === button ? mix(primary, '#000000', 0.7) : primary;
  return [
    ['--primary', primary], ['--on-primary', readableOn(primary)],
    ['--accent', button], ['--accent-2', button],
    ['--control', ground(control)], ['--on-control', readableOn(ground(control))],
    ['--surface', surface], ['--surface-alt', alt], ['--card', card],
    ['--text', text], ['--muted', readable(mix(text, surface, 0.35), grounds, 4.5)],
    ['--heading', text],
    ['--link', readable(control, grounds, 4.5)],
    ['--line', mix(surface, text, 0.14)], ['--field-line', readable(mix(surface, text, 0.4), [card], 3)],
    ...(look.bar ? [['--header-background', ground(look.bar)], ['--on-header', readableOn(ground(look.bar))]] as DesignTokens : []),
    ['--hero-background', heroBg], ['--on-hero', onHero],
    ['--hero-button', heroButton], ['--on-hero-button', readableOn(heroButton)],
    ['--footer-background', footerBg], ['--on-footer', readableOn(footerBg)],
    ['--success', readable('#1b6e2c', grounds, 4.5)], ['--error', readable('#b00020', grounds, 4.5)],
    ['--font-body', SANS], ['--font-heading', look.serif ? SERIF : SANS],
    ['--heading-weight', look.serif ? '600' : '700'],
    ['--radius', look.square ? '0rem' : '0.75rem'],
    ['color-scheme', dark ? 'dark' : 'light'],
  ];
}

/** The same request always gives the same design, so a later change never restyles a site by accident. */
export function designTokens(d: DesignInput): DesignTokens {
  if (d.look) return lookTokens(d.look);
  const says = (re: RegExp) => re.test(d.preferences.join(' '));
  const about = `${d.purpose} ${d.siteName}`;
  const subject = SUBJECTS.find(([re]) => re.test(d.purpose))?.[1] ?? SUBJECTS.find(([re]) => re.test(about))?.[1] ?? 'formal';

  const palette = (d.palette.length > 0 ? d.palette.map((c) => c.hex.toLowerCase()) : [...PALETTES[subject]]).map(ground);
  const lights = palette.filter(isNeutralLight).sort((a, b) => luminance(b) - luminance(a));
  const strong = palette.filter((c) => !lights.includes(c));
  // "Dark mode switch" asks for a feature, "dark theme" for a look.
  const dark = /\bdark[\s-]+(?:theme|mode|design|background|look|style)\b(?!\s+(?:toggle|switch|button|option))/.test(d.requested) ||
    (strong.some((c) => luminance(c) < 0.02) && says(/\bluxur|\bfuturistic/));

  const primary = strong.find((c) => contrast(c, lights[0] ?? '#ffffff') >= 3) ?? strong[0] ?? '#28384f';
  const others = strong.filter((c) => c !== primary);
  const accent = others[0] ?? primary;
  const third = others[1] ?? accent;

  const surface = dark ? mix('#121419', primary, luminance(primary) < 0.02 ? 0 : 0.08) : lights[0] ?? '#ffffff';
  const alt = dark ? mix(surface, '#ffffff', 0.05) : lights[1] ?? luminance(surface) > 0.8 ? mix(surface, primary, 0.045) : mix(surface, '#ffffff', 0.4);
  const card = dark ? mix(surface, '#ffffff', 0.09) : mix(surface, '#ffffff', 0.75);
  const grounds = [surface, alt, card];
  const text = readable(dark ? '#e6e8ec' : mix(INK, primary, 0.08), grounds, 10);
  const quiet = !dark && says(/\bminimal|\bclean\b/);
  const heroBg = quiet ? alt : dark && luminance(primary) < 0.02 ? mix(surface, '#ffffff', 0.05) : primary;
  const onHero = quiet ? text : readableOn(heroBg);
  const heroButton = [accent, primary, onHero].find((c) => contrast(c, heroBg) >= 3) ?? onHero;
  // On a dark page a dark main colour would disappear, so controls use one that stands out.
  const control = [primary, accent].find((c) => grounds.every((g) => contrast(c, g) >= (dark ? 3 : 1.4))) ?? readable(primary, grounds, 3);
  const footerBg = dark ? mix(surface, '#000000', 0.35) : mix(primary, '#000000', luminance(primary) > 0.3 ? 0.82 : 0.25);

  const serif = says(/\belegant|\bluxur|\bpremium|\bvintage|\bclassic/) || (!says(/\bmodern|\bminimal|\bfuturistic|\bplayful/) && /restaurant|caf[eé]|bakery|hotel|wedding|law|legal|fashion|cloth|jewel|spa\b|photo/i.test(d.purpose));
  const heading = says(/\bplayful/) ? ROUNDED : says(/\bfuturistic/) ? GEOMETRIC : serif ? SERIF : SANS;
  const radius = says(/\bplayful/) ? '1.25rem' : says(/\bluxur|\bcorporate|\bvintage/) ? '0.25rem' : says(/\bminimal/) ? '0.375rem' : '0.75rem';

  return [
    ['--primary', primary], ['--on-primary', readableOn(primary)],
    ['--accent', accent], ['--accent-2', third],
    ['--control', ground(control)], ['--on-control', readableOn(ground(control))],
    ['--surface', surface], ['--surface-alt', alt], ['--card', card],
    ['--text', text], ['--muted', readable(mix(text, surface, 0.35), grounds, 4.5)],
    ['--heading', quiet || dark ? text : readable(primary, grounds, 4.5)],
    ['--link', readable(control, grounds, 4.5)],
    ['--line', mix(surface, text, 0.14)], ['--field-line', readable(mix(surface, text, 0.4), [card], 3)],
    ['--hero-background', heroBg], ['--on-hero', onHero],
    ['--hero-button', heroButton], ['--on-hero-button', readableOn(heroButton)],
    ['--footer-background', footerBg], ['--on-footer', readableOn(footerBg)],
    ['--success', readable('#1b6e2c', grounds, 4.5)], ['--error', readable('#b00020', grounds, 4.5)],
    ['--font-body', says(/\bplayful/) ? ROUNDED : SANS], ['--font-heading', heading],
    ['--heading-weight', heading === SERIF ? '600' : '700'],
    ['--radius', radius],
    ['color-scheme', dark ? 'dark' : 'light'],
  ];
}

/** Colours for generated pictures: main, second and page colour. */
export function artPalette(tokens: DesignTokens): string[] {
  const get = (name: string) => tokens.find(([n]) => n === name)![1];
  return [get('--primary'), get('--accent'), get('--surface')];
}

// ---- base styles -----------------------------------------------------------------------------

const GRIDS = ':is(.grid, [class*="-grid"], .cards, .features, .services, .team, .testimonials, .gallery):not(section, ul)';
const CARDS = ':is(.card, [class*="-card"], .testimonial, .service, .feature, .team-member)';

const BASE = `@layer base {
  *, *::before, *::after { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
  body { margin: 0; font-family: var(--font-body); font-size: 1.0625rem; line-height: 1.65; color: var(--text); background: var(--surface); overflow-wrap: break-word; }
  img, svg, video, iframe { display: block; max-width: 100%; height: auto; }
  h1, h2, h3, h4 { margin: 0 0 0.6em; font-family: var(--font-heading); font-weight: var(--heading-weight); line-height: 1.2; color: var(--heading); text-wrap: balance; }
  h1 { font-size: clamp(2.1rem, 1.5rem + 2.6vw, 3.5rem); letter-spacing: -0.015em; }
  h2 { font-size: clamp(1.6rem, 1.3rem + 1.3vw, 2.3rem); letter-spacing: -0.01em; }
  h3 { font-size: 1.25rem; }
  h4 { font-size: 1.0625rem; }
  p, ul, ol, dl, table, blockquote, details { margin: 0 0 1.1rem; }
  p, li, dd { max-width: 65ch; text-wrap: pretty; }
  a { color: var(--link); text-underline-offset: 0.2em; }
  :focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }

  /* Header and navigation */
  .site-header, body > header:has(nav) { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem 2rem; padding: 1rem var(--side); background: var(--header-background, var(--surface)); color: var(--on-header, var(--text)); border-bottom: 1px solid var(--line); }
  body > header:not(:has(nav), .site-header) { padding: 2.5rem var(--side) 0; }
  .site-header :is(h1, h2, p), .logo { margin: 0; font-family: var(--font-heading); font-size: 1.35rem; font-weight: 700; letter-spacing: 0; color: var(--on-header, var(--heading)); text-decoration: none; }
  .logo a, .site-header :is(h1, h2, p) a { color: inherit; text-decoration: none; }
  /* Many pages wrap the header's content once more, and leave the site name without a class. */
  :is(.site-header, body > header) > div:only-child:has(> nav) { display: contents; }
  :is(.site-header, .site-header > div:only-child) > :is(span, strong, a, div):first-child:not(.logo, :has(nav, img)) { font-family: var(--font-heading); font-size: 1.35rem; font-weight: 700; color: var(--heading); text-decoration: none; }
  .logo img { width: auto; height: 2.5rem; }
  nav :is(ul, ol) { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; margin: 0; padding: 0; list-style: none; }
  .site-nav a, header nav a { padding: 0.4rem 0; color: var(--on-header, var(--text)); font-weight: 500; text-decoration: none; border-bottom: 2px solid transparent; }
  .site-nav a:hover, header nav a:hover { border-bottom-color: var(--line); }
  .site-nav a[aria-current="page"], header nav a[aria-current="page"] { color: var(--on-header, var(--link)); border-bottom-color: currentColor; }

  /* Page sections run from edge to edge; their content keeps to a centred column */
  main { display: block; min-height: 60vh; }
  main:has(> section) > * { padding-inline: var(--side); }
  main > section, main:has(> section) > form { padding-block: clamp(3rem, 2rem + 3.5vw, 5.5rem); }
  body > section { padding: clamp(3rem, 2rem + 3.5vw, 5.5rem) var(--side); }
  main > section:nth-of-type(odd):not(.hero, .page-hero, .cta, .band) { background: var(--surface-alt); }
  main:not(:has(> section)) { max-width: 46rem; margin-inline: auto; padding: 2.5rem 1.25rem 4rem; }
  section > :last-child { margin-bottom: 0; }
  section > :is(img, figure) { margin-block: 1.5rem; }
  section > img { width: min(100%, 44rem); max-height: 26rem; object-fit: cover; border-radius: var(--radius); }
  .lead { font-size: 1.2rem; color: var(--muted); }
  section > :is(h2, .lead):has(+ :is(.grid, [class*="-grid"], ul, .steps, form)) { margin-bottom: 1.5rem; }

  /* Opening section */
  main > :is(.hero, .page-hero) { background: var(--hero-background); color: var(--on-hero); }
  :is(.hero, .page-hero) :is(h1, h2, h3, a:not(.btn)) { color: inherit; }
  .page-hero { padding-block: clamp(2.5rem, 2rem + 2vw, 4rem); }
  :is(.hero, .page-hero) h2 { font-size: clamp(2.1rem, 1.5rem + 2.6vw, 3.5rem); }
  :is(.hero, .page-hero) p { font-size: 1.2rem; max-width: 52ch; }
  :is(.hero, .page-hero) :is(.btn, button) { margin-top: 0.75rem; background: var(--hero-button); color: var(--on-hero-button); }
  .hero img { width: 100%; max-height: 26rem; aspect-ratio: 4 / 3; margin-block: 0; object-fit: cover; border-radius: var(--radius); }
  .hero > img { margin-top: 2rem; }

  /* Text beside a picture */
  .split, .hero:has(> .hero-text ~ img) { display: grid; gap: clamp(1.5rem, 1rem + 3vw, 4rem); align-items: center; }
  .split > *, .hero > .hero-text ~ img { margin-block: 0; }
  .split img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--radius); }
  @media (min-width: 52rem) {
    .split, .hero:has(> .hero-text ~ img) { grid-template-columns: 1fr 1fr; }
    .split > :is(h2, h3):first-child { grid-column: 1 / -1; }
  }

  /* Grids and cards */
  ${GRIDS}, main ul:has(> li > :is(img, h3, h4)), section:has(> article + article), section:has(> .card + .card) { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: 1.5rem; }
  ${GRIDS}:has(> :nth-child(3n):last-child), main ul:has(> li:nth-child(3n):last-child > :is(img, h3, h4)), section:has(> article + article):has(> article:nth-of-type(3n):last-of-type) { grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); }
  ${GRIDS} > :is(h2, h3, p), section:has(> article + article) > :not(article), section:has(> .card + .card) > :not(.card) { grid-column: 1 / -1; margin-bottom: 0; }
  main ul:has(> li > :is(img, h3, h4)) { padding: 0; list-style: none; }
  ${CARDS}, ${GRIDS} > :is(article, div), section > article, main ul > li:has(> :is(img, h3, h4)) { display: flex; flex-direction: column; min-width: 0; max-width: none; padding: 1.5rem; background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  :is(${CARDS}, ${GRIDS} > :is(article, div), section > article, main ul > li) > img:first-child:not([width]) { width: calc(100% + 3rem); max-width: none; margin: -1.5rem -1.5rem 1.25rem; aspect-ratio: 4 / 3; object-fit: cover; }
  :is(${CARDS}, ${GRIDS} > :is(article, div), section > article) > :is(h2, h3, h4) { margin-bottom: 0.4rem; font-size: 1.2rem; }
  :is(${CARDS}, ${GRIDS} > :is(article, div), section > article) > p { color: var(--muted); }
  :is(${CARDS}, ${GRIDS} > :is(article, div), section > article) > :last-child { margin-bottom: 0; }
  :is(${CARDS}, ${GRIDS} > :is(article, div), section > article) > :is(.btn, button) { align-self: start; margin-top: auto; }

  /* Buttons */
  .btn, button, input:is([type="submit"], [type="button"], [type="reset"]) { display: inline-block; width: fit-content; min-height: 2.75rem; padding: 0.65rem 1.4rem; border: 1px solid transparent; border-radius: calc(var(--radius) * 0.75); background: var(--control); color: var(--on-control); font: inherit; font-weight: 600; line-height: 1.4; text-align: center; text-decoration: none; cursor: pointer; }
  .btn:hover, button:hover { filter: brightness(1.12); }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  button:is(.filter-btn, .qty-minus, .qty-plus, .remove-item, .delete-btn, .btn-secondary) { background: var(--card); color: var(--text); border-color: var(--field-line); font-weight: 500; }

  /* Forms */
  main form { display: grid; gap: 1.1rem; max-width: 38rem; }
  form > div, fieldset { display: grid; gap: 0.4rem; }
  form br { display: none; }
  form p { margin: 0; }
  form > label:not(:has(input, select, textarea)) { margin-bottom: -0.75rem; }
  label { font-weight: 600; }
  input, select, textarea { font: inherit; color: var(--text); accent-color: var(--control); }
  input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="submit"], [type="button"], [type="reset"]), select, textarea { display: block; width: 100%; min-height: 2.75rem; padding: 0.6rem 0.8rem; background: var(--card); border: 1px solid var(--field-line); border-radius: calc(var(--radius) * 0.6); }
  textarea { min-height: 9rem; resize: vertical; }
  main:not(:has(> section)) > :is(label, input, select, textarea, button) { margin-bottom: 0.9rem; }
  .form-success { color: var(--success); font-weight: 600; }
  .form-error { color: var(--error); font-weight: 600; }

  /* Shop */
  .filters { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.75rem; }
  button.filter-btn { border-radius: 999px; padding: 0.45rem 1.1rem; }
  button.filter-btn.active { background: var(--control); color: var(--on-control); border-color: transparent; }
  .product-card > .price { margin-bottom: 1rem; font-size: 1.15rem; font-weight: 700; color: var(--text); }
  .cart-items { padding: 0; list-style: none; }
  .cart-item { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; max-width: 44rem; padding: 0.75rem 0; border-bottom: 1px solid var(--line); }
  .cart-item > span { flex: 1 1 14rem; }
  main .cart-item button { min-width: 2.75rem; padding: 0.4rem 0.8rem; }

  /* Task list */
  #todo-form { grid-template-columns: 1fr auto; max-width: none; }
  #todo-list { padding: 0; list-style: none; }
  .todo-item { display: flex; align-items: center; gap: 0.75rem; max-width: none; padding: 0.75rem 0; border-bottom: 1px solid var(--line); }
  .todo-item > span { flex: 1; min-width: 0; }
  .todo-item.done > span { color: var(--muted); text-decoration: line-through; }
  input[type="checkbox"], input[type="radio"] { width: 1.25rem; height: 1.25rem; }

  /* Steps, quotations, questions, tables */
  .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: 1.5rem 2.5rem; padding: 0; list-style: none; counter-reset: step; }
  .steps > li { counter-increment: step; }
  .steps > li::before { content: counter(step); display: block; margin-bottom: 0.6rem; font-family: var(--font-heading); font-size: 2rem; font-weight: 700; line-height: 1; color: var(--link); }
  blockquote { padding: 0.25rem 0 0.25rem 1.5rem; border-left: 3px solid var(--accent); font-size: 1.15rem; }
  blockquote :is(footer, cite) { padding: 0; background: none; border: 0; font-size: 1rem; font-style: normal; color: var(--muted); }
  details { max-width: 48rem; margin: 0; padding: 1rem 0; border-bottom: 1px solid var(--line); }
  summary { font-weight: 600; cursor: pointer; }
  details[open] > summary { margin-bottom: 0.6rem; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0.75rem 0.75rem 0.75rem 0; border-bottom: 1px solid var(--line); text-align: start; vertical-align: top; }

  /* Closing call to action and footer */
  main > .cta { background: var(--primary); color: var(--on-primary); }
  .cta :is(h2, h3, a:not(.btn)) { color: inherit; }
  .cta :is(.btn, button) { background: var(--on-primary); color: var(--primary); }
  :is(.site-footer, body > footer) :is(.btn, button) { background: var(--on-footer); color: var(--footer-background); }
  .site-footer, body > footer { padding: 2.5rem var(--side); background: var(--footer-background); color: var(--on-footer); border-top: 4px solid var(--accent-2); font-size: 1rem; }
  :is(.site-footer, body > footer) :is(h2, h3, h4, a:not(.btn)) { color: inherit; }
  :is(.site-footer, body > footer) :is(h2, h3, h4) { font-size: 1.1rem; }
  :is(.site-footer, body > footer) :is(ul, ol) { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; padding: 0; list-style: none; }
  :is(.site-footer, body > footer) nav { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; margin-bottom: 1rem; }
  :is(.site-footer, body > footer) > :last-child { margin-bottom: 0; }

  /* Blocks of a followed design. An id in :is() outweighs the general grid rules above. */
  .band-plain { background: var(--surface); }
  .band-tint { background: var(--surface-alt); }
  .tiles, .numbers { display: grid; gap: 1.5rem; }
  :is([class*="columns-"], #_) { grid-template-columns: minmax(0, 1fr); }
  @media (min-width: 36rem) { :is([class*="columns-"]:not(.columns-1), #_) { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (min-width: 60rem) {
    ${[3, 4, 5, 6].map((n) => `:is(.columns-${n}.columns-${n}, #_) { grid-template-columns: repeat(${n}, minmax(0, 1fr)); }`).join('\n    ')}
  }
  .centred > section:not(.split) > :is(h1, h2, .lead) { margin-inline: auto; text-align: center; }
  .centred :is(.filters, .logos) { justify-content: center; }
  .centred > .cart { text-align: center; }
  .centred > .cart > :is(ul, p) { margin-inline: auto; text-align: start; }
  .centred > .cart > p { max-width: 44rem; }
  .centred > .cart > ul { max-width: 44rem; }
  .centred :is(form, details) { margin-inline: auto; }
  .centred > :is(.cta, .hero-plain) { text-align: center; }
  .centred > :is(.cta, .hero-plain) > p { margin-inline: auto; }
  main > .hero-cover { display: grid; min-height: clamp(26rem, 62vh, 40rem); padding: 0; }
  .hero-cover > * { grid-area: 1 / 1; min-width: 0; }
  .hero-cover > img { width: 100%; height: 100%; max-height: 44rem; margin: 0; aspect-ratio: auto; object-fit: cover; border-radius: 0; }
  .hero-cover > .hero-text { z-index: 1; display: grid; align-content: end; justify-items: start; padding: 3rem var(--side); background: linear-gradient(rgb(0 0 0 / 0.25), rgb(0 0 0 / 0.7)); color: #ffffff; }
  .hero-cover .btn { background: var(--control); color: var(--on-control); }
  @media (min-width: 52rem) { .picture-first > img { order: -1; } }
  .tile { position: relative; margin: 0; overflow: hidden; border-radius: var(--radius); }
  .tile > img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; }
  .tile > figcaption { position: absolute; inset: auto 0 0; padding: 2.5rem 1.25rem 1rem; background: linear-gradient(transparent, rgb(0 0 0 / 0.75)); color: #ffffff; font-size: 1.25rem; font-weight: 700; }
  .numbers { padding: 0; list-style: none; text-align: center; }
  .numbers > li { color: var(--muted); }
  .numbers strong { display: block; font-size: 2.5rem; line-height: 1.2; color: var(--link); }
  .logos { display: flex; flex-wrap: wrap; gap: 1rem 3rem; padding: 0; list-style: none; font-size: 1.25rem; font-weight: 700; color: var(--muted); }
  .card > .price { font-size: 1.5rem; font-weight: 700; color: var(--text); }
  figure.card { margin: 0; }
  figure.card > blockquote { margin: 0 0 1rem; }
  figure.card > figcaption { font-weight: 600; }
  main form.newsletter { grid-template-columns: minmax(0, 1fr) auto; gap: 0.75rem; max-width: 34rem; }
  .newsletter > :is(label, p) { grid-column: 1 / -1; margin: 0; }

  @media (prefers-reduced-motion: no-preference) {
    .btn, button { transition: filter 0.15s, background-color 0.15s; }
    .grid > :is(.card, article) { transition: transform 0.2s, box-shadow 0.2s; }
    .grid > :is(.card, article):hover { transform: translateY(-4px); box-shadow: 0 10px 24px rgb(0 0 0 / 0.12); }
  }
}
`;

/** Kept outside the layer: the application writes the menu's markup and script, so no added rule may hide it. */
const NAVIGATION = `#menu-toggle { display: none; visibility: visible; opacity: 1; position: static; min-width: 2.75rem; min-height: 2.75rem; padding: 0; background: none; border: 0; color: inherit; font-size: 1.5rem; cursor: pointer; }
#site-nav { display: flex; visibility: visible; opacity: 1; position: static; transform: none; height: auto; max-height: none; flex-wrap: wrap; gap: 0.25rem 1.75rem; }
@media (max-width: 640px) {
  #menu-toggle { display: inline-block; }
  #site-nav { display: none; width: 100%; flex-direction: column; }
  #site-nav.open { display: flex; }
}
`;

const HEAD = '/* Design settings. Change these values to restyle the whole site. */';
const OWN = '/* Styles for this site. They take priority over the base styles above. */';

export function buildStylesheet(tokens: DesignTokens, own = ''): string {
  const settings = [...tokens, ['--side', 'max(1.25rem, calc((100% - 70rem) / 2))']].map(([n, v]) => `  ${n}: ${v};`).join('\n');
  return `${HEAD}\n:root {\n${settings}\n}\n\n${BASE}\n${NAVIGATION}\n${OWN}\n${own.trim() ? `${own.trim()}\n` : ''}`;
}

/** Splits a stylesheet made here into the part the application owns and the rest. Null for any other file. */
export function splitStylesheet(css: string): { base: string; own: string } | null {
  const at = css.indexOf(OWN);
  if (at < 0 || !css.includes(HEAD) || !css.includes('@layer base {')) return null;
  return { base: css.slice(0, at + OWN.length), own: css.slice(at + OWN.length).trim() };
}

export const joinStylesheet = (base: string, own: string) => `${base}\n${own.trim() ? `${own.trim()}\n` : ''}`;

/** Puts new design settings into an existing stylesheet. Without `all`, type and corners stay as they are. */
export function applyTokens(sheet: { base: string; own: string }, tokens: DesignTokens, all: boolean): string {
  let { base, own } = sheet;
  for (const [name, value] of tokens) {
    if (!all && /^--(?:font|heading-weight|radius)/.test(name)) continue;
    const setting = new RegExp(`(^\\s*${name}:\\s*)([^;]*);`, 'm');
    const old = base.match(setting)?.[2];
    base = base.replace(setting, (_m, start: string) => `${start}${value};`);
    // Added rules sometimes repeat a main colour instead of using the setting.
    if (old && /^--(?:primary|accent)$/.test(name) && /^#(?!ffffff)/i.test(old)) own = own.replace(new RegExp(old, 'gi'), value);
  }
  return joinStylesheet(base, own);
}

// ---- rules added by the model ----------------------------------------------------------------

const COVERED = new Set(Array.from(BASE.matchAll(/\.([a-z][\w-]*)/gi)).map((m) => m[1]));
const covered = (name: string) => COVERED.has(name) || /-(?:grid|card)(?:-|$)/.test(name);
/** Layout helpers, and names that only a script needs. */
const WRAPPERS = /^(?:menu-toggle|add-to-cart|container|wrapper|wrap|content|inner|main|section|row|col|active|open|hidden)$/;

/** The large parts of a page. The base lays them out, so names on them need no style of their own. */
const PARTS = /<(?:section|main|header|footer|body)\b[^>]*>/gi;

/** Classes on the pages that neither the base nor the given rules style. */
export function uncoveredClasses(html: string, own = ''): string[] {
  const styled = new Set(Array.from(own.matchAll(/\.([a-z][\w-]*)/gi)).map((m) => m[1]));
  return classNames(html.replace(PARTS, '')).filter((c) => /^[a-z][\w-]*$/i.test(c) && !covered(c) && !styled.has(c) && !WRAPPERS.test(c));
}

/** Ids on the pages that the base does not style. */
export const freeIds = (html: string) => Array.from(html.replace(PARTS, '').matchAll(/\bid=["']([a-z][\w-]*)["']/gi)).map((m) => m[1]).filter((id) => !BASE.includes(`#${id}`));

/** Top-level blocks of a stylesheet. Null when the braces do not match, which means it was cut off. */
function blocks(css: string): Array<{ head: string; body: string }> | null {
  const out: Array<{ head: string; body: string }> = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' && depth++ === 0) open = i;
    else if (text[i] === '}') {
      if (--depth < 0) return null;
      if (depth === 0) {
        out.push({ head: text.slice(start, open).replace(/^[^{}]*;/, '').trim(), body: text.slice(open + 1, i).trim() });
        start = i + 1;
      }
    }
  }
  return depth === 0 && !text.slice(start).replace(/@import[^;]*;|;/g, '').trim() ? out : null;
}

/**
 * What a wish such as "modern animations" may change about the base: decoration, and the properties
 * that the wish names. Spacing and sizes stay, because a small model sets them without need.
 */
export function wishedProperties(wishes: string[]): (property: string) => boolean {
  const text = wishes.join(' ').toLowerCase();
  const groups: Array<[RegExp, RegExp]> = [
    [/./, /^(?:transition|animation|transform|box-shadow|text-shadow|text-transform|text-decoration|font-style|border-radius|filter|backdrop-filter)/],
    [/sticky/, /^(?:position|top|z-index)$/],
    [/gradient|transparent|glass/, /^background/],
    [/bigger|larger|smaller|\bfonts?\b/, /^font/],
    [/cent(?:er|re)d/, /^(?:text-align|justify-|align-|margin)/],
    [/full[- ]width/, /^(?:width|max-width)$/],
  ];
  const allowed = groups.filter(([wish]) => wish.test(text)).map(([, properties]) => properties);
  return (property) => allowed.some((re) => re.test(property));
}

/**
 * Keeps the model's rules that may be added to the base. While a site is built these are only rules
 * for its own classes; `any` also allows restyling what the base covers, for a styling request. It can
 * be limited to some properties.
 */
export function acceptRules(css: string, names: string[], any: boolean | ((property: string) => boolean) = false): string | null {
  const parsed = blocks(css);
  if (!parsed) return null;
  const mentions = (selector: string) => names.some((n) => new RegExp(`[.#]${n}(?![\\w-])`).test(selector));
  const keep = (list: Array<{ head: string; body: string }>, indent = ''): string => list.map(({ head, body }) => {
    if (/^@(?:media|supports|container)\b/.test(head)) {
      const inner = blocks(body);
      const kept = inner ? keep(inner, `${indent}  `) : '';
      return kept ? `${indent}${head} {\n${kept}\n${indent}}` : '';
    }
    if (/^@keyframes\b/.test(head)) return `${indent}${head} { ${body.replace(/\s+/g, ' ')} }`;
    // The settings have one place. A second :root block would silently split them.
    if (!head || !body || head.startsWith('@') || /:root|#site-nav|#menu-toggle/.test(head) || body.includes('{')) return '';
    if (any !== true && !head.split(',').every(mentions)) {
      body = any ? body.split(';').filter((d) => any(d.split(':')[0].trim().toLowerCase())).join(';').trim() : '';
      if (!body) return '';
    }
    return `${indent}${head.replace(/\s+/g, ' ')} { ${body.replace(/\s+/g, ' ').replace(/;?$/, ';')} }`;
  }).filter(Boolean).join('\n');
  return keep(parsed);
}

// ---- single-file pages -----------------------------------------------------------------------

const BASE_ELEMENT = /[ \t]*<style>\s*\/\* Design settings\.[\s\S]*?<\/style>[ \t]*\n?/;

/** Takes the base styles out of a page, so the model neither reads nor rewrites them. */
export function takeBaseStyle(html: string): { html: string; css: string | null } {
  const element = html.match(BASE_ELEMENT)?.[0];
  if (!element) return { html, css: null };
  return { html: html.replace(BASE_ELEMENT, () => ''), css: element.replace(/^\s*<style>\s*/, '').replace(/\s*<\/style>\s*$/, '\n') };
}

/** Puts the base styles first in the head, before any styles of the page itself. */
export function putBaseStyle(html: string, css: string): string {
  const element = `  <style>\n${css.trim()}\n  </style>\n`;
  const own = html.search(/[ \t]*<style\b/i);
  if (own >= 0) return html.slice(0, own) + element + html.slice(own);
  return html.replace(/[ \t]*<\/head>/i, () => `${element}</head>`);
}

/** Limits the styles a page brings along to its own classes and ids. */
export function trimPageStyles(html: string): string {
  const names = [...uncoveredClasses(html), ...freeIds(html)];
  return html.replace(/[ \t]*<style\b[^>]*>([\s\S]*?)<\/style>\s*\n?/gi, (_m, css: string) => {
    const kept = acceptRules(css, names);
    return kept ? `  <style>\n${kept}\n  </style>\n` : '';
  });
}
