import type {
  SandboxRunResult,
  WorkerRequestMessage,
  WorkerResponseMessage,
} from './contracts';
import {
  checkBlockedImports,
  createLogCapture,
  createSandboxFetchGuard,
  executeSandboxApp,
  type SandboxAppLike,
  type SandboxAxLike,
  type ToFetchHandlerFn,
} from './runner';

interface EsbuildTransformResult {
  readonly code: string;
}

interface EsbuildBrowserLike {
  initialize(options: { wasmURL: string; worker: boolean }): Promise<void>;
  transform(
    input: string,
    options: {
      loader: 'ts';
      format: 'esm';
      target: 'es2022';
      tsconfigRaw: {
        compilerOptions: {
          experimentalDecorators: boolean;
          useDefineForClassFields: boolean;
        };
      };
    },
  ): Promise<EsbuildTransformResult>;
}

const MODULE_FILE_MAP: Readonly<Record<string, string>> = {
  nextrush: 'nextrush.mjs',
  'nextrush/fetch': 'nextrush-fetch.mjs',
  'nextrush/ax': 'nextrush-ax.mjs',
  'nextrush/class': 'nextrush-class.mjs',
  '@nextrush/core/compiler': 'nextrush-compiler.mjs',
  '@nextrush/errors': 'nextrush-errors.mjs',
  '@nextrush/cors': 'nextrush-cors.mjs',
  '@nextrush/helmet': 'nextrush-helmet.mjs',
  '@nextrush/rate-limit': 'nextrush-rate-limit.mjs',
  '@nextrush/request-id': 'nextrush-request-id.mjs',
  '@nextrush/validation': 'nextrush-validation.mjs',
  '@nextrush/health': 'nextrush-health.mjs',
};

