import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import { createValidate, validate } from '../index';

const validatesInput = StageEffects.VALIDATES_INPUT;

const passthroughSchemas = {
  query: {
    '~standard': {
      version: 1 as const,
      vendor: 'stage-effects',
      validate: (value: unknown) => ({ value }),
    },
  },
};

describe('stage effects tagging', () => {
  it('tags validate() as VALIDATES_INPUT', () => {
    const mw = validate(passthroughSchemas);
    expect(classifyStageEffects(mw)).toBe(validatesInput);
    expect(toStageIR(mw).effects).toBe(validatesInput);
  });

  it('tags body validation as READS_BODY as well as VALIDATES_INPUT', () => {
    const body = validate({ body: passthroughSchemas.query });
    expect(classifyStageEffects(body)).toBe(StageEffects.VALIDATES_INPUT | StageEffects.READS_BODY);
  });

  it('tags createValidate() output as VALIDATES_INPUT', () => {
    const configured = createValidate({ errorStatus: 422 });
    const mw = configured(passthroughSchemas);
    expect(classifyStageEffects(mw)).toBe(validatesInput);
    expect(toStageIR(mw).effects).toBe(validatesInput);
  });
});
