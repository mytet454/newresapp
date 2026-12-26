/**
 * src/utils/random.ts
 * Cryptographically strong random ID, token, UUID, and integer helpers.
 * Uses globalThis.crypto.getRandomValues / crypto.randomUUID exclusively (never Math.random).
 */

function getCrypto(): Crypto {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('Cryptographically secure random generator (crypto.getRandomValues) is unavailable.');
  }
  return c;
}

export function secureRandomHex(byteLength = 12): string {
  const safeLen = Math.max(1, Math.floor(byteLength));
  const bytes = new Uint8Array(safeLen);
  getCrypto().getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function secureRandomUuid(): string {
  const c = getCrypto();
  if (typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function secureRandomId(prefix: string, suffix = '', byteLength = 8): string {
  return `${prefix}_${Date.now().toString(36)}_${secureRandomHex(byteLength)}${suffix}`;
}

/**
 * Unbiased cryptographically random integer in [minInclusive, maxExclusive).
 */
export function secureRandomInt(minInclusive: number, maxExclusive: number): number {
  const min = Math.ceil(minInclusive);
  const max = Math.floor(maxExclusive);
  if (max <= min) {
    throw new RangeError('maxExclusive must be greater than minInclusive');
  }
  const range = max - min;
  const c = getCrypto();
  const maxUint32 = 0x100000000;
  const limit = maxUint32 - (maxUint32 % range);
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    c.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return min + (val % range);
}

/**
 * Generates a unique numeric value safe for React state/intent nonces.
 */
export function secureNonce(): string {
  return `${Date.now()}_${secureRandomHex(8)}`;
}
