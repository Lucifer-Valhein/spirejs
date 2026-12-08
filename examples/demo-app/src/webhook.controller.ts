import { createHmac, timingSafeEqual } from 'node:crypto';
import { Controller, Post, UnauthorizedError } from '@spire-ts/core';
import { ConfigService } from '@spire-ts/config';
import type { Headers, RawBody } from '@spire-ts/http';

export interface WebhookAck {
  verified: boolean;
  bytes: number;
}

@Controller('/webhooks')
export class WebhookController {
  constructor(private readonly config: ConfigService) {}

  @Post('/shopify')
  async handleShopify(
    raw: RawBody,
    headers: Headers<{ 'x-shopify-hmac-sha256'?: string }>,
  ): Promise<WebhookAck> {
    const secret = this.config.get('SHOPIFY_WEBHOOK_SECRET', 'test-shopify-secret');
    const provided = headers['x-shopify-hmac-sha256'] ?? '';
    const expected = createHmac('sha256', secret).update(raw).digest('base64');

    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedError('Invalid Shopify webhook HMAC signature');
    }
    return { verified: true, bytes: raw.length };
  }
}
