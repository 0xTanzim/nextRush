declare module '@std/expect' {
  interface ExpectMatcher {
    readonly not: ExpectMatcher;
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toMatchObject(expected: Record<string, unknown>): void;
  }
  export function expect(actual: unknown): ExpectMatcher;
}

declare namespace Deno {
  interface TcpConn {
    read(p: Uint8Array): Promise<number | null>;
    write(p: Uint8Array): Promise<number>;
    close(): void;
  }
}

interface DenoNamespace {
  test(name: string, fn: () => void | Promise<void>): void;
  connect(options: { hostname: string; port: number }): Promise<Deno.TcpConn>;
}
