export function classNames(html: string): string[] {
  return Array.from(new Set(Array.from(html.matchAll(/\bclass=["']([^"']+)["']/g)).flatMap((m) => m[1].split(/\s+/)))).filter(Boolean);
}
