# MarketMind Backend

Backend server for MarketMind trading platform, built with Fastify, tRPC, and PostgreSQL.

## Architecture

- **Framework:** Fastify 5.12.5
- **API:** tRPC 11.19.0 (type-safe RPC)
- **Database:** PostgreSQL 17 + TimescaleDB 2.23.1
- **ORM:** Drizzle ORM 0.45.3
- **Authentication:** Argon2 password hashing + session-based auth
- **Trading:** Binance SDK 3.6.5

## Directory Structure

```
apps/backend/
├── src/
│   ├── db/
│   │   ├── client.ts           # PostgreSQL connection
│   │   ├── schema/             # Database schema
│   │   └── migrations/         # SQL migrations
│   ├── routers/
│   │   ├── health.ts           # Health check endpoints
│   │   ├── auth.ts             # Authentication
│   │   ├── wallet/             # Wallet management
│   │   ├── trading/            # Orders, positions and executions
│   │   └── futures-trading/    # Futures positions, close and reverse
│   ├── services/
│   │   ├── auth.ts             # Password hashing, session management
│   │   └── encryption.ts       # API key encryption (AES-256-CBC)
│   ├── trpc/
│   │   ├── index.ts            # tRPC instance
│   │   ├── context.ts          # Request context
│   │   └── router.ts           # Main router
│   ├── env.ts                  # Environment validation
│   └── index.ts                # Server entry point
├── scripts/                    # CLI & maintenance scripts (debug/, trading/, backtest/, maintenance/, …)
└── types.ts                    # Type exports
```

## Setup

### Prerequisites

