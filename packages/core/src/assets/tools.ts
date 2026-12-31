import fs from 'node:fs/promises';
import path from 'node:path';
import { ExecutionBroker } from '../tools/registry.js';
import { validatePath } from '../security/sandbox.js';
import { ASSET_CATEGORIES, AssetCategory, AssetManager, validateImageFile } from './manager.js';

export function registerAssetTools(broker: ExecutionBroker, assets: AssetManager): void {
  broker.register({
    definition: {
      name: 'generate_svg',
      description:
        'Generate a crisp, offline-ready custom SVG image (hero banner, product card, category tile, or logo) physically inside the project assets directory.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative output path (e.g. "assets/images/hero.svg")' },
          title: { type: 'string', description: 'Title text rendered in the SVG' },
          subtitle: { type: 'string', description: 'Optional subtitle or price/label' },
          variant: { type: 'string', enum: ['hero', 'product', 'category', 'logo'], description: 'Visual layout variant' },
          width: { type: 'number', description: 'Width in px' },
          height: { type: 'number', description: 'Height in px' },
          palette: { type: 'array', items: { type: 'string' }, description: 'Up to three #rrggbb colours from the project palette' },
        },
        required: ['path'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const res = await assets.generateSvgToFile({
        destPath: check.resolvedPath,
        title: String(args.title ?? ''),
        subtitle: args.subtitle ? String(args.subtitle) : undefined,
        variant: (args.variant as 'hero' | 'product' | 'category' | 'logo') || 'product',
        width: typeof args.width === 'number' ? args.width : undefined,
        height: typeof args.height === 'number' ? args.height : undefined,
        palette: Array.isArray(args.palette) ? args.palette.map(String) : undefined,
      });
      const rel = path.relative(await fs.realpath(ctx.workspaceRoot).catch(() => ctx.workspaceRoot), res.filePath);
      return {
        result: {
          ok: true,
          output: `Generated SVG asset ${rel} (${res.sizeBytes} bytes)`,
          filesModified: [rel],
          durationMs: 0,
        },
      };
    },
  });

  broker.register({
    definition: {
      name: 'list_local_assets',
      description: 'List reusable cached images, SVGs, icons, and fonts in the local Asset Library.',
      category: 'filesystem',
      mutating: false,
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', description: `Category (${ASSET_CATEGORIES.join(', ')})` },
          query: { type: 'string', description: 'Search keyword' },
        },
      },
    },
    handler: async (args) => {
      const items = await assets.listLibrary({
        category: args.category as AssetCategory | undefined,
        query: args.query ? String(args.query) : undefined,
      });
      return {
        result: {
          ok: true,
          output: items.length ? JSON.stringify(items, null, 2) : 'No cached assets matched.',
          data: items,
          durationMs: 0,
        },
      };
    },
  });

  broker.register({
    definition: {
      name: 'copy_asset',
      description: 'Copy an asset from the local Asset Library into the active project.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          sourcePath: { type: 'string', description: 'Absolute path of cached library asset' },
          destPath: { type: 'string', description: 'Relative destination inside project (e.g. "assets/images/banner.jpg")' },
        },
        required: ['sourcePath', 'destPath'],
      },
    },
    extractPaths: (args) => [String(args.destPath)],
    handler: async (args, ctx) => {
      const destCheck = await validatePath(String(args.destPath), ctx.workspaceRoot);
      // The source is an absolute path chosen by the model, so it is confined to the library.
      const source = await assets.resolveLibraryPath(String(args.sourcePath));
      if (!source) return { result: { ok: false, output: '', error: 'Only files from the local Asset Library can be copied.', durationMs: 0 } };
      const valid = await validateImageFile(source);
      if (!valid.valid) {
        return { result: { ok: false, output: '', error: valid.error, durationMs: 0 } };
      }
      await fs.mkdir(path.dirname(destCheck.resolvedPath), { recursive: true });
      await fs.copyFile(source, destCheck.resolvedPath);
      const rel = path.relative(ctx.workspaceRoot, destCheck.resolvedPath);
      return {
        result: {
          ok: true,
          output: `Copied asset to ${rel} (${valid.mimeType}, ${valid.sizeBytes} bytes)`,
          filesModified: [rel],
          durationMs: 0,
        },
      };
    },
  });

  broker.register({
    definition: {
      name: 'validate_image',
      description: 'Validate an image file’s existence, MIME signature, and size.',
      category: 'filesystem',
      mutating: false,
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Relative image path' } },
        required: ['path'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const res = await validateImageFile(check.resolvedPath);
      return {
        result: {
          ok: res.valid,
          output: res.valid ? `Valid ${res.mimeType} (${res.sizeBytes} bytes)` : '',
          error: res.error,
          durationMs: 0,
        },
      };
    },
  });

  broker.register({
    definition: {
      name: 'download_image',
      description:
        'Download an image from an approved HTTPS URL into the active project (requires network approval and validates MIME type and magic bytes).',
      category: 'browser',
      mutating: true,
      networkAccess: true,
      requiresApprovalByDefault: true,
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'HTTPS image URL' },
          destPath: { type: 'string', description: 'Relative destination path inside project' },
          category: { type: 'string', description: 'Asset library category for caching' },
        },
        required: ['url', 'destPath'],
      },
    },
    extractPaths: (args) => [String(args.destPath)],
    describeAction: (args) => ({
      operation: 'Download external image',
      commandOrAction: `download_image ${args.url} -> ${args.destPath}`,
      reason: `Fetch visual asset from ${args.url}`,
      expectedChanges: `Saves validated image to ${args.destPath}`,
      securityImplications: 'External HTTPS download; validated for image MIME and magic bytes',
      reversible: true,
    }),
    handler: async (args, ctx) => {
      const urlStr = String(args.url);
      if (!/^https:\/\//i.test(urlStr)) {
        return { result: { ok: false, output: '', error: 'Only HTTPS image URLs are allowed.', durationMs: 0 } };
      }
      const destCheck = await validatePath(String(args.destPath), ctx.workspaceRoot);
      const res = await fetch(urlStr, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        return { result: { ok: false, output: '', error: `HTTP ${res.status}`, durationMs: 0 } };
      }
      const ct = res.headers.get('content-type') || '';
      if (!ct.startsWith('image/')) {
        return { result: { ok: false, output: '', error: `Rejected non-image MIME type: ${ct}`, durationMs: 0 } };
      }
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.mkdir(path.dirname(destCheck.resolvedPath), { recursive: true });
      await fs.writeFile(destCheck.resolvedPath, buf);
      const check = await validateImageFile(destCheck.resolvedPath);
      if (!check.valid) {
        await fs.unlink(destCheck.resolvedPath).catch(() => {});
        return { result: { ok: false, output: '', error: check.error, durationMs: 0 } };
      }
      if (args.category && ASSET_CATEGORIES.includes(args.category as AssetCategory)) {
        await assets.importLocalAsset({
          sourcePath: destCheck.resolvedPath,
          category: args.category as AssetCategory,
          license: `Downloaded (${urlStr})`,
        }).catch(() => {});
      }
      const rel = path.relative(ctx.workspaceRoot, destCheck.resolvedPath);
      return {
        result: {
          ok: true,
          output: `Downloaded and verified ${rel} (${check.mimeType}, ${check.sizeBytes} bytes)`,
          filesModified: [rel],
          durationMs: 0,
        },
      };
    },
  });
}
