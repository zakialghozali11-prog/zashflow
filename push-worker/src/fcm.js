/* ZashFlow Zero-Dependency Firebase Cloud Messaging HTTP v1 Client (WebCrypto RS256 OAuth2 JWT) */
import { b64urlEncode } from './webpush.js';

const te = new TextEncoder();
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cachedToken = { accessToken: '', expiresAt: 0, email: '' };

function pemToArrayBuffer(pem) {
  const normalized = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(normalized);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function isFcmConfigured(env) {
  return Boolean(
    env?.FIREBASE_PROJECT_ID &&
    env?.FIREBASE_CLIENT_EMAIL &&
    env?.FIREBASE_PRIVATE_KEY
  );
}

export async function getGoogleAccessToken({ clientEmail, privateKey, fetchImpl = fetch }) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cachedToken.accessToken &&
    cachedToken.email === clientEmail &&
    cachedToken.expiresAt > nowSec + 120
  ) {
    return cachedToken.accessToken;
  }

  const keyBuf = pemToArrayBuffer(privateKey);
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuf,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const headerB64 = b64urlEncode(te.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimB64 = b64urlEncode(te.encode(JSON.stringify({
    iss: clientEmail,
    scope: FCM_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600
  })));
  const unsigned = `${headerB64}.${claimB64}`;
  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signingKey, te.encode(unsigned));
  const assertion = `${unsigned}.${b64urlEncode(new Uint8Array(sigBuf))}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion
  });
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.access_token) {
    throw new Error(`Google OAuth2 error HTTP ${res.status}: ${json?.error_description || json?.error || 'unknown'}`);
  }

  cachedToken = {
    accessToken: json.access_token,
    expiresAt: nowSec + Number(json.expires_in || 3500),
    email: clientEmail
  };
  return cachedToken.accessToken;
}

export function buildHighPriorityFcmMessage({ token, title, body, data = {}, silent = false }) {
  const strData = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined && v !== null) strData[String(k)] = String(v);
  }
  const aps = {
    alert: {
      title: String(title || 'ZashFlow'),
      body: String(body || 'Scheduled reminder.')
    },
    sound: silent ? '' : 'default',
    'interruption-level': 'time-sensitive',
    badge: 1
  };
  if (silent) delete aps.sound;

  return {
    message: {
      token: String(token),
      notification: {
        title: String(title || 'ZashFlow'),
        body: String(body || 'Scheduled reminder.')
      },
      data: strData,
      android: {
        priority: 'HIGH',
        notification: {
          channel_id: 'zashflow_floating_alerts',
          notification_priority: 'PRIORITY_MAX',
          default_sound: !silent,
          default_vibrate_timings: true,
          visibility: 'PUBLIC'
        }
      },
      apns: {
        headers: {
          'apns-priority': '10',
          'apns-push-type': 'alert'
        },
        payload: { aps }
      }
    }
  };
}

export async function sendFcmV1Push({
  env,
  token,
  title,
  body,
  data = {},
  silent = false,
  fetchImpl = fetch
}) {
  if (!isFcmConfigured(env)) {
    return { ok: false, status: 503, unregistered: false, error: 'FCM HTTP v1 secrets are not configured' };
  }
  const accessToken = await getGoogleAccessToken({
    clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: env.FIREBASE_PRIVATE_KEY,
    fetchImpl
  });

  const payload = buildHighPriorityFcmMessage({ token, title, body, data, silent });
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/messages:send`;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify(payload)
  });

  const json = await res.json().catch(() => ({}));
  const errCode = json?.error?.details?.find?.((d) => d?.errorCode)?.errorCode || json?.error?.status || '';
  const unregistered = res.status === 404 || errCode === 'UNREGISTERED' || errCode === 'INVALID_ARGUMENT';
  return {
    ok: res.ok,
    status: res.status,
    unregistered,
    name: json?.name || '',
    error: res.ok ? '' : (json?.error?.message || `HTTP ${res.status}`)
  };
}
