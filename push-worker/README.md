# ZashFlow Push Worker (Cloudflare Workers)

Zero-dependency Cloudflare Worker supporting:
1. **Native Mobile FCM HTTP v1** (`POST /api/devices/register`, `POST /api/notifications/send`, `POST /api/notifications/test`) using Google Service Account OAuth2 JWT (`RS256`) with high-priority Android (`zashflow_floating_alerts`) and APNs (`time-sensitive`, `apns-priority: 10`) payloads.
2. **Desktop Web Push Fallback** (`RFC 8291` + `RFC 8292`) for desktop browsers when `Capacitor.isNativePlatform() === false`.

`PPA` sessions are excluded automatically.

## Setup

1. Set up KV namespace ID in `wrangler.jsonc`.
2. For Native Mobile FCM HTTP v1, configure secrets:
   ```bash
   npx wrangler secret put FIREBASE_PROJECT_ID
   npx wrangler secret put FIREBASE_CLIENT_EMAIL
   npx wrangler secret put FIREBASE_PRIVATE_KEY
   ```
3. For Desktop Web Push fallback, generate and configure VAPID secrets:
   ```bash
   node generate-vapid.mjs
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_JWK
   ```
4. Deploy Worker + 1-minute Cron Trigger:
   ```bash
   npx wrangler deploy
   ```
5. Verify health at `GET https://zashflow-push-worker.<subdomain>.workers.dev/health`.
