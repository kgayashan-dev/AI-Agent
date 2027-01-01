import type { ProjectPicture, ProjectSpecification } from '../../types.js';

/**
 * The user's own pictures. They belong to the project they were added to and to no other, because a
 * private photo must never turn up in a different site or its download.
 */

const STOP = new Set(['the', 'and', 'our', 'your', 'with', 'for', 'from', 'about', 'this', 'that', 'image', 'images', 'picture', 'photo', 'photograph', 'img', 'pic', 'icon', 'illustration', 'view', 'welcome', 'of', 'in', 'on', 'at', 'an']);
const stem = (w: string) => (w.length > 3 ? w.replace(/(?<=[sxz]|ch|sh)es$|(?<!s)s$/, '') : w);

/** The words that say what a picture shows. */
export function pictureWords(text: string): string[] {
  const words = text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{M}]+/u).filter((w) => w.length > 1 && !STOP.has(w));
  return Array.from(new Set(words.map(stem)));
}

/**
 * How well a picture fits a place on a page, 0 when it does not. All words of the shorter name must
 * occur in the longer one, so that a linen shirt is not shown as the cotton shirt.
 */
export function pictureFit(place: string, description: string): number {
  const a = pictureWords(place);
  const b = pictureWords(description);
  if (a.length === 0 || b.length === 0) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.every((w) => long.includes(w)) ? short.length / long.length : 0;
}

export function bestPicture(place: string, pictures: ProjectPicture[], taken: ReadonlySet<string> = new Set()): ProjectPicture | undefined {
  return pictures
    .map((p) => ({ p, fit: pictureFit(place, p.description) }))
    .filter((c) => c.fit > 0)
    .sort((x, y) => Number(taken.has(x.p.file)) - Number(taken.has(y.p.file)) || y.fit - x.fit)[0]?.p;
}

/** Adds pictures to a specification under file names that say what they show. */
export function addPictures(spec: ProjectSpecification, added: Array<{ source: string; description: string }>, existing: string[] = []): ProjectPicture[] {
  const all = (spec.pictures ??= []);
  const fresh: ProjectPicture[] = [];
  for (const { source, description } of added) {
    const known = all.find((p) => p.source === source);
    if (known) {
      if (description) known.description = description;
      continue;
    }
    const base = description.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '') || 'picture';
    const ext = source.match(/\.(?:png|jpe?g|webp|gif)$/i)?.[0].toLowerCase() ?? '.webp';
    let file = `assets/images/${base}${ext}`;
    for (let n = 2; all.some((p) => p.file === file) || existing.includes(file); n++) file = `assets/images/${base}-${n}${ext}`;
    const picture = { file, source, description };
    all.push(picture);
    fresh.push(picture);
  }
  if (fresh.length > 0) spec.changes.at(-1)?.summary.push(`pictures: ${fresh.map(pictureName).join(', ')}`);
  return fresh;
}

export const pictureName = (p: ProjectPicture) => p.description || 'a picture without a description';

const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1] ?? '';
const clean = (src: string) => src.replace(/^\.?\//, '').split(/[?#]/)[0];
const escapeAttribute = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const usesPicture = (html: string, p: ProjectPicture) => Array.from(html.matchAll(/<img\b[^>]*>/gi)).some(([tag]) => clean(attribute(tag, 'src')) === p.file);

/** Points an <img> to a picture of the user, in the user's words where there are any. */
export function showPicture(tag: string, p: ProjectPicture): string {
  const set = (t: string, name: string, value: string) =>
    new RegExp(`\\b${name}=["']`, 'i').test(t) ? t.replace(new RegExp(`\\b${name}=["'][^"']*["']`, 'i'), () => `${name}="${value}"`) : t.replace(/<img\b/i, () => `<img ${name}="${value}"`);
  const out = set(tag, 'src', p.file);
  return p.description ? set(out, 'alt', escapeAttribute(p.description)) : /\balt=/i.test(out) ? out : set(out, 'alt', '');
}

/** The user names the large picture at the top of a page. */
const TOP = /\b(?:main|hero|top|header|banner|cover|opening)\s+(?:picture|photo|image)\b|\b(?:as|for|in|into|to|on|at)\s+(?:the\s+|a\s+)?(?:very\s+)?(?:top|hero|banner|cover|opening)\b/i;

/**
 * Puts pictures where the pages still show a generated pattern. Returns only the pages that change.
 * `artwork` tells whether an image file is such a pattern.
 */
export function placePictures(pages: Map<string, string>, fresh: ProjectPicture[], artwork: (file: string) => boolean, request: string): Map<string, string> {
  const out = new Map(pages);
  const unused = () => fresh.filter((p) => ![...out.values()].some((html) => usesPicture(html, p)));

  // "Use this as the main picture" replaces whatever is there, also an earlier photo.
  const named = [...pages.keys()].find((f) => f !== 'index.html' && new RegExp(`\\b${f.replace(/\.html?$/i, '').replace(/-/g, '[ -]')}\\b`, 'i').test(request));
  const first = named ?? [...pages.keys()][0];
  const atTop = (p: ProjectPicture, replace: boolean) => {
    const html = out.get(first) ?? '';
    const next = html.replace(/(<section\b[^>]*class=["'][^"']*\bhero\b[^"']*["'][^>]*>(?:(?!<\/section>)[\s\S])*?)(<img\b[^>]*>)/i, (all, before: string, tag: string) =>
      replace || artwork(clean(attribute(tag, 'src'))) ? before + showPicture(tag, p) : all);
    out.set(first, next);
  };
  const waiting = unused();
  if (TOP.test(request) && waiting.length > 0) {
    atTop(waiting.find((p) => TOP.test(p.description)) ?? waiting.find((p) => !p.description) ?? waiting[0], true);
  }

  for (const [file, html] of out) {
    out.set(file, html.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = clean(attribute(tag, 'src'));
      if (!artwork(src)) return tag;
      const left = unused();
      const fit = bestPicture(attribute(tag, 'alt'), left) ?? bestPicture(src.replace(/^.*\/|\.\w+$/g, ''), left);
      if (fit) fresh = fresh.filter((p) => p !== fit);
      return fit ? showPicture(tag, fit) : tag;
    }));
  }

  // A picture nobody described says nothing about a product, but it can open the page.
  const nameless = unused().find((p) => !p.description);
  if (nameless) atTop(nameless, false);
  return new Map([...out].filter(([f, html]) => html !== pages.get(f)));
}

/** Whether a request asks for nothing but the use of its pictures. */
export function onlyPictures(request: string, fresh: ProjectPicture[], pages: string[]): boolean {
  const known = new Set([...fresh.flatMap((p) => pictureWords(p.description)), ...pages.flatMap((p) => p.replace(/\.html?$/i, '').toLowerCase().split('-').map(stem))]);
  const words = request.toLowerCase().match(/\p{L}{2,}/gu) ?? [];
  return words.every((w) => known.has(stem(w)) ||
    /^(?:use|add|put|place|show|insert|include|take|replace|swap|change|set|make|want|like|would|please|can|could|you|these|those|this|that|them|it|the|my|our|own|new|attached|here|are|is|as|for|to|on|in|of|at|with|and|by|from|instead|picture|pictures|photo|photos|image|images|ones?|pattern|patterns|placeholders?|current|old|main|hero|top|banner|header|big|large|home|page|pages|site|website|everywhere|where|they|fit|fits|best|all|some)$/.test(w));
}
