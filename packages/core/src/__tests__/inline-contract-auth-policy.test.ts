import { describe, expect, it } from 'vitest';
import {
  ROUTE_METADATA,
  StageEffects,
  StageKind,
  type InlineRouteContract,
  type Middleware,
  type RouteMetaMarker,
  type StandardSchemaV1,
} from '@nextrush/types';
import { classifyStageEffects, classifyStageKind } from '@nextrush/shared/executor';
import * as fc from 'fast-check';
import {
  expandInlineContractEntries,
  isInlineRouteContract,
} from '../compiler/inline-contract';

function schema(): StandardSchemaV1 {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value) => ({ value }),
    },
  };
}

function metadataOf(entries: ReturnType<typeof expandInlineContractEntries>): Record<string, unknown> | undefined {
  for (const entry of entries) {
    if (typeof entry === 'object' && entry !== null && ROUTE_METADATA in entry) {
      return (entry as RouteMetaMarker)[ROUTE_METADATA] as Record<string, unknown>;
    }
  }
  return undefined;
}

function validationStage(entries: ReturnType<typeof expandInlineContractEntries>): Middleware | undefined {
  for (const entry of entries) {
    if (typeof entry === 'function' && classifyStageKind(entry) === StageKind.VALIDATE) return entry;
  }
  return undefined;
}

describe('inline route contracts accept authPolicy', () => {
  it('treats an authPolicy-only entry list as an inline contract', () => {
    expect(isInlineRouteContract({ authPolicy: 'authorized' })).toBe(true);
  });

  it('propagates authPolicy into route metadata', () => {
    const contract: InlineRouteContract = { authPolicy: 'webhook-hmac' };
    const entries = expandInlineContractEntries([contract]);

    expect(entries).toHaveLength(1);
    expect(metadataOf(entries)).toEqual({ authPolicy: 'webhook-hmac' });
  });

  it('propagates authPolicy next to other contract metadata', () => {
    const entries = expandInlineContractEntries([
      { summary: 'List users', tags: ['users'], authPolicy: 'authenticated', trace: false },
    ]);

    expect(metadataOf(entries)).toEqual({
      summary: 'List users',
      tags: ['users'],
      authPolicy: 'authenticated',
      trace: false,
    });
  });

  it('omits authPolicy when the contract does not declare it', () => {
    const entries = expandInlineContractEntries([{ summary: 'Plain' }]);
    expect(metadataOf(entries)).toEqual({ summary: 'Plain' });
  });

  it('keeps the authPolicy metadata in front of middleware entries', () => {
    const terminal: Middleware = async (_ctx, next) => next();
    const entries = expandInlineContractEntries([{ authPolicy: 'public' }, terminal]);

    expect(entries).toHaveLength(2);
    expect(metadataOf(entries)).toEqual({ authPolicy: 'public' });
    expect(entries[1]).toBe(terminal);
  });

  it('never treats a route metadata marker or a function as an inline contract', () => {
    const marker: RouteMetaMarker = { [ROUTE_METADATA]: { summary: 'x' } };
    expect(isInlineRouteContract(marker)).toBe(false);
    expect(isInlineRouteContract(() => undefined)).toBe(false);
    expect(isInlineRouteContract(null)).toBe(false);
    expect(isInlineRouteContract({ unrelated: true })).toBe(false);
  });
});

describe('inline contract validation stages declare their runtime effects', () => {
  it('tags the validation stage as VALIDATE', () => {
    const stage = validationStage(expandInlineContractEntries([{ params: schema() }]));
    expect(stage).toBeDefined();
    expect(classifyStageKind(stage!)).toBe(StageKind.VALIDATE);
  });

  it('tags input validation without a body as VALIDATES_INPUT only', () => {
    const stage = validationStage(
      expandInlineContractEntries([{ params: schema(), query: schema(), headers: schema() }])
    );
    expect(classifyStageEffects(stage!)).toBe(StageEffects.VALIDATES_INPUT);
    expect((classifyStageEffects(stage!) & StageEffects.READS_BODY) === 0).toBe(true);
  });

  it('tags a body contract as VALIDATES_INPUT | READS_BODY', () => {
    const stage = validationStage(expandInlineContractEntries([{ body: schema() }]));
    expect(stage).toBeDefined();
    expect(classifyStageEffects(stage!)).toBe(StageEffects.VALIDATES_INPUT | StageEffects.READS_BODY);
  });

  it('tags statusCode-only stages as input validation', () => {
    const stage = validationStage(expandInlineContractEntries([{ statusCode: 201 }]));
    expect(stage).toBeDefined();
    expect(classifyStageEffects(stage!)).toBe(StageEffects.VALIDATES_INPUT);
  });

  it('accumulates effects onto a stage that already carried input validation', () => {
    const entries: ReturnType<typeof expandInlineContractEntries> = expandInlineContractEntries([
      { body: schema(), query: schema() },
    ]);
    const stage = validationStage(entries)!;
    const first = classifyStageEffects(stage);
    const second = classifyStageEffects(stage);
    expect(first).toBe(second);
    expect(first & StageEffects.VALIDATES_INPUT).toBe(StageEffects.VALIDATES_INPUT);
    expect(first & StageEffects.READS_BODY).toBe(StageEffects.READS_BODY);
  });

  it('property: every contract with a body reports READS_BODY and every contract with any schema reports VALIDATES_INPUT', () => {
    const field = fc.constantFrom('body', 'query', 'params', 'headers') as fc.Arbitrary<
      'body' | 'query' | 'params' | 'headers'
    >;

    fc.assert(
      fc.property(fc.uniqueArray(field, { minLength: 1, maxLength: 4 }), (fields) => {
        const contract: Record<string, StandardSchemaV1> = {};
        for (const f of fields) contract[f] = schema();
        const stage = validationStage(expandInlineContractEntries([contract as InlineRouteContract]));
        expect(stage).toBeDefined();
        const effects = classifyStageEffects(stage!);

        expect((effects & StageEffects.VALIDATES_INPUT) === StageEffects.VALIDATES_INPUT).toBe(true);
        const hasBody = fields.includes('body');
        expect((effects & StageEffects.READS_BODY) === StageEffects.READS_BODY).toBe(hasBody);
      }),
      { numRuns: 40 }
    );
  });
});
