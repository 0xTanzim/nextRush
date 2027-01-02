import type { Tenant } from '@nextrush/types';
import { describe, expectTypeOf, it } from 'vitest';
import type { ScheduleTenant } from '../types.js';

describe('ScheduleTenant structural compatibility', () => {
  it('accepts L1 Tenant objects with path, version, region, and cell directly', () => {
    type ErpTenant = Tenant<{ plan: string }, 'company' | 'branch'>;
    expectTypeOf<ErpTenant>().toExtend<ScheduleTenant>();
    expectTypeOf<ScheduleTenant['version']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<ScheduleTenant['region']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ScheduleTenant['cell']>().toEqualTypeOf<string | undefined>();
  });
});
