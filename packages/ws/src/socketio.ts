import type { RealtimeHub, SocketClient } from './index.js';

export interface SocketIoSocketLike {
  readonly id: string;
  emit(event: string, payload: unknown): void;
  join(room: string): void;
  leave(room: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  onAny?(listener: (event: string, ...args: unknown[]) => void): void;
}

export interface SocketIoServerLike {
  on(event: 'connection', listener: (socket: SocketIoSocketLike) => void): void;
  to(room: string): { emit(event: string, payload: unknown): void };
  close(cb?: () => void): void;
}

/**
 * Bridges a Socket.io Server instance directly onto SpireJS's RealtimeHub so
 * existing socket.io-client frontends work seamlessly with @WebSocketGateway() / @SubscribeMessage().
 */
export function attachSocketIo(io: SocketIoServerLike, hub: RealtimeHub): void {
  io.on('connection', (rawSocket) => {
    const joinedRooms = new Set<string>();

    const client: SocketClient = {
      id: rawSocket.id,
      emit(event, payload) {
        rawSocket.emit(event, payload);
      },
      join(room) {
        joinedRooms.add(room);
        rawSocket.join(room);
        hub.joinRoom(room, client);
      },
      leave(room) {
        joinedRooms.delete(room);
        rawSocket.leave(room);
        hub.leaveRoom(room, client);
      },
    };

    const routeEvent = (event: string, payload: unknown, ack?: unknown) => {
      void Promise.resolve(hub.dispatchEvent(client, event, payload))
        .then((res) => {
          if (typeof ack === 'function') (ack as (val: unknown) => void)(res);
        })
        .catch((err) => {
          if (typeof ack === 'function') {
            (ack as (val: unknown) => void)({
              error: err instanceof Error ? err.message : 'Socket error',
            });
          }
        });
    };

    if (typeof rawSocket.onAny === 'function') {
      rawSocket.onAny((event, payload, ack) => {
        routeEvent(event, payload, ack);
      });
    } else {
      for (const event of hub.registeredEvents()) {
        rawSocket.on(event, (payload, ack) => {
          routeEvent(event, payload, ack);
        });
      }
    }

    rawSocket.on('disconnect', () => {
      for (const room of joinedRooms) {
        hub.leaveRoom(room, client);
      }
      joinedRooms.clear();
    });
  });
}
