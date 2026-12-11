import type {
    AdapterConfig,
    AdapterFactory,
    EngineName,
    TemplateAdapter,
} from './types';

import { TemplateError } from '../errors';
import { createBuiltinAdapter } from './builtin';
import { createEjsAdapter } from './ejs';
import { createEtaAdapter } from './eta';
import { createHandlebarsAdapter } from './handlebars';
import { createNunjucksAdapter } from './nunjucks';
import { createPugAdapter } from './pug';

const adapterRegistry: Map<EngineName, AdapterFactory> = new Map([
  ['builtin', createBuiltinAdapter],
  ['ejs', createEjsAdapter],
  ['handlebars', createHandlebarsAdapter],
  ['nunjucks', createNunjucksAdapter],
  ['pug', createPugAdapter],
  ['eta', createEtaAdapter],
]);

export function createAdapter(
  engine: EngineName = 'builtin',
  config: AdapterConfig = {}
): TemplateAdapter {
  const factory = adapterRegistry.get(engine);

  if (!factory) {
    const available = Array.from(adapterRegistry.keys()).join(', ');
    throw new TemplateError(
      'TEMPLATE_UNKNOWN_ENGINE',
      `Unknown template engine: "${engine}". Available engines: ${available}`
    );
  }

  return factory(config);
}

export function registerAdapter(name: string, factory: AdapterFactory): void {
  adapterRegistry.set(name as EngineName, factory);
}

export function hasAdapter(engine: string): boolean {
  return adapterRegistry.has(engine as EngineName);
}

export function getAvailableEngines(): string[] {
  return Array.from(adapterRegistry.keys());
}

export type {
    AdapterConfig,
    AdapterFactory,
    AdapterRenderOptions,
    EngineName,
    RenderFn,
    TemplateAdapter,
    TemplateData
} from './types';

export { createBuiltinAdapter } from './builtin';
export { createEjsAdapter } from './ejs';
export { createEtaAdapter } from './eta';
export { createHandlebarsAdapter } from './handlebars';
export { createNunjucksAdapter } from './nunjucks';
export { createPugAdapter } from './pug';
