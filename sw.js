/* ZashFlow Service Worker
 * - App Shell   : Stale-While-Revalidate (cepat & bisa dibuka offline)
 * - API Pasar   : Network-Only (selalu mengambil harga langsung, tidak pernah menyajikan harga basi)
 */
const VERSION = 'zashflow-pwa-v30';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;
const SYNC_CACHE = 'zashflow-sync-state';
const SYNC_STATE_REQ = './__zashflow_sync_state__.json';
const FIRED_STATE_REQ = './__zashflow_fired_state__.json';

const APP_SHELL = [
  './',
  './index.html',
  './niza.html',
  './styles.css',
  './src/services/notificationManager.js',
  './app.js',
  './reminder-worker.js',
  './manifest.json',
  './manifest-niza.json',
  './icon.svg',
  './icon-pink.svg',
  './icon-light.svg',
  './icon-dark.svg',
  './icon-pink-light.svg',
  './icon-pink-dark.svg',
  './icon-blue.png',
  './icon-pink.png',
  './icon-blue-any.png',
  './icon-pink-any.png',
  './badge.png',
  './blank.png'
];
const SHELL_FILES = new Set([
  '', 'index.html', 'niza.html', 'styles.css', 'src/services/notificationManager.js', 'app.js', 'reminder-worker.js',
  'manifest.json', 'manifest-niza.json',
  'icon.svg', 'icon-pink.svg', 'icon-light.svg', 'icon-dark.svg', 'icon-pink-light.svg', 'icon-pink-dark.svg',
  'icon-blue.png', 'icon-pink.png', 'icon-blue-any.png', 'icon-pink-any.png', 'badge.png', 'blank.png'
]);

const API_HOSTS = new Set([
  'api.gold-api.com',
  'api.coingecko.com',
  'open.er-api.com',
  'api.binance.com',
  'data-api.binance.vision',
  'scanner.tradingview.com',
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com'
]);

const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION) && k !== SYNC_CACHE).map((k) => caches.delete(k)));
    } catch { /* noop */ }
    await self.clients.claim();
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(APP_SHELL.map((url) => cache.add(url).catch(() => null))))
      .catch(() => {});
  })());
});

const SW_WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const SW_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

async function readSyncJSON(keyReq) {
  try {
    const cache = await caches.open(SYNC_CACHE);
    const res = await cache.match(keyReq);
    return res ? await res.json() : null;
  } catch { return null; }
}

async function writeSyncJSON(keyReq, data) {
  try {
    const cache = await caches.open(SYNC_CACHE);
    await cache.put(keyReq, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
  } catch { /* ignore storage quota */ }
}

function jktNowInfo(offsetMs = 0) {
  const safeOff = typeof offsetMs === 'number' && Number.isFinite(offsetMs) && Math.abs(offsetMs) < 86400e3 ? offsetMs : 0;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date(Date.now() + safeOff));
  const o = {}; parts.forEach((p) => { o[p.type] = p.value; });
  const hh = Number(o.hour === '24' ? '00' : o.hour) || 0;
  const mm = Number(o.minute) || 0;
  return { iso: `${o.year}-${o.month}-${o.day}`, dayIdx: SW_WD[o.weekday] ?? 0, nowMin: hh * 60 + mm };
}

function parseSwWindow(str) {
  const clean = String(str || '').replace(/[–—]/g, '-').replace(/wib/gi, '').trim();
  const m = clean.match(/(\d{1,2})[:.](\d{2})(?:\s*-\s*(\d{1,2})[:.](\d{2}))?/);
  if (!m) return null;
  const h1 = Number(m[1]), m1 = Number(m[2]);
  if (!(h1 >= 0 && h1 <= 23 && m1 >= 0 && m1 <= 59)) return null;
  const startMin = h1 * 60 + m1;
  let endMin = startMin + 60;
  if (m[3] !== undefined && m[4] !== undefined) {
    const h2 = Number(m[3]), m2 = Number(m[4]);
    if (h2 >= 0 && h2 <= 23 && m2 >= 0 && m2 <= 59) {
      const cand = h2 * 60 + m2;
      endMin = cand >= startMin ? cand : startMin + 60;
    }
  }
  return { startMin, endMin };
}

