/**
 * Branded (nominal) ID types — structurally still strings at runtime, but
 * distinct at the type level so the compiler refuses to substitute one ID
 * for another. Catches `walletId` ↔ `userId` ↔ `orderId` mix-ups at compile
 * time.
 *
 * Construction is intentionally explicit through the `brand*` helpers below.
 * In tRPC routers, brand at the boundary (Zod input → handler) and pass the
 * branded type into service functions.
 *
 * ### Usage
 *
 * Type a function parameter as the branded form:
 *
 *     async function getWallet(walletId: WalletId, userId: UserId) { ... }
 *
 * Callers must brand strings explicitly:
 *
 *     const wallet = await getWallet(brandWalletId(input.walletId), brandUserId(ctx.user.id));
 *
 * The compiler now refuses:
 *
 *     getWallet(input.userId, input.walletId);  // type error: argument order swapped
 *     getWallet('abc', 'def');                  // type error: raw string ≠ WalletId
 *
 * ### Migration strategy
 *
 * The brand is **structurally compatible with `string`** (it's `string & {...}`),
 * which means existing string-typed call sites continue to compile. Migrate
 * incrementally:
 *
 *   1. Promote a service function's parameter from `string` to `WalletId`.
 *   2. Fix the call sites the type-checker flags by wrapping in `brandWalletId()`.
 *   3. Promote the next service.
 *
 * Best place to brand is at boundaries: tRPC handlers (right after Zod validation),
 * DB query functions (input), and event payloads (constructor).
 */

declare const brand: unique symbol;




export {};
