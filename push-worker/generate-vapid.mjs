import crypto from 'node:crypto';

function b64urlDecode(s) {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(norm + (norm.length % 4 ? '='.repeat(4 - (norm.length % 4)) : ''), 'base64');
}

function b64urlEncode(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const privJwk = privateKey.export({ format: 'jwk' });
const pubRaw = Buffer.concat([Buffer.from([0x04]), b64urlDecode(privJwk.x), b64urlDecode(privJwk.y)]);
const vapidPublicKey = b64urlEncode(pubRaw);
const vapidPrivateJwkJson = JSON.stringify({
  kty: privJwk.kty,
  crv: privJwk.crv,
  x: privJwk.x,
  y: privJwk.y,
  d: privJwk.d
});

console.log('=== ZashFlow VAPID Keys (P-256) ===\n');
console.log('VAPID_PUBLIC_KEY:');
console.log(vapidPublicKey);
console.log('\nVAPID_PRIVATE_JWK:');
console.log(vapidPrivateJwkJson);
console.log('\nNext commands inside push-worker/:');
console.log('  1. npx wrangler kv namespace create ZASHFLOW_PUSH_KV');
console.log('     (Paste the returned id into wrangler.jsonc)');
console.log('  2. npx wrangler secret put VAPID_PUBLIC_KEY');
console.log('  3. npx wrangler secret put VAPID_PRIVATE_JWK');
console.log('  4. npx wrangler deploy');
