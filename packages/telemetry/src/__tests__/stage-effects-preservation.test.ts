import { classifyStageEffects, tagStageEffects } from '@nextrush/shared/executor';
import {
  CURRENT_IR_SCHEMA_VERSION,
  RouteCaps,
  StageEffects,
  StageKind,
  type CompiledAppIR,
  type Context,
  type Middleware,
  type StageEffectsMask,
  type StageIR,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { applyTelemetryIRPass, type ChildStageSpansMode } from '../core/ir-pass';
import { createTelemetry, type TelemetryObserver } from '../index';

const MIDDLEWARE_EFFECTS = StageEffects.ENFORCES_AUTHN | StageEffects.RATE_LIMITS;
const HANDLER_EFFECTS = StageEffects.READS_BODY | StageEffects.VALIDATES_INPUT;

function sampledObserver(): TelemetryObserver {
  const tel = createTelemetry({ serviceName: 'stage-effects', sampling: { ratio: 1 } });
  return tel.observer;
}

function middlewareStage(effects?: StageEffectsMask): StageIR {
  const fn = tagStageEffects(
    ((_ctx: Context, next: () => Promise<void>) => next()) as Middleware,
    MIDDLEWARE_EFFECTS
  );
  return {
    kind: StageKind.ONION,
    name: 'authMw',
    fn,
    ...(effects !== undefined ? { effects } : {}),
  };
}

function handlerStage(effects?: StageEffectsMask): StageIR {
  const fn = tagStageEffects(((ctx: Context) => {
    expect(ctx).toBeDefined();
  }) as unknown as Middleware, HANDLER_EFFECTS);
  return {
    kind: StageKind.HANDLER,
    name: 'handler',
    fn,
    ...(effects !== undefined ? { effects } : {}),
  };
}

function compiledIR(stages: readonly StageIR[], caps = 0, trace = true): CompiledAppIR {
  return {
    routes: [
      {
        id: 1,
        method: 'GET',
        pattern: '/effects',
        staticSegments: ['effects'],
        params: [],
        isWildcard: false,
        autoHead: false,
        caps,
        executionTier: 'tier1-direct',
        allowHeader: 'GET',
        ...(trace ? {} : { metadata: { trace: false } }),
        stages,
      },
    ],
    fallbackStages: [],
    hasTelemetry: true,
    isProduction: true,
    strict: false,
    caseSensitive: false,
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
  } as unknown as CompiledAppIR;
}

const MODES: readonly ChildStageSpansMode[] = ['all', 'middleware-and-async', 'none'];

describe('telemetry IR pass preserves stage effects', () => {
  for (const mode of MODES) {
    it(`keeps middleware and handler stage effects for childStageSpansMode ${mode}`, () => {
      const observer = sampledObserver();
      const pass = applyTelemetryIRPass(
        compiledIR([middlewareStage(MIDDLEWARE_EFFECTS), handlerStage(HANDLER_EFFECTS)]),
        observer,
        { childStageSpansMode: mode }
      );
      const [mw, handler] = pass.ir.routes[0]!.stages;
      expect(mw!.effects).toBe(MIDDLEWARE_EFFECTS);
      expect(handler!.effects).toBe(HANDLER_EFFECTS);
      expect(classifyStageEffects(mw!.fn)).toBe(MIDDLEWARE_EFFECTS);
      expect(classifyStageEffects(handler!.fn)).toBe(HANDLER_EFFECTS);
    });
  }

  it('keeps the stage effects symbol on wrapped middleware when only the IR field carries effects', () => {
    const observer = sampledObserver();
    const stage: StageIR = {
      kind: StageKind.ONION,
      name: 'untaggedFn',
      fn: ((_ctx: Context, next: () => Promise<void>) => next()) as Middleware,
      effects: MIDDLEWARE_EFFECTS,
    };
    const pass = applyTelemetryIRPass(compiledIR([stage]), observer, {
      childStageSpansMode: 'all',
    });
    const wrapped = pass.ir.routes[0]!.stages[0]!;
    expect(wrapped.effects).toBe(MIDDLEWARE_EFFECTS);
    expect(classifyStageEffects(wrapped.fn)).toBe(MIDDLEWARE_EFFECTS);
  });

  it('leaves untagged stages untagged through wrapping', () => {
    const observer = sampledObserver();
    const stage: StageIR = {
      kind: StageKind.ONION,
      name: 'plain',
      fn: ((_ctx: Context, next: () => Promise<void>) => next()) as Middleware,
    };
    const handler: StageIR = {
      kind: StageKind.HANDLER,
      name: 'plainHandler',
      fn: ((ctx: Context) => {
        expect(ctx).toBeDefined();
      }) as unknown as Middleware,
    };
    const pass = applyTelemetryIRPass(compiledIR([stage, handler]), observer, {
      childStageSpansMode: 'all',
    });
    const [mw, h] = pass.ir.routes[0]!.stages;
    expect(mw!.effects).toBeUndefined();
    expect(h!.effects).toBeUndefined();
    expect(classifyStageEffects(mw!.fn)).toBe(StageEffects.NONE);
    expect(classifyStageEffects(h!.fn)).toBe(StageEffects.NONE);
  });

  it('keeps trace labels in route metadata without changing handler stage names', () => {
    const observer = sampledObserver();
    const ir = compiledIR([handlerStage()]);
    const route = { ...ir.routes[0]!, metadata: { trace: 'presentation label' } };
    const pass = applyTelemetryIRPass({ ...ir, routes: [route] }, observer);
    expect(pass.ir.routes[0]!.stages[0]!.name).toBe('handler');
    expect(pass.ir.routes[0]!.metadata?.trace).toBe('presentation label');
  });

  it('keeps stage effects while clearing HAS_TELEMETRY for trace:false routes', () => {
    const observer = sampledObserver();
    const pass = applyTelemetryIRPass(
      compiledIR([middlewareStage(MIDDLEWARE_EFFECTS), handlerStage(HANDLER_EFFECTS)], RouteCaps.HAS_TELEMETRY, false),
      observer,
      { childStageSpansMode: 'all' }
    );
    const route = pass.ir.routes[0]!;
    expect(route.caps & RouteCaps.HAS_TELEMETRY).toBe(0);
    expect(route.stages[0]!.effects).toBe(MIDDLEWARE_EFFECTS);
    expect(route.stages[1]!.effects).toBe(HANDLER_EFFECTS);
    expect(classifyStageEffects(route.stages[0]!.fn)).toBe(MIDDLEWARE_EFFECTS);
    expect(classifyStageEffects(route.stages[1]!.fn)).toBe(HANDLER_EFFECTS);
  });

  it('keeps stage effects for global stack stages that the pass rewrites', () => {
    const observer = sampledObserver();
    const stackStage = middlewareStage(MIDDLEWARE_EFFECTS);
    const pass = applyTelemetryIRPass(compiledIR([]), observer, {
      childStageSpansMode: 'all',
      stackStages: {
        guardPreStages: [],
        rootPreStages: [stackStage],
        postStages: [],
        fallbackStages: [],
      },
    });
    const wrapped = pass.stackStages!.rootPreStages[0]!;
    expect(wrapped.effects).toBe(MIDDLEWARE_EFFECTS);
    expect(classifyStageEffects(wrapped.fn)).toBe(MIDDLEWARE_EFFECTS);
  });
});
