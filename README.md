# SSoma — Digital Products & Services Reseller Platform

SSoma is an independent, full-stack digital commerce and automated reseller platform built for selling digital subscriptions, software licenses, vouchers, and instant activations across:

- **SSoma Web Storefront & Admin Console** (`frontend/` — Next.js 15 App Router, TypeScript, Tailwind CSS, Clerk)
- **SSoma REST API & Fulfillment Engine** (`backend/` — Node.js, Express 5, TypeScript, MongoDB/Mongoose, Clerk RBAC)
- **SSoma Telegram Customer Bot & Admin Bot** (`bot/` — Telegraf, TypeScript, HMAC-signed Backend API communication)

---

## 1. Project Architecture

```text
ssoma/
│
├── frontend/                 # Independent Next.js 15 App Router Storefront & 13-Section Admin Console
│   ├── src/app/              # Public pages, Clerk auth routes, Checkout, Customer Vault, Admin Console
│   ├── src/components/       # Reusable dark-and-gold (#121212 / #D4AF37) UI & Clerk auth providers
│   ├── src/lib/              # Typed REST client, USD minor-unit formatters, environment helpers
│   └── .env.example
│
├── backend/                  # Independent Express 5 + TypeScript + MongoDB REST API
│   ├── src/config/           # Zod-validated env configuration & redacted MongoDB connector
│   ├── src/models/           # 13 indexed Mongoose models (User, Product, Category, Order, Payment, Transaction, Supplier, SupplierOrder, Notification, AuditLog, TelegramAccount, Settings, WebhookEvent)
│   ├── src/controllers/      # Public, Customer, Admin, Telegram Bot, and Webhook controllers
│   ├── src/routes/           # Modular REST routes (zero business logic in route files)
│   ├── src/middleware/       # Clerk JWT verification, RBAC, Bot HMAC verification, Helmet, CORS, Rate Limiting, NoSQL sanitizer
│   ├── src/services/         # Catalog, Order State Machine, Payment Verification, GG Soma Sync, Notifications, Audit
│   ├── src/integrations/     # Outbound clients for GG Soma Partner API, EVC Plus, and Binance (Binance Pay & On-Chain USDT)
│   ├── src/validators/       # Strict Zod schemas preventing mass-assignment
│   ├── src/__tests__/        # Real-MongoDB integration & security test suites
│   └── .env.example
│
├── bot/                      # Independent Telegraf TypeScript Application
│   ├── src/customerBot.ts    # Telegram Customer Storefront Bot
│   ├── src/adminBot.ts       # Telegram Admin Operations Bot (RBAC + Two-Step Financial Confirmations)
│   ├── src/apiClient.ts      # HMAC-SHA256 signed SSoma Backend API client
│   ├── src/__tests__/        # Automated bot command, private-chat security & confirmation tests
│   └── .env.example
│
├── deploy/                   # Production VPS deployment assets (PM2, Nginx TLS, Docker, MongoDB Backup, Test Report)
├── .gitignore
└── README.md
```

All code uses **TypeScript** and **ES Modules** (`"type": "module"`). Frontend, Backend, and Telegram Bots run as completely independent processes.

---

## 2. System Requirements

- **Node.js**: `v20.9.0` or newer (verified on `v24.11.1`)
- **npm**: `v10+`
- **MongoDB**: `v7.0+` or `v8.x` (Replica Set recommended in production; local standalone supported in development)
- **Clerk Account**: Publishable Key, Secret Key, and Svix Webhook Signing Secret
- **GG Soma Partner Account**: `GG_SOMA_API_KEY` with funded USD Partner API wallet
- **Telegram Bot Tokens**: Two separate bot tokens from `@BotFather` (`CUSTOMER_BOT_TOKEN` and `ADMIN_BOT_TOKEN`)

---

## 3. Installation (Windows PowerShell)

Open PowerShell in the project root directory (e.g. `ssoma`) and install dependencies for each independent application:

```powershell
npm --prefix backend install
npm --prefix bot install
npm --prefix frontend install
```

---

## 4. Environment Configuration

Copy each `.env.example` template to its local untracked environment file and populate real credentials. **Never commit `.env` or `.env.local` files to Git.**

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item bot\.env.example bot\.env
Copy-Item frontend\.env.example frontend\.env.local
```

Generate high-entropy cryptographic keys in PowerShell for `DELIVERY_ENCRYPTION_KEY` (32-byte hex = 64 hex characters) and `BOT_BACKEND_SHARED_SECRET`:

```powershell
node -e "console.log('DELIVERY_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('BOT_BACKEND_SHARED_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```

Ensure `BOT_BACKEND_SHARED_SECRET` in `backend/.env` matches `BOT_BACKEND_SHARED_SECRET` in `bot/.env`.

---

