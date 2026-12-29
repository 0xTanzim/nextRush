import { describe, expect, it, vi } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, StageKind } from '@nextrush/stage-meta';
import type { CompiledAppIR, GlobalStackStages } from '@nextrush/types';
import { runPlanObservers } from '../compiler/plan-builder';

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function makeIr(hasTelemetry: boolean): CompiledAppIR {
  const handler = () => undefined;
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes: [
      {
        id: 2,
        method: 'GET',
        pattern: '/health',
        handler,
        stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
        params: [],
        staticSegments: ['health'],
        isWildcard: false,
        autoHead: false,
        allowHeader: 'GET, HEAD',
        caps: 0,
        executionTier: 'route-first-lean',
      },
    ],
    fallbackStages: [],
    hasTelemetry,
    isProduction: false,
    strict: false,
    caseSensitive: false,
  };
}

describe('PlanObserver.requiresTelemetry enforcement in runPlanObservers', () => {
  it('skips requiresTelemetry observers when called directly with hasTelemetry=false', () => {
    const observeSpy = vi.fn();
    const analyzeSpy = vi.fn();

    runPlanObservers(
      makeIr(false),
      [
        { name: 'tel-observe', order: 10, requiresTelemetry: true, observe: observeSpy },
        { name: 'tel-analyze', order: 10, phase: 'analyze', requiresTelemetry: true, observe: analyzeSpy },
      ],
      { app: {}, stackStages: EMPTY_STACK }
    );

    expect(observeSpy).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();
  });

  it('skips requiresTelemetry observers when mixed with non-telemetry observers and hasTelemetry=false', () => {
    const regularSpy = vi.fn();
    const telObserveSpy = vi.fn();
    const telAnalyzeSpy = vi.fn();

    runPlanObservers(
      makeIr(false),
      [
        { name: 'regular', order: 1, observe: regularSpy },
        { name: 'tel-observe', order: 50, requiresTelemetry: true, observe: telObserveSpy },
        { name: 'tel-analyze', order: 50, phase: 'analyze', requiresTelemetry: true, observe: telAnalyzeSpy },
      ],
      { app: {}, stackStages: EMPTY_STACK }
    );

    expect(regularSpy).toHaveBeenCalledTimes(1);
    expect(telObserveSpy).not.toHaveBeenCalled();
    expect(telAnalyzeSpy).not.toHaveBeenCalled();
  });

  it('activates later requiresTelemetry observers once an earlier observer calls setHasTelemetry(true)', () => {
    const calls: string[] = [];

    runPlanObservers(
      makeIr(false),
      [
        {
          name: 'before-tel',
          order: 1,
          requiresTelemetry: true,
          observe() {
            calls.push('before-tel');
          },
        },
        {
          name: 'enabler',
          order: 10,
          observe(builder) {
            calls.push('enabler');
            builder.setHasTelemetry(true);
          },
        },
        {
          name: 'after-tel',
          order: 20,
          requiresTelemetry: true,
          observe() {
            calls.push('after-tel');
          },
        },
        {
          name: 'analyze-tel',
          order: 10,
          phase: 'analyze',
          requiresTelemetry: true,
          observe() {
            calls.push('analyze-tel');
          },
        },
      ],
      { app: {}, stackStages: EMPTY_STACK }
    );

    expect(calls).toEqual(['enabler', 'after-tel', 'analyze-tel']);
  });
});
