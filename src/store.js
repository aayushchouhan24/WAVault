// Where backups live. Two places, same layout, same API (both are FileSystemDirectoryHandles):
//  - a folder on this PC that the user picks (Chrome/Edge, File System Access API): no browser size
//    limit, survives clearing the browser, and picking the same folder again restores everything;
//  - otherwise the browser's Origin Private File System (OPFS): private to this site, on this device.
// Nothing is ever uploaded. Layout (the leading "b/" is the OPFS top folder; on a PC folder it is the folder itself):
//   b/<source>/Media/...                 shared media, copied incrementally
//   b/<source>/contacts.vcf              address book
//   b/<source>/runs/<run>/msgstore.db, wa.db, meta.json

let disk = null;                 // linked PC folder, once permission is granted
let pending = null;              // linked PC folder that needs a click to re-grant permission
const opfs = () => navigator.storage.getDirectory();

export const folderSupported = () => 'showDirectoryPicker' in window;
export const isBrave = () => !!navigator.brave;  // Brave hides the folder API behind a flag
export const FOLDER = 'WAVaultBackups';
/** 'pc' | 'reconnect' (folder linked, needs a click) | 'browser' */
export const where = () => disk ? 'pc' : pending ? 'reconnect' : 'browser';
export const folderName = () => (disk || pending)?.name || '';

/* ---- remember the folder handle between visits (IndexedDB can store handles) ---- */
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('wavault', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = fn(open.result.transaction('kv', mode).objectStore('kv'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    };
  });
}
const saveHandle = h => idb('readwrite', s => h ? s.put(h, 'folder') : s.delete('folder'));

/** Call once at start-up. Uses the saved folder if the browser still allows it. */
export async function init() {
  if (!folderSupported()) return;
  const h = await idb('readonly', s => s.get('folder')).catch(() => null);
  if (!h) return;
  if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') disk = h; else pending = h;
}

/** Must run from a click: the browser asks "let this site edit files in <folder>?". */
export async function reconnect() {
  if (!pending) return false;
  if (await pending.requestPermission({ mode: 'readwrite' }) !== 'granted') return false;
  disk = pending; pending = null;
  return true;
}

/** A folder that already holds backups: one of its subfolders has a runs/ folder. */
async function holdsBackups(h) {
  for await (const [, sub] of h.entries()) {
    if (sub.kind === 'directory' && await sub.getDirectoryHandle('runs').then(() => true, () => false)) return true;
  }
  return false;
}

/**
 * Pick a folder on this computer. Picking Documents (or any folder) uses a WAVaultBackups folder inside it,
 * created if missing. Picking WAVaultBackups itself, or any folder that already holds backups, uses it as is,
 * which is also how a wiped browser restores.
 */
export async function linkFolder() {
  let h = await window.showDirectoryPicker({ id: 'wavault', mode: 'readwrite', startIn: 'documents' });
  if (h.name !== FOLDER && !await holdsBackups(h)) h = await h.getDirectoryHandle(FOLDER, { create: true });
  disk = h; pending = null;
  await saveHandle(h);
  return h.name;
}

/** Stop using the PC folder. Its files stay on the PC. */
export async function unlinkFolder() { disk = pending = null; await saveHandle(null); }

async function dirAt(parts, create) {
  let d = disk || await opfs();
  if (disk && parts[0] === 'b') parts = parts.slice(1);
  for (const p of parts) if (p) d = await d.getDirectoryHandle(p, { create });
  return d;
}

const split = path => { const parts = path.split('/'); return [parts, parts.pop()]; };

/** Write a Blob/Uint8Array/ReadableStream to path, creating folders. */
export async function write(path, data) {
  const [parts, name] = split(path);
  const fh = await (await dirAt(parts, true)).getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  if (data instanceof ReadableStream) return data.pipeTo(w);  // pipeTo closes w
  await w.write(data);
  await w.close();
}

/** File object or null. */
export async function file(path) {
  try {
    const [parts, name] = split(path);
    return await (await (await dirAt(parts, false)).getFileHandle(name)).getFile();
  } catch { return null; }
}

export async function dirs(path) {
  try {
    const out = [];
    for await (const [name, h] of (await dirAt(path.split('/'), false)).entries()) if (h.kind === 'directory') out.push(name);
    return out;
  } catch { return []; }
}

export async function remove(path) {
  const [parts, name] = split(path);
  try { await (await dirAt(parts, false)).removeEntry(name, { recursive: true }); } catch { /* already gone */ }
}

/** Every file under path, as full paths. */
export async function list(path) {
  const out = [];
  async function walk(d, p) {
    for await (const [name, h] of d.entries()) {
      if (h.kind === 'directory') await walk(h, `${p}/${name}`); else out.push(`${p}/${name}`);
    }
  }
  try { await walk(await dirAt(path.split('/'), false), path); } catch { /* missing folder: no files */ }
  return out;
}

export const json = async path => { const f = await file(path); return f ? JSON.parse(await f.text()) : null; };

/** All backup runs, newest first. */
export async function runs() {
  const out = [];
  for (const src of await dirs('b')) {
    for (const r of await dirs(`b/${src}/runs`)) {
      const meta = await json(`b/${src}/runs/${r}/meta.json`).catch(() => null);
      if (meta) out.push({ ...meta, id: `${src}/runs/${r}`, source: src });  // id = path under b/
    }
  }
  return out.sort((a, b) => b.created - a.created);
}

/** Backups kept in browser storage (used to offer copying them to the PC folder). */
export async function browserHasBackups() {
  try { await (await opfs()).getDirectoryHandle('b'); return true; } catch { return false; }
}

/** Copy every backup from browser storage into the PC folder. Skips files already there with the same size. */
export async function copyBrowserToFolder(onFile) {
  if (!disk) throw new Error('Pick a PC folder first.');
  let copied = 0, skipped = 0;
  async function walk(from, to) {
    for await (const [name, h] of from.entries()) {
      if (h.kind === 'directory') { await walk(h, await to.getDirectoryHandle(name, { create: true })); continue; }
      const f = await h.getFile();
      const have = await to.getFileHandle(name).then(x => x.getFile()).catch(() => null);
      if (have && have.size === f.size) { skipped++; continue; }
      await f.stream().pipeTo(await (await to.getFileHandle(name, { create: true })).createWritable());
      copied++; onFile?.(copied, name);
    }
  }
  await walk(await (await opfs()).getDirectoryHandle('b'), disk);
  return { copied, skipped };
}

/** Free browser storage once the backups are safely in the PC folder. */
export async function clearBrowserCopy() {
  await (await opfs()).removeEntry('b', { recursive: true }).catch(() => {});
}

export async function usage() {
  const e = await navigator.storage.estimate();
  return { used: e.usage || 0, quota: e.quota || 0, persisted: await navigator.storage.persisted?.() };
}