1. **PostgreSQL 17** (the repo's compose service, pinned `timescale/timescaledb:2.23.1-pg17`)
   ```bash
   docker compose up -d postgres
   ```

2. **Environment Variables**
   ```bash
   cp .env.example .env
   # Edit .env with your credentials
   ```

3. **Database Setup**
   ```bash
   # Creates the schema from src/db/migrations
   pnpm --filter @marketmind/backend db:migrate
   ```

4. **Install Dependencies**
   ```bash
   # From project root
   pnpm install
   ```

### Development

```bash
# Start backend server (from project root)
pnpm --filter @marketmind/backend dev

# Or from backend directory
cd apps/backend
pnpm dev

# Server starts on http://localhost:3001
# tRPC endpoint: http://localhost:3001/trpc
```

### Database Migrations

The Drizzle schema in `src/db/schema/` is the source of truth. `src/db/migrations/` starts from one baseline (`0000_baseline`) generated from it; every schema change adds a journal entry with `db:generate`. The packaged desktop app runs the same migrations at boot (`MM_RUN_MIGRATIONS=true`), and the backend tests build their database from them.

```bash
# Generate a migration from a schema change
pnpm --filter @marketmind/backend db:generate

# Apply pending migrations
pnpm --filter @marketmind/backend db:migrate

# Record the baseline as applied on a database that predates it (run once)
pnpm --filter @marketmind/backend db:mark-baseline

# Studio (GUI)
pnpm --filter @marketmind/backend db:studio
```

## API Reference

### Health Router

```typescript
// Check server health
trpc.health.check.useQuery()
// Returns: { status: 'ok', timestamp: string, version: string }

// Ping with optional message
trpc.health.ping.useQuery({ message: 'Hello' })
// Returns: { pong: true, echo: string }
```

### Auth Router

```typescript
// Register new user
trpc.auth.register.useMutation({
  email: 'user@example.com',
  password: 'SecurePassword123'
})

// Login
trpc.auth.login.useMutation({
  email: 'user@example.com',
  password: 'SecurePassword123'
})

// Get current user (requires authentication)
trpc.auth.me.useQuery()

// Logout
trpc.auth.logout.useMutation()
```

### Wallet Router

All wallet endpoints require authentication.

```typescript
// List all wallets
trpc.wallet.list.useQuery()

// Get wallet by ID
trpc.wallet.getById.useQuery({ id: 'wallet-id' })

// Create a paper wallet
trpc.wallet.createPaper.useMutation({ name: 'My Paper Wallet' })

// Create an exchange wallet. The wallet type alone decides whether orders are
// real: 'live' and 'testnet' trade on that exchange account, paper simulates.
trpc.wallet.create.useMutation({
  name: 'My Binance Wallet',
  walletType: 'testnet', // 'live' | 'testnet', default 'testnet'
  marketType: 'FUTURES', // 'SPOT' | 'FUTURES', default 'FUTURES'
  exchange: 'BINANCE', // default
  apiKey: 'your_api_key',
  apiSecret: 'your_api_secret'
})
// A Binance futures wallet is refused when the account cannot trade, is in
// Hedge Mode or Multi-Assets Mode, or (live) the key has no futures permission.

// Update wallet
trpc.wallet.update.useMutation({
  id: 'wallet-id',
  name: 'Updated Name', // optional
  isActive: false // optional; stops the wallet's auto-trading
})

// Delete wallet
trpc.wallet.delete.useMutation({ id: 'wallet-id' })
// A live wallet with open trades or resting orders is refused. If Binance
// refuses its key, send leaveExchangePositionsOpen: true to delete it.

// Sync balance with Binance
trpc.wallet.syncBalance.useMutation({ id: 'wallet-id' })

// Test Binance connection
trpc.wallet.testConnection.useQuery({ id: 'wallet-id' })
```

### Trading Router

All trading endpoints require authentication.

```typescript
// List all orders
trpc.trading.getOrders.useQuery({ walletId: 'wallet-id' })

// Get order by ID
trpc.trading.getOrderById.useQuery({ walletId: 'wallet-id', orderId: '123' })

// Create order
trpc.trading.createOrder.useMutation({
  walletId: 'wallet-id',
  symbol: 'BTCUSDT',
  side: 'BUY',
  type: 'LIMIT',
  quantity: '0.001', // or percent with referencePrice
  price: '45000',
  marketType: 'FUTURES', // default; must match the wallet
  stopLoss: '44000', // optional; on a live spot wallet both rest on the exchange as an OCO
  takeProfit: '50000', // optional; on a live spot wallet both rest on the exchange as an OCO
  protectionMode: 'OCO' // 'OCO' | 'INDEPENDENT', default 'OCO'
})

// Cancel order
trpc.trading.cancelOrder.useMutation({ walletId: 'wallet-id', symbol: 'BTCUSDT', orderId: '123' })

// Sync orders from Binance
trpc.trading.syncOrders.useMutation({ walletId: 'wallet-id', symbol: 'BTCUSDT' })

// List all positions
trpc.trading.getPositions.useQuery({ walletId: 'wallet-id' })

// Create position
trpc.trading.createPosition.useMutation({
  walletId: 'wallet-id',
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryPrice: '45000',
  entryQty: '0.001',
  stopLoss: '44000', // optional
  takeProfit: '50000' // optional
})

// Close position
trpc.trading.closePosition.useMutation({
  id: 'position-id',
  walletId: 'wallet-id', // optional; a position of another wallet answers not found
  exitPrice: '48000' // optional; a live or testnet wallet closes at market
})
```

## Security

### Password Hashing
- **Algorithm:** Argon2id (OWASP recommended)
- **Parameters:** 
  - Memory: 19456 KiB
  - Iterations: 2
  - Parallelism: 1

### API Key Storage
- **Encryption:** AES-256-CBC
- **Key:** `ENCRYPTION_KEY`, 32 bytes written as 64 hex characters, used as is
- **Storage:** Encrypted values in PostgreSQL

### Sessions
- **Generation:** `crypto.randomBytes(32)`
- **Storage:** Database with expiration
- **Lifetime:** 30 days
- **Transport:** HTTP-only cookies

## Testing

```bash
# Run integration tests
node apps/backend/scripts/debug/test-integration.mjs

# Manual API testing
node apps/backend/scripts/debug/test-api.mjs
```

## Frontend Integration

The backend is consumed by the Electron app using tRPC hooks:

```typescript
import { useBackendAuth } from '@/hooks/useBackendAuth';
import { useBackendWallet } from '@/hooks/useBackendWallet';
import { useBackendTrading } from '@/hooks/useBackendTrading';

// Authentication
const { login, logout, currentUser, isAuthenticated } = useBackendAuth();

// Wallets
const { wallets, createWallet, syncBalance } = useBackendWallet();

// Trading
const { orders, positions, createOrder, closePosition } = useBackendTrading(walletId);
```

## Environment Variables

```env
# Database
DATABASE_URL=postgresql://marketmind:password@localhost:5432/marketmind

# Server
PORT=3001
NODE_ENV=development

# Session
SESSION_SECRET=at-least-32-random-characters

# Encryption
ENCRYPTION_KEY=64-hex-characters
```

Optional settings the desktop app sets when it embeds the backend (see `docs/EMBEDDED_BACKEND_PLAN.md`):

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `0.0.0.0` | Interface to listen on; the desktop app uses `127.0.0.1` |
| `PORT_STRICT` | `false` | When `false`, a taken `PORT` falls back to the last used port, then `PORT+1..PORT+20`. Clients find it by probing 3001 to 3021 for `/health` answering `service: "marketmind-backend"` |
| `COOKIE_SECURE` | `true` in production | Set `false` to serve the session cookie over plain HTTP on loopback |
| `MM_EMBEDDED` | `false` | Creates the database on first run and exempts loopback from rate limits |
| `MM_RUN_MIGRATIONS` | `false` | Applies `src/db/migrations` before the server starts |
| `MM_DATA_DIR` | backend root | Parent of `logs/` and `output/` |
| `MM_STRATEGIES_DIR` | `strategies/builtin` | Built-in `.pine` strategies |
| `MM_USER_STRATEGIES_DIR` | `strategies/user` | The user's own `.pine` strategies, loaded after the built-in ones |
| `MM_MIGRATIONS_DIR` | `src/db/migrations` | Drizzle migrations folder |
| `MM_RENDERER_DIR` | unset | Serve this renderer build at `/` with an SPA fallback |

`pnpm bundle:embedded` writes the single-file bundle the desktop app ships to `dist-embedded/`.

## Logs

Everything the backend logs through `src/logging/logger.ts` goes to two places:

- **File** — `logs/app-YYYY-MM-DD.log`, one JSON object per line, one file per UTC day. It holds every level, with the whole error. A file above 50 MB continues in `app-YYYY-MM-DD.2.log`. Files older than 30 days are removed.
- **Console** — one short line per event, from `LOG_LEVEL` up. A message that repeats is printed once and then counted: the next line comes after 1, 5, 15 and 30 minutes. A different order, leg, symbol or reason is a different message and is always printed. For warnings and errors, a changed price, counter or duration alone does not make a new message.

Keys, signatures, listen keys, passwords, session tokens and the values bound to a failed database query are replaced by `[redacted]` in both.

Two other files keep their own content: `logs/binance-events/YYYY-MM-DD.log` (raw account events) and `logs/trading-engine.log` (auto-trading cycles). `LOG_LEVEL=silent` turns the shared logger off. `MM_DATA_DIR` moves the `logs/` folder.

```bash
jq -c 'select(.level == "error")' logs/app-2026-12-28.log
```

## Troubleshooting

### Database Connection Issues

```bash
# Check the compose container (pnpm dev starts it automatically)
docker compose ps postgres
docker compose logs --tail 50 postgres

# Start or restart PostgreSQL
docker compose up -d postgres
docker compose restart postgres

# Check TimescaleDB extension
docker exec marketmind-postgres psql -U marketmind -d marketmind -c "SELECT extversion FROM pg_extension WHERE extname = 'timescaledb';"
```

### Port Already in Use

```bash
# Find process using port 3001
lsof -ti:3001

# Kill the process
lsof -ti:3001 | xargs kill -9
```

### Migration Errors

```bash
# See which migrations are pending in src/db/migrations, then apply them
pnpm --filter @marketmind/backend db:migrate
```

## Performance

- **Connection Pooling:** PostgreSQL pool (max 10 connections)
- **Query Optimization:** Drizzle ORM with prepared statements
- **Indexes:** All foreign keys and frequently queried columns

## Exchange stream resilience

Both `BinanceKlineStreamService` (SPOT) and `BinanceFuturesKlineStreamService` (USDT-M futures) ship with a watchdog that detects partial Binance WS incidents and forces a reconnect. There is no synthesis fallback — when the stream stays silent past the threshold the chart's `StreamHealthDot` flips to degraded so the user knows updates are paused, and the connection cycles to recover.

### Watchdog (`services/binance/binance-kline-stream-base.ts`)

- Each subscription tracks `lastMessageAt` + `healthStatus` (`'healthy' | 'degraded'`) + `lastReconnectAt`.
- A 15 s interval checks every sub. Silence > 60 s flips `healthy → degraded`, emits `stream:health` on the socket, and triggers a forced reconnect (`closeAll(true)`, a fresh `start()` and a new subscription for each sub). The pause between forced reconnects starts at 120 s and doubles while the stream stays silent, up to 30 min.
- A watchdog tick that comes more than 30 s late means the process was suspended, for example by computer sleep. The silence of healthy subs then counts from that tick, so waking up does not flag them.
- A sub nobody holds is unsubscribed on Binance at the next tick, in one request per market. If it is taken again before that tick, nothing is sent.
- Any real frame arriving resets `lastMessageAt` via `recordMessageReceived`. If status was degraded, it flips back to healthy and emits.
- New subscriptions created while any existing sub is already degraded inherit the degraded state immediately — avoids the 60 s blind spot when the user switches symbols mid-incident.

### Custom-symbol kline emission (`services/custom-symbols/custom-symbol-service.ts`)

- Custom indices (e.g. PolitiFi) don't have a Binance kline stream. The service tracks a per-(symbol, interval) bucket; on every component price tick it patches the open candle (high/low/close), throttles `kline:update` emits to one per 250 ms, and persists a final closed bar via `persistKline` when the bucket boundary rolls.
- This puts custom symbols on the same `kline:update` contract as Binance symbols — the renderer's `useKlineStream` consumes them with no special path.

### Socket access

A socket needs a valid session cookie, or the connection is refused. The rooms of a wallet or a user admit only their owner. The socket closes when its session ends.

### Socket events emitted

| Event | Payload | Emitted when |
|---|---|---|
| `kline:update` | `{ symbol, interval, marketType?, openTime, closeTime, open, high, low, close, volume, isClosed, timestamp }` | Every real Binance frame + every custom-symbol per-tick emit (frontend doesn't distinguish; **backend is the single source of truth**) |
| `stream:health` | `{ symbol, interval, marketType, status, reason?, lastMessageAt }` | State transitions on a subscription (`healthy → degraded` or `degraded → healthy`) |
| `price:update` | `{ symbol, price, timestamp }` | Via `BinancePriceStreamService` and `CustomSymbolService` — fastest scalar update path |

### Tuning

Constants in `services/binance/binance-kline-stream-base.ts`:

- `STREAM_HEALTH_CHECK_INTERVAL_MS` (15 s)
- `STREAM_STALE_THRESHOLD_MS` (60 s) — how long a sub can be silent before being marked degraded
- `STREAM_FORCED_RECONNECT_COOLDOWN_MS` (120 s) — first gap between forced reconnect attempts
- `STREAM_FORCED_RECONNECT_MAX_COOLDOWN_MS` (30 min) — longest gap

## Next Steps

- [ ] Request validation middleware
- [ ] Production deployment guide

## License

Private - MarketMind Project
