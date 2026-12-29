import type { Context } from '@nextrush/types';
import { freezeStringList, normalizeAuthContext, sanitizeClaims } from './context.js';
import { authConfigError } from './errors.js';
import type {
  AuthenticatedAuthContext,
  AuthProvider,
  AuthResolution,
  TenantScope,
} from './types.js';

export interface BetterAuthSessionUser {
  readonly id: string;
  readonly email?: string | null;
  readonly name?: string | null;
  readonly role?: string | readonly string[] | null;
  readonly [key: string]: unknown;
}

export interface BetterAuthSessionRecord {
  readonly id?: string;
  readonly expiresAt?: string | number | Date;
  readonly createdAt?: string | number | Date;
  readonly [key: string]: unknown;
}

export interface BetterAuthSessionPayload {
  readonly user?: BetterAuthSessionUser | null;
  readonly session?: BetterAuthSessionRecord | null;
  readonly [key: string]: unknown;
}

export interface BetterAuthLike {
  readonly api: {
    getSession(input: {
      readonly headers: Headers;
      readonly signal?: AbortSignal;
    }): Promise<BetterAuthSessionPayload | null | undefined>;
  };
  readonly handler?: (request: Request) => Response | Promise<Response>;
}

export interface BetterAuthProviderOptions {
  readonly name?: string;
  readonly credentialHeaders?: readonly string[];
  readonly requireCredentialHeader?: boolean;
  readonly mapRoles?: (payload: BetterAuthSessionPayload) => readonly string[];
  readonly mapPermissions?: (payload: BetterAuthSessionPayload) => readonly string[];
  readonly mapScope?: (payload: BetterAuthSessionPayload) => TenantScope | undefined;
  readonly mapClaims?: (payload: BetterAuthSessionPayload) => Record<string, unknown>;
}

export interface BetterAuthMountTarget {
  all(path: string, handler: (ctx: Context) => Promise<void> | void): unknown;
}

export interface MountBetterAuthOptions {
  readonly trustProxy?: boolean;
}

const DEFAULT_CREDENTIAL_HEADERS: readonly string[] = Object.freeze([
  'cookie',
  'authorization',
]);

function toEpochMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }
  if (typeof value === 'string' && value.length > 0) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

const SAFE_HOST_PATTERN = /^[A-Za-z0-9.\-:[\]]+$/;
const HEADER_CONTROL_CHARS = /[\r\n\0]/;

function buildHeadersFromContext(ctx: Context): Headers {
  const headers = new Headers();
  const raw = ctx.headers;
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (typeof value === 'string') {
      if (HEADER_CONTROL_CHARS.test(value)) continue;
      if (key.toLowerCase() === 'host' && !SAFE_HOST_PATTERN.test(value.trim())) continue;
      headers.append(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (HEADER_CONTROL_CHARS.test(item)) continue;
        if (key.toLowerCase() === 'host' && !SAFE_HOST_PATTERN.test(item.trim())) continue;
        headers.append(key, item);
      }
    }
  }
  return headers;
}

