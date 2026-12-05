export class ClsError extends Error {
  readonly code: string;

  constructor(message: string, code = 'CLS_ERROR') {
    super(message);
    this.name = 'ClsError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ClsUnsupportedRuntimeError extends ClsError {
  constructor() {
    super(
      'AsyncLocalStorage is unavailable in this runtime. Enable "nodejs_compat" on Cloudflare Workers or use explicit Scope.REQUEST DI (@Service({ scope: "request" })) instead.',
      'CLS_UNSUPPORTED_RUNTIME',
    );
    this.name = 'ClsUnsupportedRuntimeError';
  }
}

export class ClsContextNotActiveError extends ClsError {
  readonly key: string;

  constructor(key: PropertyKey) {
    const label = String(key);
    super(
      `Cannot read CLS key "${label}" outside an active request context. Mount clsMiddleware(store) before routes or wrap execution in store.run(initial, fn).`,
      'CLS_CONTEXT_NOT_ACTIVE',
    );
    this.name = 'ClsContextNotActiveError';
    this.key = label;
  }
}
