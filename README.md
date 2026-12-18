# Vipuro CRM v2

A multi-tenant CRM for sellers on Ukrainian marketplaces (Prom, Rozetka, OLX). One account can hold several organizations. An organization can connect any number of shops, including several shops on the same marketplace. Orders, chats, customers and stock from all of them are kept in one place.

> The previous version is kept in [`legacy/`](legacy/) for reference. The integration logic was ported from it, and the official Prom OpenAPI spec was used as the source of truth.

## What is included

| Area | Details |
|---|---|
| **Orders** | One feed from all shops. Status transitions are validated on the server. A status change is sent to the marketplace first and saved locally only after the marketplace confirms it. Also: tracking numbers (TTN), notes and an event history. |
| **Stock** | One SKU catalog per organization. Stock is reserved for open orders, deducted on shipment and returned on cancel or return. Every change is a row in the StockMovement ledger. Recalculation is idempotent. |
| **Linking** | One catalog product can have many listings with different titles, SKUs and pack sizes. The CRM suggests pairs and a person confirms them. Open orders reserve stock in catalog units. |
| **Price presets** | Rules per shop or listing: markup or target margin, commission covered by the price, rounding, stock buffer. Changes are previewed with the profit per sale and sent only after confirmation. Automatic stock push is opt-in per shop. |
| **Variants and storefronts** | Sizes and colours of one product are grouped, each with its own SKU and stock. The product page shows the title, description, photos and characteristics from every marketplace side by side and flags gaps (no Ukrainian text, title too long, no photos). Read-only: texts are not sent to marketplaces yet. |
| **Categories** | The seller's own categories, created from Prom groups in one click. Each is bound once to a Rozetka end category, with suggestions by name; a single product can have an exception. The category Prom picked is shown for reference. Bindings are stored in the CRM and are not sent to marketplaces yet. |
| **Chats** | Marketplace messages in one inbox, with unread counts and replies. A reply is sent with PENDING status and becomes SENT or FAILED. |
| **Customers** | Customers are de-duplicated by phone number (E.164) across all shops, with LTV and order history. |
| **Shops** | Marketplace tokens are encrypted with AES-256-GCM. Each shop has its own sync settings. A bad token puts the shop into the `AUTH_ERROR` state. |
| **Team** | Roles OWNER > ADMIN > MANAGER > OPERATOR. Membership is checked on every request, so removing someone takes effect immediately. The last owner cannot be removed. |
| **Security** | argon2id password hashes. A short-lived JWT plus a refresh token in an httpOnly cookie. Refresh tokens rotate, and reuse of an old one is detected. Also helmet, rate limiting and an audit log. |
| **Analytics** | Revenue, average order value, commissions, a breakdown by shop and status counts. Days follow Kyiv time. |

**Marketplace status:** Prom and Rozetka support orders, statuses, TTN, chats, products, and price/stock updates. The Rozetka adapter follows the official API docs and has not been run against a live seller account yet. OLX has the adapter interface ready but is not implemented.

## Stack

- **API**: NestJS · Prisma 7 + PostgreSQL 17 · BullMQ/Redis · zod · pino
- **Web**: React 19 · Vite · Tailwind v4 · TanStack Query · react-router
- **Tests**: vitest. Unit tests plus e2e tests against a real Postgres, which is started automatically.

## Quick start

Requires Node ≥ 22 and pnpm 10.

```bash
pnpm install
cp .env.example .env         # then fill in JWT_ACCESS_SECRET and CREDENTIALS_ENCRYPTION_KEY
```

Generate the secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_ACCESS_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # CREDENTIALS_ENCRYPTION_KEY
```

### Database: choose one

**A. Docker** (Postgres + Redis):

```bash
pnpm infra:up
```

**B. Without Docker**: an embedded Postgres on port 5433, with data in `.pgdata/`. Leave it running in a separate terminal:

```bash
pnpm db:local
```

Without Redis, set `QUEUE_DRIVER=inline` in `.env`. The sync jobs then run inside the API process.

### Start

```bash
pnpm db:migrate     # apply the migrations
pnpm demo           # optional: demo organization, 2 Prom shops and 1 Rozetka shop, orders, chats
pnpm dev            # API on :4000, web on :5173
```

Demo login: `demo@vipuro.local` / `demo-password-123`. The demo shops have sync turned off and a fake token. Status changes on them will fail on the Prom side, and that is expected.

Platform admin (the person who runs the service): `admin@vipuro.local`, same password, opens `/admin` with every user and can sign in as any of them. The right is granted only in the database: `UPDATE "User" SET "isPlatformAdmin" = true WHERE email = '…';`. Each visit lasts up to 12 hours and is written to the client's audit log.

## Tests

```bash
pnpm test           # unit + e2e (starts its own Postgres on a random port)
pnpm typecheck
```

## Architecture

```
apps/
  api/
    prisma/                schema and migrations
    src/
      auth/                register/login/refresh, guard, roles
      organizations/       team
      shops/               shops, encrypted credentials
      marketplaces/        MarketplaceAdapter interface, registry, HTTP client with retries
        prom/              Prom adapter and mapper (statuses, dates, money)
      sync/                scheduler, queue (bullmq | inline), ingest for orders/chats/listings
      orders/  stock/  customers/  products/  conversations/  dashboard/  audit/
    test/                  e2e harness, fake Prom adapter
  web/
    src/pages/             screens
    src/lib/api.ts         fetch client with single-flight token refresh
legacy/                    old version (archive)
```

### Key design decisions

- **Multi-tenancy.** Every table has `organizationId`, and every query filters by the organization in the session. The e2e tests check isolation between organizations.
- **Money** is stored as integers in kopiykas. **Phone numbers** are stored as E.164 digits (`380…`).
- **Sync is idempotent.** Each shop keeps a cursor with a 10-minute overlap. The cursor moves forward only when the whole batch was processed without errors. Upserts are keyed by `(shopId, externalId)`.
- **Marketplace adapters.** A new marketplace is one class that implements `MarketplaceAdapter` and is registered in `marketplace.registry.ts`. The CRM statuses (`NEW → CONFIRMED → PAID → SHIPPED → DELIVERED → COMPLETED`, plus `CANCELED`/`RETURNED`) are shared by all marketplaces. Each adapter maps them to its own statuses.
- **Queue.** `QUEUE_DRIVER=bullmq` is for production: Redis, retries, and works across several instances. `inline` is for development and tests.

## Environment variables

See [`.env.example`](.env.example). The main ones:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL |
| `REDIS_URL` | Redis for BullMQ |
| `QUEUE_DRIVER` | `bullmq` or `inline` |
| `SYNC_WORKERS_ENABLED` | whether this process runs sync jobs |
| `JWT_ACCESS_SECRET` | signing key for access tokens |
| `CREDENTIALS_ENCRYPTION_KEY` | 32 bytes in base64, used to encrypt marketplace tokens |
| `WEB_ORIGIN` | the frontend origin, for CORS |

## Roadmap

1. Rozetka adapter (orders, statuses, chats)
2. OLX adapter
3. Nova Poshta: TTN creation and delivery status
4. Sending stock levels to marketplaces
5. Notifications (Telegram)
