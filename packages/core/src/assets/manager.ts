import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const ASSET_CATEGORIES = [
  'fashion',
  'electronics',
  'food-and-beverages',
  'home-and-living',
  'corporate',
  'fintech',
  'education',
  'nature',
  'backgrounds',
  'icons',
  'illustrations',
  'photos',
  'fonts',
] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export interface AssetLibraryEntry {
  id: string;
  filename: string;
  category: AssetCategory;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  filePath: string;
  kind: 'photo' | 'svg' | 'icon' | 'font';
  license: string;
  attribution?: string;
  sourceUrl?: string;
  tags: string[];
  createdAt: string;
}

export interface ProjectAssetManifestItem {
  purpose: string;
  filename: string;
  destination: string;
  dimensions: string;
  kind: 'photo' | 'svg' | 'icon' | 'font';
  source: string;
  license: string;
}

const IMAGE_SIGNATURES: Array<{ mime: string; check: (buf: Buffer) => boolean }> = [
  { mime: 'image/png', check: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', check: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', check: (b) => b.length >= 4 && b.slice(0, 4).toString('ascii') === 'GIF8' },
  { mime: 'image/webp', check: (b) => b.length >= 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP' },
  { mime: 'image/svg+xml', check: (b) => /<svg[\s>]/i.test(b.slice(0, 512).toString('utf-8')) },
];

export async function validateImageFile(filePath: string): Promise<{
  valid: boolean;
  mimeType?: string;
  sizeBytes: number;
  error?: string;
}> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size === 0) {
      return { valid: false, sizeBytes: 0, error: 'Image file is missing or empty.' };
    }
    if (stat.size > 25 * 1024 * 1024) {
      return { valid: false, sizeBytes: stat.size, error: 'Image file exceeds 25 MB limit.' };
    }
    const fd = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(Math.min(512, stat.size));
    await fd.read(buf, 0, buf.length, 0);
    await fd.close();

    for (const sig of IMAGE_SIGNATURES) {
      if (sig.check(buf)) {
        return { valid: true, mimeType: sig.mime, sizeBytes: stat.size };
      }
    }
    return { valid: false, sizeBytes: stat.size, error: 'Unsupported or invalid image signature (possible non-image file).' };
  } catch (err) {
    return { valid: false, sizeBytes: 0, error: (err as Error).message };
  }
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const brightness = (hex: string) => { const [r, g, b] = channels(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const tint = (hex: string, share: number, towards = 255) => `#${channels(hex).map((v) => Math.round(v + (towards - v) * share).toString(16).padStart(2, '0')).join('')}`;

/** Main and second colour for generated artwork, taken from the project's own palette. */
function artworkColours(palette: string[] = []): [main: string, second: string] {
  const strong = palette.filter((c) => /^#[0-9a-f]{6}$/i.test(c) && brightness(c) < 0.8);
  const main = strong[0] ?? '#1f3a5f';
  return [main, strong.find((c) => c !== main) ?? tint(main, 0.35)];
}

/** A pattern of circles, arcs and bars. The same title always gives the same picture. */
function pattern(w: number, h: number, seed: number, main: string, second: string): string {
  let state = seed;
  const random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
  const size = w / (w > h ? 8 : 4);
  const fills = [main, main, tint(main, 0.55), second, tint(second, 0.5), tint(main, 0.75)];
  const out: string[] = [];
  for (let y = 0; y < h; y += size) {
    for (let x = 0; x < w; x += size) {
      const fill = fills[Math.floor(random() * fills.length)];
      const [r, b] = [x + size, y + size];
      switch (Math.floor(random() * 6)) {
        case 0: out.push(`<path d="M${x} ${y}H${r}A${size} ${size} 0 0 1 ${x} ${b}Z" fill="${fill}"/>`); break;
        case 1: out.push(`<path d="M${r} ${b}H${x}A${size} ${size} 0 0 1 ${r} ${y}Z" fill="${fill}"/>`); break;
        case 2: out.push(`<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}" fill="${fill}"/>`); break;
        case 3: out.push(`<path d="M${x} ${y}H${r}A${size / 2} ${size / 2} 0 0 1 ${x} ${y}Z" fill="${fill}"/>`); break;
        case 4: out.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="${fill}"/><circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 4}" fill="${tint(main, 0.88)}"/>`); break;
        default: // An empty field keeps the pattern calm.
      }
    }
  }
  return out.join('\n  ');
}

export class AssetManager {
  private libraryRoot: string;
  private indexPath: string;

  constructor(outputRootDir: string) {
    this.libraryRoot = path.join(path.resolve(outputRootDir), 'Asset-Library');
    this.indexPath = path.join(this.libraryRoot, 'library-index.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.libraryRoot, { recursive: true });
    for (const cat of ASSET_CATEGORIES) {
      await fs.mkdir(path.join(this.libraryRoot, cat), { recursive: true });
    }
  }

  /** Returns the real path only when it lies inside the library. */
  async resolveLibraryPath(candidate: string): Promise<string | null> {
    try {
      const root = await fs.realpath(this.libraryRoot);
      const real = await fs.realpath(path.isAbsolute(candidate) ? candidate : path.join(root, candidate));
      const rel = path.relative(root, real);
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? real : null;
    } catch {
      return null;
    }
  }

  private async readIndex(): Promise<AssetLibraryEntry[]> {
    await this.init();
    try {
      return JSON.parse(await fs.readFile(this.indexPath, 'utf-8')) as AssetLibraryEntry[];
    } catch {
      return [];
    }
  }

  private async writeIndex(items: AssetLibraryEntry[]): Promise<void> {
    await this.init();
    await fs.writeFile(this.indexPath, JSON.stringify(items, null, 2), 'utf-8');
  }

  async listLibrary(filter?: { category?: AssetCategory; query?: string }): Promise<AssetLibraryEntry[]> {
    const all = await this.readIndex();
    return all.filter((item) => {
      if (filter?.category && item.category !== filter.category) return false;
      if (filter?.query?.trim()) {
        const q = filter.query.toLowerCase();
        return (
          item.filename.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }

  async importLocalAsset(input: {
    sourcePath: string;
    category: AssetCategory;
    tags?: string[];
    license?: string;
    attribution?: string;
  }): Promise<AssetLibraryEntry> {
    const check = await validateImageFile(input.sourcePath);
    if (!check.valid) throw new Error(check.error || 'Invalid image');
    await this.init();
    const filename = path.basename(input.sourcePath);
    const dest = path.join(this.libraryRoot, input.category, filename);
    await fs.copyFile(input.sourcePath, dest);

    const entry: AssetLibraryEntry = {
      id: `ast_${crypto.randomUUID().slice(0, 8)}`,
      filename,
      category: input.category,
      mimeType: check.mimeType || 'application/octet-stream',
      sizeBytes: check.sizeBytes,
      filePath: dest,
      kind: check.mimeType === 'image/svg+xml' ? 'svg' : 'photo',
      license: input.license || 'User Imported',
      attribution: input.attribution,
      tags: input.tags || [input.category],
      createdAt: new Date().toISOString(),
    };

    const all = await this.readIndex();
    all.unshift(entry);
    await this.writeIndex(all);
    return entry;
  }

  /**
   * Keeps a picture the user added in the window. The bytes decide what it is, not the name, and the
   * stored name is unique, so two pictures called "image.jpg" do not replace each other.
   */
  async addPicture(name: string, bytes: Buffer, description = ''): Promise<AssetLibraryEntry> {
    const type = IMAGE_SIGNATURES.find((s) => s.check(bytes))?.mime;
    const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[type ?? ''];
    if (!ext) throw new Error('This file is not a PNG, JPEG, WebP or GIF picture.');
    await this.init();
    const id = `ast_${crypto.randomUUID().slice(0, 12)}`;
    const filename = `${id}${ext}`;
    const filePath = path.join(this.libraryRoot, 'photos', filename);
    await fs.writeFile(filePath, bytes, { flag: 'wx' });
    const entry: AssetLibraryEntry = {
      id, filename, category: 'photos', mimeType: type!, sizeBytes: bytes.length, filePath, kind: 'photo', license: 'Added by the user',
      tags: [description, name].map((t) => t.trim().slice(0, 200)).filter(Boolean), createdAt: new Date().toISOString(),
    };
    await this.writeIndex([entry, ...(await this.readIndex())]);
    return entry;
  }

  async generateSvgToFile(input: {
    destPath: string;
    title: string;
    subtitle?: string;
    width?: number;
    height?: number;
    palette?: string[];
    variant?: 'hero' | 'product' | 'category' | 'logo';
    cacheCategory?: AssetCategory;
  }): Promise<{ filePath: string; sizeBytes: number }> {
    const w = input.width || (input.variant === 'hero' ? 1200 : 480);
    const h = input.height || (input.variant === 'hero' ? 900 : 480);
    const [main, second] = artworkColours(input.palette);
    const clean = (t: string) => t.replace(/[<>&"]/g, '').trim();
    const safeSub = clean(input.subtitle || '');
    const seed = [...(input.title || path.basename(input.destPath))].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 2147483646, 7) + 1;
    const logo = input.variant === 'logo';
    const label = (text: string, y: number, size: number, fill: string) =>
      text ? `\n  <text x="${w / 2}" y="${Math.round(y)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${size}" font-weight="600" fill="${fill}">${text}</text>` : '';
    // Page headings already carry the text; artwork repeats it only for a logo or on request.
    const body = logo
      ? `<rect width="100%" height="100%" fill="${main}"/>${label(clean(input.title), h * 0.5, 40, brightness(main) < 0.6 ? '#ffffff' : '#1b1d22')}${label(safeSub, h * 0.88, 18, brightness(main) < 0.6 ? '#ffffff' : '#1b1d22')}`
      : `<rect width="100%" height="100%" fill="${tint(main, 0.88)}"/>
  ${pattern(w, h, seed, main, second)}${safeSub ? `\n  <rect y="${h - 64}" width="100%" height="64" fill="${tint(main, 0.88)}"/>` : ''}${label(safeSub, h - 26, 18, '#1b1d22')}`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" data-artwork="${input.variant ?? 'category'}">
  <title>${clean(input.title)}</title>
  ${body}
</svg>
`;

    await fs.mkdir(path.dirname(input.destPath), { recursive: true });
    await fs.writeFile(input.destPath, svg, 'utf-8');
    const stat = await fs.stat(input.destPath);

    if (input.cacheCategory) {
      await this.importLocalAsset({
        sourcePath: input.destPath,
        category: input.cacheCategory,
        tags: [input.variant || 'illustration', clean(input.title).toLowerCase()],
        license: 'Generated Local SVG',
      }).catch(() => {});
    }

    return { filePath: input.destPath, sizeBytes: stat.size };
  }
}
