# ZashFlow Native Floating Notifications & FCM HTTP v1 Setup Guide

ZashFlow uses **two native notification layers** via Capacitor on mobile (with zero reliance on flaky mobile browser Service Workers):

1. **Offline Exact Local Scheduling (`@capacitor/local-notifications`)** — works **out of the box** immediately after building the APK/IPA with zero Firebase setup required.
2. **Remote Push Notifications (`@capacitor/push-notifications` + Firebase Cloud Messaging HTTP v1 + APNs)** — enables server-triggered alerts and cross-device sync even when the app is completely force-closed or killed.

Follow the steps below to enable the optional Remote FCM HTTP v1 push pipeline.

---

## 1. Create a Firebase Project
1. Open the [Firebase Console](https://console.firebase.google.com/) and create (or select) a project (e.g., `zashflow-app`).
2. Never use the deprecated FCM Legacy Server Key — ZashFlow's Cloudflare Worker authenticates directly with **FCM HTTP v1 via Google Service Account OAuth2 JWT**.

---

## 2. Add Android App (`google-services.json`)
1. In Firebase Console → **Project Settings** → **Add app** → **Android**.
2. Register package name:
   - `com.zashflow.app` (Zaki Blue edition)
   - *(Optional second Android app in the same project: `com.zashflow.niza` for Niza Pink Android edition)*
3. Download **`google-services.json`** and drop it into:
   ```text
   ZashFlow/android/app/google-services.json
   ```
4. Gradle automatically detects `android/app/google-services.json` and applies `com.google.gms.google-services`. Without this file, local exact notifications and floating settings still build and run normally.

---

## 3. Add iOS App (`GoogleService-Info.plist`) & APNs Key
1. In Firebase Console → **Project Settings** → **Add app** → **iOS**.
2. Register bundle ID:
   - `com.zashflow.app` (or `com.zashflow.niza` for Niza's iPhone edition)
3. Download **`GoogleService-Info.plist`** and drop it into:
   ```text
   ZashFlow/ios/App/App/GoogleService-Info.plist
   ```
4. In Apple Developer Portal → **Certificates, Identifiers & Profiles** → **Keys**, create an **Apple Push Notifications service (APNs)** `.p8` key and upload it under **Firebase Console → Project Settings → Cloud Messaging → Apple app configuration**.
5. In Xcode (**Signing & Capabilities**), ensure **Push Notifications** and **Background Modes → Remote notifications** are enabled (already declared in `ios/App/App/Info.plist`).

---

## 4. Configure Cloudflare Worker FCM HTTP v1 Secrets
1. In Firebase Console → **Project Settings → Service accounts**, click **Generate new private key** to download your service account JSON.
2. From inside `ZashFlow/push-worker/`, set the three Worker secrets via Wrangler:
   ```bash
   npx wrangler secret put FIREBASE_PROJECT_ID
   # Paste "project_id" from the service account JSON

   npx wrangler secret put FIREBASE_CLIENT_EMAIL
   # Paste "client_email" from the service account JSON

   npx wrangler secret put FIREBASE_PRIVATE_KEY
   # Paste the entire "private_key" value (including -----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----)
   ```
3. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```
4. Verify at `GET https://zashflow-push-worker.zakialghozali11.workers.dev/health` — confirm `"fcmConfigured": true`.

---

## 5. Worker Push API Reference
- `POST /api/devices/register` — registers `{ userId, platform: "android" | "ios", fcmToken, timezone, schedule, reminder, updatedAt }`.
- `POST /api/notifications/send` — sends a high-priority FCM HTTP v1 alert (`android.priority = HIGH`, `channel_id = zashflow_floating_alerts`, `PRIORITY_MAX`, `apns-priority = 10`, `interruption-level = time-sensitive`).
- `POST /api/notifications/test` — sends an immediate (or up to 5s delayed) verification push to `{ fcmToken }` or `{ userId }`.
- **Cron Trigger (`* * * * *`)** — evaluates registered schedules in `Asia/Jakarta` (WIB) and dispatches high-priority alerts automatically.

---

## 6. Local Build & Sync Commands
```bash
npm install
npm run build:web     # Builds static web bundle into www/
npm run cap:sync      # Builds web bundle & syncs Capacitor Android + iOS
npm run android:build # Syncs & compiles signed Android Release APKs
```

---

## 7. Device Setup Verification (Inside ZashFlow)
Open **Settings → Notification Setup** (or **Schedule → Notification Setup**):
- **Android (especially Xiaomi/POCO HyperOS, MIUI, ColorOS, One UI):**
  1. Tap **Enable Floating Notifications** → turn on **Floating notifications / Pop on screen** and **Sound** on channel **ZashFlow Priority Alerts**.
  2. Tap **Disable Battery Restrictions** → select **Unrestricted** for on-time delivery while locked.
- **iOS:**
  1. Tap **Open ZashFlow iOS Settings** → **Notifications** → enable **Allow Notifications & Banners** → set **Banner Style** to **Persistent**.
- **Verify on Both OS:** Tap **Test Floating Alert (5s)** and immediately minimize or lock your phone to verify the floating alert (`ZashFlow` / `Floating notifications are active.`).
