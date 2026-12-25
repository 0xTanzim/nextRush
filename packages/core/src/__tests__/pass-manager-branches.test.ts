import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, StageKind } from '@nextrush/stage-meta';
import type { CompiledAppIR, IrPass } from '@nextrush/types';
import { runIrPasses } from '../compiler/pass-manager.js';
import { verifyIR } from '../compiler/verify-ir.js';

function baseIr(version: unknown = CURRENT_IR_SCHEMA_VERSION): CompiledAppIR {
  return {
    irSchemaVersion: version as typeof CURRENT_IR_SCHEMA_VERSION,
    routes: [],
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
  };
}

describe('runIrPasses and verifyIR error and ordering boundaries', () => {
  it('rejects mismatched irSchemaVersion before and after passes', () => {
    expect(() =>
      runIrPasses(baseIr(99), [], {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
      })
    ).toThrow(/IR schema version mismatch/);

    const badPass: IrPass = {
      name: 'corrupt-version',
      order: 1,
      apply: () => ({ ir: baseIr(CURRENT_IR_SCHEMA_VERSION + 1) }),
    };
    expect(() =>
      runIrPasses(baseIr(), [badPass], {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
      })
    ).toThrow(/after pass "corrupt-version"/);
  });

  it('wraps arbitrary pass exceptions in NR_IR_PASS_FAILED and rejects duplicate envelopeHooks', () => {
    const throwingPass: IrPass = {
      name: 'boom-pass',
      order: 10,
      apply: () => {
        throw 'string-failure';
      },
    };
    expect(() =>
      runIrPasses(baseIr(), [throwingPass], {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
      })
    ).toThrow(/IR pass "boom-pass" failed: string-failure/);

    const stackOverridePass: IrPass = {
      name: 'override-stack',
      order: 1,
      apply: (ir, ctx) => ({ ir, stackStages: ctx.stackStages }),
    };
    const res = runIrPasses(baseIr(), [stackOverridePass], {
      app: {},
      stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
    });
    expect(res.stackStages.fallbackStages).toEqual([]);

    const hookA: IrPass = {
      name: 'hook-a',
      order: 1,
      apply: (ir) => ({ ir, envelopeHooks: { runInContext: (_t, r) => r() } }),
    };
    const hookB: IrPass = {
      name: 'hook-b',
      order: 2,
      apply: (ir) => ({ ir, envelopeHooks: { runInContext: (_t, r) => r() } }),
    };
    expect(() =>
      runIrPasses(baseIr(), [hookA, hookB], {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
      })
    ).toThrow(/attempted to overwrite envelopeHooks/);
  });

  it('verifyIR rejects duplicate StageIR references, missing HANDLER, and ONION after HANDLER', () => {
    const sharedStage = { kind: StageKind.HANDLER, name: 'h', fn: () => undefined };
    const dupStageIr = {
      ...baseIr(),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/dup',
          caps: 0,
          executionTier: 'route-first-lean',
          isWildcard: false,
          allowHeader: 'GET',
          autoHead: false,
          staticSegments: ['dup'],
          params: [],
          handler: () => undefined,
          stages: [sharedStage, sharedStage],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(dupStageIr, {})).toThrow(/duplicate StageIR/);

    const noHandlerIr = {
      ...baseIr(),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/no-handler',
          caps: 0,
          executionTier: 'route-first-lean',
          isWildcard: false,
          allowHeader: 'GET',
          autoHead: false,
          staticSegments: ['no-handler'],
          params: [],
          handler: () => undefined,
          stages: [{ kind: StageKind.BEFORE, name: 'pre', fn: () => undefined }],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(noHandlerIr, {})).toThrow(/exactly 1 HANDLER stage/);

    const onionAfterHandlerIr = {
      ...baseIr(),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/bad-onion',
          caps: 0,
          executionTier: 'route-first-lean',
          isWildcard: false,
          allowHeader: 'GET',
          autoHead: false,
          staticSegments: ['bad-onion'],
          params: [],
          handler: () => undefined,
          stages: [
            { kind: StageKind.HANDLER, name: 'h', fn: () => undefined },
            { kind: StageKind.ONION, name: 'o', fn: () => undefined },
          ],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(onionAfterHandlerIr, {})).toThrow(/ONION stage after HANDLER/);
  });
});
