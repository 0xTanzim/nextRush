import { ROUTER_LEDGER } from '@nextrush/http-codec/symbols';
import type { Middleware, SourceOrigin } from '@nextrush/types';
import type { RouteGroupRecord, RouterMountRecord } from './router';

export { ROUTER_LEDGER };

export interface RouterInternalLedger {
  readonly routerMiddleware: readonly Middleware[];
  readonly mounts: readonly RouterMountRecord[];
  readonly groups: readonly RouteGroupRecord[];
}

export const routerOriginHook: { capture?: () => SourceOrigin | undefined } = {};
