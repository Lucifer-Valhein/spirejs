import { Controller, Get, Meta, Post, UseGuards, UseInterceptors } from '@spire-ts/core';
import type { Body, Context, Params, Query } from '@spire-ts/http';
import { ApiKeyGuard } from './auth.guard.js';
import { AuditInterceptor } from './audit.interceptor.js';
import type { CreateOrderInput, Currency, IOrderService, OrderRecord } from './contracts.js';

export interface ActorInfo {
  actor: string;
  permissions: string[];
}

@Controller('/orders')
@UseInterceptors(AuditInterceptor)
export class OrderController {
  constructor(private readonly orders: IOrderService) {}

  @Get('/secure/whoami')
  @UseGuards(ApiKeyGuard)
  @Meta({ permissions: ['orders.read'], agentType: 'store-admin' })
  async whoAmI(ctx: Context): Promise<ActorInfo> {
    return {
      actor: String(ctx.state.get('actor') ?? 'unknown'),
      permissions: (ctx.metadata['permissions'] as string[]) ?? [],
    };
  }

  @Get('/')
  async list(query: Query<{ currency?: Currency }>): Promise<OrderRecord[]> {
    return this.orders.listOrders(query.currency);
  }

  @Get('/:id')
  async getById(params: Params<{ id: number }>): Promise<OrderRecord> {
    return this.orders.getOrder(params.id);
  }

  @Post('/')
  async create(body: Body<CreateOrderInput>): Promise<OrderRecord> {
    return this.orders.createOrder(body);
  }
}
