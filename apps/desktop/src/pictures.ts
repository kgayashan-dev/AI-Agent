/** A picture that is waiting to be sent with a message. */
export interface Attachment {
  key: string;
  name: string;
  blob: Blob;
  /** Address of the preview. Released when the picture is sent or removed. */
  url: string;
  description: string;
  /** What the user chose. Without a choice, the message decides. */
  role?: PictureRole;
}

/** A picture goes onto the site, or it shows what the site should look like. */
export type PictureRole = 'picture' | 'design';

export interface SentPicture {
  id: string;
  description: string;
  role?: 'design';
}

const SHOWS_A_DESIGN = [
  /\b(?:refer(?:ring)?(?:\s+to)?|follow(?:ing)?|copy|clone|recreate|replicate|based\s+on|according\s+to|same\s+as|similar\s+to|looks?\s+like|(?<!\b(?:would|d|i|we|you)\s+)like)\s+(?:(?:this|that|the|these|my|attached|same)\s+){1,3}(?:image|picture|photo|design|ui|screen|screenshot|mock-?up|layout|template|page|site|website)\b/i,
  /\b(?:looks?|something|exactly|just|web\s?site|site|page|ui|design|it)\s+like\s+(?:this|that)\b/i,
  /\b(?:this|attached|my)\s+(?:ui|design|mock-?up|wireframe|layout)\b/i,
];
const DESIGN_FILE = /(?:^|[^a-z])(?:ui|ux|mock-?ups?|wireframes?|figma)(?![a-z])/i;

/**
 * What each picture is for. A single picture sent with "build a site like this" is a design. Taken for a
 * photo, it would end up on the page.
 */
export function roleOf(a: Pick<Attachment, 'role' | 'name'>, all: number, message: string): PictureRole {
  if (a.role) return a.role;
  return all === 1 && (DESIGN_FILE.test(a.name) || SHOWS_A_DESIGN.some((re) => re.test(message))) ? 'design' : 'picture';
}

/** Sets what a picture is for. There is one design at a time, so another one becomes a picture again. */
export function chooseRole(list: Attachment[], key: string, role: PictureRole): Attachment[] {
  return list.map((a) => (a.key === key ? { ...a, role } : role === 'design' && a.role === 'design' ? { ...a, role: 'picture' } : a));
}

export const MAX_PICTURES = 20;
const LONGEST_SIDE = 1920;
/** A picture of a whole page is long. Made as small as a photo, its text could not be read. */
const LONGEST_PAGE = 7000;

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
  const scale = Math.min(1, LONGEST_SIDE / bitmap.width, (bitmap.height > bitmap.width * 1.8 ? LONGEST_PAGE : LONGEST_SIDE) / bitmap.height);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
  return { key: crypto.randomUUID(), name: file.name, blob, url: URL.createObjectURL(blob), description: describeFileName(file.name) };
}
