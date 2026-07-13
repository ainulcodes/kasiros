import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// Password hashing via scrypt (built into Node — no native deps).
//
// scrypt is acceptable for password hashing in 2024 (NIST SP 800-63B recognizes
// it as a strong PBKDF). argon2id is the bleeding-edge preferred, but scrypt
// avoids a native dependency in the container and has been audited extensively.
//
// Storage format (PHC-ish, single-string roundtrip):
//   scrypt$N=<N>,r=<r>,p=<p>$<saltb64>$<hashb64>
// Defaults: N=2^15 (32k), r=8, p=1. ~30ms per verify on a typical Cloud Run
// vCPU — slow enough to deter brute-force without making login feel laggy.

// Wrap the callback-based scrypt with a promise that takes options.
function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

const KEYLEN = 32;
const SALT_BYTES = 16;
const N = 32_768; // 2^15
const r = 8;
const p = 1;

function b64(buf: Buffer): string {
  return buf.toString('base64');
}
function b64decode(s: string): Buffer {
  return Buffer.from(s, 'base64');
}

export async function hashPassword(plaintext: string): Promise<string> {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('password must be a non-empty string');
  }
  const salt = randomBytes(SALT_BYTES);
  // maxmem must allow N=32768 → ~128*N*r ≈ 33 MB; bump headroom.
  const derived = await scrypt(plaintext, salt, KEYLEN, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$N=${N},r=${r},p=${p}$${b64(salt)}$${b64(derived)}`;
}

export async function verifyPassword(plaintext: string, encoded: string): Promise<boolean> {
  // Constant-time fail on malformed hashes (e.g. legacy rows or DB corruption).
  if (typeof encoded !== 'string' || !encoded.startsWith('scrypt$')) return false;
  const parts = encoded.split('$');
  if (parts.length !== 4) return false;
  const params = Object.fromEntries(parts[1].split(',').map((kv) => kv.split('=')));
  const Np = Number(params.N);
  const rp = Number(params.r);
  const pp = Number(params.p);
  if (!Np || !rp || !pp) return false;

  const salt = b64decode(parts[2]);
  const expected = b64decode(parts[3]);
  let derived: Buffer;
  try {
    derived = await scrypt(plaintext, salt, expected.length, {
      N: Np, r: rp, p: pp, maxmem: 64 * 1024 * 1024
    });
  } catch {
    return false;
  }
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
