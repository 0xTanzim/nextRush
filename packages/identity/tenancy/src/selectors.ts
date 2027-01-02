import { isHttpToken } from '@nextrush/http-codec/http';
import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { isValidIpv4, isValidIpv6 } from '@nextrush/http-codec/net';
import { safeDecodeSegment } from '@nextrush/http-codec/text';
import { TenantError, configError, invalidIdError } from './errors.js';
import {
  MAX_DOMAIN_LENGTH,
  MAX_ID_LENGTH,
  getSignedTrustHook,
  isId,
  isRecord,
  isSource,
  makeRef,
  readCount,
  readFlag,
  readList,
  readOptions,
  registerSelectorKind,
  type SignedTrustHook,
} from './isolation.js';
import type {
  CustomDomainSelectorOptions,
  HeaderSelectorOptions,
  NamedSelector,
  PathParamSelectorOptions,
  PathSegmentSelectorOptions,
  SubdomainSelectorOptions,
  TenantRef,
  TenantRequest,
} from './types.js';

const HOST_RE = /^[A-Za-z0-9.:[\]-]+$/;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMERIC_LABEL_RE = /^(?:\d+|0x[0-9a-f]*)$/;
const PORT_RE = /^\d{1,5}$/;
const IPV6_RE = /^[0-9a-f:.]+$/;
const AUTHORITY_RE = /^https?:\/\/([^/?#\\]*)/i;
const IP_LITERAL = Symbol('ip-literal');

function defineSelector<TSource extends string>(
  name: TSource,
  kind: string,
  select: (req: TenantRequest) => TenantRef<TSource> | undefined
): NamedSelector<TSource> {
  const selector = Object.freeze({ name, select });
  registerSelectorKind(selector, kind);
  return selector;
}

function readName<TSource extends string>(value: unknown, fallback: TSource): TSource {
  if (value === undefined) return fallback;
  if (!isSource(value)) throw configError('Selector name must be a non-empty identifier.');
  return value as TSource;
}

function parseDomain(raw: string): string | typeof IP_LITERAL | undefined {
  const host = raw.endsWith('.') ? raw.slice(0, -1) : raw;
  if (host.length === 0 || host.length > MAX_DOMAIN_LENGTH) return undefined;
  const labels = host.split('.');
  if (!labels.every((label) => LABEL_RE.test(label))) return undefined;
  if (NUMERIC_LABEL_RE.test(labels.at(-1) ?? '')) {
    return isValidIpv4(raw) ? IP_LITERAL : undefined;
  }
  return host;
}

function isPort(port: string): boolean {
  if (!PORT_RE.test(port)) return false;
  const n = Number(port);
  return n >= 1 && n <= 65_535;
}

function parseHost(raw: string): string | typeof IP_LITERAL | undefined {
  if (raw.length > MAX_DOMAIN_LENGTH + 7 || !HOST_RE.test(raw)) return undefined;
  const host = raw.toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end === -1) return undefined;
    const ip = host.slice(1, end);
    const rest = host.slice(end + 1);
    if (!IPV6_RE.test(ip) || !isValidIpv6(ip)) return undefined;
    if (rest !== '' && !(rest.startsWith(':') && isPort(rest.slice(1)))) return undefined;
    return IP_LITERAL;
  }
  const colon = host.indexOf(':');
  if (colon === -1) return parseDomain(host);
  return isPort(host.slice(colon + 1)) ? parseDomain(host.slice(0, colon)) : undefined;
}

function readConfigDomain(value: unknown, label: string): string {
  const domain = typeof value === 'string' && HOST_RE.test(value) ? parseDomain(value.toLowerCase()) : undefined;
  if (typeof domain !== 'string') {
    throw configError(`${label} must be a bare DNS name.`, 'Use a hostname such as "example.com" without scheme, port, or wildcard.');
  }
  return domain;
}

function readHeaderCaseInsensitive(headers: unknown, lowerName: string): string | undefined {
  if (!isRecord(headers)) return undefined;
  let found: string | undefined;
  let matched = false;
  const keys = Object.keys(headers);
  for (const key of keys) {
    if (key.toLowerCase() !== lowerName) continue;
    const raw = headers[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'string') throw invalidIdError('Invalid tenant header');
    if (matched) throw invalidIdError('Invalid tenant header');
    matched = true;
    found = raw;
  }
  return found;
}

function readHeader(req: TenantRequest, name: string): string | undefined {
  const fromRecord = readHeaderCaseInsensitive(req.headers, name);
  if (typeof req.get !== 'function') return fromRecord;
  const value: unknown = req.get(name);
  if (value === undefined || value === null) return fromRecord;
  if (typeof value !== 'string') throw invalidIdError('Invalid tenant header');
  if (fromRecord !== undefined && fromRecord !== value) {
    throw invalidIdError('Invalid tenant header');
  }
  return value;
}

