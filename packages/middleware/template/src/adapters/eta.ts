import {
  assertEngineLoaded,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
  resolveRelativeAdapterPath,
} from './engine';
import { assertRealTemplatePath, resolveSafeTemplatePath } from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateAdapter, TemplateData } from './types';

interface EtaConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  autoEscape?: boolean;
  autoTrim?: boolean | [boolean, boolean];
  helpers?: Record<string, (...args: unknown[]) => unknown>;
}

interface EtaInstance {
  render: (template: string, data?: object) => string;
  renderAsync: (template: string, data?: object) => Promise<string>;
  renderFile: (path: string, data?: object) => string;
  renderFileAsync: (path: string, data?: object) => Promise<string>;
  loadTemplate: (name: string, template: string) => void;
}

interface EtaModule {
  Eta: new (options?: object) => EtaInstance;
}

const DEFAULT_EXT = '.eta';

const loadEta = createEngineLoader<EtaModule>(
  'Eta',
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore - Eta is an optional peer dependency
  () => import('eta')
);

export function createEtaAdapter(config: EtaConfig = {}): TemplateAdapter {
  const { root, ext, cacheEnabled } = resolveEngineDefaults(config, DEFAULT_EXT);

  let eta: EtaInstance | null = null;
  const customHelpers: Record<string, (...args: unknown[]) => unknown> = {
    ...config.helpers,
  };

  const getEta = async (): Promise<EtaInstance> => {
    if (eta) return eta;

    const module = await loadEta();
    eta = new module.Eta({
      views: root,
      cache: cacheEnabled,
      autoEscape: config.autoEscape ?? true,
      autoTrim: config.autoTrim ?? false,
      defaultExtension: ext.replace('.', ''),
    });

    return eta;
  };

  const resolvePath = (filename: string): string => resolveRelativeAdapterPath(root, ext, filename);

  const applyLayout = async (
    content: string,
    layoutName: string,
    data: TemplateData
  ): Promise<string> => {
    const safeFullPath = resolveSafeTemplatePath(root, ext, layoutName);
    const layoutPath = resolvePath(layoutName);
    const etaInstance = await getEta();
    await assertRealTemplatePath(root, safeFullPath, layoutName);
    return etaInstance.renderFileAsync(layoutPath, { ...data, ...customHelpers, body: content });
  };

  const adapter: TemplateAdapter = {
    name: 'eta',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const etaInstance = assertEngineLoaded(
        eta,
        'Eta not configured. Call renderAsync first to initialize.'
      );
      return etaInstance.render(source, { ...data, ...customHelpers });
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const etaInstance = await getEta();
      return etaInstance.renderAsync(source, { ...data, ...customHelpers });
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const safeFullPath = resolveSafeTemplatePath(root, ext, filename);
      const templatePath = resolvePath(filename);
      const etaInstance = await getEta();
      await assertRealTemplatePath(root, safeFullPath, filename);

      const html = await etaInstance.renderFileAsync(templatePath, { ...data, ...customHelpers });
      const layoutName = resolveLayoutName(options, config);

      return layoutName ? applyLayout(html, layoutName, data) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      customHelpers[name] = fn;
    },

    clearCache(): void {
      eta = null;
    },
  };

  return adapter;
}
