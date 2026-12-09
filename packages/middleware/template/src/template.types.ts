export interface HelperContext {
  readonly data: Record<string, unknown>;
  readonly root: Record<string, unknown>;
  readonly parent: Record<string, unknown> | null;
  readonly index?: number;
  readonly first?: boolean;
  readonly last?: boolean;
  readonly key?: string;
  fn: (data?: Record<string, unknown>) => string;
  inverse: (data?: Record<string, unknown>) => string;
}

export type HelperFn = (
  ...args: [...unknown[], HelperContext]
) => string | number | boolean | null | undefined | Promise<string | number | boolean | null | undefined>;

export type ValueHelper = (value: unknown, ...args: unknown[]) => unknown;

export type BlockHelper = (
  context: unknown,
  options: HelperContext
) => string | Promise<string>;

interface BaseNode {
  type: string;
  start: number;
  end: number;
}

export interface TextNode extends BaseNode {
  type: 'text';
  value: string;
}

export interface VariableNode extends BaseNode {
  type: 'variable';
  name: string;
  escaped: boolean;
  helpers: HelperCall[];
}

export interface HelperCall {
  name: string;
  args: ExpressionArg[];
}

export type ExpressionArg =
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'path'; value: string };

export interface BlockNode extends BaseNode {
  type: 'block';
  name: string;
  expression: string;
  args: ExpressionArg[];
  body: ASTNode[];
  inverse: ASTNode[];
}

export interface PartialNode extends BaseNode {
  type: 'partial';
  name: string;
  context?: string;
  hash: Record<string, ExpressionArg>;
}

export interface CommentNode extends BaseNode {
  type: 'comment';
  value: string;
}

export interface RawNode extends BaseNode {
  type: 'raw';
  name: string;
  helpers: HelperCall[];
}

export type ASTNode =
  | TextNode
  | VariableNode
  | BlockNode
  | PartialNode
  | CommentNode
  | RawNode;

export interface AST {
  type: 'root';
  body: ASTNode[];
}

export interface CompileOptions {
  escape?: boolean;
  strict?: boolean;
  async?: boolean;
  delimiters?: [string, string];
  helpers?: Record<string, HelperFn | ValueHelper>;
  partials?: Record<string, string | CompiledTemplate>;
}

export interface RenderOptions {
  data?: Record<string, unknown>;
  partials?: Record<string, string | CompiledTemplate>;
  helpers?: Record<string, HelperFn | ValueHelper>;
  layout?: string;
  layoutData?: Record<string, unknown>;
  /** @internal */
  _depth?: number;
}

export interface EngineOptions {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  partialsDir?: string;
  helpers?: Record<string, HelperFn | ValueHelper>;
  partials?: Record<string, string>;
  compile?: CompileOptions;
}

export interface NormalizedEngineOptions {
  root: string;
  ext: string;
  cache: boolean;
  layout: string | null;
  partialsDir: string | null;
  helpers: Map<string, HelperFn | ValueHelper>;
  partials: Map<string, string>;
  compile: Required<CompileOptions>;
}

export interface CompiledTemplate {
  render(data?: Record<string, unknown>, options?: RenderOptions): string;
  renderAsync(data?: Record<string, unknown>, options?: RenderOptions): Promise<string>;
  source: string;
  ast: AST;
}

export interface TemplateError extends Error {
  name: 'TemplateError';
  code: string;
  line?: number;
  column?: number;
  source?: string;
}

export type TemplateErrorCode =
  | 'PARSE_ERROR'
  | 'COMPILE_ERROR'
  | 'RENDER_ERROR'
  | 'HELPER_ERROR'
  | 'PARTIAL_NOT_FOUND'
  | 'LAYOUT_NOT_FOUND'
  | 'FILE_NOT_FOUND'
  | 'INVALID_EXPRESSION'
  | 'UNCLOSED_BLOCK'
  | 'UNEXPECTED_CLOSE'
  | 'MISSING_VARIABLE';

export type TemplateData = Record<string, unknown>;

/**
 * Render function signature added to context
 */
export type RenderFunction = (
  template: string,
  data?: TemplateData,
  options?: RenderOptions
) => Promise<void>;

export type RenderFileFunction = (
  filename: string,
  data?: TemplateData,
  options?: RenderOptions
) => Promise<void>;
