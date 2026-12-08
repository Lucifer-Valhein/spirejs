import { SubscribeMessage, WebSocketGateway } from '@spire-ts/core';
import { RealtimeHub, type SocketClient } from '@spire-ts/ws';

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
