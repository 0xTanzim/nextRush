export interface BunGlobal {
  readonly version: string;
  spawn(
    cmd: readonly string[],
    options: {
      readonly cwd?: string;
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly stdio?: readonly ('inherit' | 'pipe' | 'ignore')[];
    }
  ): {
    readonly exited: Promise<number>;
    kill(signal?: number): void;
  };
  build(options: {
    readonly entrypoints: readonly string[];
    readonly outdir: string;
    readonly target: 'bun' | 'node' | 'browser';
    readonly sourcemap: 'external' | 'none' | 'inline';
    readonly minify: boolean;
  }): Promise<{
    readonly success: boolean;
    readonly logs: readonly { readonly message: string }[];
  }>;
}

export function getBunGlobal(): BunGlobal {
  return (globalThis as unknown as { Bun: BunGlobal }).Bun;
}

export interface DenoFileInfo {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
}

export interface DenoGlobal {
  readonly version: { readonly deno: string };
  readonly args: readonly string[];
  readonly env: { readonly get: (name: string) => string | undefined; readonly toObject: () => Record<string, string> };
  stat(path: string): Promise<DenoFileInfo>;
  statSync(path: string): DenoFileInfo;
  readTextFile(path: string): Promise<string>;
  readTextFileSync(path: string): string;
  writeTextFile(
    path: string,
    content: string,
    options?: { readonly createNew?: boolean; readonly mode?: number },
  ): Promise<void>;
  mkdir(path: string, options?: { readonly recursive?: boolean }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  remove(path: string): Promise<void>;
  cwd(): string;
  exit(code: number): never;
  addSignalListener(signal: string, handler: () => void): void;
  Command: new (
    command: string,
    options: {
      readonly args?: readonly string[];
      readonly cwd?: string;
      readonly env?: Readonly<Record<string, string>>;
      readonly stdin?: 'inherit' | 'piped' | 'null';
      readonly stdout?: 'inherit' | 'piped' | 'null';
      readonly stderr?: 'inherit' | 'piped' | 'null';
    }
  ) => {
    spawn(): {
      readonly status: Promise<{ readonly success: boolean; readonly code: number }>;
      kill(signal?: string): void;
    };
  };
}

export function getDenoGlobal(): DenoGlobal {
  return (globalThis as unknown as { Deno: DenoGlobal }).Deno;
}
