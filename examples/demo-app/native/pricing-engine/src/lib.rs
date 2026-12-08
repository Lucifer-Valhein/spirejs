//! Polyglot Rust service compiled to WebAssembly and injected directly
//! into SpireJS's TypeScript DI container via the `IPricingEngine` interface.

/// Calculates consignment platform fee in cents given price in cents and fee in basis points (e.g. 1500 = 15%).
#[no_mangle]
pub extern "C" fn calculate_fee_cents(price_cents: i32, fee_bps: i32) -> i32 {
    if price_cents <= 0 || fee_bps <= 0 {
        return 0;
    }
    let fee = ((price_cents as i64) * (fee_bps as i64) + 5_000) / 10_000;
    fee as i32
}

/// Calculates net consignor payout in cents after deducting platform commission.
#[no_mangle]
pub extern "C" fn calculate_payout_cents(price_cents: i32, fee_bps: i32) -> i32 {
    let fee = calculate_fee_cents(price_cents, fee_bps);
    price_cents.saturating_sub(fee)
}
