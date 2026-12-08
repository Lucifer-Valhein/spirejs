import { SubscribeMessage, WebSocketGateway } from '@spirejs/core';
import { RealtimeHub, type SocketClient } from '@spirejs/ws';

@WebSocketGateway({ namespace: '/orders' })
export class OrdersGateway {
  constructor(private readonly hub: RealtimeHub) {}

  @SubscribeMessage('join-store')
  handleJoinStore(client: SocketClient, payload: { storeId: number }): { joined: string } {
    const room = `store:${payload.storeId}`;
    this.hub.joinRoom(room, client);
    return { joined: room };
  }
}