function readRawUrl(req: TenantRequest): unknown {
  const raw = req.raw;
  if (typeof raw !== 'object' || raw === null) return undefined;
  const inner = (raw as { readonly req?: unknown }).req;
  if (typeof inner !== 'object' || inner === null) return undefined;
  return (inner as { readonly url?: unknown }).url;
}

function authorityOf(url: unknown): string | undefined {
  return typeof url === 'string' ? AUTHORITY_RE.exec(url)?.[1] : undefined;
}

function readHost(req: TenantRequest, trustProxy: boolean): string | undefined {
  const raw =
    (trustProxy ? readHeader(req, 'x-forwarded-host') : undefined) ??
    readHeader(req, 'host') ??
    authorityOf(readRawUrl(req)) ??
    authorityOf(req.url);
  if (raw === undefined) return undefined;
  const host = parseHost(raw);
  if (host === undefined) throw invalidIdError('Invalid host');
  return host === IP_LITERAL ? undefined : host;
}

function isWithin(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function subdomain<const TSource extends string = 'subdomain'>(
  options: SubdomainSelectorOptions<TSource>
): NamedSelector<TSource> {
  const opts = readOptions(options, 'subdomain()');
  const root = readConfigDomain(opts.rootDomain, 'subdomain() rootDomain');
  if (!root.includes('.')) throw configError('subdomain() rootDomain needs at least two labels.');
  const name = readName<TSource>(opts.name, 'subdomain' as TSource);
  const nested = readFlag(opts.allowNestedSubdomains, 'allowNestedSubdomains', false);
  const trustProxy = readFlag(opts.trustProxy, 'trustProxy', false);
  const reserved = new Set(['www']);
  for (const entry of readList(opts.reserved, 'reserved')) {
    const label = typeof entry === 'string' && HOST_RE.test(entry) ? entry.toLowerCase() : '';
    if (!LABEL_RE.test(label)) throw configError('Reserved subdomains must be single DNS labels.');
    reserved.add(label);
  }
  const suffix = `.${root}`;

  return defineSelector(name, 'subdomain', (req) => {
    const host = readHost(req, trustProxy);
    if (host?.endsWith(suffix) !== true) return undefined;
    const prefix = host.slice(0, -suffix.length);
    const labels = prefix.split('.');
    if (labels.some((label) => reserved.has(label))) return undefined;
    if (!nested && labels.length > 1) return undefined;
    if (!isId(prefix) || labels.some(isForbiddenProtoKey)) throw invalidIdError();
    return makeRef(name, prefix);
  });
}

export function customDomain<const TSource extends string = 'custom-domain'>(
  options?: CustomDomainSelectorOptions<TSource>
): NamedSelector<TSource> {
  const opts = readOptions(options, 'customDomain()');
  const name = readName<TSource>(opts.name, 'custom-domain' as TSource);
  const trustProxy = readFlag(opts.trustProxy, 'trustProxy', false);
  const ignored = readList(opts.ignoreDomains, 'ignoreDomains').map((d) =>
    readConfigDomain(d, 'customDomain() ignoreDomains entry')
  );
  return defineSelector(name, 'custom-domain', (req) => {
    const host = readHost(req, trustProxy);
    if (host?.includes('.') !== true) return undefined;
    if (ignored.some((domain) => isWithin(host, domain))) return undefined;
    if (!isId(host, MAX_DOMAIN_LENGTH)) throw invalidIdError();
    return makeRef(name, host);
  });
}

function readCookieHeader(req: TenantRequest): string | undefined {
  let fromRecord: string | undefined;
  if (isRecord(req.headers)) {
    const parts: string[] = [];
    for (const key of Object.keys(req.headers)) {
      if (key.toLowerCase() !== 'cookie') continue;
      const raw = req.headers[key];
      if (typeof raw === 'string' && raw.length > 0) {
        parts.push(raw);
      } else if (Array.isArray(raw)) {
        for (const item of raw) {
          if (typeof item === 'string' && item.length > 0) parts.push(item);
        }
      }
    }
    if (parts.length > 0) fromRecord = parts.join('; ');
  }
  if (typeof req.get !== 'function') return fromRecord;
  const fromGet: unknown = req.get('cookie');
  if (typeof fromGet === 'string' && fromGet.length > 0) {
    if (fromRecord === undefined) return fromGet;
    if (fromRecord === fromGet) return fromRecord;
    return `${fromRecord}; ${fromGet}`;
  }
  return fromRecord;
}

function hasForbiddenCookie(
  req: TenantRequest,
  rule: true | readonly string[]
): boolean {
  const cookieHeader = readCookieHeader(req);
  if (cookieHeader === undefined || cookieHeader.trim().length === 0) return false;
  if (rule === true) return true;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    const cookieName = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (cookieName.length === 0) continue;
    for (const prefix of rule) {
      if (cookieName.startsWith(prefix)) return true;
    }
  }
  return false;
}

