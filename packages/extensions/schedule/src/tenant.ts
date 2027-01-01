import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import { ScheduleError } from './errors.js';
import type { ScheduleTenant, TenantBinding } from './types.js';

export const TENANT_KEY: symbol = TENANT_CONTEXT_KEY;

export async function resolveTenant(
  binding: TenantBinding,
  tenantId: string,
  signal: AbortSignal
): Promise<ScheduleTenant | undefined> {
  const resolved: unknown = await binding.resolve(tenantId, signal);
  if (resolved === null || resolved === undefined) return undefined;
  const { tenantId: actual, status } =
    typeof resolved === 'object' ? (resolved as { readonly tenantId?: unknown; readonly status?: unknown }) : {};
  if (status !== undefined && status !== 'active' && status !== 'ok') return undefined;
  if (actual !== tenantId) {
    throw new ScheduleError('SCHEDULE_TENANT_MISMATCH', 'tenants.resolve() returned a different tenant than requested');
  }
  return resolved as ScheduleTenant;
}

export function createRunState(tenant: ScheduleTenant | undefined): Record<string | symbol, unknown> {
  const state: Record<string | symbol, unknown> = {};
  if (tenant !== undefined) {
    Object.defineProperty(state, TENANT_KEY, { value: tenant, enumerable: false, configurable: true });
  }
  return state;
}
