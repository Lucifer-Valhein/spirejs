import { Guard, UnauthorizedError, type CanActivate, type ExecutionContext } from '@spire-ts/core';
import { ConfigService } from '@spire-ts/config';

@Guard()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get('API_KEY', 'dev-secret-key');
    const provided = context.headers['x-api-key'];
    if (provided !== expected) {
      throw new UnauthorizedError('Invalid or missing x-api-key header');
    }
    context.state.set('actor', 'merchant-admin');
    return true;
  }
}