export function header<
  const THeader extends string = 'x-tenant-id',
  const TSource extends string = `header:${Lowercase<THeader>}`,
>(
  headerName: THeader = 'x-tenant-id' as THeader,
  options?: HeaderSelectorOptions<TSource>
): NamedSelector<TSource> {
  if (typeof headerName !== 'string' || !isHttpToken(headerName)) {
    throw configError('header() needs a valid HTTP header name.');
  }
  const opts = readOptions(options, 'header()');
  const lower = headerName.toLowerCase();
  const name = readName<TSource>(opts.name, `header:${lower}` as TSource);
  if (!isSource(name)) throw configError('header() needs an explicit options.name for this header.');
  const maxLength = readCount(opts.maxLength, 'maxLength', MAX_ID_LENGTH, MAX_ID_LENGTH);
  const rawForbid = opts.forbidWhenCookiePresent;
  let forbidCookieRule: true | readonly string[] | undefined;
  if (rawForbid === true) {
    forbidCookieRule = true;
  } else if (rawForbid !== undefined && rawForbid !== false) {
    if (!Array.isArray(rawForbid) || rawForbid.length === 0) {
      throw configError('header() forbidWhenCookiePresent must be a boolean or non-empty string prefix array.');
    }
    const prefixes: string[] = [];
    for (const entry of rawForbid as readonly unknown[]) {
      if (typeof entry !== 'string' || entry.trim().length === 0) {
        throw configError('header() forbidWhenCookiePresent entries must be non-empty strings.');
      }
      prefixes.push(entry.trim());
    }
    forbidCookieRule = Object.freeze(prefixes);
  }
  return defineSelector(name, 'header', (req) => {
    const value = readHeader(req, lower);
    if (value === undefined) return undefined;
    if (forbidCookieRule !== undefined && hasForbiddenCookie(req, forbidCookieRule)) {
      throw new TenantError('Tenant header is forbidden on cookie-authenticated requests', {
        status: 403,
        code: 'TENANT_AUTH_MISMATCH',
        fix: 'Remove the spoofed tenant header on browser cookie-authenticated requests and rely on host/subdomain or session scope.',
      });
    }
    if (!isId(value, maxLength)) throw invalidIdError();
    return makeRef(name, value);
  });
}

