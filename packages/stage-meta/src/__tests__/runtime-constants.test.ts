import { describe, expect, expectTypeOf, it } from 'vitest';
import type { StageKindValue } from '@nextrush/types';
import {
  CURRENT_IR_SCHEMA_VERSION,
  DISPATCH_SETTLED_SYNC,
  DOCTOR_PROVIDER,
  DYNAMIC_OVERFLOW_ROUTE_ID,
  EFFECTS_FORBIDDEN_AFTER_HANDLER,
  INGRESS_TIME_KEY,
  INSPECT_PROVIDER,
  IR_COMPILER_VERSION,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  RAW_ABORTED_KEY,
  RAW_CLOSE_TARGET_KEY,
  RAW_SIGNAL_KEY,
  ROUTE_CAPS_ALL_MASK,
  ROUTE_METADATA,
  ROUTE_PATH_RESTORE_KEY,
  RouteCaps,
  SECURITY_AUDIT,
  SECURITY_CAPABILITIES,
  SKIP_ON_BODYLESS,
  STAGE_EFFECTS,
  STAGE_EFFECTS_ALL_MASK,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  STREAM_OBSERVER_KEY,
  StageEffects,
  StageKind,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
  TRY_SKIP_UNCOMPRESSED,
  UNMATCHED_ROUTE_ID,
} from '../index.js';

describe('RouteCaps, StageKind, and StageEffects bit tables', () => {
  it('pins the contiguous 3-bit RouteCaps table and StageKind literals', () => {
    expect(RouteCaps).toEqual({
      NONE: 0,
      NEEDS_PARAMS: 1,
      HAS_ONION_WRAPPER: 2,
      HAS_TELEMETRY: 4,
    });
    expect(ROUTE_CAPS_ALL_MASK).toBe(0x07);
    const bits = Object.values(RouteCaps).filter((value) => value !== 0);
    expect(new Set(bits).size).toBe(3);
    for (const bit of bits) {
      expect(bit & (bit - 1)).toBe(0);
      expect(bit).toBeGreaterThan(0);
    }
    expect(StageKind).toEqual({
      ONION: 0,
      BEFORE: 1,
      GUARD: 2,
      BODY: 3,
      VALIDATE: 4,
      HANDLER: 5,
      AFTER: 6,
      FILTER: 7,
    });
    expect(Object.values(StageKind)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const kind: StageKindValue = StageKind.HANDLER;
    expect(kind).toBe(5);
  });

  it('pins the seven orthogonal Smi-safe StageEffects bits and security capabilities', () => {
    expect(StageEffects).toEqual({
      NONE: 0,
      PARSES_IDENTITY: 1,
      ENFORCES_AUTHN: 2,
      ENFORCES_AUTHZ: 4,
      VALIDATES_INPUT: 8,
      RATE_LIMITS: 16,
      HARDENS_HTTP: 32,
      READS_BODY: 64,
    });
    expect(STAGE_EFFECTS_ALL_MASK).toBe(0x7f);
    expect(EFFECTS_FORBIDDEN_AFTER_HANDLER).toBe(0x5f);
    expect('ENFORCES_REQUEST_SECURITY' in StageEffects).toBe(false);
    const bits = Object.entries(StageEffects).filter(([key]) => key !== 'NONE');
    expect(bits).toHaveLength(7);
    expect(new Set(bits.map(([, value]) => value)).size).toBe(7);
    for (const [, bit] of bits) {
      expect(bit & (bit - 1)).toBe(0);
      expect(bit).toBeGreaterThan(0);
      expect(bit).toBeLessThan(2 ** 30);
    }
    expect(SECURITY_CAPABILITIES).toEqual([
      'cors',
      'csrf',
      'authn',
      'authz',
      'webhook-hmac',
      'rate-limit',
      'body-limit',
    ]);
  });

  it('pins IR versions and reserved route IDs', () => {
    expect(IR_COMPILER_VERSION).toBe(2);
    expect(CURRENT_IR_SCHEMA_VERSION).toBe(2);
    expectTypeOf(IR_COMPILER_VERSION).toEqualTypeOf<2>();
    expectTypeOf(CURRENT_IR_SCHEMA_VERSION).toEqualTypeOf<2>();
    expect(UNMATCHED_ROUTE_ID).toBe(0);
    expect(DYNAMIC_OVERFLOW_ROUTE_ID).toBe(1);
  });
});

describe('stage-meta global symbol identities', () => {
  it('preserves exact Symbol.for keys across package instances', () => {
    expect(ROUTE_METADATA).toBe(Symbol.for('nextrush.route.metadata'));
    expect(DISPATCH_SETTLED_SYNC).toBe(Symbol.for('nextrush.dispatch.settledSync'));
    expect(SECURITY_AUDIT).toBe(Symbol.for('nextrush.security.audit'));
    expect(STAGE_KIND).toBe(Symbol.for('nextrush.stageKind'));
    expect(STAGE_EFFECTS).toBe(Symbol.for('nextrush.stageEffects'));
    expect(STAGE_SECURITY_CAPABILITIES).toBe(Symbol.for('nextrush.stageSecurityCapabilities'));
    expect(ROUTE_PATH_RESTORE_KEY).toBe(Symbol.for('nr.routePathRestore'));
    expect(SKIP_ON_BODYLESS).toBe(Symbol.for('nextrush.skipOnBodyless'));
    expect(TELEMETRY_CARRIER_KEY).toBe(Symbol.for('nr.telemetryCarrier'));
    expect(MIDDLEWARE_NAME_KEY).toBe(Symbol.for('nr.mwName'));
    expect(STREAM_OBSERVER_KEY).toBe(Symbol.for('nr.streamObs'));
    expect(RAW_ABORTED_KEY).toBe(Symbol.for('nr.rawAborted'));
    expect(RAW_SIGNAL_KEY).toBe(Symbol.for('nr.rawSignal'));
    expect(RAW_CLOSE_TARGET_KEY).toBe(Symbol.for('nr.rawCloseTarget'));
    expect(INGRESS_TIME_KEY).toBe(Symbol.for('nr.ingressMs'));
    expect(TIMED_OUT_KEY).toBe(Symbol.for('nr.timedOut'));
    expect(TRY_SKIP_UNCOMPRESSED).toBe(Symbol.for('nr.skipZ'));
    expect(MIDDLEWARE_META).toBe(Symbol.for('nextrush.middleware.meta'));
    expect(INSPECT_PROVIDER).toBe(Symbol.for('nextrush.inspect.provider'));
    expect(DOCTOR_PROVIDER).toBe(Symbol.for('nextrush.doctor.provider'));
  });
});
