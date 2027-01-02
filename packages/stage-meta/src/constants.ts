import type { StageEffectsMask } from '@nextrush/types';

export { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';

export const RouteCaps = {
  NONE: 0,
  NEEDS_PARAMS: 1 << 0,
  HAS_ONION_WRAPPER: 1 << 1,
  HAS_TELEMETRY: 1 << 2,
} as const;

export const ROUTE_CAPS_ALL_MASK = 0x07 as const;

export const LoweringFlags = {
  NONE: 0,
  SAFE_ROUTE_FIRST: 1 << 0,
  INLINE_JSON_BODY: 1 << 1,
} as const;

export const StageKind = {
  ONION: 0,
  BEFORE: 1,
  GUARD: 2,
  BODY: 3,
  VALIDATE: 4,
  HANDLER: 5,
  AFTER: 6,
  FILTER: 7,
} as const;

export const StageEffects = {
  NONE: 0,
  PARSES_IDENTITY: 1 << 0,
  ENFORCES_AUTHN: 1 << 1,
  ENFORCES_AUTHZ: 1 << 2,
  VALIDATES_INPUT: 1 << 3,
  RATE_LIMITS: 1 << 4,
  HARDENS_HTTP: 1 << 5,
  READS_BODY: 1 << 6,
} as const;

export const STAGE_EFFECTS_ALL_MASK = 0x7f as const;
export const EFFECTS_FORBIDDEN_AFTER_HANDLER = 0x5f as const;
export const SECURITY_CORE_EFFECTS_MASK: StageEffectsMask = 0x06;
export const SECURITY_PARITY_EFFECTS_MASK: StageEffectsMask = 0x1e;
export const SECURITY_OBSERVED_EFFECTS_MASK: StageEffectsMask = 0x3f;
export const SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK: StageEffectsMask = 0x17;

export const SECURITY_CAPABILITIES = [
  'cors',
  'csrf',
  'authn',
  'authz',
  'webhook-hmac',
  'rate-limit',
  'body-limit',
] as const;

export const EXECUTION_TIERS = [
  'route-first-lean',
  'tier1-direct',
  'tier1-onion',
] as const;

export const ROUTE_AUTH_POLICIES = [
  'public',
  'optional',
  'authenticated',
  'authorized',
  'webhook-hmac',
] as const;

export const CURRENT_IR_SCHEMA_VERSION = 2 as const;
export const IR_COMPILER_VERSION = 2 as const;

export const UNMATCHED_ROUTE_ID = 0;
export const DYNAMIC_OVERFLOW_ROUTE_ID = 1;
