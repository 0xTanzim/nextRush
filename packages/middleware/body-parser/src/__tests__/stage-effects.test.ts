import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import * as bodyParserApi from '../index';
import { bodyParser } from '../index';

const readsBody = StageEffects.READS_BODY;

describe('stage effects tagging', () => {
  it('tags bodyParser() as READS_BODY', () => {
    const mw = bodyParser();
    expect(classifyStageEffects(mw)).toBe(readsBody);
    expect(toStageIR(mw).effects).toBe(readsBody);
  });

  it.each([
    'json',
    'raw',
    'text',
    'urlencoded',
  ] as const)('tags %s() as READS_BODY', (name) => {
    const factory = bodyParserApi[name] as () => unknown;
    const mw = factory() as Parameters<typeof classifyStageEffects>[0];
    expect(classifyStageEffects(mw)).toBe(readsBody);
    expect(toStageIR(mw).effects).toBe(readsBody);
  });

  it('keeps the bodyless-skip marker alongside the effects tag', () => {
    const ir = toStageIR(bodyParser());
    expect(ir.effects).toBe(readsBody);
    expect(ir.skipOnBodyless).toBe(true);
  });
});
