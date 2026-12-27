import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION } from '@nextrush/stage-meta';
import type { CompiledAppIR, GlobalStackStages } from '@nextrush/types';
import { runIrPasses } from '../compiler/pass-manager.js';
import { verifyIR } from '../compiler/verify-ir.js';
import { irSchemaVersionMismatch } from '../compiler/ir-schema.js';

function irWithVersion(irSchemaVersion: unknown): CompiledAppIR {
  return {
    irSchemaVersion,
    routes: [],
    globalStages: { preStages: [], postStages: [], hasAfter: false },
    hasTelemetry: false,
    fallbackStages: [],
  } as unknown as CompiledAppIR;
}

const stackStages: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

describe('IR schema version authority', () => {
  it('reports no mismatch only for the compiler current version', () => {
    expect(irSchemaVersionMismatch(irWithVersion(CURRENT_IR_SCHEMA_VERSION))).toBeUndefined();

    for (const rejected of [
      undefined,
      null,
      0,
      CURRENT_IR_SCHEMA_VERSION + 1,
      99,
      String(CURRENT_IR_SCHEMA_VERSION),
      { version: CURRENT_IR_SCHEMA_VERSION },
    ]) {
      expect(irSchemaVersionMismatch(irWithVersion(rejected))).toEqual({
        actual: rejected,
        expected: CURRENT_IR_SCHEMA_VERSION,
      });
    }
  });

  it('keeps the pass manager and the invariant verifier on the same expected version', () => {
    const stale = irWithVersion(CURRENT_IR_SCHEMA_VERSION + 1);

    let passManagerMessage = '';
    try {
      runIrPasses(stale, [], { app: {} as never, stackStages });
    } catch (err) {
      passManagerMessage = (err as Error).message;
    }
    expect(passManagerMessage).toContain(`expected ${String(CURRENT_IR_SCHEMA_VERSION)}`);

    expect(() => verifyIR(stale)).toThrow(new RegExp(`expected ${String(CURRENT_IR_SCHEMA_VERSION)}`));
  });
});
