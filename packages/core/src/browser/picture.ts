import fs from 'node:fs/promises';

/** A picture made ready for a model that can see, with the plain colours that were measured in it. */
export interface MeasuredPicture {
  /** JPEG as base64, or the original bytes when the picture could not be measured. */
  image: string;
  /** Colours of even areas, largest first. Photos hardly count, because their colour changes from point to point. */
  colours: Array<{ hex: string; share: number }>;
  /** The colour that fills the top of the picture, where a page has its menu. */
  top?: string;
}

/** Runs inside an empty, offline page. */
const MEASURE = `(async (data) => {
  const bitmap = await createImageBitmap(await (await fetch(data)).blob());
  const scale = Math.min(1, 1440 / bitmap.width, Math.sqrt(6e6 / (bitmap.width * bitmap.height)));
  const draw = (s) => {
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx };
  };
  const { canvas, ctx } = draw(scale);
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  const differs = (a, b) => Math.abs(px[a] - px[b]) + Math.abs(px[a + 1] - px[b + 1]) + Math.abs(px[a + 2] - px[b + 2]) > 4;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4e5)));
  const bins = new Map();
  const bar = new Map();
  let all = 0;
  for (let y = 0; y + 4 < height; y += step) {
    for (let x = 0; x + 4 < width; x += step) {
      all++;
      const i = (y * width + x) * 4;
      if (differs(i, i + 16) || differs(i, i + width * 16)) continue;
      const key = (px[i] >> 3 << 10) | (px[i + 1] >> 3 << 5) | px[i + 2] >> 3;
      const bin = bins.get(key) || [0, 0, 0, 0];
      bin[0]++; bin[1] += px[i]; bin[2] += px[i + 1]; bin[3] += px[i + 2];
      bins.set(key, bin);
      if (y < width * 0.065) bar.set(key, (bar.get(key) || 0) + 1);
    }
  }
  const [most] = [...bar.entries()].sort((p, q) => q[1] - p[1])[0] || [];
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const found = [];
  for (const [n, r, g, b] of [...bins.values()].sort((p, q) => q[0] - p[0])) {
    const c = [r / n, g / n, b / n];
    const near = found.find((f) => Math.hypot(f.c[0] - c[0], f.c[1] - c[1], f.c[2] - c[2]) < 14);
    if (near) near.n += n;
    else if (found.length < 40) found.push({ c, n });
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  const url = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });
  return {
    image: String(url).split(',')[1],
    colours: found.sort((p, q) => q.n - p.n).map((f) => ({ hex: hex(f.c), share: f.n / all })).filter((f) => f.share > 0.0004),
    top: most === undefined ? undefined : hex(bins.get(most).slice(1).map((v) => v / bins.get(most)[0])),
  };
})`;

/** Reads a picture from the library. It is opened in a sandboxed browser page without network access. */
export async function measurePicture(file: string): Promise<MeasuredPicture> {
  const bytes = await fs.readFile(file);
  const original = bytes.toString('base64');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, chromiumSandbox: process.platform !== 'linux' }).catch(() => null);
  // Without Chromium the model can still read the picture; only the exact colours are missing.
  if (!browser) return { image: original, colours: [] };
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const tab = await context.newPage();
    const type = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpeg' : bytes[0] === 0x47 ? 'gif' : 'webp';
    return (await tab.evaluate(`${MEASURE}(${JSON.stringify(`data:image/${type};base64,${original}`)})`)) as MeasuredPicture;
  } catch {
    return { image: original, colours: [] };
  } finally {
    await browser.close();
  }
}
