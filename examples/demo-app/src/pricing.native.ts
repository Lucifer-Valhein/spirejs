import { NativeService } from '@spire-ts/core';
import type { IPricingEngine } from './contracts.js';

/**
 * Polyglot binding: registers the compiled Rust WASM binary as a first-class
 * injectable provider for `IPricingEngine` in SpireJS's AOT DI container.
 */
@NativeService({ wasm: './native/pricing_engine.wasm' })
export abstract class RustPricingEngine implements IPricingEngine {
  abstract calculate_fee_cents(priceCents: number, feeBps: number): number;
  abstract calculate_payout_cents(priceCents: number, feeBps: number): number;
}
