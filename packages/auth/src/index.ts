import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { UnauthorizedError, type CanActivate, type ExecutionContext } from '@spire-ts/core';

/**
 * Pluggable authentication adapter contract.
 * Implement this interface to connect BetterAuth, Clerk, Auth0, Supabase Auth, or custom sessions.
 */
export interface AuthAdapter<TUser = Record<string, unknown>> {
  verifyRequest(context: ExecutionContext): Promise<TUser | null> | TUser | null;
}

export interface JwtSignOptions {
  /** Expiration duration in seconds (default: 3600 = 1 hour). */
  expiresInSec?: number;
  issuer?: string;
  subject?: string;
}

export interface JwtClaims {
  iat: number;
  exp: number;
  iss?: string;
  sub?: string;
  [key: string]: unknown;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Zero-dependency RFC 7519 HS256 JWT service built strictly on native `node:crypto`.
 * Works identically on Node 22 and Bun with zero external dependencies.
 */
export class JwtService {
  constructor(private readonly secret: string) {
    if (!secret || secret.length < 16) {
      throw new Error('[SpireJS Auth] JWT secret must be at least 16 characters.');
    }
  }

  sign<T extends Record<string, unknown>>(payload: T, options: JwtSignOptions = {}): string {
    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + (options.expiresInSec ?? 3600);
    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const claims: Record<string, unknown> = {
      ...payload,
      iat: nowSec,
      exp: expSec,
      ...(options.issuer ? { iss: options.issuer } : {}),
      ...(options.subject ? { sub: options.subject } : {}),
    };
    const body = base64UrlEncode(JSON.stringify(claims));
    const sig = createHmac('sha256', this.secret).update(`${header}.${body}`).digest();
    return `${header}.${body}.${base64UrlEncode(sig)}`;
  }

  verify<T extends Record<string, unknown> = JwtClaims>(token: string): T {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedError('Malformed JWT token');
    }
    const [headerB64, bodyB64, sigB64] = parts as [string, string, string];
    const expectedSig = createHmac('sha256', this.secret)
      .update(`${headerB64}.${bodyB64}`)
      .digest();
    const providedSig = base64UrlDecode(sigB64);

    if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
      throw new UnauthorizedError('Invalid JWT signature');
    }

    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string };
    if (header.alg !== 'HS256') {
      throw new UnauthorizedError('Unsupported JWT algorithm');
    }

    const claims = JSON.parse(base64UrlDecode(bodyB64).toString('utf8')) as JwtClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof claims.exp === 'number' && nowSec >= claims.exp) {
      throw new UnauthorizedError('JWT token expired');
    }

    return claims as unknown as T;
  }
}

/**
 * Built-in Bearer JWT AuthAdapter + Guard factory.
 */
export class BearerJwtAuthAdapter<TUser extends Record<string, unknown> = JwtClaims>
  implements AuthAdapter<TUser>
{
  constructor(private readonly jwt: JwtService) {}

  verifyRequest(context: ExecutionContext): TUser | null {
    const header = context.headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    if (!token) return null;
    return this.jwt.verify<TUser>(token);
  }
}

export function createAuthGuard<TUser = Record<string, unknown>>(
  adapter: AuthAdapter<TUser>,
  stateKey = 'user',
): CanActivate {
  return {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const user = await adapter.verifyRequest(context);
      if (!user) {
        throw new UnauthorizedError('Authentication required');
      }
      context.state.set(stateKey, user);
      return true;
    },
  };
}

/**
 * Zero-dependency scrypt password hasher (no bcrypt native addon compilation needed).
 */
export const PasswordHasher = {
  hash(password: string): string {
    const salt = randomBytes(16).toString('hex');
    const derived = scryptSync(password, salt, 32).toString('hex');
    return `scrypt$${salt}$${derived}`;
  },

  verify(password: string, encoded: string): boolean {
    const parts = encoded.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, storedHex] = parts as [string, string, string];
    const derived = scryptSync(password, salt, 32);
    const stored = Buffer.from(storedHex, 'hex');
    if (derived.length !== stored.length) return false;
    return timingSafeEqual(derived, stored);
  },
};
