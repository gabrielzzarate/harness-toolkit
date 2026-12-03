/**
 * `node:crypto` for the artifact build. The shared code uses it for a temp
 * file suffix (`randomBytes`) and a catalog fingerprint (`createHash`), which
 * only has to tell two scans apart, so a fast non-cryptographic 64-bit hash
 * (two FNV-1a lanes) stands in for SHA-1.
 */
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export function randomBytes(size: number): { toString(encoding: 'hex'): string } {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return { toString: () => hex(bytes) };
}

export function createHash(_algorithm: string) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  const hash = {
    update(text: string) {
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13);
      }
      return hash;
    },
    digest(_encoding: 'hex') {
      return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
    },
  };
  return hash;
}

export default { randomBytes, createHash };
