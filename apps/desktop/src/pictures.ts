/** A picture that is waiting to be sent with a message. */
export interface Attachment {
  key: string;
  name: string;
  blob: Blob;
  /** Address of the preview. Released when the picture is sent or removed. */
  url: string;
  description: string;
}

export interface SentPicture {
  id: string;
  description: string;
}

export const MAX_PICTURES = 20;
const LONGEST_SIDE = 1920;

/** What the file name says about a picture. Camera and screenshot names say nothing. */
export function describeFileName(name: string): string {
  if (/^(?:img|dsc[nf]?|pxl|image|picture|photo|pic|screen ?shot|bildschirmfoto|untitled|download|unnamed|whatsapp image|mvimg)(?![a-z])/i.test(name)) return '';
  const words = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/([\p{Ll}])([\p{Lu}])/gu, '$1 $2')
    .replace(/[_\-.+()\[\]]+/g, ' ')
    .replace(/\b(?:\d+(?:x\d+)?|[0-9a-f]{8,}|final|copy|edited|scaled|large|small|v\d+)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /\p{L}{3}/u.test(words) ? words.toLowerCase() : '';
}

/**
 * Makes a picture ready for a website: turned upright, at most 1920 pixels wide or high, as WebP.
 * Drawing it again also leaves out the hidden data of a photo, such as where it was taken.
 */
export async function prepare(file: File): Promise<Attachment> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bitmap) throw new Error(`“${file.name}” cannot be read as a picture. JPEG, PNG, WebP and GIF work. Save an iPhone HEIC photo as JPEG first.`);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
  return { key: crypto.randomUUID(), name: file.name, blob, url: URL.createObjectURL(blob), description: describeFileName(file.name) };
}
