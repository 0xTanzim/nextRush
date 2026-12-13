import type {
  HttpMethod,
  Middleware,
  RouteMetadata,
  SourceOrigin,
} from '@nextrush/types';

export interface RouterMountRecord {
  readonly prefix: string;
  readonly middlewareCount: number;
  readonly childrenCount: number;
  readonly origin?: SourceOrigin;
}

export interface RouteGroupRecord {
  readonly prefix: string;
  readonly middlewareCount: number;
  readonly origin?: SourceOrigin;
}

export interface RouteRegistrationRecord {
  readonly method: HttpMethod | '*';
  readonly path: string;
  readonly mountPrefix?: string;
  readonly groupPrefix?: string;
  readonly middleware: readonly Middleware[];
  readonly metadata?: RouteMetadata;
  readonly origin?: SourceOrigin;
}

export interface RouterLedgerSnapshot {
  readonly prefix: string;
  readonly caseSensitive: boolean;
  readonly strict: boolean;
  readonly decode?: boolean;
  readonly routerMiddleware: readonly Middleware[];
  readonly mounts: readonly RouterMountRecord[];
  readonly groups: readonly RouteGroupRecord[];
  readonly registrations: readonly RouteRegistrationRecord[];
}

export function captureSourceOrigin(): SourceOrigin | undefined {
  const stack = new Error().stack;
  if (!stack) return undefined;
  const lines = stack.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (
      !line ||
      line.includes('packages/router/src/') ||
      line.includes('packages/router/dist/') ||
      line.includes('@nextrush/router')
    ) {
      continue;
    }
    const match = /\(([^()]+):(\d+):(\d+)\)\s*$/.exec(line) ?? /at\s+([^()\s]+):(\d+):(\d+)\s*$/.exec(line);
    if (match?.[1] && match[2] && match[3]) {
      return {
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
      };
    }
  }
  return undefined;
}
