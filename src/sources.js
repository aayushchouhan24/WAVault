// Where a backup comes from. Both kinds expose the same shape:
//   { app, label, backupName, backupTime, backupSize,
//     read(rel) -> Promise<Uint8Array>, stream(rel) -> Blob|ReadableStream,
//     exists(rel) -> bool, listMedia() -> Promise<[{rel, size}]>, contacts() -> Promise<vcf text|null> }
// rel paths are relative to the app folder ("WhatsApp Business/"), as WhatsApp stores them in msgstore.db.

import { adbRowsToVcf } from './contacts.js';

const SKIP = new Set(['.trash', '.Thumbs', '.Shared', '.wamocache']);  // caches, not user data
const skipPath = rel => rel.split('/').some(p => SKIP.has(p)) || rel.endsWith('/.nomedia') || rel === '.nomedia';
const pickBackup = list =>  // the current file first, else the newest dated one
  list.sort((a, b) => (a.name !== 'msgstore.db.crypt15') - (b.name !== 'msgstore.db.crypt15') || b.mtime - a.mtime)[0];

/* ---------- 1. a folder copied from the phone (any browser) ---------- */

/** From <input webkitdirectory> files. One source per WhatsApp folder found inside the selection. */
export function folderSources(fileList) {
  const roots = new Map();
  for (const f of fileList) {
    const m = f.webkitRelativePath.match(/^(.*?)\/?Databases\/(msgstore[^/]*\.crypt15)$/);
    if (m) (roots.get(m[1]) || roots.set(m[1], []).get(m[1])).push({ name: m[2], mtime: f.lastModified, size: f.size });
  }
  return [...roots].map(([root, dbs]) => {
    const prefix = root ? root + '/' : '';
    const files = new Map();
    for (const f of fileList) if (f.webkitRelativePath.startsWith(prefix)) files.set(f.webkitRelativePath.slice(prefix.length), f);
    const best = pickBackup(dbs);
    const app = /business/i.test(root) ? 'WhatsApp Business' : 'WhatsApp';
    return {
      kind: 'folder', app, label: `Folder: ${root || 'selected folder'}`,
      backupName: best.name, backupTime: best.mtime, backupSize: best.size,
      exists: rel => files.has(rel),
      read: async rel => new Uint8Array(await files.get(rel).arrayBuffer()),
      stream: rel => files.get(rel),
      listMedia: async () => [...files].filter(([rel]) => rel.startsWith('Media/') && !skipPath(rel)).map(([rel, f]) => ({ rel, size: f.size })),
      contacts: async () => null,
    };
  });
}

/* ---------- 2. direct USB with adb (Chrome/Edge, USB debugging on) ---------- */

const PKGS = { 'com.whatsapp': 'WhatsApp', 'com.whatsapp.w4b': 'WhatsApp Business' };

export const usbSupported = () => 'usb' in navigator;

let conn = null;  // { adb, sync, model, queue } kept open so "Check again" / one-click don't re-prompt

async function connect(ask) {
  if (conn) {
    try { await conn.adb.subprocess.noneProtocol.spawnWaitText('true'); return conn; }  // still plugged in?
    catch { conn = null; }
  }
  const [{ Adb, AdbDaemonTransport }, { AdbDaemonWebUsbDeviceManager }, { default: AdbWebCredentialStore }] = await Promise.all([
    import('@yume-chan/adb'), import('@yume-chan/adb-daemon-webusb'), import('@yume-chan/adb-credential-web')]);
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  if (!manager) throw new Error('This browser cannot talk to USB devices. Use Chrome or Edge, or use the folder option.');
  // a phone this site was already allowed to use connects without the chooser popup
  const device = (await manager.getDevices())[0] || (ask ? await manager.requestDevice() : null);
  if (!device) throw new Error(ask ? 'No phone chosen.' : 'Phone not connected.');
  let connection;
  try { connection = await device.connect(); }
  catch (e) {
    throw new Error('Could not open the phone over USB. Close any adb or Android Studio running on this PC, replug the phone, and try again. ' +
      '(Windows may also need the Google USB driver.) Details: ' + e.message);
  }
  const transport = await AdbDaemonTransport.authenticate({
    serial: device.serial, connection, credentialStore: new AdbWebCredentialStore('WAVault') });
  const adb = new Adb(transport);
  const sync = await adb.sync();
  const model = (await adb.subprocess.noneProtocol.spawnWaitText('getprop ro.product.model')).trim() || device.serial;
  let busy = Promise.resolve();  // the sync socket handles one request at a time
  conn = { adb, sync, model, queue: fn => (busy = busy.then(fn, fn)) };
  return conn;
}