## 5. Development & Build Commands (Windows PowerShell)

### Start Backend API (`http://localhost:4000`)
```powershell
npm --prefix backend run dev
```

### Optional: Seed Starter Commercial Categories & Sample Catalog
```powershell
npm --prefix backend run seed:catalog
```

### Start Frontend Web Application (`http://localhost:3000`)
```powershell
npm --prefix frontend run dev
```

### Start Telegram Bots (Customer & Admin)
```powershell
# Run both bots together in development:
npm --prefix bot run dev

# Or run Customer Bot and Admin Bot in separate terminals:
npm --prefix bot run dev:customer
npm --prefix bot run dev:admin
```

### Production Builds & Typechecking
```powershell
npm --prefix backend run build
npm --prefix bot run build
npm --prefix frontend run build
```

---

## 6. External Service Setup Guides

### 6.1 Clerk Authentication & RBAC Setup
1. Create a Clerk application at `https://dashboard.clerk.com`.
2. Copy `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` into `frontend/.env.local`, and copy `CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY` into `backend/.env`.
3. To bootstrap your initial `SUPER_ADMIN` account safely, copy your Clerk User ID (`user_...`) from the Clerk Dashboard and set `INITIAL_SUPER_ADMIN_CLERK_ID=user_...` in `backend/.env`. All other users default strictly to `CUSTOMER` and can only be promoted on the backend by an active `SUPER_ADMIN`.
4. In Clerk Dashboard -> **Webhooks**, add endpoint `https://api.yourdomain.com/api/v1/webhooks/clerk` subscribed to:
   - `user.created`
   - `user.updated`
   - `user.deleted`
5. Copy the Svix Signing Secret (`whsec_...`) into `CLERK_WEBHOOK_SECRET` in `backend/.env`.

### 6.2 MongoDB Setup
1. Create a dedicated least-privilege database user (`readWrite` on database `ssoma` only).
2. Bind MongoDB strictly to `127.0.0.1` or an internal VPC interface — **never expose port `27017` to the public internet**.
3. Set `MONGODB_URI` in `backend/.env`.

### 6.3 GG Soma Partner API Setup
1. Obtain your Partner API key from GG Soma and set in `backend/.env`:
   ```env
   GG_SOMA_BASE_URL=https://ggsoma.store/api/partner/v1
   GG_SOMA_API_KEY=your_live_partner_api_key
   GG_SOMA_CATALOG_CACHE_TTL_SECONDS=90
   ```
2. **Important Financial Separation**: Customer payments collected by SSoma via EVC Plus or Binance settle into SSoma's own accounts, whereas GG Soma deducts wholesale cost from your separate GG Soma Partner API USD wallet. SSoma automatically verifies GG Soma wallet balance (`GET /balance`) and product availability (`GET /catalog/products/:ref`) **after** customer payment verification and **before** submitting `POST /orders` with an idempotent `externalOrderId`.
3. Supplier cost (`supplierCost`) and supplier identifiers (`supplierRef`) are kept strictly internal and stripped from all customer/public API responses.

### 6.4 EVC Plus Integration Requirements
- **Controlled Manual Verification Fallback (`EVC_MODE=MANUAL_REVIEW`, default)**: Generates a unique `EVC-...` reference and displays your merchant USSD template (`EVC_DISPLAY_NUMBER`). Customer-submitted EVC references transition orders strictly to `PAYMENT_REVIEW` (**never** `PAID`) and alert administrators on the Web Console and Admin Telegram Bot for verification.
- **Automated Merchant Gateway (`EVC_MODE=GATEWAY`)**: To enable automated mobile prompt initiation, server-side status verification, and signed webhook processing (`POST /api/v1/webhooks/evc`), provide official gateway credentials from your Somali mobile money aggregator (e.g. WaafiPay / Hormuud Merchant API):
  - `EVC_MERCHANT_ID`, `EVC_API_USER_ID`, `EVC_API_KEY`, `EVC_BASE_URL`, `EVC_WEBHOOK_SECRET`.

### 6.5 Binance Integration Requirements
SSoma explicitly separates **Binance Pay** from **On-Chain USDT Wallet Transfers**:
- **Option A — Official Binance Pay Merchant API (`BINANCE_MODE=BINANCE_PAY`)**:
  Requires a verified Binance Pay Merchant account (`BINANCE_PAY_API_KEY`, `BINANCE_PAY_SECRET_KEY`, `BINANCE_PAY_WEBHOOK_SECRET`). Requests and webhooks (`POST /api/v1/webhooks/binance-pay`) are verified with `BinancePay-Timestamp`, `BinancePay-Nonce`, and `HMAC-SHA512` signatures.