async function evaluateBackgroundSchedule() {
  const state = await readSyncJSON(SYNC_STATE_REQ);
  const rem = state?.reminder || {};
  const enabled = rem.enabled !== undefined ? rem.enabled : state?.lesRemind;
  if (!state || enabled === false || !Array.isArray(state.schedule)) return;
  const { iso, dayIdx, nowMin } = jktNowInfo(state.clockOffsetMs);
  const items = Array.isArray(state.schedule[dayIdx]) ? state.schedule[dayIdx] : [];
  const leadRaw = Number(rem.leadMin ?? state.lesLead);
  const lead = [10, 15, 30, 60].includes(leadRaw) ? leadRaw : 15;
  const silent = (rem.sound !== undefined ? rem.sound : state.lesSound) === false;
  const fired = (await readSyncJSON(FIRED_STATE_REQ)) || {};
  const todayFired = fired.iso === iso && fired.keys && typeof fired.keys === 'object' ? fired.keys : {};
  const userId = (state.activeProfileId || state.user) === 'niza' ? 'niza' : 'zaki';
  const userName = state.activeProfileName || state.userName || (userId === 'niza' ? 'Niza' : 'Zaki');
  const pageBase = state.pageBase === './niza.html' ? './niza.html' : './index.html';
  const targetUrl = new URL(`${pageBase}?user=${userId}&view=schedule`, self.location.href).href;
  let dirty = false;

  const notifIcon = new URL(userId === 'niza' ? './icon-pink-any.png?v=6' : './icon-blue-any.png?v=6', self.location.href).href;
  const notifBadge = new URL('./badge.png?v=1', self.location.href).href;
  const dispatchBg = async (title, body, tag) => {
    if (typeof self.registration.getNotifications === 'function') {
      const existing = await self.registration.getNotifications({ tag }).catch(() => []);
      if (existing.length > 0) return;
    }
    const data = { url: targetUrl, view: 'schedule', user: userId };
    const opts = {
      body,
      lang: 'id',
      dir: 'ltr',
      icon: notifIcon,
      badge: notifBadge,
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: silent ? [180, 80, 180] : [300, 120, 300, 120, 450],
      actions: [
        { action: 'open', title: 'Buka Jadwal' },
        { action: 'dismiss', title: 'Tutup' }
      ],
      timestamp: Date.now(),
      data
    };
    try {
      await self.registration.showNotification(title, opts);
    } catch {
      try {
        await self.registration.showNotification(title, { body, icon: notifIcon, badge: notifBadge, tag, renotify: true, data });
      } catch {
        try {
          await self.registration.showNotification(title, { body, tag, data });
        } catch { /* noop */ }
      }
    }
  };

  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const win = parseSwWindow(it.time);
    if (!win) continue;
    const isPpa = it.type === 'ppa' || /\bppa\b/i.test(String(it.title || ''));
    const isTarget = !isPpa && !!win;
    if (!isTarget) continue;
    let kind = null, swTitle = '', body = '';
    if (nowMin >= win.startMin - lead && nowMin < win.startMin) {
      kind = 'pre';
      const left = Math.max(1, win.startMin - nowMin);
      swTitle = `Pengingat ${it.title} · ${left} menit lagi`;
      body = `${SW_DAYS[dayIdx]} · ${it.time} · ${userName}`;
    } else if (nowMin >= win.startMin && nowMin <= win.endMin) {
      kind = 'start';
      swTitle = `Waktunya ${it.title} Sekarang`;
      body = `Dimulai sekarang · ${SW_DAYS[dayIdx]} · ${it.time} · ${userName}`;
    }
    if (!kind) continue;
    const key = `${userId}:${iso}:${it.id || it.title}:${kind}:${lead}`;
    if (todayFired[key]) continue;
    todayFired[key] = Date.now();
    dirty = true;
    const safeId = String(it.id || it.title || 'les').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'les';
    await dispatchBg(swTitle, body, `zashflow-rem-${userId}-${iso}-${safeId}-${kind}`);
  }

  if (dirty) await writeSyncJSON(FIRED_STATE_REQ, { iso, keys: todayFired });
}

