// .wavault transfer file: an encrypted bundle of backup files, for moving a backup to another device
// (for example from the PC to a phone). The 256-bit key travels separately, inside a QR code.
//
// File:      "WAVX" 0x01 | frame | frame | ...
// Frame:     u32 length | AES-256-GCM(chunk of at most 1 MiB)
//            IV = 4 zero bytes + u64 frame number; AAD = 1 on the last frame, else 0 (detects a cut-off file)
// Plaintext: records "u16 path length | path (UTF-8) | u64 size | bytes", ended by a 0 path length.

const MAGIC = new Uint8Array([0x57, 0x41, 0x56, 0x58, 1]);  // "WAVX" v1
const CHUNK = 1 << 20;
const enc = new TextEncoder(), dec = new TextDecoder();

export class BadTransferKey extends Error {}

export const newKey = () => crypto.getRandomValues(new Uint8Array(32));
export const keyToText = k => btoa(String.fromCharCode(...k)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function keyFromText(t) {
  const s = atob(String(t).trim().replace(/-/g, '+').replace(/_/g, '/'));
  if (s.length !== 32) throw new BadTransferKey('That transfer code is not complete.');
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

const aesKey = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
function iv(n) { const v = new Uint8Array(12); new DataView(v.buffer).setBigUint64(4, BigInt(n)); return v; }

/**
 * Encrypt files into .wavault bytes.
 * @param {AsyncIterable<{path: string, blob: Blob}>} entries
 * @returns {AsyncGenerator<Uint8Array>} pieces to write in order
 */
export async function* pack(entries, rawKey) {
  const key = await aesKey(rawKey, 'encrypt');
  let buf = new Uint8Array(CHUNK), n = 0, frames = 0;
  async function frame(plain, last) {
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv(frames++), additionalData: Uint8Array.of(last ? 1 : 0) }, key, plain));
    const out = new Uint8Array(4 + ct.length);
    new DataView(out.buffer).setUint32(0, ct.length);
    out.set(ct, 4);
    return out;
  }
  async function* put(bytes) {
    for (let off = 0; off < bytes.length;) {
      if (n === CHUNK) { yield await frame(buf, false); buf = new Uint8Array(CHUNK); n = 0; }
      const k = Math.min(CHUNK - n, bytes.length - off);
      buf.set(bytes.subarray(off, off + k), n); n += k; off += k;
    }
  }
  yield MAGIC;
  for await (const { path, blob } of entries) {
    const p = enc.encode(path);
    const head = new Uint8Array(2 + p.length + 8), dv = new DataView(head.buffer);
    dv.setUint16(0, p.length); head.set(p, 2); dv.setBigUint64(2 + p.length, BigInt(blob.size));
    yield* put(head);
    const r = blob.stream().getReader();
    for (;;) { const { done, value } = await r.read(); if (done) break; yield* put(value); }
  }
  yield* put(new Uint8Array(2));  // end of records
  yield await frame(buf.subarray(0, n), true);
}

async function* chunks(stream) {
  const r = stream.getReader();
  for (;;) { const { done, value } = await r.read(); if (done) return; yield value; }
}

/** Exact-length reads over an async iterator of byte chunks. */
function reader(iter) {
  let cur = new Uint8Array(0), pos = 0, ended = false;
  async function fill() {
    while (pos >= cur.length && !ended) { const r = await iter.next(); if (r.done) ended = true; else { cur = r.value; pos = 0; } }
  }
  return {
    async some(max) {
      await fill();
      if (pos >= cur.length) return null;
      const out = cur.subarray(pos, Math.min(cur.length, pos + max)); pos += out.length;
      return out;
    },
    async exact(n) {
      const out = new Uint8Array(n);
      for (let k = 0; k < n;) {
        const p = await this.some(n - k);
        if (!p) throw new Error('The transfer file is cut off. Copy it to this device again.');
        out.set(p, k); k += p.length;
      }
      return out;
    },
    async atEnd() { await fill(); return pos >= cur.length; },
  };
}

/**
 * Decrypt a .wavault stream and hand each file to onFile(path, blob) as soon as it is complete.
 * @returns {Promise<number>} number of files
 */
export async function unpack(stream, rawKey, onFile) {
  const key = await aesKey(rawKey, 'decrypt');
  const outer = reader(chunks(stream));
  const magic = await outer.some(MAGIC.length);
  if (!magic || magic.length !== MAGIC.length || magic.some((b, i) => b !== MAGIC[i])) throw new Error('This is not a WAVault transfer file.');
  async function* plain() {
    for (let n = 0; ; n++) {
      const len = new DataView((await outer.exact(4)).buffer).getUint32(0);
      const ct = await outer.exact(len);
      for (const last of [0, 1]) {
        try {
          yield new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(n), additionalData: Uint8Array.of(last) }, key, ct));
          if (last) return;
          break;
        } catch (e) {
          if (!(e instanceof DOMException) && e?.name !== 'OperationError') throw e;
          if (last) throw new BadTransferKey('Could not unlock this file: it was made with a different QR code, or it is damaged.');
        }
      }
    }
  }
  const inner = reader(plain());
  let count = 0;
  for (;;) {
    const pathLen = new DataView((await inner.exact(2)).buffer).getUint16(0);
    if (!pathLen) break;
    const path = dec.decode(await inner.exact(pathLen));
    if (path.split('/').some(p => p === '..' || p === '') || !path.startsWith('b/')) throw new Error(`Unsafe path in transfer file: ${path}`);
    let left = Number(new DataView((await inner.exact(8)).buffer).getBigUint64(0));
    const parts = [];
    while (left > 0) { const p = await inner.some(Math.min(left, CHUNK)); if (!p) throw new Error('The transfer file is cut off.'); parts.push(p.slice()); left -= p.length; }
    await onFile(path, new Blob(parts));
    count++;
  }
  if (!await inner.atEnd() || !await outer.atEnd()) throw new Error('The transfer file has extra data after the end.');
  return count;
}
