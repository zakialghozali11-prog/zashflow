# ZashFlow Push Worker (Cloudflare Workers Free Tier)

Zero-dependency Cloudflare Worker that sends Web Push notifications (`RFC 8291` + `RFC 8292`) for scheduled **Les** sessions even when Chrome or your phone browser/PWA is completely closed.

`PPA` sessions are excluded automatically.

## Setup (5 minutes, Free)

1. Install Wrangler CLI once (or use `npx wrangler`):
   ```bash
   cd push-worker
   npx wrangler login
   ```
2. Create the KV store and paste its `id` into `wrangler.jsonc`:
   ```bash
   npx wrangler kv namespace create ZASHFLOW_PUSH_KV
   ```
3. Generate VAPID keys (zero dependencies, built-in Node crypto):
   ```bash
   node generate-vapid.mjs
   ```
4. Upload secrets to Cloudflare:
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_JWK
   ```
5. Deploy Worker + 1-minute Cron Trigger:
   ```bash
   npx wrangler deploy
   ```
6. Copy your deployed `https://zashflow-push-worker.<subdomain>.workers.dev` URL into ZashFlow → **Schedule → Atur Push Latar → Aktifkan Push Latar**.
