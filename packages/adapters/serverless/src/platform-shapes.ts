export interface GcfHttpRequest {
  readonly method: string;
  readonly path?: string;
  readonly originalUrl?: string;
  readonly url?: string;
  readonly query?: Record<string, string | string[] | undefined>;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly rawBody?: Uint8Array;
  readonly body?: unknown;
  readonly socket?: { readonly remoteAddress?: string };
}

export interface GcfHttpResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string | readonly string[]): unknown;
  send(body: string | Uint8Array): unknown;
  readonly headersSent?: boolean;
}

export interface AzureHttpRequestLike {
  readonly method: string;
  readonly url: string;
  readonly headers: Iterable<[string, string]>;
  readonly body?: ReadableStream<Uint8Array> | null;
  readonly socket?: { readonly remoteAddress?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface AzureCookieLike {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: Date;
  maxAge?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface AzureHttpResponseLike {
  status: number;
  headers?: Record<string, string>;
  cookies?: readonly AzureCookieLike[];
  body?: string | Uint8Array;
}

export interface VercelIncomingMessageLike {
  readonly method?: string;
  readonly url?: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly socket?: { readonly remoteAddress?: string };
  readonly signal?: AbortSignal;
  [Symbol.asyncIterator]?(): AsyncIterableIterator<Uint8Array | Buffer | string>;
  readonly body?: unknown;
  readonly rawBody?: unknown;
}

export interface VercelServerResponseLike {
  statusCode: number;
  statusMessage?: string;
  readonly headersSent?: boolean;
  readonly writableEnded?: boolean;
  readonly destroyed?: boolean;
  setHeader(name: string, value: string | readonly string[]): unknown;
  write(chunk: unknown): unknown;
  end(chunk?: unknown): unknown;
  once?(event: string, listener: (...args: unknown[]) => void): unknown;
}

