import { StageEffects } from '@nextrush/stage-meta';
import type { Application } from '@nextrush/core';
import { matchesPathPrefix } from './explain-pattern';
import { buildApplicationModel } from './model';
import { effectBitNames } from './semantic-projection';

export interface MatrixOptions {
  readonly format?: 'json' | 'markdown';
  readonly scope?: string;
  readonly method?: string;
}

export interface SecurityMatrixRow {
  readonly method: string;
  readonly path: string;
  readonly mountPrefix?: string;
  readonly authPolicy?: string;
  readonly authenticated: boolean;
  readonly authorized: boolean;
  readonly validatesInput: boolean;
  readonly rateLimited: boolean;
  readonly readsBody: boolean;
  readonly tenantScoped: boolean;
  readonly effects: number;
  readonly effectNames: readonly string[];
  readonly securityCapabilities: readonly string[];
}

export interface SecurityMatrixSummary {
  readonly total: number;
  readonly public: number;
  readonly authenticated: number;
  readonly authorized: number;
  readonly webhookHmac: number;
  readonly validated: number;
  readonly tenantScoped: number;
  readonly unauthenticatedMutations: number;
}

export interface SecurityMatrixReport {
  readonly schema: 'nextrush.matrix.v1';
  readonly summary: SecurityMatrixSummary;
  readonly rows: readonly SecurityMatrixRow[];
  readonly markdown?: string;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE', '*']);

function escapeMarkdownCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', '');
}

function renderMarkdown(rows: readonly SecurityMatrixRow[]): string {
  const header = '| Method | Path | Policy | AuthN | AuthZ | Validated | RateLimit | Effects |';
  const sep = '|---|---|---|---|---|---|---|---|';
  const lines = rows.map((r) => {
    const policy = escapeMarkdownCell(r.authPolicy ?? '-');
    const authn = r.authenticated ? 'yes' : 'no';
    const authz = r.authorized ? 'yes' : 'no';
    const val = r.validatesInput ? 'yes' : 'no';
    const rl = r.rateLimited ? 'yes' : 'no';
    const eff = escapeMarkdownCell(r.effectNames.length > 0 ? r.effectNames.join(', ') : '-');
    return `| ${r.method} | ${escapeMarkdownCell(r.path)} | ${policy} | ${authn} | ${authz} | ${val} | ${rl} | ${eff} |`;
  });
  return [header, sep, ...lines].join('\n');
}

export function matrix(app: Application, opts?: MatrixOptions): SecurityMatrixReport {
  const model = buildApplicationModel(app);
  const methodFilter = opts?.method?.toUpperCase();
  const scopeFilter = opts?.scope;

  const filtered = model.routes.filter((r) => {
    if (methodFilter !== undefined && methodFilter.length > 0 && r.method !== methodFilter && r.method !== '*') {
      return false;
    }
    if (scopeFilter !== undefined && scopeFilter.length > 0 && !matchesPathPrefix(r.path, scopeFilter)) {
      return false;
    }
    return true;
  });

  const rows: SecurityMatrixRow[] = filtered
    .map((r) => {
      const effects = r.effects ?? 0;
      const effectNames = r.effectNames ?? effectBitNames(effects);
      const caps = r.securityCapabilities ?? [];
      const authenticated =
        (effects & StageEffects.ENFORCES_AUTHN) !== 0 ||
        caps.includes('authn') ||
        r.authPolicy === 'authenticated' ||
        r.authPolicy === 'authorized';
      const authorized =
        (effects & StageEffects.ENFORCES_AUTHZ) !== 0 ||
        caps.includes('authz') ||
        r.authPolicy === 'authorized';
      const validatesInput = (effects & StageEffects.VALIDATES_INPUT) !== 0;
      const rateLimited =
        (effects & StageEffects.RATE_LIMITS) !== 0 || caps.includes('rate-limit');
      const readsBody = (effects & StageEffects.READS_BODY) !== 0;
      const tenantScoped = r.tenantScoped === true;
      return {
        method: r.method,
        path: r.path,
        ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
        ...(r.authPolicy !== undefined ? { authPolicy: r.authPolicy } : {}),
        authenticated,
        authorized,
        validatesInput,
        rateLimited,
        readsBody,
        tenantScoped,
        effects,
        effectNames,
        securityCapabilities: caps,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  let publicCount = 0;
  let authenticatedCount = 0;
  let authorizedCount = 0;
  let webhookHmacCount = 0;
  let validatedCount = 0;
  let tenantScopedCount = 0;
  let unauthenticatedMutations = 0;

  for (const r of rows) {
    if (r.authPolicy === 'public') publicCount++;
    if (r.authPolicy === 'webhook-hmac') webhookHmacCount++;
    if (r.authenticated) authenticatedCount++;
    if (r.authorized) authorizedCount++;
    if (r.validatesInput) validatedCount++;
    if (r.tenantScoped) tenantScopedCount++;
    if (
      MUTATING_METHODS.has(r.method) &&
      !r.authenticated &&
      r.authPolicy !== 'public' &&
      r.authPolicy !== 'webhook-hmac'
    ) {
      unauthenticatedMutations++;
    }
  }

  return {
    schema: 'nextrush.matrix.v1',
    summary: {
      total: rows.length,
      public: publicCount,
      authenticated: authenticatedCount,
      authorized: authorizedCount,
      webhookHmac: webhookHmacCount,
      validated: validatedCount,
      tenantScoped: tenantScopedCount,
      unauthenticatedMutations,
    },
    rows,
    ...(opts?.format === 'markdown' ? { markdown: renderMarkdown(rows) } : {}),
  };
}
