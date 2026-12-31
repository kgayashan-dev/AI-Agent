import crypto from 'node:crypto';
import type http from 'node:http';

export interface AccessPolicy {
  /** Secret the desktop shell adds to every request from its own window. */
  accessToken?: string;
  /** Extra browser origins, e.g. a Vite dev server. */
  allowedOrigins?: string[];
}

export const TOKEN_HEADER = 'x-nexora-token';

function sameSecret(given: string | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Listening on 127.0.0.1 does not keep web pages out: any site open in a browser can send requests
 * there. Browsers label such requests, so labelled ones need the desktop token or a listed origin.
 * Local programs (CLI, VS Code extension) send no label and run with the user's own rights anyway.
 */
export function checkAccess(req: http.IncomingMessage, policy: AccessPolicy): { ok: true; allowOrigin?: string } | { ok: false; reason: string } {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') return { ok: false, reason: 'Unexpected Host header' };

  const origin = req.headers.origin;
  const token = req.headers[TOKEN_HEADER];
  if (sameSecret(Array.isArray(token) ? token[0] : token, policy.accessToken)) return { ok: true, allowOrigin: origin };
  if (origin && policy.allowedOrigins?.includes(origin)) return { ok: true, allowOrigin: origin };
  // A preflight carries no token and changes nothing; the request that follows is checked.
  if (req.method === 'OPTIONS' && origin === 'null' && policy.accessToken) return { ok: true, allowOrigin: origin };
  if (origin) return { ok: false, reason: 'Requests from web pages are not accepted' };
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'none' && site !== 'same-origin') return { ok: false, reason: 'Requests from web pages are not accepted' };
  return { ok: true };
}
