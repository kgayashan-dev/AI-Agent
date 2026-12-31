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

/** Dark, second and light tone for generated artwork, taken from the project's own palette. */
function artworkColours(palette: string[] = []): [string, string, string] {
  const valid = palette.filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  if (valid.length === 0) return ['#1f3a5f', '#3d6a94', '#e8eef4'];
  const light = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  };
  const sorted = [...valid].sort((a, b) => light(a) - light(b));
  const base = sorted[0];
  const last = sorted[sorted.length - 1];
  const mix = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * 0.22).toString(16).padStart(2, '0'));
    return `#${c.join('')}`;
  };
  return [base, sorted.length > 2 ? sorted[1] : mix(base), light(last) > 0.6 ? last : '#ffffff'];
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
    const h = input.height || (input.variant === 'hero' ? 520 : 560);
    const [c1, c2, c3] = artworkColours(input.palette);
    const clean = (t: string) => t.replace(/[<>&"]/g, '').trim();
    // Page headings already carry the text; artwork repeats it only for a logo or on request.
    const caption = input.variant === 'logo' ? clean(input.title) : '';
    const safeSub = clean(input.subtitle || '');
    const shift = [...(input.title || path.basename(input.destPath))].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 7);
    const u = (n: number) => Math.round(n * 10) / 10;

    const motif =
      input.variant === 'hero'
        ? `<circle cx="${u(w * (0.68 + (shift % 20) / 100))}" cy="${u(h * 0.45)}" r="${u(h * 0.38)}" fill="${c3}" fill-opacity="0.14"/>
  <circle cx="${u(w * (0.68 + (shift % 20) / 100))}" cy="${u(h * 0.45)}" r="${u(h * 0.24)}" fill="${c3}" fill-opacity="0.2"/>
  <path d="M0 ${u(h * 0.78)} C ${u(w * 0.25)} ${u(h * 0.6)}, ${u(w * 0.5)} ${u(h * 0.98)}, ${w} ${u(h * 0.7)} L ${w} ${h} L 0 ${h} Z" fill="${c3}" fill-opacity="0.18"/>`
        : `<rect x="${u(w * 0.2)}" y="${u(h * 0.18)}" width="${u(w * 0.6)}" height="${u(h * 0.6)}" rx="${10 + (shift % 40)}" fill="${c3}" fill-opacity="0.16" stroke="${c3}" stroke-opacity="0.35" stroke-width="2"/>
  <circle cx="${u(w * (0.38 + (shift % 24) / 100))}" cy="${u(h * 0.42)}" r="${u(w * (0.1 + (shift % 6) / 100))}" fill="${c3}" fill-opacity="0.35"/>
  <path d="M ${u(w * 0.24)} ${u(h * 0.72)} L ${u(w * (0.4 + (shift % 10) / 100))} ${u(h * 0.52)} L ${u(w * 0.6)} ${u(h * 0.68)} L ${u(w * 0.76)} ${u(h * 0.48)} L ${u(w * 0.76)} ${u(h * 0.74)} L ${u(w * 0.24)} ${u(h * 0.74)} Z" fill="${c3}" fill-opacity="0.3"/>`;
    const label = (text: string, y: number, size: number) =>
      text ? `\n  <text x="${w / 2}" y="${u(y)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${size}" font-weight="600" fill="${c3}">${text}</text>` : '';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">
  <title>${clean(input.title)}</title>
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  ${motif}${label(caption, h * 0.5, 40)}${label(safeSub, h * 0.88, 18)}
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
