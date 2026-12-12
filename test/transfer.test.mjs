// Round-trips a .wavault transfer file and checks that tampering, truncation and wrong keys are caught.
import assert from 'node:assert';
import { randomBytes } from 'node:crypto';
import { pack, unpack, newKey, keyToText, keyFromText, BadTransferKey } from '../src/transfer.js';

const files = [
  { path: 'b/WhatsApp/runs/r1/msgstore.db', blob: new Blob([randomBytes(3 * 1024 * 1024 + 17)]) },  // spans frames
  { path: 'b/WhatsApp/runs/r1/meta.json', blob: new Blob(['{"app":"WhatsApp"}']) },
  { path: 'b/WhatsApp/Media/empty.txt', blob: new Blob([]) },
];
async function* entries() { yield* files; }
const bytesOf = async gen => { const parts = []; for await (const p of gen) parts.push(p); return new Uint8Array(await new Blob(parts).arrayBuffer()); };
const streamOf = bytes => new Blob([bytes]).stream();

const key = newKey();
assert.deepStrictEqual(keyFromText(keyToText(key)), key);
const packed = await bytesOf(pack(entries(), key));

const got = [];
const n = await unpack(streamOf(packed), key, async (path, blob) => got.push({ path, bytes: new Uint8Array(await blob.arrayBuffer()) }));
assert.equal(n, files.length);
for (const [i, f] of files.entries()) {
  assert.equal(got[i].path, f.path);
  assert.deepStrictEqual(got[i].bytes, new Uint8Array(await f.blob.arrayBuffer()));
}

await assert.rejects(unpack(streamOf(packed), newKey(), () => {}), BadTransferKey, 'wrong key must fail');
await assert.rejects(unpack(streamOf(packed.slice(0, packed.length - 40)), key, () => {}), /cut off|unlock/, 'truncated file must fail');
// drop the last frame entirely: the file ends cleanly on a frame boundary but the end marker is missing
const firstFrameEnd = 5 + 4 + new DataView(packed.buffer, 5, 4).getUint32(0);
await assert.rejects(unpack(streamOf(packed.slice(0, firstFrameEnd)), key, () => {}), /cut off/, 'missing last frame must fail');
const flipped = packed.slice(); flipped[100] ^= 1;
await assert.rejects(unpack(streamOf(flipped), key, () => {}), BadTransferKey, 'tampered file must fail');
await assert.rejects(unpack(streamOf(new Uint8Array([1, 2, 3, 4, 5, 6])), key, () => {}), /not a WAVault/);

// paths outside b/ are refused
async function* evil() { yield { path: 'b/../../etc', blob: new Blob(['x']) }; }
await assert.rejects(unpack(streamOf(await bytesOf(pack(evil(), key))), key, () => {}), /Unsafe path/);
assert.throws(() => keyFromText('abc'), BadTransferKey);
console.log('transfer ok');
