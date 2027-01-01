/**
 * Measurable signs that a page looks wrong to a visitor. They say nothing about taste, and they never
 * decide whether a site works: a finding is corrected once if possible and otherwise reported.
 */
export interface AppearanceFinding {
  page: string;
  screen: 'desktop' | 'phone';
  kind: 'edge' | 'overlap' | 'faint_text' | 'small_text' | 'small_control' | 'plain_button' | 'distorted_picture' | 'blurred_picture' | 'long_lines' | 'uneven_grid' | 'unstyled_links' | 'flat_heading';
  items: string[];
}

const WORDING: Record<AppearanceFinding['kind'], string> = {
  edge: 'text sticks to the edge of the window',
  overlap: 'texts lie on top of each other',
  faint_text: 'text is hard to read against its background',
  small_text: 'text is smaller than 12 pixels',
  small_control: 'controls are lower than 24 pixels and hard to hit',
  plain_button: 'buttons do not look like buttons',
  distorted_picture: 'pictures are stretched',
  blurred_picture: 'pictures are shown larger than they are and look blurred',
  long_lines: 'lines of text are too long to read comfortably',
  uneven_grid: 'the last row of a grid is incomplete although another column count fits',
  unstyled_links: 'links have the plain look of the browser',
  flat_heading: 'the main heading is hardly larger than the text',
};

/** Worth a correction. The others are remarks: a fix could easily make the page worse. */
export const isSerious = (f: AppearanceFinding) => f.kind !== 'uneven_grid' && f.kind !== 'long_lines' && f.kind !== 'blurred_picture';

export function describeFinding(f: AppearanceFinding, pages = 2): string {
  const where = [pages > 1 ? f.page : '', f.screen === 'phone' ? 'on a phone' : ''].filter(Boolean).join(', ');
  return `${where ? `${where}: ` : ''}${WORDING[f.kind]} (${f.items.slice(0, 3).join(', ')}${f.items.length > 3 ? ` and ${f.items.length - 3} more` : ''})`;
}

/** Runs in the page. Expects the helpers `visible` and `label` of the browser test. */
export const APPEARANCE_SCRIPT = `
  const found = {};
  const note = (kind, text) => { (found[kind] ??= new Set()).add(text); };
  const name = (el) => '"' + label(el) + '"';
  const w = document.documentElement.clientWidth;
  const clipped = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.clip !== 'auto' || s.clipPath !== 'none' || s.position === 'fixed' || e.getAttribute('aria-hidden') === 'true') return true; } return false; };
  const colour = (c) => { const m = c.match(/[\\d.]+/g); return m ? { rgb: m.slice(0, 3).map(Number), a: m.length < 4 ? 1 : Number(m[3]) } : { rgb: [0, 0, 0], a: 0 }; };
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  // Null when a picture, a gradient or a see-through layer makes the colour unknown.
  const ground = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none' || (e !== el && s.position === 'absolute')) return null;
      const c = colour(s.backgroundColor);
      if (c.a > 0.98) return c.rgb;
      if (c.a > 0.02) return null;
    }
    return [255, 255, 255];
  };
  const box = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
  const own = (el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);

  const texts = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,p,a,li,label,span,td,th,button,dt,dd,summary,blockquote,figcaption,address')).filter((el) => own(el) && visible(el) && el.checkVisibility() && !clipped(el)).slice(0, 600);
  const boxes = [];
  for (const el of texts) {
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    const r = box(el);
    const disabled = el.closest('[disabled], [aria-disabled="true"]');
    if (r.width > 0 && r.right > 0 && r.left < w && (r.left < 6 || r.right > w - 2)) note('edge', name(el));
    if (size < 12) note('small_text', name(el));
    const back = ground(el);
    const front = colour(s.color);
    if (back && front.a > 0.98 && !disabled) {
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      if (ratio(front.rgb, back) < (large ? 3 : 4.5) - 0.05) note('faint_text', name(el));
    }
    if (el.tagName === 'P' && el.textContent.trim().length > 160 && el.getBoundingClientRect().width / (size * 0.48) > 105) note('long_lines', name(el));
    if (el.tagName === 'A' && s.color === 'rgb(0, 0, 238)') note('unstyled_links', name(el));
    boxes.push({ el, r });
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 4 && y > 4 && x * y > 0.3 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) note('overlap', name(a.el) + ' and ' + name(b.el));
    }
  }

  for (const el of document.querySelectorAll('button, a.btn, a.button, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]), select')) {
    if (!visible(el) || clipped(el)) continue;
    if (el.offsetHeight < 24) note('small_control', name(el));
    if (!el.matches('button[type=submit], main button, a.btn, a.button') || el.querySelector('svg, img') || el.textContent.trim().length < 3) continue;
    const s = getComputedStyle(el);
    const back = el.parentElement && ground(el.parentElement);
    const c = colour(s.backgroundColor);
    const border = parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) > 0 && colour(s.borderBottomColor).a > 0.1 && (!back || ratio(colour(s.borderBottomColor).rgb, back) > 1.15);
    const filled = s.backgroundImage !== 'none' || (c.a > 0.1 && (!back || ratio(c.rgb, back) > 1.08));
    if (!border && !filled && s.boxShadow === 'none' && !s.textDecorationLine.includes('underline')) note('plain_button', name(el));
  }

  for (const img of document.images) {
    if (!visible(img) || !img.naturalWidth || /\\.svg(?:$|[?#])/i.test(img.currentSrc) || img.currentSrc.startsWith('data:image/svg')) continue;
    const s = getComputedStyle(img);
    const wide = img.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    const high = img.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
    if (wide < 60 || high < 60) continue;
    const title = '"' + (img.alt || img.currentSrc.split('/').pop()).slice(0, 40) + '"';
    if (s.objectFit === 'fill' && Math.abs(wide / high / (img.naturalWidth / img.naturalHeight) - 1) > 0.08) note('distorted_picture', title);
    const scale = s.objectFit === 'cover' ? Math.max(wide / img.naturalWidth, high / img.naturalHeight) : Math.min(wide / img.naturalWidth, high / img.naturalHeight);
    if (scale > 1.6) note('blurred_picture', title);
  }

  if (w > 700) {
    for (const grid of document.querySelectorAll('main div, main ul, main section')) {
      const s = getComputedStyle(grid);
      if (!/^(?:inline-)?(?:grid|flex)$/.test(s.display)) continue;
      const items = Array.from(grid.children).filter(visible);
      const tag = items[0] && items[0].tagName + (items[0].classList[0] || '');
      if (items.length < 4 || items.some((i) => i.tagName + (i.classList[0] || '') !== tag || i.offsetHeight < 90)) continue;
      const columns = items.filter((i) => Math.abs(i.offsetTop - items[0].offsetTop) < 4).length;
      if (columns > 2 && items.length > columns && items.length % columns !== 0 && items.length % (columns - 1) === 0) note('uneven_grid', items.length + ' items in ' + columns + ' columns');
    }
  }
  // A site name in the header may be a heading too, but it is not the heading of the page.
  const h1 = Array.from(document.querySelectorAll('h1')).find((el) => visible(el) && !el.closest('header:has(nav)'));
  const p = texts.find((el) => el.tagName === 'P' && el.closest('main'));
  if (h1 && p && parseFloat(getComputedStyle(h1).fontSize) < 1.35 * parseFloat(getComputedStyle(p).fontSize)) note('flat_heading', name(h1));
  return Object.entries(found).map(([kind, items]) => ({ kind, items: [...items] }));
`;
