/* ZashFlow Web Push Worker — Sends exact Les reminders even when Chrome / PWA is closed */
import { sendWebPush } from './webpush.js';

const WD_MAP = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const DAYS_ID = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

export function jktNowInfo(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(nowDate);
  const g = (t) => parts.find((p) => p.type === t)?.value || '00';
  const hour = Number(g('hour')) % 24;
  const minute = Number(g('minute'));
  return {
    iso: `${g('year')}-${g('month')}-${g('day')}`,
    dayIdx: WD_MAP[g('weekday')] ?? 0,
    hour,
    minute,
    nowMin: hour * 60 + minute
  };
}

export function parseWindow(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const clean = timeStr.replace(/[–—]/g, '-').replace(/wib/gi, '').trim();
  const m = clean.match(/(\d{1,2})[:.](\d{2})(?:\s*-\s*(\d{1,2})[:.](\d{2}))?/);
  if (!m) return null;
  const sh = Number(m[1]), sm = Number(m[2]);
  if (!(sh >= 0 && sh <= 23 && sm >= 0 && sm <= 59)) return null;
  const startMin = sh * 60 + sm;
  let endMin = startMin + 60;
  if (m[3] !== undefined && m[4] !== undefined) {
    const eh = Number(m[3]), em = Number(m[4]);
    if (eh >= 0 && eh <= 23 && em >= 0 && em <= 59) {
      const cand = eh * 60 + em;
      endMin = cand >= startMin ? cand : cand + 1440;
    }
  }
  return { startMin, endMin };
}

export function isTargetLesItem(it) {
  if (!it || typeof it !== 'object') return false;
  const title = String(it.title || '').trim();
  if (!title) return false;
  if (it.type === 'ppa' || /\bppa\b/i.test(title)) return false;
  return !!parseWindow(it.time);
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function corsHeaders(req, env) {
  const reqOrigin = req?.headers?.get?.('Origin') || '';
  const allowCfg = String(env?.ALLOWED_ORIGIN || '*').trim();
  let allowOrigin = '*';
  if (allowCfg && allowCfg !== '*') {
    const list = allowCfg.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = list.includes(reqOrigin) ? reqOrigin : list[0];
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  };
}

function jsonRes(data, status, req, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(req, env)
    }
  });
}

function validateSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String(sub.keys?.p256dh || '').trim();
  const auth = String(sub.keys?.auth || '').trim();
  if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) return null;
  return { endpoint, keys: { p256dh, auth } };
}

function sanitizeSchedulePayload(arr) {
  if (!Array.isArray(arr) || arr.length !== 7) return null;
  return arr.map((day) => {
    if (!Array.isArray(day)) return [];
    return day.slice(0, 50).map((it) => {
      if (!it || typeof it !== 'object') return null;
      const title = String(it.title || '').trim().slice(0, 60);
      if (!title) return null;
      const type = String(it.type || 'custom').trim().slice(0, 20);
      const id = String(it.id || title).trim().slice(0, 40);
      const time = typeof it.time === 'string' ? it.time.trim().slice(0, 30) : '';
      return { id, title, type, time };
    }).filter(Boolean);
  });
}

