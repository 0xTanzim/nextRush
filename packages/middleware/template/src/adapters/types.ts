export type TemplateData = Record<string, unknown>;

export interface AdapterRenderOptions {
  filename?: string;
  layout?: string;
  [key: string]: unknown;
}

export interface AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  helpers?: Record<string, (...args: unknown[]) => unknown>;
  [key: string]: unknown;
}

export type RenderFn = (
  template: string,
  data?: TemplateData,
  options?: AdapterRenderOptions
) => string | Promise<string>;

export interface TemplateAdapter {
  readonly name: string;

  render(source: string, data?: TemplateData, options?: AdapterRenderOptions): string;

  renderAsync(
    source: string,
    data?: TemplateData,
    options?: AdapterRenderOptions
  ): Promise<string>;

  renderFile(
    filename: string,
    data?: TemplateData,
    options?: AdapterRenderOptions
  ): Promise<string>;

  registerHelper(name: string, fn: (...args: unknown[]) => unknown): void;

  clearCache(): void;
}

export type AdapterFactory = (config?: AdapterConfig) => TemplateAdapter;

export type EngineName = 'builtin' | 'ejs' | 'handlebars' | 'nunjucks' | 'pug' | 'eta';

export interface EngineConfigMap {
  builtin: AdapterConfig;
  ejs: AdapterConfig & { delimiter?: string; openDelimiter?: string; closeDelimiter?: string };
  handlebars: AdapterConfig & { strict?: boolean; preventIndent?: boolean };
  nunjucks: AdapterConfig & { autoescape?: boolean; throwOnUndefined?: boolean; watch?: boolean };
  pug: AdapterConfig & { pretty?: boolean; doctype?: string };
  eta: AdapterConfig & { autoEscape?: boolean; autoTrim?: boolean | [boolean, boolean] };
}
