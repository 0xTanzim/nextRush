import { NextRushError } from '@nextrush/errors';
import { CURRENT_IR_SCHEMA_VERSION } from '@nextrush/stage-meta';
import type { CompiledAppIR } from '@nextrush/types';

export interface IrSchemaVersionMismatch {
  readonly actual: unknown;
  readonly expected: number;
}

export function irSchemaVersionMismatch(ir: CompiledAppIR): IrSchemaVersionMismatch | undefined {
  const actual = (ir as { irSchemaVersion?: unknown }).irSchemaVersion;
  if (actual === CURRENT_IR_SCHEMA_VERSION) return undefined;
  return { actual, expected: CURRENT_IR_SCHEMA_VERSION };
}

export function assertIrSchema(ir: CompiledAppIR): void {
  const mm = irSchemaVersionMismatch(ir);
  if (mm === undefined) return;
  throw new NextRushError(
    `IR schema version mismatch: expected ${String(mm.expected)}, received ${String(mm.actual)}`,
    {
      status: 500,
      code: 'NR_IR_SCHEMA_MISMATCH',
      fix: `Preserve irSchemaVersion: ${String(mm.expected)}.`,
    }
  );
}