const REWRITE_SPEC_RE =
  /((?:import|export)\s+(?:[\s\S]*?\s+from\s+)?|import\s*\(\s*)(['"])([^'"]+)\2/g;

const workerScope = globalThis as unknown as {
  location: { href: string; origin?: string };
  fetch: typeof globalThis.fetch;
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
  postMessage: (message: WorkerResponseMessage) => void;
};

const originalFetch = workerScope.fetch.bind(globalThis);
const sandboxBaseUrl = new URL('./', workerScope.location.href).href;
const wasmUrl = new URL('esbuild.wasm', sandboxBaseUrl).href;

let esbuildReady: Promise<EsbuildBrowserLike> | null = null;
let runtimeReady: Promise<{ toFetchHandler?: ToFetchHandlerFn; ax?: SandboxAxLike }> | null = null;

function sandboxUrl(file: string): string {
  return new URL(file, sandboxBaseUrl).href;
}

async function ensureEsbuild(): Promise<EsbuildBrowserLike> {
  if (!esbuildReady) {
    esbuildReady = (async () => {
      const esbuildUrl: string = sandboxUrl('esbuild-browser.mjs');
      const mod = (await import(/* turbopackIgnore: true */ esbuildUrl)) as
        | EsbuildBrowserLike
        | { default: EsbuildBrowserLike };
      const esbuild = 'initialize' in mod ? mod : mod.default;
      const prevFetch = workerScope.fetch;
      workerScope.fetch = originalFetch;
      try {
        await esbuild.initialize({ wasmURL: wasmUrl, worker: false });
      } finally {
        workerScope.fetch = prevFetch;
      }
      return esbuild;
    })();
  }
  return esbuildReady;
}

async function ensureRuntime(): Promise<{ toFetchHandler?: ToFetchHandlerFn; ax?: SandboxAxLike }> {
  if (!runtimeReady) {
    runtimeReady = (async () => {
      const compilerUrl: string = sandboxUrl('nextrush-compiler.mjs');
      const fetchUrl: string = sandboxUrl('nextrush-fetch.mjs');
      const axUrl: string = sandboxUrl('nextrush-ax.mjs');
      await import(/* turbopackIgnore: true */ compilerUrl);
      const [fetchMod, axMod] = await Promise.all([
        import(/* turbopackIgnore: true */ fetchUrl) as Promise<{ toFetchHandler?: ToFetchHandlerFn }>,
        import(/* turbopackIgnore: true */ axUrl) as Promise<SandboxAxLike>,
      ]);
      return { toFetchHandler: fetchMod.toFetchHandler, ax: axMod };
    })();
  }
  return runtimeReady;
}

workerScope.fetch = createSandboxFetchGuard();

function isSandboxApp(value: unknown): value is SandboxAppLike {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { fetch?: unknown; handle?: unknown; ready?: unknown; use?: unknown };
  return (
    typeof candidate.fetch === 'function' ||
    typeof candidate.handle === 'function' ||
    (typeof candidate.use === 'function' && typeof candidate.ready === 'function')
  );
}

function rewriteImports(jsCode: string): { code: string; unknown?: string } {
  let unknown: string | undefined;
  const rewritten = jsCode.replace(
    REWRITE_SPEC_RE,
    (full, prefix: string, quote: string, spec: string) => {
      if (spec.startsWith('http://') || spec.startsWith('https://') || spec.startsWith('blob:') || spec.startsWith('./') || spec.startsWith('/')) {
        return full;
      }
      const file = MODULE_FILE_MAP[spec];
      if (!file) {
        if (!unknown) unknown = spec;
        return full;
      }
      return `${prefix}${quote}${sandboxUrl(file)}${quote}`;
    },
  );
  return { code: rewritten, unknown };
}

function makeFailureResult(compileError: string): SandboxRunResult {
  return {
    ok: false,
    status: 0,
    statusText: 'Compile Error',
    headers: {},
    body: '',
    contentType: 'text/plain',
    durationMs: 0,
    traceEvents: [],
    logs: [],
    compileError,
  };
}

workerScope.onmessage = async (event: MessageEvent<WorkerRequestMessage>) => {
  if (event.origin !== '' && event.origin !== workerScope.location.origin) {
    return;
  }
  const msg = event.data;
  if (msg.type === 'reset') {
    workerScope.postMessage({ type: 'reset-ok' });
    return;
  }

  const violations = checkBlockedImports(msg.code);
  if (violations.length > 0) {
    const first = violations[0];
    workerScope.postMessage({
      type: 'result',
      id: msg.id,
      result: makeFailureResult(
        `Blocked import "${first.specifier}": ${first.reason} Fix: ${first.fix}`,
      ),
    });
    return;
  }

  const startedAt = performance.now();
  const capture = createLogCapture(startedAt);
  const originalConsole = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };
  console.log = (...args: unknown[]) => capture.push('log', args);
  console.info = (...args: unknown[]) => capture.push('info', args);
  console.warn = (...args: unknown[]) => capture.push('warn', args);
  console.error = (...args: unknown[]) => capture.push('error', args);

  try {
    const [esbuild, runtimeMod] = await Promise.all([ensureEsbuild(), ensureRuntime()]);
    const transformed = await esbuild.transform(msg.code, {
      loader: 'ts',
      format: 'esm',
      target: 'es2022',
      tsconfigRaw: {
        compilerOptions: {
          experimentalDecorators: true,
          useDefineForClassFields: false,
        },
      },
    });

    const rewritten = rewriteImports(transformed.code);
    if (rewritten.unknown) {
      const supported = Object.keys(MODULE_FILE_MAP).join(', ');
      workerScope.postMessage({
        type: 'result',
        id: msg.id,
        result: {
          ...makeFailureResult(
            `Module "${rewritten.unknown}" is not preloaded in the browser playground. Available modules: ${supported}.`,
          ),
          logs: capture.logs,
        },
      });
      return;
    }

    const blob = new Blob([rewritten.code], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    let mod: { default?: unknown; app?: unknown };
    try {
      mod = (await import(/* turbopackIgnore: true */ url)) as {
        default?: unknown;
        app?: unknown;
      };
    } finally {
      URL.revokeObjectURL(url);
    }

    const app = isSandboxApp(mod.default)
      ? mod.default
      : isSandboxApp(mod.app)
        ? mod.app
        : null;
    if (!app) {
      workerScope.postMessage({
        type: 'result',
        id: msg.id,
        result: {
          ...makeFailureResult(
            'Export your NextRush app with `export default app` or `export const app = createApp()`.',
          ),
          logs: capture.logs,
        },
      });
      return;
    }

    const result = await executeSandboxApp({
      app,
      toFetchHandler: runtimeMod.toFetchHandler,
      ax: runtimeMod.ax,
      request: msg.request,
      production: msg.production,
      logs: capture.logs,
    });
    workerScope.postMessage({ type: 'result', id: msg.id, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({
      type: 'result',
      id: msg.id,
      result: {
        ...makeFailureResult(message),
        logs: capture.logs,
      },
    });
  } finally {
    console.log = originalConsole.log;
    console.info = originalConsole.info;
    console.warn = originalConsole.warn;
    console.error = originalConsole.error;
  }
};
