import type { TokenCarrier } from '@nextrush/types';
import { defineConfig } from './engine';
import type { ConfigSchemaInput, DefineConfigOptions, InferConfigOutput } from './types';

export function createTestConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  overrides: Readonly<Record<string, unknown>> = {},
  options?: Omit<DefineConfigOptions<InferConfigOutput<TSchema>>, 'from'>
): Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>> {
  return defineConfig(schema, {
    ...options,
    from: {
      name: 'test-overrides',
      kind: 'override',
      load: () => overrides as Record<string, unknown>,
    },
  });
}
