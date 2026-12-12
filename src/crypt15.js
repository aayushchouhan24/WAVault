// Decrypt WhatsApp end-to-end encrypted local backups (.crypt15) with the 64-digit key,
// entirely in the browser (WebCrypto AES-GCM + DecompressionStream). Mirrors wa-crypt-tools.

export class WrongKey extends Error {}

const enc = new TextEncoder();

async function hmac(keyBytes, data) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

export function parseHexKey(hex) {
  const clean = hex.replace(/\s/g, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new WrongKey('The key must be the 64-digit code from WhatsApp (0-9 and a-f).');
  return Uint8Array.from(clean.match(/../g), b => parseInt(b, 16));
}

/** Root key -> AES key: one round of WhatsApp's HMAC-SHA256 loop with message "backup encryption". */
export async function deriveKey(rootKey) {
  const prk = await hmac(new Uint8Array(32), rootKey);
  const okm = await hmac(prk, new Uint8Array([...enc.encode('backup encryption'), 1]));
  return crypto.subtle.importKey('raw', okm, 'AES-GCM', false, ['decrypt']);
}

function varint(b, i) {
  let v = 0, shift = 0;
  for (;;) {
    const x = b[i++];
    v += (x & 0x7f) * 2 ** shift;
    if (!(x & 0x80)) return [v, i];
    shift += 7;
  }
}

/** Find the 16-byte IV in the BackupPrefix protobuf: field 3 (c15_iv) -> field 1 (IV). */
function findIv(proto) {
  for (let i = 0; i < proto.length;) {
    let tag; [tag, i] = varint(proto, i);
    const field = Math.floor(tag / 8), wire = tag & 7;
    if (wire === 0) { [, i] = varint(proto, i); continue; }
    if (wire === 1) { i += 8; continue; }
    if (wire === 5) { i += 4; continue; }
    if (wire !== 2) break;
    let len; [len, i] = varint(proto, i);
    const body = proto.subarray(i, i + len);
    i += len;
    if (field === 3 && body[0] === 0x0a && body[1] === 16) return body.slice(2, 18);
  }
  throw new Error('Not a .crypt15 backup (no IV found in header)');
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * @param {ArrayBuffer|Uint8Array} file  whole .crypt15 file
 * @param {CryptoKey} aesKey             from deriveKey()
 * @returns {Promise<Uint8Array>}        decrypted, decompressed SQLite database
 */
export async function decryptCrypt15(file, aesKey) {
  const b = file instanceof Uint8Array ? file : new Uint8Array(file);
  const protoSize = b[0];
  const start = b[1] === 1 ? 2 : 1;               // optional feature-table flag (msgstore only)
  const iv = findIv(b.subarray(start, start + protoSize));
  const body = b.subarray(start + protoSize);
  let plain = null;
  // Normal file: ciphertext | 16-byte GCM tag | 16-byte MD5 checksum. Multi-file backups have no checksum.
  for (const end of [body.length - 16, body.length]) {
    try {
      plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, body.subarray(0, end)));
      break;
    } catch { /* try the other layout */ }
  }
  if (!plain) throw new WrongKey('Could not decrypt: wrong key, or this backup was made with a different key.');
  let out;
  try { out = await inflate(plain); } catch { out = plain; }
  if (new TextDecoder().decode(out.subarray(0, 15)) !== 'SQLite format 3') {
    throw new WrongKey('The file decrypted but is not a database. Wrong file?');
  }
  return out;
}
