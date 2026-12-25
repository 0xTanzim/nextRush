import { describe, expect, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import type { DoctorCheck } from '@nextrush/types';
import { isNextRushError, NextRushError } from '@nextrush/errors';
import { ClassError, ModuleCollisionError } from '../errors';
import { buildApplicationInspection } from '../inspect';

describe('Task 4.2a: ClassError & InspectionCheck -> DoctorCheck alignment', () => {
  it('ClassError extends NextRushError and carries NEXTRUSH_ERROR_BRAND', () => {
    const err = new ClassError('Invalid decorator', 'CLASS_INVALID_DECORATOR');
    expect(err).toBeInstanceOf(NextRushError);
    expect(err).toBeInstanceOf(ClassError);
    expect(isNextRushError(err)).toBe(true);
    expect((err as unknown as Record<symbol, unknown>)[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.code).toBe('CLASS_INVALID_DECORATOR');
    expect(err.toJSON().schema).toBe('nextrush.error.v1');
  });

  it('ModuleCollisionError inherits NextRushError brand and diagnostic envelope', () => {
    const err = new ModuleCollisionError('UsersModule');
    expect(err).toBeInstanceOf(NextRushError);
    expect(err).toBeInstanceOf(ClassError);
    expect(isNextRushError(err)).toBe(true);
    expect(err.code).toBe('CLASS_MODULE_COLLISION');
    expect(err.moduleName).toBe('UsersModule');
    expect(err.toJSON().schema).toBe('nextrush.error.v1');
  });

  it('buildApplicationInspection emits DoctorCheck-compatible checks with code and retryable', () => {
    const inspection = buildApplicationInspection(
      { routes: [], controllers: [], moduleCount: 0 } as never,
      {
        inspect: () => ({
          requestSlotCount: 0,
          hasLifecycleHooks: true,
          hasRequestDisposers: false,
          providers: [
            {
              token: 'UnusedSvc',
              scope: 'singleton',
              bubbled: false,
              dependencies: [],
              hasInit: false,
              hasShutdown: false,
            },
          ],
        }),
      } as never,
      [],
      false,
    );

    expect(inspection.checks.length).toBeGreaterThanOrEqual(2);
    for (const check of inspection.checks) {
      const asDoctor: DoctorCheck = check;
      expect(asDoctor.code).toBe(check.id);
      expect(typeof asDoctor.retryable).toBe('boolean');
      expect(asDoctor.state).toBe('declared');
    }
  });
});