function hasAnyHeader(ctx: Context, names: readonly string[]): boolean {
  for (const name of names) {
    const value = ctx.get(name);
    if (typeof value === 'string' && value.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function defaultRoles(payload: BetterAuthSessionPayload): readonly string[] {
  const role = payload.user?.role;
  if (typeof role === 'string' && role.length > 0) {
    return role
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  if (Array.isArray(role)) {
    return role.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  return [];
}

function safeRejectionReason(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const status = (err as { status?: unknown }).status;
    if (status === 401 || status === 403) {
      if (err instanceof Error && err.message.length > 0 && err.message.length <= 200) {
        return err.message;
      }
    }
  }
  return 'Session rejected by authentication adapter';
}

export function betterAuthProvider(
  auth: BetterAuthLike,
  options: BetterAuthProviderOptions = {}
): AuthProvider {
  const rawAuth: unknown = auth;
  if (
    typeof rawAuth !== 'object' ||
    rawAuth === null ||
    typeof (rawAuth as { api?: { getSession?: unknown } }).api?.getSession !== 'function'
  ) {
    throw authConfigError('betterAuthProvider() requires auth.api.getSession()');
  }
  const name = options.name ?? 'better-auth';
  const credentialHeaders = options.credentialHeaders ?? DEFAULT_CREDENTIAL_HEADERS;
  const requireCredentialHeader = options.requireCredentialHeader !== false;

  return {
    name,
    async authenticate(ctx: Context, signal?: AbortSignal): Promise<AuthResolution> {
      if (requireCredentialHeader && !hasAnyHeader(ctx, credentialHeaders)) {
        return {
          status: 'abstain',
          provider: name,
          reason: 'No session cookie or authorization header present',
        };
      }

      let payload: BetterAuthSessionPayload | null | undefined;
      try {
        payload = await auth.api.getSession({
          headers: buildHeadersFromContext(ctx),
          ...(signal !== undefined ? { signal } : {}),
        });
      } catch (cause) {
        return {
          status: 'unauthenticated',
          provider: name,
          code: 'AUTH_INVALID_CREDENTIALS',
          statusCode: 401,
          reason: safeRejectionReason(cause),
          cause,
        };
      }

      const user = payload?.user;
      if (payload === null || payload === undefined || typeof user?.id !== 'string' || user.id.length === 0) {
        return {
          status: 'abstain',
          provider: name,
          reason: 'No active Better Auth session',
        };
      }

      const roles = freezeStringList(
        options.mapRoles ? options.mapRoles(payload) : defaultRoles(payload)
      );
      const permissions = freezeStringList(
        options.mapPermissions ? options.mapPermissions(payload) : []
      );
      const scope = options.mapScope ? options.mapScope(payload) : undefined;
      const claims = sanitizeClaims(options.mapClaims ? options.mapClaims(payload) : user);
      const sessionId =
        typeof payload.session?.id === 'string' && payload.session.id.length > 0
          ? payload.session.id
          : undefined;
      const expiresAt = toEpochMs(payload.session?.expiresAt);
      const issuedAt = toEpochMs(payload.session?.createdAt);

      const authCtx = normalizeAuthContext({
        status: 'authenticated',
        authenticated: true,
        provider: name,
        method: 'session',
        roles,
        permissions,
        principal: {
          id: user.id,
          provider: name,
          ...(typeof user.email === 'string' ? { email: user.email } : {}),
          ...(typeof user.name === 'string' ? { name: user.name } : {}),
          roles,
          permissions,
          claims,
        },
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(scope !== undefined ? { scope } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(issuedAt !== undefined ? { issuedAt } : {}),
        raw: payload,
      }) as AuthenticatedAuthContext;

      return { status: 'authenticated', auth: authCtx };
    },
  };
}

function normalizePrefix(prefix: string): string {
  if (typeof prefix !== 'string' || prefix.length === 0) {
    throw authConfigError('mountBetterAuth() prefix must be a non-empty path starting with "/"');
  }
  if (!prefix.startsWith('/') || prefix.includes('*') || prefix.includes('?') || prefix.includes('#')) {
    throw authConfigError(
      `mountBetterAuth() invalid prefix "${prefix}": must start with "/" and exclude wildcards, query, or hash`
    );
  }
  if (prefix.length > 1 && prefix.endsWith('/')) {
    return prefix.slice(0, -1);
  }
  return prefix;
}

function matchesPrefix(path: string, normalizedPrefix: string): boolean {
  if (normalizedPrefix === '/') return path.startsWith('/');
  return path === normalizedPrefix || path.startsWith(`${normalizedPrefix}/`);
}

function resolveTrustedProto(ctx: Context, trustProxy: boolean): 'http' | 'https' {
  if (!trustProxy) return 'http';
  const raw = ctx.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (raw === 'https' || raw === 'http') return raw;
  return 'http';
}

function resolveSafeHost(ctx: Context): string {
  const raw = ctx.get('host')?.trim();
  if (raw !== undefined && raw.length > 0 && SAFE_HOST_PATTERN.test(raw)) {
    return raw;
  }
  return 'localhost';
}

function buildAbsoluteUrl(ctx: Context, trustProxy: boolean): string {
  if (ctx.url.startsWith('http://') || ctx.url.startsWith('https://')) {
    return ctx.url;
  }
  const proto = resolveTrustedProto(ctx, trustProxy);
  const host = resolveSafeHost(ctx);
  const origin = `${proto}://${host}`;
  const rawTarget = ctx.url.startsWith('/') ? ctx.url : `/${ctx.url}`;
  const target = rawTarget.replace(/^\/+/, '/');
  try {
    const resolved = new URL(target, origin);
    if (resolved.origin !== origin) {
      return `${origin}/`;
    }
    return resolved.href;
  } catch {
    return `${origin}/`;
  }
}

async function toWebRequest(ctx: Context, trustProxy: boolean): Promise<Request> {
  const rawReq = (ctx.raw as { req?: unknown } | undefined)?.req;
  if (rawReq instanceof Request) {
    return rawReq;
  }
  const method = ctx.method;
  const headers = buildHeadersFromContext(ctx);
  const url = buildAbsoluteUrl(ctx, trustProxy);
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers });
  }
  const bodySource = ctx.bodySource as
    | { consumed?: boolean; buffer?: () => Promise<Uint8Array> }
    | undefined;
  let body: BodyInit | undefined;
  if (bodySource?.consumed === false && typeof bodySource.buffer === 'function') {
    const bytes = await bodySource.buffer();
    body = bytes as unknown as BodyInit;
  } else if (ctx.body instanceof Uint8Array || typeof ctx.body === 'string') {
    body = ctx.body as unknown as BodyInit;
  } else if (ctx.body !== undefined) {
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    body = JSON.stringify(ctx.body);
  }
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
}

function copyResponseHeaders(ctx: Context, response: Response): void {
  const headers = response.headers;
  const getSetCookie = (headers as { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
  headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie' && setCookies.length > 0) return;
    ctx.set(key, value);
  });
  if (setCookies.length > 0) {
    ctx.set('set-cookie', setCookies);
  }
}

export function mountBetterAuth(
  app: BetterAuthMountTarget,
  auth: BetterAuthLike,
  prefix = '/api/auth',
  options: MountBetterAuthOptions = {}
): void {
  const handler = (auth as BetterAuthLike | undefined)?.handler;
  if (typeof handler !== 'function') {
    throw authConfigError('mountBetterAuth() requires auth.handler(request) function');
  }
  const normalized = normalizePrefix(prefix);
  const trustProxy = options.trustProxy === true;

  const forward = async (ctx: Context): Promise<void> => {
    if (!matchesPrefix(ctx.path, normalized)) {
      return;
    }
    const request = await toWebRequest(ctx, trustProxy);
    const response = await handler(request);
    copyResponseHeaders(ctx, response);
    ctx.status = response.status;
    if (
      response.status === 204 ||
      response.status === 304 ||
      ctx.method === 'HEAD' ||
      response.body === null
    ) {
      ctx.send('', response.status);
      return;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    ctx.send(bytes, response.status);
  };

  app.all(normalized, forward);
  if (normalized === '/') {
    app.all('/*', forward);
  } else {
    app.all(`${normalized}/*`, forward);
  }
}
