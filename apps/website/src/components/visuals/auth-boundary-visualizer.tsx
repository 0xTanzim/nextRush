'use client';

import {
  ArrowDown,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Cookie,
  Copy,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  Terminal,
  Users,
  Webhook,
} from 'lucide-react';
import {
  type ComponentType,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { HighlightedLine } from './syntax-tokens';

type StackId = 'better-auth' | 'oidc-jwks' | 'hybrid' | 'api-key' | 'webhook';
type ContractLens = 'all' | 'authn' | 'authority' | 'authz';
type TrackId = 'fn' | 'cls';

interface StackCodeLine {
  readonly n: number;
  readonly text: string;
  readonly contract?: Exclude<ContractLens, 'all'>;
}

interface ContractLaneSpec {
  readonly id: Exclude<ContractLens, 'all'>;
  readonly index: string;
  readonly label: string;
  readonly question: string;
  readonly ownershipTitle: string;
  readonly apiCall: string;
  readonly summary: string;
  readonly failClosed: string;
  readonly ownershipAnswer: string;
}

interface WebhookStepSpec {
  readonly index: string;
  readonly label: string;
  readonly detail: string;
  readonly failClosed: string;
}

interface StackSpec {
  readonly id: StackId;
  readonly label: string;
  readonly icon: ComponentType<{
    readonly className?: string;
    readonly 'aria-hidden'?: 'true' | boolean;
  }>;
  readonly verdictBadge: string;
  readonly verdictTone: 'ok' | 'fn' | 'warn';
  readonly verdictText: string;
  readonly externalKind: string;
  readonly externalTitle: string;
  readonly externalBadge: string;
  readonly externalItems: readonly string[];
  readonly externalFooter: string;
  readonly wireLabel: string;
  readonly wireSub: string;
  readonly mode: 'user' | 'webhook';
  readonly lanes: readonly ContractLaneSpec[];
  readonly webhookSteps?: readonly WebhookStepSpec[];
  readonly guarantees: readonly string[];
  readonly fnFile: string;
  readonly clsFile: string;
  readonly fnCode: readonly StackCodeLine[];
  readonly clsCode: readonly StackCodeLine[];
  readonly clsNote?: string;
}

const DEFAULT_GUARANTEES: readonly string[] = [
  'Frozen AUTH_CONTEXT_KEY',
  'mandatoryAudit: true',
  'Functional + Class parity',
  'Zero Node imports',
];

const STACKS: readonly StackSpec[] = [
  {
    id: 'better-auth',
    label: 'Better Auth',
    icon: Cookie,
    verdictBadge: 'Replaces Better Auth? NO',
    verdictTone: 'ok',
    verdictText:
      'Better Auth handles logins, user tables, and cookies. @nextrush/auth reads those sessions via auth.api.getSession(), replaces stale roles with live membership, and audits policies.',
    externalKind: 'Your Auth Service',
    externalTitle: 'Better Auth',
    externalBadge: 'Mints cookies & sessions',
    externalItems: [
      'Login, signup, and password reset UI',
      'Passwords, MFA, passkeys, and OAuth callbacks',
      'User, account, and session database tables',
      'Cookie creation via mountBetterAuth(app, betterAuth)',
      'Session expiration and logout invalidation',
    ],
    externalFooter:
      'mountBetterAuth() defaults trustProxy: false so spoofed x-forwarded-proto headers are ignored.',
    wireLabel: 'Cookie: session_token',
    wireSub: 'No JWT required',
    mode: 'user',
    lanes: [
      {
        id: 'authn',
        index: '01',
        label: 'AuthN',
        question: 'Who is calling?',
        ownershipTitle: 'Reads Better Auth session',
        apiCall: 'betterAuthProvider(betterAuth)',
        summary:
          'Calls auth.api.getSession() with sanitized headers. Returns authenticated, unauthenticated, or abstain.',
        failClosed: '401 AUTH_REQUIRED / AUTH_INVALID_CREDENTIALS',
        ownershipAnswer:
          'Better Auth owns the session record and cookie. @nextrush/auth only reads it and freezes principal metadata in AUTH_CONTEXT_KEY.',
      },
      {
        id: 'authority',
        index: '02',
        label: 'Authority',
        question: 'Still an active member?',
        ownershipTitle: 'Canonical tenant replacement',
        apiCall: 'authority: ({ auth, requested, signal }) => ...',
        summary:
          'Checks live tenant membership and replaces session roles, permissions, and scope with { replace: true }.',
        failClosed: '403 AUTHZ_SCOPE_DENIED',
        ownershipAnswer:
          'Your database or membership service decides active roles. @nextrush/auth discards stale session roles instead of merging them.',
      },
      {
        id: 'authz',
        index: '03',
        label: 'AuthZ',
        question: 'Allowed to act here?',
        ownershipTitle: 'Timeout-bounded policy check',
        apiCall: 'auth.protect(requirePermission("reports:write"))',
        summary:
          'Evaluates policy with AbortSignal and timeoutMs (0 retries), masks cross-tenant denials to 404, and emits onDecision.',
        failClosed: '403 AUTHZ_DENIED | 404 NOT_FOUND | 503 AUTHZ_EVALUATOR_TIMEOUT',
        ownershipAnswer:
          'You define the policy rule. @nextrush/auth enforces the timeout, masks cross-tenant 404 responses, and preserves the real reasonCode in audit logs.',
      },
    ],
    guarantees: DEFAULT_GUARANTEES,
    fnFile: 'src/auth-better-auth.ts',
    clsFile: 'src/reports.controller.ts',
    fnCode: [
      { n: 1, text: "import { createAuth, getAuth, requirePermission } from '@nextrush/auth';" },
      { n: 2, text: "import { betterAuthProvider, mountBetterAuth } from '@nextrush/auth/better-auth';" },
      { n: 3, text: "mountBetterAuth(app, betterAuth, '/api/auth', { trustProxy: false });" },
      { n: 4, text: 'export const auth = createAuth({' },
      { n: 5, text: '  provider: betterAuthProvider(betterAuth),', contract: 'authn' },
      { n: 6, text: '  authority: resolveTenantMembership,', contract: 'authority' },
      { n: 7, text: "  defaults: { timeoutMs: 1_500, crossTenantDenialMode: '404', mandatoryAudit: true, onDecision },", contract: 'authz' },
      { n: 8, text: '});' },
      { n: 9, text: "app.post('/reports', auth.protect(requirePermission('reports:write')), (ctx) => {", contract: 'authz' },
      { n: 10, text: '  const current = getAuth(ctx);' },
      { n: 11, text: "  if (current?.status !== 'authenticated') return;" },
      { n: 12, text: '  ctx.json({ userId: current.principal.id, tenantId: current.scope?.tenantId }, { status: 201 });' },
      { n: 13, text: '});' },
    ],
    clsCode: [
      { n: 1, text: "import { Controller, Post, UseGuard } from 'nextrush/class';" },
      { n: 2, text: "import { createClassAuthGuard, CurrentAuth, CurrentScope } from '@nextrush/auth/class';" },
      { n: 3, text: "import { requirePermission, type AuthenticatedAuth, type TenantScope } from '@nextrush/auth';" },
      { n: 4, text: '// Reuses the same auth instance from createAuth()' },
      { n: 5, text: 'const EditReportsGuard = createClassAuthGuard(', contract: 'authn' },
      { n: 6, text: '  auth,', contract: 'authority' },
      { n: 7, text: "  requirePermission('reports:write')", contract: 'authz' },
      { n: 8, text: ');' },
      { n: 9, text: "@Controller('/reports')" },
      { n: 10, text: 'export class ReportsController {' },
      { n: 11, text: '  @UseGuard(EditReportsGuard)', contract: 'authz' },
      { n: 12, text: "  @Post('/')" },
      { n: 13, text: '  create(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {' },
      { n: 14, text: '    return { userId: current.principal.id, tenantId: scope.tenantId };' },
      { n: 15, text: '  }' },
      { n: 16, text: '}' },
    ],
  },
  {
    id: 'oidc-jwks',
    label: 'OIDC / JWKS',
    icon: KeyRound,
    verdictBadge: 'Mints JWTs? NO',
    verdictTone: 'ok',
    verdictText:
      'Auth0, Keycloak, Clerk, or Okta sign and refresh tokens. @nextrush/auth verifies incoming Bearer JWTs via public JWKS keys, replaces stale claims with live membership, and audits policies.',
    externalKind: 'Your Identity Provider',
    externalTitle: 'Auth0 / Keycloak / Clerk / Okta',
    externalBadge: 'Issues & signs JWTs',
    externalItems: [
      'Hosted login UI, MFA, SAML, and enterprise SSO',
      'User directory and identity federation',
      'Signing access tokens with RS256, ES256, or EdDSA',
      'Refresh token rotation and revocation flows',
      'Publishing public keys at jwksUri',
    ],
    externalFooter:
      '@nextrush/auth never stores private signing keys, mints JWTs, or calls token refresh endpoints.',
    wireLabel: 'Authorization: Bearer eyJ...',
    wireSub: 'Public JWKS only',
    mode: 'user',
    lanes: [
      {
        id: 'authn',
        index: '01',
        label: 'AuthN',
        question: 'Is this JWT valid?',
        ownershipTitle: 'Verifies signature & claims',
        apiCall: 'jwksAuthProvider({ jwksUri, issuer, audience })',
        summary:
          'Uses Web Crypto with 30s unknown-kid refresh cooldown, crit checks, and expectedTokenUse: "access" to block ID tokens.',
        failClosed: '401 AUTH_INVALID_CREDENTIALS | 503 AUTH_PROVIDER_FAILED',
        ownershipAnswer:
          'Your IdP signs the JWT with its private key. @nextrush/auth verifies the signature using cached public keys (maxKeys: 64, ttlMs: 300_000).',
      },
      {
        id: 'authority',
        index: '02',
        label: 'Authority',
        question: 'Are JWT roles still live?',
        ownershipTitle: 'Replaces stale JWT claims',
        apiCall: 'authority: resolveTenantMembership',
        summary:
          'Loads current org membership so revoked users lose access immediately instead of waiting for JWT exp.',
        failClosed: '403 AUTHZ_SCOPE_DENIED',
        ownershipAnswer:
          'Even after auth0ClaimMapper() or keycloakClaimMapper() reads token hints, resolveAuthority() overwrites roles and permissions canonically.',
      },
      {
        id: 'authz',
        index: '03',
        label: 'AuthZ',
        question: 'Allowed on this tenant?',
        ownershipTitle: 'Policy + 404 masking + audit',
        apiCall: 'auth.protect(canEditReports, { timeoutMs: 1_500 })',
        summary:
          'Runs policy checks with AbortSignal, masks cross-tenant denials as 404 NOT_FOUND, and anchors SQL filters via buildScopedFilter().',
        failClosed: '403 AUTHZ_DENIED | 404 NOT_FOUND | 503 AUTHZ_EVALUATOR_TIMEOUT',
        ownershipAnswer:
          'Your policy defines tenant access. @nextrush/auth runs it with zero retries, masks cross-tenant existence, and logs AUTHZ_CROSS_TENANT_DENIED.',
      },
    ],
    guarantees: DEFAULT_GUARANTEES,
    fnFile: 'src/auth-jwks.ts',
    clsFile: 'src/orders.controller.ts',
    fnCode: [
      { n: 1, text: "import { createAuth, requirePermission } from '@nextrush/auth';" },
      { n: 2, text: "import { auth0ClaimMapper, jwksAuthProvider } from '@nextrush/auth/jwks';" },
      { n: 3, text: 'const oidc = jwksAuthProvider({' , contract: 'authn' },
      { n: 4, text: '  jwksUri: process.env.OIDC_JWKS_URI!, issuer: process.env.OIDC_ISSUER!,', contract: 'authn' },
      { n: 5, text: "  audience: process.env.OIDC_AUDIENCE!, expectedTokenUse: 'access',", contract: 'authn' },
      { n: 6, text: "  mapClaims: auth0ClaimMapper({ namespace: 'https://api.example.com/' }),", contract: 'authn' },
      { n: 7, text: '});', contract: 'authn' },
      { n: 8, text: 'export const auth = createAuth({' },
      { n: 9, text: '  provider: oidc,', contract: 'authn' },
      { n: 10, text: '  authority: resolveTenantMembership,', contract: 'authority' },
      { n: 11, text: "  defaults: { timeoutMs: 1_500, crossTenantDenialMode: '404', mandatoryAudit: true, onDecision },", contract: 'authz' },
      { n: 12, text: '});' },
      { n: 13, text: "app.get('/orders/:id', auth.protect(requirePermission('orders:read')), getOrder);", contract: 'authz' },
    ],
    clsCode: [
      { n: 1, text: "import { Controller, Get, UseGuard } from 'nextrush/class';" },
      { n: 2, text: "import { createClassAuthGuard, CurrentAuth, CurrentScope } from '@nextrush/auth/class';" },
      { n: 3, text: "import { requirePermission, type AuthenticatedAuth, type TenantScope } from '@nextrush/auth';" },
      { n: 4, text: 'const ReadOrdersGuard = createClassAuthGuard(', contract: 'authn' },
      { n: 5, text: '  auth,', contract: 'authority' },
      { n: 6, text: "  requirePermission('orders:read')", contract: 'authz' },
      { n: 7, text: ');' },
      { n: 8, text: "@Controller('/orders')" },
      { n: 9, text: 'export class OrdersController {' },
      { n: 10, text: '  @UseGuard(ReadOrdersGuard)', contract: 'authz' },
      { n: 11, text: "  @Get('/:id')" },
      { n: 12, text: '  show(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {' },
      { n: 13, text: '    return { actor: current.principal.id, tenantId: scope.tenantId };' },
      { n: 14, text: '  }' },
      { n: 15, text: '}' },
    ],
  },
  {
    id: 'hybrid',
    label: 'Hybrid',
    icon: Layers,
    verdictBadge: 'Stops downgrade? YES',
    verdictTone: 'ok',
    verdictText:
      'Your web app uses Better Auth cookies while CLIs or services send Bearer JWTs. composeProviders() unifies both behind one AuthProvider contract and blocks invalid JWT fallback to cookies.',
    externalKind: 'Your Two Issuers',
    externalTitle: 'External IdP + Better Auth',
    externalBadge: 'Both mint credentials',
    externalItems: [
      'Auth0 / Keycloak / Clerk issues Bearer access tokens',
      'Better Auth manages browser logins and cookies',
      'Both own their own user accounts and credential lifecycles',
      'Clients send either Authorization: Bearer or Cookie',
      'Neither knows about your route-level tenant policies',
    ],
    externalFooter:
      'Only abstain continues the waterfall. An expired Bearer JWT returns 401 and never falls back to a cookie.',
    wireLabel: 'Bearer OR Cookie',
    wireSub: 'No downgrade fallback',
    mode: 'user',
    lanes: [
      {
        id: 'authn',
        index: '01',
        label: 'AuthN',
        question: 'Which provider owns this request?',
        ownershipTitle: '3-way waterfall composition',
        apiCall: 'composeProviders([oidc, sessions], { selectProvider })',
        summary:
          'selectProvider() picks one provider with zero fallback. In waterfall mode, only abstain advances to the next provider.',
        failClosed: '401 AUTH_INVALID_CREDENTIALS (cookie skipped)',
        ownershipAnswer:
          'Your IdP and Better Auth both issue credentials. @nextrush/auth owns the safe selection and blocks credential downgrade.',
      },
      {
        id: 'authority',
        index: '02',
        label: 'Authority',
        question: 'Same tenant rules for both?',
        ownershipTitle: 'Single canonical membership check',
        apiCall: 'authority: resolveTenantMembership',
        summary:
          'Whether the caller came from a cookie or a JWT, one resolver produces the same frozen TenantScope.',
        failClosed: '403 AUTHZ_SCOPE_DENIED',
        ownershipAnswer:
          'One membership resolver normalizes roles and permissions regardless of which provider authenticated the caller.',
      },
      {
        id: 'authz',
        index: '03',
        label: 'AuthZ',
        question: 'One policy for web and API?',
        ownershipTitle: 'Shared PolicyEvaluator & audit',
        apiCall: 'auth.protect(evaluate, { timeoutMs: 1_500 })',
        summary:
          'Handlers never branch on cookie vs JWT. They read frozen AuthenticatedAuth and enforce one policy and audit sink.',
        failClosed: '403 AUTHZ_DENIED | 404 NOT_FOUND | 503 AUTHZ_EVALUATOR_TIMEOUT',
        ownershipAnswer:
          'Handlers stay completely decoupled from token format and cookie headers.',
      },
    ],
    guarantees: DEFAULT_GUARANTEES,
    fnFile: 'src/auth-hybrid.ts',
    clsFile: 'src/projects.controller.ts',
    fnCode: [
      { n: 1, text: "import { composeProviders, createAuth, requirePermission } from '@nextrush/auth';" },
      { n: 2, text: "import { betterAuthProvider } from '@nextrush/auth/better-auth';" },
      { n: 3, text: "import { jwksAuthProvider } from '@nextrush/auth/jwks';" },
      { n: 4, text: 'const provider = composeProviders([oidcProvider, betterAuthProvider(betterAuth)], {', contract: 'authn' },
      { n: 5, text: "  name: 'api-auth',", contract: 'authn' },
      { n: 6, text: "  selectProvider: (ctx) => ctx.get('x-auth-mode') === 'session' ? 'better-auth' : undefined,", contract: 'authn' },
      { n: 7, text: '});', contract: 'authn' },
      { n: 8, text: 'export const auth = createAuth({' },
      { n: 9, text: '  provider,', contract: 'authn' },
      { n: 10, text: '  authority: resolveTenantMembership,', contract: 'authority' },
      { n: 11, text: "  defaults: { timeoutMs: 1_500, crossTenantDenialMode: '404', onDecision },", contract: 'authz' },
      { n: 12, text: '});' },
      { n: 13, text: "app.get('/projects', auth.protect(requirePermission('projects:read')), listProjects);", contract: 'authz' },
    ],
    clsCode: [
      { n: 1, text: "import { Controller, Get, UseGuard } from 'nextrush/class';" },
      { n: 2, text: "import { createClassAuthGuard, CurrentAuth } from '@nextrush/auth/class';" },
      { n: 3, text: "import { requirePermission, type AuthenticatedAuth } from '@nextrush/auth';" },
      { n: 4, text: '// Identical guard accepts Bearer JWT or Better Auth cookie' },
      { n: 5, text: 'const ProjectsGuard = createClassAuthGuard(', contract: 'authn' },
      { n: 6, text: '  auth,', contract: 'authority' },
      { n: 7, text: "  requirePermission('projects:read')", contract: 'authz' },
      { n: 8, text: ');' },
      { n: 9, text: "@Controller('/projects')" },
      { n: 10, text: 'export class ProjectsController {' },
      { n: 11, text: '  @UseGuard(ProjectsGuard)', contract: 'authz' },
      { n: 12, text: "  @Get('/')" },
      { n: 13, text: '  list(@CurrentAuth() current: AuthenticatedAuth) {' },
      { n: 14, text: '    return { via: current.provider, tenantId: current.scope?.tenantId };' },
      { n: 15, text: '  }' },
      { n: 16, text: '}' },
    ],
  },
  {
    id: 'api-key',
    label: 'API Key / Magic Link',
    icon: Terminal,
    verdictBadge: 'Custom AuthProvider',
    verdictTone: 'fn',
    verdictText:
      'You own key hashing, issuance, and magic-link email delivery. A tiny AuthProvider plugs those lookups into the exact same Authority, AuthZ, audit, and class-guard contract.',
    externalKind: 'Your Key / Link Issuer',
    externalTitle: 'API Key Store & Mailer',
    externalBadge: 'Issues keys & links',
    externalItems: [
      'Generating and hashing API keys in your database',
      'Emailing one-time magic links and expiring tokens',
      'Rotating or revoking compromised keys in dashboard UI',
      'Storing key owner, scopes, and tenant linkage',
      'Rate limiting login and key-creation endpoints',
    ],
    externalFooter:
      'Use okAuth(), unauthenticated(), and abstain() so your custom provider stays 10 lines long.',
    wireLabel: 'X-API-Key: nr_live_...',
    wireSub: '3-way AuthResolution',
    mode: 'user',
    lanes: [
      {
        id: 'authn',
        index: '01',
        label: 'AuthN',
        question: 'Does this key match?',
        ownershipTitle: 'Custom AuthProvider',
        apiCall: 'okAuth() / unauthenticated() / abstain()',
        summary:
          'Return abstain() when the header is missing, unauthenticated() when invalid, or okAuth({ id, method: "api-key" }) on match.',
        failClosed: '401 AUTH_REQUIRED / AUTH_INVALID_CREDENTIALS',
        ownershipAnswer:
          'Your lookup verifies the hashed key or magic-link token. @nextrush/auth freezes the returned principal and enforces fail-closed errors.',
      },
      {
        id: 'authority',
        index: '02',
        label: 'Authority',
        question: 'Is the org still active?',
        ownershipTitle: 'Live org / key status check',
        apiCall: 'authority: resolveOrgAuthority',
        summary:
          'Checks live tenant status and plan entitlements so suspended organizations stop working even with an unrevoked key.',
        failClosed: '403 AUTHZ_SCOPE_DENIED',
        ownershipAnswer:
          'Your DB supplies current tenant status and entitlements; @nextrush/auth replaces token claims canonically.',
      },
      {
        id: 'authz',
        index: '03',
        label: 'AuthZ',
        question: 'Can this key write?',
        ownershipTitle: 'Scoped policy & audit',
        apiCall: 'auth.protect(requirePermission("invoices:write"))',
        summary:
          'Enforces read-only vs write permissions with AbortSignal, timeoutMs, and minimized audit identifiers.',
        failClosed: '403 AUTHZ_DENIED | 503 AUTHZ_EVALUATOR_TIMEOUT',
        ownershipAnswer:
          '@nextrush/auth guards every route identically whether the caller used a key, cookie, or JWT.',
      },
    ],
    guarantees: DEFAULT_GUARANTEES,
    fnFile: 'src/auth-api-key.ts',
    clsFile: 'src/invoices.controller.ts',
    fnCode: [
      { n: 1, text: "import { abstain, createAuth, okAuth, requirePermission, unauthenticated, type AuthProvider } from '@nextrush/auth';" },
      { n: 2, text: 'const apiKeyProvider: AuthProvider = {', contract: 'authn' },
      { n: 3, text: "  name: 'api-key',", contract: 'authn' },
      { n: 4, text: '  async authenticate(ctx, signal) {', contract: 'authn' },
      { n: 5, text: "    const raw = ctx.get('x-api-key');", contract: 'authn' },
      { n: 6, text: "    if (!raw) return abstain('No x-api-key header');", contract: 'authn' },
      { n: 7, text: '    const rec = await findActiveApiKey(raw, signal);', contract: 'authn' },
      { n: 8, text: "    if (!rec) return unauthenticated('Invalid API key');", contract: 'authn' },
      { n: 9, text: "    return okAuth({ id: rec.ownerId, method: 'api-key', roles: rec.roles, permissions: rec.permissions });", contract: 'authn' },
      { n: 10, text: '  },', contract: 'authn' },
      { n: 11, text: '};', contract: 'authn' },
      { n: 12, text: 'export const auth = createAuth({ provider: apiKeyProvider, authority: resolveTenantMembership,', contract: 'authority' },
      { n: 13, text: "  defaults: { timeoutMs: 1_000, minimizeAuditIdentifiers: true, onDecision } });", contract: 'authz' },
      { n: 14, text: "app.post('/invoices', auth.protect(requirePermission('invoices:write')), createInvoice);", contract: 'authz' },
    ],
    clsCode: [
      { n: 1, text: "import { Controller, Post, UseGuard } from 'nextrush/class';" },
      { n: 2, text: "import { createClassAuthGuard, CurrentAuth, CurrentScope } from '@nextrush/auth/class';" },
      { n: 3, text: "import { requirePermission, type AuthenticatedAuth, type TenantScope } from '@nextrush/auth';" },
      { n: 4, text: 'const WriteInvoicesGuard = createClassAuthGuard(', contract: 'authn' },
      { n: 5, text: '  auth,', contract: 'authority' },
      { n: 6, text: "  requirePermission('invoices:write')", contract: 'authz' },
      { n: 7, text: ');' },
      { n: 8, text: "@Controller('/invoices')" },
      { n: 9, text: 'export class InvoicesController {' },
      { n: 10, text: '  @UseGuard(WriteInvoicesGuard)', contract: 'authz' },
      { n: 11, text: "  @Post('/')" },
      { n: 12, text: '  create(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {' },
      { n: 13, text: '    return { keyOwner: current.principal.id, tenantId: scope.tenantId };' },
      { n: 14, text: '  }' },
      { n: 15, text: '}' },
    ],
  },
  {
    id: 'webhook',
    label: 'Incoming Webhook',
    icon: Webhook,
    verdictBadge: 'Separate from user auth',
    verdictTone: 'warn',
    verdictText:
      'Webhooks are machine-to-machine callbacks with no user session or TenantScope. verifyWebhook() skips AuthContext and stores verified deliveries in WEBHOOK_CONTEXT_KEY instead.',
    externalKind: 'External Sender',
    externalTitle: 'Stripe / GitHub / Billing Service',
    externalBadge: 'Signs raw request bytes',
    externalItems: [
      'Event generation and retry schedule',
      'Shared HMAC signing secret (current + rotated)',
      'Timestamp header at delivery time',
      'Unique delivery ID for idempotency',
      'Exact raw JSON body bytes before parsing',
    ],
    externalFooter:
      'Mount verifyWebhook() before bodyParser() so raw bytes in ctx.bodySource match the signature.',
    wireLabel: 'X-Webhook-Signature',
    wireSub: 'Raw bytes + HMAC',
    mode: 'webhook',
    lanes: [],
    webhookSteps: [
      {
        index: '01',
        label: 'Timestamp window',
        detail: 'Checks Unix epoch seconds against toleranceSeconds (default 300s).',
        failClosed: '401 AUTH_WEBHOOK_TIMESTAMP_INVALID / EXPIRED',
      },
      {
        index: '02',
        label: 'Constant-time HMAC',
        detail:
          'Reads unconsumed ctx.bodySource and checks HMAC-SHA256 or SHA-512 across every rotated secret with constantTimeEqualBytes().',
        failClosed: '401 AUTH_WEBHOOK_SIGNATURE_INVALID | 500 AUTH_WEBHOOK_BODY_CONSUMED',
      },
      {
        index: '03',
        label: 'Atomic ReplayStore.claim()',
        detail:
          'Claims { provider, deliveryId, expiresAt } atomically and writes frozen WebhookVerificationContext to WEBHOOK_CONTEXT_KEY.',
        failClosed: '409 AUTH_WEBHOOK_REPLAYED | 500 AUTH_WEBHOOK_REPLAY_STORE_FAILED',
      },
    ],
    guarantees: [
      'Frozen WEBHOOK_CONTEXT_KEY',
      'Multi-secret rotation',
      'Mount before bodyParser()',
      'Zero Node imports',
    ],
    fnFile: 'src/webhooks.ts',
    clsFile: 'src/webhooks.controller.ts',
    fnCode: [
      { n: 1, text: "import { bodyParser } from '@nextrush/body-parser';" },
      { n: 2, text: "import { requireWebhookContext, verifyWebhook } from '@nextrush/auth/webhook';" },
      { n: 3, text: "app.post('/webhooks/billing'," },
      { n: 4, text: '  verifyWebhook({' },
      { n: 5, text: "    provider: 'billing'," },
      { n: 6, text: '    secrets: [process.env.WEBHOOK_CURRENT!, process.env.WEBHOOK_PREVIOUS!],' },
      { n: 7, text: '    replayStore: createRedisReplayStore(redis),' },
      { n: 8, text: '  }),' },
      { n: 9, text: '  (ctx) => {' },
      { n: 10, text: '    const wh = requireWebhookContext(ctx);' },
      { n: 11, text: '    ctx.json({ received: true, keyIndex: wh.keyIndex, deliveryId: wh.deliveryId });' },
      { n: 12, text: '  },' },
      { n: 13, text: ');' },
      { n: 14, text: 'app.use(bodyParser()); // Mount AFTER verifyWebhook()' },
    ],
    clsCode: [
      { n: 1, text: "import { Controller, Ctx, Post, registerControllers } from 'nextrush/class';" },
      { n: 2, text: "import type { Context } from 'nextrush';" },
      { n: 3, text: "import { requireWebhookContext, verifyWebhook } from '@nextrush/auth/webhook';" },
      { n: 4, text: "@Controller('/webhooks')" },
      { n: 5, text: 'export class WebhooksController {' },
      { n: 6, text: "  @Post('/billing')" },
      { n: 7, text: '  handleBilling(@Ctx() ctx: Context) {' },
      { n: 8, text: '    const wh = requireWebhookContext(ctx);' },
      { n: 9, text: '    return { received: true, provider: wh.provider, keyIndex: wh.keyIndex };' },
      { n: 10, text: '  }' },
      { n: 11, text: '}' },
      { n: 12, text: "app.use('/webhooks/billing', verifyWebhook({ provider: 'billing', secrets, replayStore }));" },
      { n: 13, text: 'registerControllers(app, [WebhooksController]);' },
    ],
    clsNote:
      'Webhooks use verifyWebhook() middleware before bodyParser(), not createClassAuthGuard(), because no user AuthContext exists.',
  },
];

function lanePalette(id: Exclude<ContractLens, 'all'>) {
  if (id === 'authn') {
    return {
      accent: 'var(--ds-fn)',
      text: 'var(--ds-fn-text)',
      wash: 'var(--ds-fn-wash)',
      border: 'var(--ds-fn-border)',
      icon: KeyRound,
    };
  }
  if (id === 'authority') {
    return {
      accent: 'var(--ds-bun)',
      text: 'var(--ds-bun-text)',
      wash: 'var(--ds-bun-wash)',
      border: 'var(--ds-bun-border)',
      icon: Users,
    };
  }
  return {
    accent: 'var(--ds-cls)',
    text: 'var(--ds-cls-text)',
    wash: 'var(--ds-cls-wash)',
    border: 'var(--ds-cls-border)',
    icon: Lock,
  };
}

function verdictStyle(tone: StackSpec['verdictTone']) {
  if (tone === 'warn') {
    return {
      bg: 'var(--ds-warn-wash)',
      fg: 'var(--ds-warn-text)',
      bd: 'var(--ds-warn-border)',
    };
  }
  if (tone === 'fn') {
    return {
      bg: 'var(--ds-fn-wash)',
      fg: 'var(--ds-fn-text)',
      bd: 'var(--ds-fn-border)',
    };
  }
  return {
    bg: 'var(--ds-ok-wash)',
    fg: 'var(--ds-ok-text)',
    bd: 'var(--ds-ok-border)',
  };
}

export function AuthBoundaryVisualizer() {
  const baseId = useId();
  const [stackId, setStackId] = useState<StackId>('better-auth');
  const [lens, setLens] = useState<ContractLens>('all');
  const [track, setTrack] = useState<TrackId>('fn');
  const [copied, setCopied] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const copyTimerRef = useRef<number | null>(null);

  const stack = STACKS.find((s) => s.id === stackId) ?? STACKS[0];
  const activeCode = track === 'fn' ? stack.fnCode : stack.clsCode;
  const activeFile = track === 'fn' ? stack.fnFile : stack.clsFile;
  const focusedLane =
    stack.mode === 'user' && lens !== 'all'
      ? stack.lanes.find((l) => l.id === lens) ?? null
      : null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const selectStack = useCallback((nextId: StackId) => {
    setStackId(nextId);
    setLens('all');
    setCopied(false);
  }, []);

  const handleTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      let nextIndex = -1;
      if (e.key === 'ArrowRight') nextIndex = (index + 1) % STACKS.length;
      else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + STACKS.length) % STACKS.length;
      else if (e.key === 'Home') nextIndex = 0;
      else if (e.key === 'End') nextIndex = STACKS.length - 1;
      if (nextIndex === -1) return;
      e.preventDefault();
      const target = STACKS[nextIndex];
      if (!target) return;
      selectStack(target.id);
      tabRefs.current[nextIndex]?.focus();
    },
    [selectStack],
  );

  const handleCopy = () => {
    const raw = activeCode.map((line) => line.text).join('\n');
    void navigator.clipboard?.writeText(raw).catch(() => undefined);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  const vStyle = verdictStyle(stack.verdictTone);
  const panelId = `${baseId}-panel`;

  return (
    <section
      aria-label="Identity provider and @nextrush/auth ownership boundary"
      className="not-prose my-6 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-3">
        <div className="min-w-0">
          <p className="m-0 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--ds-fg-subtle)]">
            5-second boundary map
          </p>
          <p className="m-0 mt-0.5 text-sm font-semibold tracking-[-0.01em] text-[var(--ds-fg)]">
            Pick your stack to see what stays in your IdP and what @nextrush/auth owns
          </p>
        </div>
        <span
          className="shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold"
          style={{
            backgroundColor: 'var(--ds-bun-wash)',
            color: 'var(--ds-bun-text)',
            borderColor: 'var(--ds-bun-border)',
          }}
        >
          L1 Web-standard
        </span>
      </div>

      <div className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-2.5">
        <div
          role="tablist"
          aria-label="Production authentication stack"
          className="flex flex-wrap gap-1.5"
        >
          {STACKS.map((item, idx) => {
            const Icon = item.icon;
            const active = item.id === stack.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`${baseId}-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={panelId}
                tabIndex={active ? 0 : -1}
                onClick={() => selectStack(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors"
                style={{
                  borderColor: active ? 'var(--ds-brand-solid)' : 'var(--ds-line)',
                  backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                  color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                }}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${stack.id}`}
      >
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-2.5 border-b border-[var(--ds-line-subtle)] px-4 py-2.5"
          style={{
            backgroundColor: `color-mix(in srgb, ${vStyle.bg} 55%, var(--ds-card))`,
          }}
        >
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold"
            style={{
              backgroundColor: vStyle.bg,
              color: vStyle.fg,
              borderColor: vStyle.bd,
            }}
          >
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            {stack.verdictBadge}
          </span>
          <p className="m-0 min-w-0 flex-1 text-xs leading-relaxed text-[var(--ds-fg)]">
            {stack.verdictText}
          </p>
        </div>

        <div
          className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3 sm:p-4"
          style={{ boxShadow: 'var(--ds-inner-well)' }}
        >
          <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,0.86fr)_auto_minmax(0,1.34fr)]">
            <article className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-dashed border-[var(--ds-line-strong)] bg-[var(--ds-page)]">
              <div className="border-b border-[var(--ds-line-subtle)] px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--ds-fg-muted)]">
                    Outside NextRush
                  </span>
                  <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ds-fg-secondary)]">
                    {stack.externalBadge}
                  </span>
                </div>
                <h3 className="m-0 mt-1 text-sm font-semibold tracking-[-0.01em] text-[var(--ds-fg)]">
                  {stack.externalTitle}
                </h3>
                <p className="m-0 text-[11.5px] text-[var(--ds-fg-muted)]">
                  {stack.externalKind}
                </p>
              </div>

              <ul className="m-0 flex-1 list-none divide-y divide-[var(--ds-line-subtle)] p-0">
                {stack.externalItems.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2 px-3.5 py-2 text-xs leading-snug text-[var(--ds-fg-secondary)]"
                  >
                    <Check
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--ds-fg-muted)]"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="flex items-start gap-1.5 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 text-[11px] leading-snug text-[var(--ds-fg-muted)]">
                <Ban className="mt-0.5 size-3 shrink-0 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
                <span>{stack.externalFooter}</span>
              </div>
            </article>

            <div className="flex flex-row items-center justify-center gap-2 py-0.5 lg:flex-col lg:px-1">
              <span className="h-px flex-1 border-t border-dashed border-[var(--ds-line-strong)] lg:h-auto lg:w-px lg:border-l lg:border-t-0" />
              <div className="flex shrink-0 flex-col items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] px-2.5 py-1.5 text-center">
                <span className="font-mono text-[10.5px] font-semibold text-[var(--ds-fg)]">
                  {stack.wireLabel}
                </span>
                <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--ds-fg-muted)]">
                  {stack.wireSub}
                  <ArrowRight className="hidden size-3 lg:inline" aria-hidden="true" />
                  <ArrowDown className="inline size-3 lg:hidden" aria-hidden="true" />
                </span>
              </div>
              <span className="h-px flex-1 border-t border-dashed border-[var(--ds-line-strong)] lg:h-auto lg:w-px lg:border-l lg:border-t-0" />
            </div>

            <article
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--ds-line-strong)] bg-[var(--ds-card)]"
              style={{ boxShadow: 'var(--ds-shadow-l2)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2.5">
                <div className="min-w-0">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--ds-fn-text)]">
                    Inside your API boundary
                  </span>
                  <h3 className="m-0 mt-0.5 font-mono text-sm font-semibold text-[var(--ds-fg)]">
                    {stack.mode === 'webhook' ? '@nextrush/auth/webhook' : '@nextrush/auth'}
                  </h3>
                </div>

                {stack.mode === 'user' ? (
                  <fieldset className="m-0 flex flex-wrap gap-1 border-0 p-0">
                    <legend className="sr-only">Highlight contract stage</legend>
                    {(
                      [
                        { id: 'all', label: 'All 3' },
                        { id: 'authn', label: '1 AuthN' },
                        { id: 'authority', label: '2 Authority' },
                        { id: 'authz', label: '3 AuthZ' },
                      ] as const
                    ).map((opt) => {
                      const pressed = lens === opt.id;
                      const pal = opt.id === 'all' ? null : lanePalette(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={pressed}
                          onClick={() => setLens(opt.id)}
                          className="ds-focus min-h-7 cursor-pointer rounded-md border px-2 font-mono text-[10.5px] font-semibold transition-colors"
                          style={{
                            borderColor: pressed
                              ? pal?.border ?? 'var(--ds-line-strong)'
                              : 'var(--ds-line)',
                            backgroundColor: pressed
                              ? pal?.wash ?? 'var(--ds-elevated)'
                              : 'var(--ds-card)',
                            color: pressed ? pal?.text ?? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </fieldset>
                ) : (
                  <span
                    className="rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                    style={{
                      backgroundColor: 'var(--ds-warn-wash)',
                      color: 'var(--ds-warn-text)',
                      borderColor: 'var(--ds-warn-border)',
                    }}
                  >
                    No user session
                  </span>
                )}
              </div>

              {stack.mode === 'user' ? (
                <div className="flex-1 divide-y divide-[var(--ds-line-subtle)]">
                  {stack.lanes.map((lane) => {
                    const pal = lanePalette(lane.id);
                    const LaneIcon = pal.icon;
                    const active = lens === 'all' || lens === lane.id;
                    const selected = lens === lane.id;
                    return (
                      <button
                        key={lane.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setLens(selected ? 'all' : lane.id)}
                        className="ds-focus flex w-full cursor-pointer items-start gap-3 px-3.5 py-2.5 text-left transition-opacity"
                        style={{
                          opacity: active ? 1 : 0.62,
                          backgroundColor: selected
                            ? `color-mix(in srgb, ${pal.wash} 55%, var(--ds-card))`
                            : 'transparent',
                          boxShadow: `inset 3px 0 0 ${active ? pal.accent : 'var(--ds-line)'}`,
                        }}
                      >
                        <span
                          className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md border"
                          style={{
                            backgroundColor: pal.wash,
                            borderColor: pal.border,
                            color: pal.text,
                          }}
                        >
                          <LaneIcon className="size-3.5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span
                              className="font-mono text-[11px] font-bold uppercase tracking-[0.04em]"
                              style={{ color: pal.text }}
                            >
                              {lane.index} {lane.label}
                            </span>
                            <span className="text-xs font-semibold text-[var(--ds-fg)]">
                              {lane.question}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-[var(--ds-fg-secondary)]">
                            {lane.summary}
                          </span>
                          <span className="mt-1.5 block font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                            {lane.apiCall}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex-1 divide-y divide-[var(--ds-line-subtle)]">
                  <div className="flex items-center gap-2 bg-[var(--ds-page)] px-3.5 py-2 text-[11.5px] text-[var(--ds-fg-muted)]">
                    <Ban className="size-3.5 shrink-0 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
                    <span>
                      AuthN, Authority, and AuthZ user stages are skipped. Webhooks never write
                      AUTH_CONTEXT_KEY.
                    </span>
                  </div>
                  {(stack.webhookSteps ?? []).map((step) => (
                    <div
                      key={step.index}
                      className="flex items-start gap-3 px-3.5 py-2.5"
                      style={{ boxShadow: 'inset 3px 0 0 var(--ds-warn)' }}
                    >
                      <span
                        className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md border font-mono text-[10.5px] font-bold"
                        style={{
                          backgroundColor: 'var(--ds-warn-wash)',
                          borderColor: 'var(--ds-warn-border)',
                          color: 'var(--ds-warn-text)',
                        }}
                      >
                        {step.index}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="m-0 text-xs font-semibold text-[var(--ds-fg)]">
                          {step.label}
                        </p>
                        <p className="m-0 mt-0.5 text-xs leading-snug text-[var(--ds-fg-secondary)]">
                          {step.detail}
                        </p>
                        <span
                          className="mt-1.5 inline-block rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: 'var(--ds-err-wash)',
                            color: 'var(--ds-err-text)',
                          }}
                        >
                          {step.failClosed}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
                {stack.guarantees.map((item) => (
                  <span
                    key={item}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--ds-fg-secondary)]"
                  >
                    <CheckCircle2
                      className="size-3 shrink-0 text-[var(--ds-ok-text)]"
                      aria-hidden="true"
                    />
                    {item}
                  </span>
                ))}
              </div>
            </article>
          </div>
        </div>

        {focusedLane ? (
          <div
            aria-live="polite"
            className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] px-4 py-2.5 text-xs"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div>
                <span
                  className="mr-2 font-mono text-[10.5px] font-bold uppercase tracking-[0.05em]"
                  style={{ color: lanePalette(focusedLane.id).text }}
                >
                  Ownership ({focusedLane.label})
                </span>
                <span className="text-[var(--ds-fg)]">{focusedLane.ownershipAnswer}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                <span className="text-[var(--ds-fg-subtle)]">Fail-closed:</span>
                <span
                  className="rounded px-1.5 py-0.5 font-semibold"
                  style={{
                    backgroundColor: 'var(--ds-err-wash)',
                    color: 'var(--ds-err-text)',
                  }}
                >
                  {focusedLane.failClosed}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLens('all')}
              className="ds-focus min-h-7 shrink-0 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[10.5px] font-semibold text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-page)] hover:text-[var(--ds-fg)]"
            >
              Show all 3
            </button>
          </div>
        ) : null}

        <div className="bg-[var(--ds-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
              <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                TS
              </span>
              <span className="truncate font-medium text-[var(--ds-fg)]">{activeFile}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <fieldset className="m-0 flex items-center gap-1 border-0 p-0">
                <legend className="sr-only">API track</legend>
                <button
                  type="button"
                  aria-pressed={track === 'fn'}
                  onClick={() => setTrack('fn')}
                  className="ds-focus min-h-7 cursor-pointer rounded-md border px-2 font-mono text-[10.5px] font-semibold transition-colors"
                  style={{
                    borderColor: track === 'fn' ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                    backgroundColor: track === 'fn' ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                    color: track === 'fn' ? 'var(--ds-fn-text)' : 'var(--ds-fg-muted)',
                  }}
                >
                  ƒ Functional
                </button>
                <button
                  type="button"
                  aria-pressed={track === 'cls'}
                  onClick={() => setTrack('cls')}
                  className="ds-focus min-h-7 cursor-pointer rounded-md border px-2 font-mono text-[10.5px] font-semibold transition-colors"
                  style={{
                    borderColor: track === 'cls' ? 'var(--ds-cls-border)' : 'var(--ds-line)',
                    backgroundColor: track === 'cls' ? 'var(--ds-cls-wash)' : 'var(--ds-card)',
                    color: track === 'cls' ? 'var(--ds-cls-text)' : 'var(--ds-fg-muted)',
                  }}
                >
                  @ Class-Based
                </button>
              </fieldset>

              <button
                type="button"
                onClick={handleCopy}
                aria-label="Copy source snippet"
                className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[10.5px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                {copied ? (
                  <Check className="size-3 text-[var(--ds-ok-text)]" aria-hidden="true" />
                ) : (
                  <Copy className="size-3" aria-hidden="true" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="ds-thin-scroll max-w-full overflow-x-auto bg-[var(--ds-card)] py-2.5 font-mono text-[12px] leading-[1.68] dark:bg-[var(--ds-code)]">
            {activeCode.map((line) => {
              const highlighted = lens !== 'all' && line.contract === lens;
              return (
                <div
                  key={`${stack.id}-${track}-${line.n}`}
                  className={`flex min-w-max items-center gap-3 px-3.5 ${highlighted ? 'ds-code-line-active' : ''}`}
                >
                  <span
                    className={`w-5 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2 text-right text-[10.5px] tabular-nums ${highlighted ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'}`}
                  >
                    {line.n}
                  </span>
                  <code className="whitespace-pre pr-4">
                    <HighlightedLine text={line.text || ' '} />
                  </code>
                </div>
              );
            })}
          </div>

          {track === 'cls' && stack.clsNote ? (
            <p className="m-0 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 text-[11.5px] text-[var(--ds-fg-muted)]">
              {stack.clsNote}
            </p>
          ) : null}
        </div>
      </div>

      <span className="sr-only" aria-live="polite">
        {copied ? 'Code snippet copied to clipboard.' : ''}
      </span>
    </section>
  );
}
