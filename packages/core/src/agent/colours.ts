/** Colour names a user may write, and their values. */
const COLORS: Record<string, string> = {
  maroon: '#800000', burgundy: '#800020', crimson: '#dc143c', red: '#c62828', pink: '#d81b60', coral: '#ff7f50', orange: '#ef6c00',
  gold: '#d4af37', golden: '#d4af37', yellow: '#fbc02d', beige: '#f5f5dc', cream: '#fffdd0', ivory: '#fffff0', brown: '#6d4c41',
  olive: '#808000', lime: '#7cb342', green: '#2e7d32', emerald: '#047857', teal: '#00796b', turquoise: '#1abc9c', cyan: '#0097a7',
  blue: '#1565c0', navy: '#0b1f3a', indigo: '#3949ab', purple: '#6a1b9a', violet: '#7c3aed', magenta: '#c2185b', black: '#111111',
  white: '#ffffff', grey: '#6b7280', gray: '#6b7280', silver: '#c0c0c0', charcoal: '#36454f', slate: '#475569', bronze: '#8c5a2b', lavender: '#b7a6e0', mustard: '#d4a017', terracotta: '#c4573a', khaki: '#b5a77a',
};
export const COLOR_ALT = `(?:(?:dark|deep|light|pale|soft)[\\s-]+)?(?:${Object.keys(COLORS).join('|')})`;

export function colorHex(name: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(name)) return name.toLowerCase();
  const [, shade, base] = name.toLowerCase().match(/^(?:(dark|deep|light|pale|soft) )?(.+)$/) ?? [];
  const hex = COLORS[base];
  if (!hex || !shade) return hex;
  const [towards, share] = shade === 'dark' ? [0, 0.4] : shade === 'deep' ? [0, 0.2] : [255, 0.6];
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + towards * share).toString(16).padStart(2, '0')).join('');
}

/** A colour in words, for a value that was measured: "black (#111111)". A name stays as it is. */
export function colourName(colour: string): string {
  if (!colour.startsWith('#')) return colour;
  const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [r, g, b] = parts(colour);
  // Grey tones are told apart by brightness. Compared as colours, they would be called navy or beige.
  if (Math.max(r, g, b) - Math.min(r, g, b) < 14) return `${r < 45 ? 'black' : r < 100 ? 'dark grey' : r < 175 ? 'grey' : r < 246 ? 'light grey' : 'white'} (${colour})`;
  const names = Object.keys(COLORS).filter((n) => !/^(?:golden|gr[ae]y|silver|black|white)$/.test(n)).flatMap((n) => [n, `dark ${n}`, `light ${n}`]);
  const far = (n: string) => parts(colorHex(n)!).reduce((sum, v, i) => sum + (v - [r, g, b][i]) ** 2 * [2, 4, 3][i], 0);
  return `${names.reduce((best, n) => (far(n) < far(best) ? n : best))} (${colour})`;
}
