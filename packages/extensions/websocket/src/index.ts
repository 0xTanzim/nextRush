import { WebSocketServer } from './server';
import type { WebSocketOptions } from './types';
import type { Extension, ExtensionContext } from '@nextrush/types';

export function createWebSocket(options: WebSocketOptions = {}): WebSocketServer {
  return new WebSocketServer(options);
}

export function createWebSocketExtension(
  options?: WebSocketOptions
): Extension<{ wss: WebSocketServer }> {
  const wss = new WebSocketServer(options);

  return {
    name: 'websocket',
    setup(ctx: ExtensionContext): void {
      ctx.decorate('wss', wss);
    },
    destroy(): void {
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
