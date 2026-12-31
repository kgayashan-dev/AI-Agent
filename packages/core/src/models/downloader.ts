import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

export interface DownloadProgress {
  id: string;
  url: string;
  destination: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  status: 'downloading' | 'paused' | 'verifying' | 'completed' | 'failed';
  error?: string;
}

export class ResumableDownloader {
  private activeControllers = new Map<string, AbortController>();

  async download(
    id: string,
    url: string,
    destination: string,
    options?: {
      expectedSha256?: string;
      onProgress?: (progress: DownloadProgress) => void;
    },
  ): Promise<DownloadProgress> {
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    const partPath = `${destination}.part`;
    let existingBytes = 0;

    try {
      const stat = await fsp.stat(partPath);
      existingBytes = stat.size;
    } catch {
      existingBytes = 0;
    }

    const controller = new AbortController();
    this.activeControllers.set(id, controller);

    const headers: Record<string, string> = {};
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
    }

    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const isResume = res.status === 206;
      if (!isResume) existingBytes = 0;

      const contentLength = res.headers.get('content-length');
      const totalBytes = contentLength ? existingBytes + Number(contentLength) : null;

      let downloadedBytes = existingBytes;
      const writeStream = fs.createWriteStream(partPath, {
        flags: isResume ? 'a' : 'w',
      });

      if (!res.body) throw new Error('Empty response body');

      const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);
      for await (const chunk of nodeStream) {
        writeStream.write(chunk);
        downloadedBytes += (chunk as Buffer).length;
        options?.onProgress?.({
          id,
          url,
          destination,
          downloadedBytes,
          totalBytes,
          percent: totalBytes ? Math.round((downloadedBytes / totalBytes) * 1000) / 10 : null,
          status: 'downloading',
        });
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });

      if (options?.expectedSha256) {
        options.onProgress?.({
          id,
          url,
          destination,
          downloadedBytes,
          totalBytes,
          percent: 100,
          status: 'verifying',
        });
        const actual = await computeSha256(partPath);
        if (actual.toLowerCase() !== options.expectedSha256.toLowerCase()) {
          throw new Error(`SHA-256 mismatch: expected ${options.expectedSha256}, got ${actual}`);
        }
      }

      await fsp.rename(partPath, destination);
      const finalState: DownloadProgress = {
        id,
        url,
        destination,
        downloadedBytes,
        totalBytes,
        percent: 100,
        status: 'completed',
      };
      options?.onProgress?.(finalState);
      return finalState;
    } catch (err) {
      const paused = controller.signal.aborted;
      const state: DownloadProgress = {
        id,
        url,
        destination,
        downloadedBytes: existingBytes,
        totalBytes: null,
        percent: null,
        status: paused ? 'paused' : 'failed',
        error: paused ? undefined : (err as Error).message,
      };
      options?.onProgress?.(state);
      return state;
    } finally {
      this.activeControllers.delete(id);
    }
  }

  pause(id: string): boolean {
    const controller = this.activeControllers.get(id);
    if (!controller) return false;
    controller.abort();
    return true;
  }
}

export async function computeSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}