/** Connect (phone shows "Allow USB debugging?" the first time) and list every WhatsApp on it. */
export async function usbSources({ ask = true } = {}) {
  const { adb, sync, model, queue } = await connect(ask);

  // Dual Messenger / work profiles are separate Android users (Samsung Dual Messenger is usually user 95)
  const usersOut = await adb.subprocess.noneProtocol.spawnWaitText('pm list users').catch(() => '');
  const users = [...usersOut.matchAll(/UserInfo\{(\d+):([^:}]*)/g)].map(m => ({ id: +m[1], name: m[2] }));
  if (!users.some(u => u.id === 0)) users.unshift({ id: 0, name: 'Owner' });

  const out = [];
  for (const user of users) {
    const root = user.id === 0 ? '/sdcard' : `/storage/emulated/${user.id}`;
    const where = user.id === 0 ? '' : /dual/i.test(user.name) ? ' · Dual Messenger' : ` · ${user.name || 'user ' + user.id}`;
    let readable = true;
    try { await sync.readdir(`${root}/Android/media`); } catch { readable = false; }
    if (!readable) {
      if (user.id !== 0) out.push({ kind: 'usb', app: 'WhatsApp', label: `${model}${where} · USB`, blocked: true });
      continue;
    }
  for (const [pkg, app] of Object.entries(PKGS)) {
    const base = `${root}/Android/media/${pkg}/${app}/`;
    let dbs;
    try { dbs = await sync.readdir(base + 'Databases'); } catch { continue; }
    const c15 = dbs.filter(e => /^msgstore.*\.crypt15$/.test(e.name)).map(e => ({ name: e.name, mtime: Number(e.mtime) * 1000, size: Number(e.size) }));
    const only14 = !c15.length && dbs.some(e => e.name.endsWith('.crypt14'));
    const best = c15.length ? pickBackup(c15) : null;
    const walk = async (rel, acc) => {
      for (const e of await sync.readdir(base + rel)) {
        if (e.name === '.' || e.name === '..') continue;
        const r = rel + e.name;
        if (e.type === 4) { if (!SKIP.has(e.name)) await walk(r + '/', acc); }
        else if (!skipPath(r)) acc.push({ rel: r, size: Number(e.size) });
      }
      return acc;
    };
    out.push({
      kind: 'usb', app, label: `${model}${where} · USB`, onlyCrypt14: only14,
      backupName: best?.name, backupTime: best?.mtime, backupSize: best?.size,
      exists: async rel => { try { await sync.lstat(base + rel); return true; } catch { return false; } },
      read: rel => queue(async () => new Uint8Array(await new Response(sync.read(base + rel)).arrayBuffer())),
      stream: rel => sync.read(base + rel),
      listMedia: () => queue(() => walk('Media/', []).catch(() => [])),
      contacts: async () => {
        const rows = await adb.subprocess.noneProtocol.spawnWaitText(
          `content query --user ${user.id} --uri content://com.android.contacts/data/phones --projection display_name:data1`);
        return adbRowsToVcf(rows) || null;
      },
      close: () => adb.close(),
    });
  }
  }
  if (!out.some(s => !s.blocked)) { throw new Error('No WhatsApp found on this phone.'); }
  return out;
}