self.addEventListener('message', (event) => {
  if (event.source && typeof event.source.url === 'string' && !event.source.url.startsWith(self.location.origin)) return;
  const d = event.data;
  if (d === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (d && typeof d === 'object' && d.type === 'SYNC_SCHEDULE_CLOCK') {
    event.waitUntil(writeSyncJSON(SYNC_STATE_REQ, d));
  } else if (d && typeof d === 'object' && d.type === 'MARK_NOTIFIED' && typeof d.key === 'string' && typeof d.iso === 'string') {
    event.waitUntil((async () => {
      const cur = (await readSyncJSON(FIRED_STATE_REQ)) || {};
      const keys = cur.iso === d.iso && cur.keys && typeof cur.keys === 'object' ? cur.keys : {};
      keys[d.key] = Date.now();
      await writeSyncJSON(FIRED_STATE_REQ, { iso: d.iso, keys });
    })());
  }
});

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = {};
    try {
      data = event.data ? event.data.json() : {};
    } catch {
      try {
        const txt = event.data ? await event.data.text() : '';
        data = txt ? { body: txt } : {};
      } catch { data = {}; }
    }
    const userId = data.user === 'niza' ? 'niza' : 'zaki';
    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Pengingat Les · ZashFlow';
    const rawBody = typeof data.body === 'string' && data.body.trim() ? data.body.trim() : 'Waktunya jadwal Les Anda.';
    const body = rawBody.replace(/\s*\n+\s*/g, ' · ');
    const iconUrl = new URL(userId === 'niza' ? './icon-pink-any.png?v=6' : './icon-blue-any.png?v=6', self.location.href).href;
    const badgeUrl = new URL('./badge.png?v=1', self.location.href).href;
    const view = typeof data.view === 'string' ? data.view : 'schedule';
    const fallbackUrl = new URL(`${userId === 'niza' ? './niza.html' : './index.html'}?user=${userId}&view=${view}`, self.location.href).href;
    const targetUrl = typeof data.url === 'string' && data.url.startsWith(self.location.origin) ? data.url : fallbackUrl;
    const silent = data.silent === true;
    const tag = typeof data.tag === 'string' && data.tag ? data.tag : `zashflow-push-${userId}-${Date.now()}`;
    const nData = { url: targetUrl, view, user: userId };

    const dedupKey = typeof data.dedupKey === 'string' ? data.dedupKey : '';
    if (dedupKey) {
      const iso = jktNowInfo().iso;
      const cur = (await readSyncJSON(FIRED_STATE_REQ)) || {};
      const keys = cur.iso === iso && cur.keys && typeof cur.keys === 'object' ? cur.keys : {};
      if (keys[dedupKey]) return;
      keys[dedupKey] = Date.now();
      await writeSyncJSON(FIRED_STATE_REQ, { iso, keys });
    }
    if (tag.startsWith('zashflow-rem-') && typeof self.registration.getNotifications === 'function') {
      const existing = await self.registration.getNotifications({ tag }).catch(() => []);
      if (existing.length > 0) return;
    }

    const opts = {
      body,
      lang: 'id',
      dir: 'ltr',
      icon: iconUrl,
      badge: badgeUrl,
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: silent ? [180, 80, 180] : [300, 120, 300, 120, 450],
      actions: [
        { action: 'open', title: 'Buka Jadwal' },
        { action: 'dismiss', title: 'Tutup' }
      ],
      timestamp: Date.now(),
      data: nData
    };

    try {
      await self.registration.showNotification(title, opts);
    } catch {
      try {
        await self.registration.showNotification(title, { body, icon: iconUrl, badge: badgeUrl, tag, renotify: true, data: nData });
      } catch {
        try {
          await self.registration.showNotification(title, { body, tag, data: nData });
        } catch { /* noop */ }
      }
    }

    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin)) {
          client.postMessage({ type: 'PUSH_RECEIVED', title, body, tag, user: userId, kind: data.kind || 'pre', dedupKey });
        }
      }
    } catch { /* noop */ }
  })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const syncState = await readSyncJSON(SYNC_STATE_REQ);
      const pushUrl = typeof syncState?.pushServerUrl === 'string' ? syncState.pushServerUrl.trim() : '';
      const appKey = event.oldSubscription?.options?.applicationServerKey;
      const nextSub = appKey
        ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey })
        : null;
      if (nextSub && pushUrl && syncState) {
        await fetch(`${pushUrl.replace(/\/+$/, '')}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subscription: nextSub.toJSON(),
            user: syncState.activeProfileId || syncState.user || 'zaki',
            userName: syncState.activeProfileName || syncState.userName || 'Zaki',
            pageUrl: syncState.pageUrl || '',
            schedule: syncState.schedule || [],
            reminder: syncState.reminder || { enabled: true, leadMin: 15, sound: true }
          })
        });
      }
    } catch { /* noop */ }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const data = event.notification?.data || {};
  const view = typeof data.view === 'string' ? data.view : 'schedule';
  const user = data.user === 'niza' || data.user === 'zaki' ? data.user : null;
  const raw = data.url;
  const fallback = user ? `./index.html?user=${user}&view=${view}` : `./index.html?view=${view}`;
  const target = (typeof raw === 'string' && raw.startsWith(self.location.origin))
    ? raw
    : new URL(fallback, self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin)) {
          if ('focus' in client) client.focus();
          try { client.postMessage({ type: 'NAVIGATE', view, user }); } catch { /* noop */ }
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'zashflow-schedule-check') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (list.length > 0) {
        list.forEach((client) => {
          if (client.url.startsWith(self.location.origin)) {
            try { client.postMessage({ type: 'EVALUATE_REMINDERS' }); } catch { /* noop */ }
          }
        });
        return;
      }
      return evaluateBackgroundSchedule();
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch { return; }

  // API harga pasar (hanya HTTPS ke host allowlist) → Network-Only
  if (url.protocol === 'https:' && API_HOSTS.has(url.hostname)) {
    event.respondWith(networkOnly(req));
    return;
  }

  // App Shell (same-origin, hanya berkas statis dikenal) → Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    const isNav = req.mode === 'navigate';
    const baseName = url.pathname.split('/').pop() || '';
    const navFallback = baseName === 'niza.html' ? './niza.html' : './index.html';
    if (isNav || SHELL_FILES.has(baseName)) {
      event.respondWith(staleWhileRevalidate(event, req, SHELL_CACHE, isNav ? navFallback : null, true, false));
    }
    return;
  }

  // Google Fonts (hanya HTTPS) → Stale-While-Revalidate (runtime)
  if (url.protocol === 'https:' && FONT_HOSTS.has(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, req, RUNTIME_CACHE, null, false, true));
  }
});

async function staleWhileRevalidate(event, req, cacheName, fallbackUrl, ignoreSearch, allowOpaque) {
  const cache = await caches.open(cacheName);
  let cached = await cache.match(req, { ignoreSearch });
  if (!cached && fallbackUrl) cached = await cache.match(fallbackUrl);

  const network = fetch(req)
    .then((res) => {
      if (res && ((res.ok && res.type !== 'opaque') || (allowOpaque && res.type === 'opaque'))) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const res = await network;
  if (res) return res;
  if (fallbackUrl) {
    const fb = await cache.match(fallbackUrl);
    if (fb) return fb;
  }
  return new Response('ZashFlow sedang offline.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function networkOnly(req) {
  try {
    return await fetch(req, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    return new Response(JSON.stringify({ error: 'offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
