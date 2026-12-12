// Builds a synthetic .crypt15 file with a random key, then checks the decryptor against it.
// Optional real-file check: node test/crypt15.test.mjs <file.crypt15> <hexkey> [expected.db]
import { readFileSync } from 'node:fs';
import { createHmac, randomBytes, webcrypto } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import assert from 'node:assert';
import { parseHexKey, deriveKey, decryptCrypt15, WrongKey } from '../src/crypt15.js';

const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

/** Same layout WhatsApp writes: [protoSize][0x01 flag][BackupPrefix{3:{1:iv}}][ciphertext|tag][md5]. */
async function makeCrypt15(rootKey, plain, { flag = true, checksum = true } = {}) {
  const okm = hmac(hmac(Buffer.alloc(32), rootKey), Buffer.concat([Buffer.from('backup encryption'), Buffer.from([1])]));
  const iv = randomBytes(16);
  const key = await webcrypto.subtle.importKey('raw', okm, 'AES-GCM', false, ['encrypt']);
  const ct = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, deflateSync(plain)));
  const proto = Buffer.concat([Buffer.from([0x1a, 18, 0x0a, 16]), iv]);
  return Buffer.concat([Buffer.from([proto.length]), flag ? Buffer.from([1]) : Buffer.alloc(0), proto, ct,
    checksum ? randomBytes(16) : Buffer.alloc(0)]);
}

const rootHex = randomBytes(32).toString('hex');
const db = Buffer.concat([Buffer.from('SQLite format 3\0'), randomBytes(4096)]);
const aes = await deriveKey(parseHexKey(rootHex.replace(/(.{4})/g, '$1 ')));  // spaces are allowed

for (const opts of [{}, { flag: false }, { checksum: false }]) {
  const out = await decryptCrypt15(await makeCrypt15(Buffer.from(rootHex, 'hex'), db, opts), aes);
  assert.deepStrictEqual(Buffer.from(out), db, `round trip failed for ${JSON.stringify(opts)}`);
}

const file = await makeCrypt15(Buffer.from(rootHex, 'hex'), db);
await assert.rejects(decryptCrypt15(file, await deriveKey(new Uint8Array(32))), WrongKey, 'wrong key must be rejected');
const notDb = await makeCrypt15(Buffer.from(rootHex, 'hex'), Buffer.from('hello'));
await assert.rejects(decryptCrypt15(notDb, aes), WrongKey, 'non-database payload must be rejected');
assert.throws(() => parseHexKey('abc'), WrongKey);
assert.throws(() => parseHexKey('g'.repeat(64)), WrongKey);
console.log('crypt15 ok');

const [real, hex, expected] = process.argv.slice(2);
if (real) {
  const bytes = readFileSync(real);
  const out = await decryptCrypt15(bytes, await deriveKey(parseHexKey(hex)));
  if (expected) assert.deepStrictEqual(Buffer.from(out), readFileSync(expected), 'output differs from reference');
  console.log('real file ok', out.length, 'bytes');
}
