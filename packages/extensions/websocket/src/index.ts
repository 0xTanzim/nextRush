import { bindWebSocketServerApp, WebSocketServer } from './server';
import type { WebSocketOptions } from './types';
import type { Extension, ExtensionContext } from '@nextrush/types';

export function createWebSocket(options: WebSocketOptions = {}): WebSocketServer {
  return new WebSocketServer(options);
}

function extractCapabilitiesHost(raw: unknown): WebSocketOptions['app'] {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as { capabilities?: { get?: unknown } }).capabilities?.get === 'function'
  ) {
    return raw;
  }
  return undefined;
}

export function createWebSocketExtension(
  options?: WebSocketOptions
): Extension<{ wss: WebSocketServer }> {
  const wss = new WebSocketServer(options);
  const hasExplicitApp = options?.app !== undefined;
  let boundToContext = false;

  return {
    name: 'websocket',
    setup(ctx: ExtensionContext): void {
      if (!hasExplicitApp) {
        const host = extractCapabilitiesHost(ctx.app);
        if (host !== undefined) {
          bindWebSocketServerApp(wss, host);
          boundToContext = true;
        }
      }
      ctx.decorate('wss', wss);
    },
    destroy(): void {
      if (boundToContext) {
        bindWebSocketServerApp(wss, undefined);
        boundToContext = false;
      }
      wss.close();
    },
  };
}

export type {
    WebSocketOptions, WSConnection,
    WSHandler,
    WSMiddleware,
    WSRoute
} from './types';

export {
    DEFAULT_MAX_ROOMS_PER_CONNECTION,
    DEFAULT_WS_OPTIONS,
    MAX_ROOM_NAME_LENGTH,
    WS_READY_STATE_OPEN
} from './types';

export { Connection } from './connection';
export { MaxRoomsExceededError, RoomManager } from './room-manager';
export { WebSocketServer } from './server';
