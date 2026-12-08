export * from './socketio.js';

export interface SocketClient {
  readonly id: string;
  emit(event: string, payload: unknown): void;
  join(room: string): void;
  leave(room: string): void;
}

export interface SocketHandlerDef {
  event: string;
  handler: (client: SocketClient, payload: unknown) => unknown | Promise<unknown>;
}

/**
 * Runtime-agnostic real-time room & event hub.
 * Works natively in-memory for tests and bridges seamlessly to Socket.io or Bun WebSockets.
 */
export class RealtimeHub {
  private readonly rooms = new Map<string, Set<SocketClient>>();
  private readonly handlers = new Map<string, SocketHandlerDef['handler']>();

  registerHandler(event: string, handler: SocketHandlerDef['handler']): void {
    this.handlers.set(event, handler);
  }

  registeredEvents(): string[] {
    return Array.from(this.handlers.keys());
  }

  joinRoom(room: string, client: SocketClient): void {
    let members = this.rooms.get(room);
    if (!members) {
      members = new Set();
      this.rooms.set(room, members);
    }
    members.add(client);
  }

  leaveRoom(room: string, client: SocketClient): void {
    this.rooms.get(room)?.delete(client);
  }

  emitToRoom(room: string, event: string, payload: unknown): number {
    const members = this.rooms.get(room);
    if (!members) return 0;
    for (const client of members) {
      client.emit(event, payload);
    }
    return members.size;
  }

  async dispatchEvent(client: SocketClient, event: string, payload: unknown): Promise<unknown> {
    const handler = this.handlers.get(event);
    if (!handler) return undefined;
    return handler(client, payload);
  }
}
