// Client-side Zero-Knowledge Cryptography (Web Crypto API)
// AES-256-GCM authenticated encryption + PBKDF2-SHA256 (310,000 iterations)

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  const chunk = 0x4000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Secure Web Crypto is unavailable. Please open this page over HTTPS in Safari.');
  }
  return subtle;
}

export async function deriveVaultKey(passcode, saltB64, iterations = 310000) {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(String(passcode || '')),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64ToBytes(saltB64),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable key stays locked in Web Crypto memory
    ['encrypt', 'decrypt']
  );
}

export async function decryptVaultBundle(bundle, passcode) {
  const subtle = getSubtle();
  const key = await deriveVaultKey(passcode, bundle.saltB64, bundle.iterations);
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(bundle.ivB64) },
    key,
    b64ToBytes(bundle.ciphertextB64)
  );
  const json = new TextDecoder().decode(plainBuf);
  return { data: JSON.parse(json), key };
}

export async function encryptStateEnvelope(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(JSON.stringify(obj));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
  return {
    v: 1,
    alg: 'AES-256-GCM',
    ivB64: bytesToB64(iv),
    ctB64: bytesToB64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptStateEnvelope(envelope, key) {
  if (!envelope?.ivB64 || !envelope?.ctB64) return null;
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(envelope.ivB64) },
    key,
    b64ToBytes(envelope.ctB64)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

// Strict URL sanitizer preventing javascript:, data:, vbscript: XSS vectors
export function sanitizeUrl(raw, fallback = 'https://www.linkedin.com/jobs/') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  const normalized = /^www\./i.test(s) ? `https://${s}` : s;
  try {
    const u = new URL(normalized);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
  } catch {}
  return fallback;
}
