import { drivers } from '../drivers';
import type {
  Configure,
  ConformanceDriver,
  DispatchInit,
  DispatchResult,
} from '../drivers/types';
import type { ProxyTrust } from '@nextrush/types';

export const PRIMARY_SECURITY_ADAPTERS = ['node', 'bun', 'deno', 'edge'] as const;

export type PrimarySecurityAdapter = (typeof PRIMARY_SECURITY_ADAPTERS)[number];

export interface SecurityScenarioInit {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  proxy?: ProxyTrust;
  directIp?: string;
  configure?: Configure;
}

export interface SecurityScenarioResult {
  readonly adapter: string;
  readonly result: DispatchResult;
}

export function primarySecurityDrivers(
  all: readonly ConformanceDriver[] = drivers
): ConformanceDriver[] {
  const wanted = new Set<string>(PRIMARY_SECURITY_ADAPTERS);
  return all.filter((d) => wanted.has(d.name));
}

export async function securityScenario(
  init: SecurityScenarioInit,
  adapterDrivers: readonly ConformanceDriver[] = drivers
): Promise<SecurityScenarioResult[]> {
  if (adapterDrivers.length === 0) {
    throw new Error('securityScenario requires at least one ConformanceDriver');
  }

  const dispatchInit: DispatchInit = {
    path: init.path,
    method: init.method,
    headers: init.headers,
    body: init.body,
    proxy: init.proxy,
    directIp: init.directIp,
  };
  const configure: Configure = init.configure ?? (() => undefined);

  const results: SecurityScenarioResult[] = [];
  for (const driver of adapterDrivers) {
    const result = await driver.dispatch(configure, dispatchInit);
    results.push({ adapter: driver.name, result });
  }
  return results;
}