function splitPath(target: string): string[] {
  return (target.replace(AUTHORITY_RE, '').split(/[?#]/, 1)[0] ?? '').split('/').filter((s) => s.length > 0);
}

function decodeSegment(segment: string): string | undefined {
  return segment.includes('%') ? safeDecodeSegment(segment) : segment;
}

function readSegments(req: TenantRequest): string[] {
  if (typeof req.originalPath === 'string' && req.originalPath.length > 0) return splitPath(req.originalPath);
  const segments = splitPath(req.path);
  const url = readRawUrl(req) ?? req.url;
  if (typeof url !== 'string') return segments;
  const original = splitPath(url);
  const same =
    original.length === segments.length &&
    original.every((s, i) => s.toLowerCase() === segments[i]?.toLowerCase());
  return same ? original : segments;
}

function readPrefix(value: unknown): string[] {
  if (value === undefined) return [];
  if (typeof value !== 'string') throw configError('pathSegment() prefix must be a string.');
  const segments = value.split('/').filter((s) => s.length > 0);
  if (!segments.every((s) => isId(s))) throw configError('pathSegment() prefix contains an invalid segment.');
  return segments.map((s) => s.toLowerCase());
}

export function pathParam<
  const TParam extends string,
  const TSource extends string = `path:${TParam}`,
>(
  param: TParam,
  options?: PathParamSelectorOptions<TSource>
): NamedSelector<TSource> {
  if (!isId(param)) throw configError('pathParam() param must be a valid route param name.');
  const opts = readOptions(options, 'pathParam()');
  const maxLength = readCount(opts.maxLength, 'maxLength', MAX_ID_LENGTH, MAX_ID_LENGTH);
  const name = readName<TSource>(opts.name, `path:${param}` as TSource);
  return defineSelector(name, 'path-param', (req) => {
    const params: unknown = req.params;
    if (!isRecord(params) || !Object.hasOwn(params, param)) return undefined;
    const value = params[param];
    if (value === undefined) return undefined;
    if (!isId(value, maxLength)) throw invalidIdError();
    return makeRef(name, value);
  });
}

export function pathSegment<const TSource extends string = string>(
  segmentIndex = 0,
  options?: PathSegmentSelectorOptions<TSource>
): NamedSelector<TSource> {
  if (typeof segmentIndex !== 'number' || !Number.isSafeInteger(segmentIndex) || segmentIndex < 0) {
    throw configError('pathSegment() index must be a non-negative integer.');
  }
  const opts = readOptions(options, 'pathSegment()');
  const maxLength = readCount(opts.maxLength, 'maxLength', MAX_ID_LENGTH, MAX_ID_LENGTH);
  const prefix = readPrefix(opts.prefix);
  const fallback = (
    prefix.length > 0 ? `path:/${prefix.join('/')}:${String(segmentIndex)}` : `path:${String(segmentIndex)}`
  ) as TSource;
  const name = readName<TSource>(opts.name, fallback);
  if (!isSource(name)) throw configError('pathSegment() needs an explicit options.name for this prefix.');

  return defineSelector(name, 'path-segment', (req) => {
    const segments = readSegments(req);
    for (let i = 0; i < prefix.length; i++) {
      const segment = segments[i];
      if (segment === undefined) return undefined;
      const decoded = decodeSegment(segment);
      if (decoded === undefined || !isId(decoded)) return undefined;
      if (decoded.toLowerCase() !== prefix[i]) return undefined;
    }
    const target = prefix.length + segmentIndex;
    for (let i = prefix.length; i <= target; i++) {
      const segment = segments[i];
      if (segment === undefined) return undefined;
      const decoded = decodeSegment(segment);
      if (i === target) {
        if (!isId(decoded, maxLength)) throw invalidIdError();
        return makeRef(name, decoded);
      }
      if (decoded === undefined || decoded === '.' || decoded === '..' || decoded.includes('\\')) {
        throw invalidIdError();
      }
    }
    return undefined;
  });
}

export function customSource<const TSource extends string>(
  name: TSource,
  selectFn: (req: TenantRequest) => string | TenantRef<TSource> | undefined
): NamedSelector<TSource> {
  if (!isSource(name)) throw configError('customSource() needs a valid non-empty source name.');
  if (typeof selectFn !== 'function') throw configError('customSource() requires a selector function.');
  return defineSelector(name, 'custom', (req) => {
    const result = selectFn(req);
    if (result === undefined) return undefined;
    if (typeof result === 'string') {
      if (!isId(result, MAX_DOMAIN_LENGTH)) throw invalidIdError();
      return makeRef(name, result);
    }
    if (!isRecord(result) || result.source !== name || !isId(result.value, MAX_DOMAIN_LENGTH)) {
      throw configError(
        `customSource("${name}") returned an invalid ref.`,
        `Return a string identifier, undefined, or { source: "${name}", value }.`
      );
    }
    return makeRef(name, result.value);
  });
}

export function compileSelectors(
  selectors: readonly NamedSelector[]
): {
  readonly select: (req: TenantRequest) => TenantRef | undefined;
  readonly signedHooks: ReadonlyMap<string, SignedTrustHook>;
} {
  if (selectors.length === 0) {
    throw configError('defineTenancy() requires at least one selector via .from(...).');
  }
  const seen = new Set<string>();
  const signedHooks = new Map<string, SignedTrustHook>();
  const chain: ((req: TenantRequest) => TenantRef | undefined)[] = [];
  for (const selector of selectors) {
    if (!isRecord(selector) || typeof selector.select !== 'function' || !isSource(selector.name)) {
      throw configError('Expected a selector created by subdomain(), customDomain(), header(), pathParam(), pathSegment(), or customSource().');
    }
    if (seen.has(selector.name)) {
      throw configError(`Duplicate selector name "${selector.name}".`, 'Give each selector a distinct options.name.');
    }
    seen.add(selector.name);
    const { name } = selector;
    const hook = getSignedTrustHook(selector);
    if (hook !== undefined) {
      signedHooks.set(name, hook);
    }
    chain.push((req) => {
      const ref = selector.select(req);
      if (ref === undefined) return undefined;
      if (hook !== undefined) {
        if (!isRecord(ref) || ref.source !== name || typeof ref.value !== 'string' || ref.value.length === 0) {
          throw invalidIdError();
        }
        return makeRef(name, ref.value);
      }
      if (!isRecord(ref) || ref.source !== name || !isId(ref.value, MAX_DOMAIN_LENGTH)) {
        throw invalidIdError();
      }
      return makeRef(name, ref.value);
    });
  }
  return {
    signedHooks,
    select(req) {
      for (const runSelector of chain) {
        const ref = runSelector(req);
        if (ref !== undefined) return ref;
      }
      return undefined;
    },
  };
}