- **Option B — Explicit On-Chain USDT Wallet (`BINANCE_MODE=USDT_WALLET`)**:
  Configure explicit network (`BINANCE_USDT_NETWORK=TRC20` | `BEP20` | `ERC20`) and treasury recipient address (`BINANCE_USDT_WALLET`).
  - When `BINANCE_RPC_URL` (+ optional `BINANCE_EXPLORER_API_KEY`) is configured, SSoma verifies confirmation status, official network USDT contract address, recipient wallet, and exact transferred amount server-side.
  - When `BINANCE_RPC_URL` is omitted, submitted transaction hashes are validated for format, locked against duplicate reuse across all orders, and queued in `PAYMENT_REVIEW` for administrator blockchain explorer verification. Screenshots are never accepted.

### 6.6 Telegram Bots Setup
1. Message `@BotFather` on Telegram and create **two separate bots**:
   - Customer Storefront Bot -> put token in `CUSTOMER_BOT_TOKEN` (`bot/.env` and optional push token in `backend/.env`).
   - Admin Operations Bot -> put token in `ADMIN_BOT_TOKEN` (`bot/.env` and optional alert push token in `backend/.env`).
2. Set `NEXT_PUBLIC_CUSTOMER_BOT_USERNAME` in `frontend/.env.local` (without `@`).
3. **Account Linking**: Sign in on the SSoma website -> **Dashboard -> Settings -> Generate Single-Use Link Token**, then send `/link <TOKEN>` in a private 1-on-1 chat with the Customer Bot. If your SSoma account holds `ADMIN` or `SUPER_ADMIN` role, linking automatically authorizes your numeric Telegram User ID (`tgUserId`) for the Admin Bot.

---

## 7. Testing

Run the automated Backend (real MongoDB 8.2 integration + security suite) and Telegram Bot test suites from PowerShell:

```powershell
npm --prefix backend test
npm --prefix bot test
```

See the complete test execution and security audit report in [`deploy/TEST_REPORT.md`](./deploy/TEST_REPORT.md).

---

## 8. Production VPS Deployment (Linux + Nginx + HTTPS + PM2 / Docker)

### Option A: PM2 + Nginx Reverse Proxy
1. Provision an Ubuntu 22.04/24.04 LTS VPS, enable UFW firewall (`ufw allow OpenSSH`, `ufw allow 'Nginx Full'`, `ufw enable`), and keep ports `3000`, `4000`, and `27017` bound strictly to `127.0.0.1`.
2. Build all three applications:
   ```bash
   npm --prefix backend ci && npm --prefix backend run build
   npm --prefix bot ci && npm --prefix bot run build
   npm --prefix frontend ci && npm --prefix frontend run build
   ```
3. Configure Nginx using `deploy/nginx/ssoma.conf` and issue Let's Encrypt TLS certificates with Certbot:
   ```bash
   sudo cp deploy/nginx/ssoma.conf /etc/nginx/sites-available/ssoma.conf
   sudo ln -s /etc/nginx/sites-available/ssoma.conf /etc/nginx/sites-enabled/
   sudo certbot --nginx -d ssoma.store -d www.ssoma.store -d api.ssoma.store
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. Launch all independent processes under PM2:
   ```bash
   pm2 start deploy/ecosystem.config.cjs --env production
   pm2 save
   pm2 startup
   ```

### Option B: Docker Compose
```bash
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

### Health Checks, Backups & Rollback
- **Health Endpoint**: `curl -fsS https://api.ssoma.store/health`
- **Encrypted MongoDB Backups**: Schedule `deploy/scripts/backup-mongodb.sh` via `cron` with `BACKUP_PASSPHRASE` set (encrypts `mongodump` archives with AES-256-CBC PBKDF2 and enforces 30-day retention).
- **Rollback Procedure**:
  1. Check out the previous release tag (`git checkout <prev-tag>`).
  2. Rebuild (`npm run build`).
  3. Zero-downtime reload (`pm2 reload deploy/ecosystem.config.cjs --env production`).

---

## 9. Security Precautions Checklist

- Rotate `DELIVERY_ENCRYPTION_KEY`, `BOT_BACKEND_SHARED_SECRET`, `CLERK_SECRET_KEY`, and `GG_SOMA_API_KEY` immediately if an environment host is ever compromised.
- Keep `DELIVERY_ENCRYPTION_KEY` backed up securely offline — encrypted `Order.delivery` payloads in MongoDB cannot be decrypted without it.
- Never disable Clerk JWT verification, webhook signature checks, or CORS origin allowlists (`CORS_ORIGINS`) in production.
- Monitor **Admin Console -> Section 11 (Notifications) & Section 12 (Audit Logs)** daily for `ADMIN_SECURITY_ALERT` events (unauthorized role/bot access attempts, forged webhooks, or payment amount mismatches).
#   M I L G O - S T O R E  
 