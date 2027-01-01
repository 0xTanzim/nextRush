import { z } from 'zod';
import {
  customDomain,
  defineTenancy,
  header,
  okTenant,
  pathParam,
  subdomain,
  tenantDenied,
  tenantNotFound,
  type InferTenant,
} from '../index.js';
import type { StateCarrier } from '../types.js';

const ErpSchema = z.object({
  plan: z.enum(['free', 'pro', 'enterprise']),
  seats: z.string().transform((value) => Number(value)),
});

function use(..._values: readonly unknown[]): void {}

export function saasEightLinesInference() {
  const tenancy = defineTenancy()
    .from(subdomain({ rootDomain: 'example.com' }))
    .resolve(async ({ source, value, signal }) => {
      const src: 'subdomain' = source;
      const val: string = value;
      const sig: AbortSignal = signal;
      use(src, val, sig);
      return value === 'missing'
        ? tenantNotFound()
        : okTenant(value, { plan: 'pro' as const, active: true });
    })
    .admit((tenant) => {
      const plan: 'pro' = tenant.data.plan;
      const active: boolean = tenant.data.active;
      use(plan, active);
      return true;
    })
    .cache({ ttlMs: 30_000 })
    .build();

  type SaasTenant = InferTenant<typeof tenancy>;
  const sample = (ctx: StateCarrier): SaasTenant => tenancy.require(ctx);
  use(sample);
  return tenancy;
}

export function erpScopesAndTransformingSchemaInference() {
  const erp = defineTenancy('erp')
    .from(subdomain({ rootDomain: 'erp.com' }), customDomain(), header('x-tenant-id'))
    .scopes('holding', 'company', 'branch', 'department')
    .schema(ErpSchema)
    .resolve(async ({ source, value }) => {
      const src: 'subdomain' | 'custom-domain' | 'header:x-tenant-id' = source;
      use(src);
      if (value === 'denied') return tenantDenied('TENANT_SUSPENDED', 423);
      return okTenant(value, { plan: 'enterprise', seats: '250' }, {
        region: 'eu',
        cell: 'eu-cell-1',
        version: 3,
      });
    })
    .resolveScope(async ({ tenant, kind, value }) => {
      const seats: number = tenant.data.seats;
      const k: 'holding' | 'company' | 'branch' | 'department' = kind;
      use(seats, k);
      return [...tenant.path, { kind, id: value }];
    })
    .admit((tenant) => {
      const seats: number = tenant.data.seats;
      const plan: 'free' | 'pro' | 'enterprise' = tenant.data.plan;
      const firstKind: 'holding' | 'company' | 'branch' | 'department' | undefined = tenant.path[0]?.kind;
      use(seats, plan, firstKind);
      return seats > 0 ? true : tenantDenied('NO_SEATS', 403);
    })
    .build();

  const narrowCompany = erp.narrow('company', 'companyId');
  // @ts-expect-error 'workspace' is not in declared scopes('holding', 'company', 'branch', 'department')
  const badNarrow = erp.narrow('workspace', 'workspaceId');
  const pp = pathParam('tenantId');

  type ErpTenant = InferTenant<typeof erp>;
  const check = (tenant: ErpTenant) => {
    const n: number = tenant.data.seats;
    const k: 'holding' | 'company' | 'branch' | 'department' | undefined = tenant.path[0]?.kind;
    use(n, k);
  };
  use(narrowCompany, badNarrow, pp, check);
  return erp;
}

export function rejectsWrongInputTypeForTransformingSchema() {
  return defineTenancy('erp-bad-input')
    .from(subdomain({ rootDomain: 'erp.com' }))
    .schema(ErpSchema)
    // @ts-expect-error seats must match schema input (string), not output (number)
    .resolve(async ({ value }) => okTenant(value, { plan: 'pro', seats: 42 }));
}
