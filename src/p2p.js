// Live computer -> phone transfer over WebRTC.
// PeerJS's free cloud server only introduces the two devices (signaling: connection details, never chat data).
// The backup then flows device to device over an encrypted WebRTC channel, and is encrypted a second time
// with the key from the QR code (see transfer.js), so no server or relay can read it.
import { pack, unpack } from './transfer.js';

const PIECE = 64 * 1024;          // WebRTC messages must stay small
const HIGH_WATER = 8 * 1024 * 1024;
const CONNECT_TIMEOUT = 25_000;

export async function openPeer() {
  const { Peer } = await import('peerjs');
  const peer = new Peer({ debug: 0 });
  await new Promise((resolve, reject) => {
    peer.on('open', resolve);
    peer.on('error', e => reject(new Error(`Could not reach the connection service (${e.type || e.message}). Check the internet connection, or use "Save as file instead".`)));
  });
  return peer;
}

/** Computer side: stream an encrypted bundle of files to a phone that connected. */
export async function send(conn, entries, key, total, onProgress) {
  if (!conn.open) await new Promise(r => conn.on('open', r));
  const finished = new Promise((resolve, reject) => {
    conn.on('data', d => {
      if (d === 'done') resolve();
      else if (typeof d === 'string' && d.startsWith('error:')) reject(new Error(`The phone reported: ${d.slice(6)}`));
    });
    conn.on('close', () => reject(new Error('The phone disconnected before the transfer finished.')));
  });
  finished.catch(() => {});  // handled below; avoid an unhandled rejection while still sending
  conn.send(JSON.stringify({ total }));
  let sent = 0;
  for await (const piece of pack(entries, key)) {
    for (let o = 0; o < piece.length; o += PIECE) {
      const part = piece.slice(o, o + PIECE);
      while (conn.dataChannel.bufferedAmount > HIGH_WATER) {
        if (!conn.open) throw new Error('The phone disconnected before the transfer finished.');
        await new Promise(r => setTimeout(r, 25));
      }
      conn.send(part.buffer);
      sent += part.length; onProgress?.(sent);
    }
  }
  conn.send('end');
  await finished;
}

/** Phone side: connect to the computer named in the QR code and save every file with onFile(path, blob). */
export async function receive(peerId, key, onFile, onProgress) {
  const peer = await openPeer();
  try {
    const conn = peer.connect(peerId, { reliable: true, serialization: 'raw' });
    // Listen before the channel opens: the computer starts sending the moment it does, and early messages would be lost.
    let total = 0, got = 0, controller;
    const stream = new ReadableStream({ start(c) { controller = c; } });
    conn.on('data', d => {
      if (typeof d === 'string') {
        if (d === 'end') controller.close();
        else if (d.startsWith('{')) total = JSON.parse(d).total || 0;
        return;
      }
      const bytes = new Uint8Array(d);
      got += bytes.length; onProgress?.(got, total);
      controller.enqueue(bytes);
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Could not connect to the computer. Put both on the same Wi-Fi and try again, or use "Save as file instead" on the computer.')), CONNECT_TIMEOUT);
      conn.on('open', () => { clearTimeout(t); resolve(); });
      peer.on('error', e => { clearTimeout(t); reject(new Error(e.type === 'peer-unavailable' ? 'This QR code has expired. Show a new one on the computer.' : `Connection failed (${e.type || e.message}).`)); });
    });
    conn.on('close', () => { try { controller.error(new Error('The computer disconnected before the transfer finished.')); } catch { /* already closed */ } });
    try {
      const n = await unpack(stream, key, onFile);
      conn.send('done');
      return n;
    } catch (e) {
      if (conn.open) conn.send(`error:${e.message}`);
      throw e;
    }
  } finally {
    setTimeout(() => peer.destroy(), 1500);  // let the last message go out
  }
}
