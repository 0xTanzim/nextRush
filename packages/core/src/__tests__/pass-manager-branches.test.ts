import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, StageKind, type CompiledAppIR, type IrPass } from '@nextrush/types';
import { runIrPasses } from '../compiler/pass-manager.js';
import { verifyIR } from '../compiler/verify-ir.js';

function baseIr(version: unknown = CURRENT_IR_SCHEMA_VERSION): CompiledAppIR {
  return {
    irSchemaVersion: version as 1,
    routes: [],
    globalStages: { preStages: [], postStages: [], hasAfter: false },
    modelHash: '00000000',
  } as unknown as CompiledAppIR;
}

describe('runIrPasses and verifyIR error and ordering boundaries', () => {
  it('rejects mismatched irSchemaVersion before and after passes', () => {
    expect(() =>
      runIrPasses(baseIr(99), [], {
        app: {},
        stackStages: { preStages: [], postStages: [], hasAfter: false },
      })
    ).toThrow(/IR schema version mismatch/);

    const badPass: IrPass = {
      name: 'corrupt-version',
      order: 1,
      apply: () => ({ ir: baseIr(2) }),
    };
    expect(() =>
      runIrPasses(baseIr(1), [badPass], {
        app: {},
        stackStages: { preStages: [], postStages: [], hasAfter: false },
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
      runIrPasses(baseIr(1), [throwingPass], {
        app: {},
        stackStages: { preStages: [], postStages: [], hasAfter: false },
      })
    ).toThrow(/IR pass "boom-pass" failed: string-failure/);

    const stackOverridePass: IrPass = {
      name: 'override-stack',
      order: 1,
      apply: (ir, ctx) => ({ ir, stackStages: ctx.stackStages }),
    };
    const res = runIrPasses(baseIr(1), [stackOverridePass], {
      app: {},
      stackStages: { preStages: [], postStages: [], hasAfter: false },
    });
    expect(res.stackStages.hasAfter).toBe(false);

    const hookA: IrPass = {
      name: 'hook-a',
      order: 1,
      apply: (ir) => ({ ir, envelopeHooks: { onError: () => {} } as never }),
    };
    const hookB: IrPass = {
      name: 'hook-b',
      order: 2,
      apply: (ir) => ({ ir, envelopeHooks: { onError: () => {} } as never }),
    };
    expect(() =>
      runIrPasses(baseIr(1), [hookA, hookB], {
        app: {},
        stackStages: { preStages: [], postStages: [], hasAfter: false },
      })
    ).toThrow(/attempted to overwrite envelopeHooks/);
  });

  it('verifyIR rejects duplicate StageIR references, missing HANDLER, and ONION after HANDLER', () => {
    const sharedStage = { kind: StageKind.HANDLER, fn: () => {} };
    const dupStageIr = {
      ...baseIr(1),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/dup',
          caps: 0,
          staticSegments: ['dup'],
          params: [],
          stages: [sharedStage, sharedStage],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(dupStageIr, {})).toThrow(/duplicate StageIR/);

    const noHandlerIr = {
      ...baseIr(1),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/no-handler',
          caps: 0,
          staticSegments: ['no-handler'],
          params: [],
          stages: [{ kind: StageKind.PRE, fn: () => {} }],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(noHandlerIr, {})).toThrow(/exactly 1 HANDLER stage/);

    const onionAfterHandlerIr = {
      ...baseIr(1),
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/bad-onion',
          caps: 0,
          staticSegments: ['bad-onion'],
          params: [],
          stages: [
            { kind: StageKind.HANDLER, fn: () => {} },
            { kind: StageKind.ONION, fn: () => {} },
          ],
        },
      ],
    } as unknown as CompiledAppIR;
    expect(() => verifyIR(onionAfterHandlerIr, {})).toThrow(/ONION stage after HANDLER/);
  });
});
