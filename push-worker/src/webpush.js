/* ZashFlow Zero-Dependency Web Push Crypto (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) */

const te = new TextEncoder();

export function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(str) {
  const norm = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function hkdfSha256(ikmBytes, saltBytes, infoBytes, bits) {
  const baseKey = await crypto.subtle.importKey('raw', ikmBytes, 'HKDF', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: infoBytes },
    baseKey,
    bits
  );
  return new Uint8Array(derived);
}

export async function buildVapidAuthHeader({ endpoint, publicKeyB64, privateJwk, subject = 'mailto:zakialghozali11@gmail.com' }) {
  const parsedJwk = typeof privateJwk === 'string' ? JSON.parse(privateJwk) : privateJwk;
  if (!parsedJwk || !parsedJwk.d || !parsedJwk.x || !parsedJwk.y) {
    throw new Error('Invalid VAPID_PRIVATE_JWK');
  }
  const jwk = { kty: 'EC', crv: 'P-256', x: parsedJwk.x, y: parsedJwk.y, d: parsedJwk.d, ext: true };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const headerB64 = b64urlEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claimsB64 = b64urlEncode(te.encode(JSON.stringify({ aud, exp, sub: subject || 'mailto:zakialghozali11@gmail.com' })));
  const unsigned = `${headerB64}.${claimsB64}`;
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    te.encode(unsigned)
  );
  const jwt = `${unsigned}.${b64urlEncode(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${publicKeyB64}`;
}

export async function encryptWebPushPayload(payloadInput, keys) {
  const payloadBytes = payloadInput instanceof Uint8Array
    ? payloadInput
    : te.encode(typeof payloadInput === 'string' ? payloadInput : JSON.stringify(payloadInput));
  if (payloadBytes.length > 3800) {
    throw new Error('Push payload exceeds single aes128gcm record limit');
  }
  const uaPublicBytes = b64urlDecode(keys?.p256dh);
  const authSecret = b64urlDecode(keys?.auth);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret');
  }

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );

  const keyInfo = concatBytes(te.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfSha256(ecdhSecret, authSecret, keyInfo, 256);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfSha256(ikm, salt, te.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdfSha256(ikm, salt, te.encode('Content-Encoding: nonce\0'), 96);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const padded = concatBytes(payloadBytes, Uint8Array.of(2));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, padded)
  );

  const rsHeader = new Uint8Array([0x00, 0x00, 0x10, 0x00]); // rs = 4096 big-endian
  const idLenHeader = Uint8Array.of(asPublicBytes.length);   // 65 bytes
  return concatBytes(salt, rsHeader, idLenHeader, asPublicBytes, ciphertext);
}

export async function sendWebPush({
  subscription,
  payload,
  vapidPublicKey,
  vapidPrivateJwk,
  vapidSubject = 'mailto:zakialghozali11@gmail.com',
  fetchImpl = fetch,
  ttl = 3600
}) {
  const endpoint = subscription?.endpoint;
  if (typeof endpoint !== 'string' || !/^https:\/\//i.test(endpoint)) {
    throw new Error('Invalid push subscription endpoint');
  }
  const encryptedBody = await encryptWebPushPayload(payload, subscription.keys || {});
  const authHeader = await buildVapidAuthHeader({
    endpoint,
    publicKeyB64: vapidPublicKey,
    privateJwk: vapidPrivateJwk,
    subject: vapidSubject
  });
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'TTL': String(ttl),
      'Urgency': 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Authorization': authHeader
    },
    body: encryptedBody
  });
  return {
    ok: res.ok,
    status: res.status,
    gone: res.status === 404 || res.status === 410
  };
}
