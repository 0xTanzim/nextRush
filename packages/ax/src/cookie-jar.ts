interface StoredCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly expiresAtMs?: number;
}

function defaultCookiePath(requestPath: string): string {
  if (!requestPath.startsWith('/')) return '/';
  if (requestPath === '/') return '/';
  const lastSlash = requestPath.lastIndexOf('/');
  if (lastSlash <= 0) return '/';
  return requestPath.slice(0, lastSlash);
}

function isExpiresPrefixAt(s: string, i: number): boolean {
  return (
    i + 8 <= s.length &&
    (s.charCodeAt(i) | 0x20) === 0x65 &&
    (s.charCodeAt(i + 1) | 0x20) === 0x78 &&
    (s.charCodeAt(i + 2) | 0x20) === 0x70 &&
    (s.charCodeAt(i + 3) | 0x20) === 0x69 &&
    (s.charCodeAt(i + 4) | 0x20) === 0x72 &&
    (s.charCodeAt(i + 5) | 0x20) === 0x65 &&
    (s.charCodeAt(i + 6) | 0x20) === 0x73 &&
    s.charCodeAt(i + 7) === 0x3d
  );
}

function splitCombinedSetCookie(headerValue: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inExpires = false;
  for (let i = 0; i < headerValue.length; i++) {
    const ch = headerValue[i];
    if (!inExpires && (ch === 'e' || ch === 'E') && isExpiresPrefixAt(headerValue, i)) {
      inExpires = true;
      i += 7;
      continue;
    }
    if (inExpires && (ch === ';' || ch === ',')) {
      inExpires = false;
      continue;
    }
    if (!inExpires && ch === ',') {
      const piece = headerValue.slice(start, i).trim();
      if (piece.length > 0) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = headerValue.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const MAX_AGE_RE = /^-?[0-9]+$/;

function isIpAddress(host: string): boolean {
  return host.includes(':') || host.startsWith('[') || IPV4_RE.test(host);
}

function extractSetCookieValues(headers: Headers): string[] {
  const maybeMulti = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof maybeMulti.getSetCookie === 'function') {
    const values = maybeMulti.getSetCookie();
    if (Array.isArray(values) && values.length > 0) return values;
  }
  const combined = headers.get('set-cookie');
  if (combined === null || combined.trim().length === 0) return [];
  return splitCombinedSetCookie(combined);
}

function domainMatches(requestHost: string, cookieDomain: string, hostOnly: boolean): boolean {
  const host = requestHost.toLowerCase();
  const domain = cookieDomain.toLowerCase();
  if (host === domain) return true;
  if (hostOnly || isIpAddress(host)) return false;
  return host.endsWith(`.${domain}`);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith('/')) return true;
  return requestPath[cookiePath.length] === '/';
}

export class CookieJar {
  private readonly store = new Map<string, StoredCookie>();

  ingestHeaders(headers: Headers, requestUrl: URL, nowMs = Date.now()): void {
    const rawCookies = extractSetCookieValues(headers);
    for (const raw of rawCookies) {
      this.ingestSetCookie(raw, requestUrl, nowMs);
    }
  }

  ingestSetCookie(rawHeader: string, requestUrl: URL, nowMs = Date.now()): void {
    const segments = rawHeader.split(';');
    const nameValue = segments[0]?.trim() ?? '';
    const eqIdx = nameValue.indexOf('=');
    if (eqIdx <= 0) return;
    const name = nameValue.slice(0, eqIdx).trim();
    const value = nameValue.slice(eqIdx + 1).trim();
    if (name.length === 0) return;

    const reqHost = requestUrl.hostname.toLowerCase();
    let domain = reqHost;
    let hostOnly = true;
    let path = defaultCookiePath(requestUrl.pathname);
    let secure = false;
    let expiresAtMs: number | undefined;
    let hasMaxAge = false;

    for (let i = 1; i < segments.length; i++) {
      const attr = segments[i]?.trim() ?? '';
      if (attr.length === 0) continue;
      const sepIdx = attr.indexOf('=');
      const attrName = (sepIdx === -1 ? attr : attr.slice(0, sepIdx)).trim().toLowerCase();
      const attrVal = sepIdx === -1 ? '' : attr.slice(sepIdx + 1).trim();

      if (attrName === 'domain' && attrVal.length > 0) {
        const normalized = attrVal.replace(/^\.+/, '').toLowerCase();
        if (normalized.length > 0 && domainMatches(reqHost, normalized, false)) {
          domain = normalized;
          hostOnly = false;
        } else {
          return;
        }
      } else if (attrName === 'path' && attrVal.startsWith('/')) {
        path = attrVal;
      } else if (attrName === 'secure') {
        secure = true;
      } else if (attrName === 'max-age') {
        if (MAX_AGE_RE.test(attrVal)) {
          const secs = Number(attrVal);
          if (Number.isFinite(secs)) {
            hasMaxAge = true;
            expiresAtMs = secs <= 0 ? nowMs - 1 : nowMs + secs * 1000;
          }
        }
      } else if (attrName === 'expires' && !hasMaxAge) {
        const parsed = Date.parse(attrVal);
        if (!Number.isNaN(parsed)) {
          expiresAtMs = parsed;
        }
      }
    }

    const key = `${domain}\0${path}\0${name}`;
    if (expiresAtMs !== undefined && expiresAtMs <= nowMs) {
      this.store.delete(key);
      return;
    }

    this.store.set(key, {
      name,
      value,
      domain,
      hostOnly,
      path,
      secure,
      ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    });
  }

  buildCookieHeader(requestUrl: URL, explicitHeader?: string, nowMs = Date.now()): string | undefined {
    const isHttps = requestUrl.protocol === 'https:';
    const matching: StoredCookie[] = [];

    for (const [key, cookie] of this.store) {
      if (cookie.expiresAtMs !== undefined && cookie.expiresAtMs <= nowMs) {
        this.store.delete(key);
        continue;
      }
      if (cookie.secure && !isHttps) continue;
      if (!domainMatches(requestUrl.hostname, cookie.domain, cookie.hostOnly)) continue;
      if (!pathMatches(requestUrl.pathname, cookie.path)) continue;
      matching.push(cookie);
    }

    matching.sort((a, b) => b.path.length - a.path.length);

    const explicitPairs = new Map<string, string>();
    const explicitOrder: string[] = [];
    if (explicitHeader !== undefined && explicitHeader.trim().length > 0) {
      for (const pair of explicitHeader.split(';')) {
        const trimmed = pair.trim();
        if (trimmed.length === 0) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const name = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim();
        if (!explicitPairs.has(name)) explicitOrder.push(name);
        explicitPairs.set(name, value);
      }
    }

    const out: string[] = [];
    for (const name of explicitOrder) {
      const value = explicitPairs.get(name);
      if (value !== undefined) {
        out.push(`${name}=${value}`);
      }
    }
    for (const cookie of matching) {
      if (explicitPairs.has(cookie.name)) continue;
      out.push(`${cookie.name}=${cookie.value}`);
    }

    return out.length > 0 ? out.join('; ') : undefined;
  }

  size(): number {
    return this.store.size;
  }
}