export async function evaluateAndDispatchAll(env, nowDate = new Date(), fetchImpl = fetch) {
  if (!env?.ZASHFLOW_PUSH_KV || !env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_JWK) {
    return { evaluated: 0, sent: 0, skipped: 'unconfigured' };
  }
  const jkt = jktNowInfo(nowDate);
  const { iso, dayIdx, nowMin } = jkt;

  const keys = [];
  let cursor;
  do {
    const page = await env.ZASHFLOW_PUSH_KV.list({ prefix: 'sub:', cursor });
    for (const k of page.keys || []) keys.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  let evaluated = 0;
  let sent = 0;
  let removed = 0;

  for (const keyName of keys) {
    const raw = await env.ZASHFLOW_PUSH_KV.get(keyName);
    if (!raw) continue;
    let rec;
    try { rec = JSON.parse(raw); } catch { continue; }
    if (!rec?.subscription || rec.reminder?.enabled === false) continue;

    evaluated++;
    const subHash = keyName.slice(4);
    const items = Array.isArray(rec.schedule?.[dayIdx]) ? rec.schedule[dayIdx] : [];
    const leadRaw = Number(rec.reminder?.leadMin);
    const lead = [10, 15, 30, 60].includes(leadRaw) ? leadRaw : 15;
    const silent = rec.reminder?.sound === false;
    const userId = rec.user === 'niza' ? 'niza' : 'zaki';
    const userName = String(rec.userName || (userId === 'niza' ? 'Niza' : 'Zaki')).slice(0, 30);

    for (const it of items) {
      if (!isTargetLesItem(it)) continue;
      const win = parseWindow(it.time);
      if (!win) continue;

      const preMin = Math.max(0, win.startMin - lead);
      let kind = null;
      if (nowMin >= preMin && nowMin <= preMin + 2 && nowMin < win.startMin) {
        kind = 'pre';
      } else if (nowMin >= win.startMin && nowMin <= win.startMin + 2) {
        kind = 'start';
      }
      if (!kind) continue;

      const safeId = String(it.id || it.title).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'les';
      const dedupKey = `${userId}:${iso}:${it.id || it.title}:${kind}:${lead}`;
      const firedKey = `fired:${subHash}:${iso}:${safeId}:${kind}:${lead}`;
      const already = await env.ZASHFLOW_PUSH_KV.get(firedKey);
      if (already) continue;

      const left = Math.max(1, win.startMin - nowMin);
      const title = kind === 'pre'
        ? `Pengingat ${it.title} · ${left} menit lagi`
        : `Waktunya ${it.title} Sekarang`;
      const body = kind === 'pre'
        ? `${DAYS_ID[dayIdx]} · ${it.time} · ${userName}`
        : `Dimulai sekarang · ${DAYS_ID[dayIdx]} · ${it.time} · ${userName}`;

      try {
        const res = await sendWebPush({
          subscription: rec.subscription,
          payload: {
            title,
            body,
            tag: `zashflow-rem-${userId}-${iso}-${safeId}-${kind}`,
            silent,
            user: userId,
            view: 'schedule',
            url: rec.pageUrl || '',
            kind,
            dedupKey
          },
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidPrivateJwk: env.VAPID_PRIVATE_JWK,
          vapidSubject: env.VAPID_SUBJECT || 'mailto:zakialghozali11@gmail.com',
          fetchImpl
        });
        if (res.gone) {
          await env.ZASHFLOW_PUSH_KV.delete(keyName);
          removed++;
          break;
        }
        if (res.ok) {
          await env.ZASHFLOW_PUSH_KV.put(firedKey, String(Date.now()), { expirationTtl: 129600 });
          sent++;
        }
      } catch (err) {
        console.error(JSON.stringify({ event: 'push_send_error', message: String(err?.message || err) }));
      }
    }
  }

  return { iso, dayIdx, nowMin, evaluated, sent, removed };
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    }
    const url = new URL(req.url);

    if (req.method === 'GET' && url.pathname === '/health') {
      const info = jktNowInfo();
      return jsonRes({
        ok: true,
        service: 'zashflow-push-worker',
        wib: info,
        vapidConfigured: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK)
      }, 200, req, env);
    }

    if (req.method === 'GET' && url.pathname === '/vapid-public-key') {
      if (!env.VAPID_PUBLIC_KEY) {
        return jsonRes({ error: 'VAPID_PUBLIC_KEY belum dikonfigurasi di server worker' }, 503, req, env);
      }
      return jsonRes({ publicKey: env.VAPID_PUBLIC_KEY }, 200, req, env);
    }

    if (req.method === 'POST' && url.pathname === '/subscribe') {
      let body;
      try { body = await req.json(); } catch { return jsonRes({ error: 'JSON tidak valid' }, 400, req, env); }
      const subscription = validateSubscription(body?.subscription);
      const schedule = sanitizeSchedulePayload(body?.schedule);
      if (!subscription || !schedule) {
        return jsonRes({ error: 'Data subscription atau jadwal tidak valid' }, 400, req, env);
      }
      const subHash = await sha256Hex(subscription.endpoint);
      const deviceId = typeof body?.deviceId === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.deviceId) ? body.deviceId : '';
      if (deviceId) {
        const prevHash = await env.ZASHFLOW_PUSH_KV.get(`dev:${deviceId}`);
        if (prevHash && prevHash !== subHash) {
          await env.ZASHFLOW_PUSH_KV.delete(`sub:${prevHash}`);
        }
        await env.ZASHFLOW_PUSH_KV.put(`dev:${deviceId}`, subHash);
      }
      const user = body?.user === 'niza' ? 'niza' : 'zaki';
      const userName = String(body?.userName || (user === 'niza' ? 'Niza' : 'Zaki')).slice(0, 30);
      const leadRaw = Number(body?.reminder?.leadMin);
      const leadMin = [10, 15, 30, 60].includes(leadRaw) ? leadRaw : 15;
      const record = {
        subscription,
        deviceId,
        user,
        userName,
        pageUrl: typeof body?.pageUrl === 'string' && /^https?:\/\//i.test(body.pageUrl) ? body.pageUrl.slice(0, 300) : '',
        schedule,
        reminder: {
          enabled: body?.reminder?.enabled !== false,
          leadMin,
          sound: body?.reminder?.sound !== false
        },
        updatedAt: Date.now()
      };
      await env.ZASHFLOW_PUSH_KV.put(`sub:${subHash}`, JSON.stringify(record));
      return jsonRes({ ok: true, subId: subHash.slice(0, 12) }, 200, req, env);
    }

    if (req.method === 'POST' && url.pathname === '/unsubscribe') {
      let body;
      try { body = await req.json(); } catch { return jsonRes({ error: 'JSON tidak valid' }, 400, req, env); }
      const endpoint = String(body?.endpoint || body?.subscription?.endpoint || '').trim();
      if (!endpoint) return jsonRes({ error: 'Endpoint wajib diisi' }, 400, req, env);
      const subHash = await sha256Hex(endpoint);
      try {
        const raw = await env.ZASHFLOW_PUSH_KV.get(`sub:${subHash}`);
        const rec = raw ? JSON.parse(raw) : null;
        if (rec?.deviceId) {
          const curHash = await env.ZASHFLOW_PUSH_KV.get(`dev:${rec.deviceId}`);
          if (curHash === subHash) await env.ZASHFLOW_PUSH_KV.delete(`dev:${rec.deviceId}`);
        }
      } catch { /* noop */ }
      await env.ZASHFLOW_PUSH_KV.delete(`sub:${subHash}`);
      return jsonRes({ ok: true }, 200, req, env);
    }

    if (req.method === 'POST' && url.pathname === '/test') {
      if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
        return jsonRes({ error: 'VAPID keys belum dikonfigurasi' }, 503, req, env);
      }
      let body;
      try { body = await req.json(); } catch { return jsonRes({ error: 'JSON tidak valid' }, 400, req, env); }
      const subscription = validateSubscription(body?.subscription);
      if (!subscription) return jsonRes({ error: 'Subscription tidak valid' }, 400, req, env);
      const delayMs = Math.max(0, Math.min(Number(body?.delayMs) || 0, 5000));
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      const user = body?.user === 'niza' ? 'niza' : 'zaki';
      const userName = String(body?.userName || (user === 'niza' ? 'Niza' : 'Zaki')).slice(0, 30);
      const customTitle = typeof body?.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 90) : '';
      const customBody = typeof body?.body === 'string' && body.body.trim() ? body.body.trim().slice(0, 200) : '';
      const customTag = typeof body?.tag === 'string' && body.tag.trim() ? body.tag.trim().slice(0, 90) : '';
      const res = await sendWebPush({
        subscription,
        payload: {
          title: customTitle || 'Pengingat Les · 15 menit lagi',
          body: customBody || `Pengingat jadwal Les ${userName} aktif.`,
          tag: customTag || `zashflow-sched-test-${user}`,
          silent: body?.silent === true,
          user,
          view: 'schedule',
          url: typeof body?.pageUrl === 'string' ? body.pageUrl : '',
          kind: body?.kind === 'start' ? 'start' : 'pre'
        },
        vapidPublicKey: env.VAPID_PUBLIC_KEY,
        vapidPrivateJwk: env.VAPID_PRIVATE_JWK,
        vapidSubject: env.VAPID_SUBJECT || 'mailto:zakialghozali11@gmail.com'
      });
      return jsonRes({ ok: res.ok, status: res.status, gone: res.gone }, res.ok ? 200 : 502, req, env);
    }

    return jsonRes({ error: 'Not Found' }, 404, req, env);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const summary = await evaluateAndDispatchAll(env, new Date(event?.scheduledTime || Date.now()));
      console.log(JSON.stringify({ event: 'cron_dispatch', ...summary }));
    })());
  }
};
