declare global {
  interface DenoServeInit {
    port?: number;
    hostname?: string;
    signal?: AbortSignal;
    handler: (request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>;
    onListen?: (params: { port: number; hostname: string }) => void;
    onError?: (error: unknown) => Response | Promise<Response>;
    cert?: string;
    key?: string;
    reusePort?: boolean;
  }

  interface DenoServeHandlerInfo {
    remoteAddr: { hostname: string; port: number };
  }

  interface DenoServer {
    finished: Promise<void>;
    ref(): void;
    unref(): void;
    shutdown(): Promise<void>;
    addr: { port: number; hostname: string };
  }

  interface DenoNamespace {
    serve(options: DenoServeInit): DenoServer;
    version: { deno: string };
  }

  var Deno: DenoNamespace;
}

export {};
