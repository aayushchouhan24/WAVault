// Saved backup keys, encrypted with a PIN the user picks. Stored in localStorage on this device only.
// Vault = { v, salt, iv, ct } where ct = AES-GCM(PBKDF2(PIN), JSON {sourceId: hexKey}).
// Honest limit: a short PIN stops someone casually opening this browser, not an attacker who copies
// the browser profile and brute-forces the PIN offline. Longer PIN = safer.

const SLOT = 'wavault-vault';
// carry over keys saved under earlier names of this app
for (const old of ['chatkeep-vault', 'chat-backup-vault']) {
  if (!localStorage.getItem(SLOT) && localStorage.getItem(old)) localStorage.setItem(SLOT, localStorage.getItem(old));
  localStorage.removeItem(old);
}
const ITER = 600_000;
const enc = new TextEncoder(), dec = new TextDecoder();
let unlocked = null;  // { pinKey, salt, keys } while the tab is open

const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function pinKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const vault = () => { try { return JSON.parse(localStorage.getItem(SLOT)); } catch { return null; } };
export const hasVault = () => !!vault();
export const isUnlocked = () => !!unlocked;
export const savedIds = () => unlocked ? Object.keys(unlocked.keys) : [];
export const get = id => unlocked?.keys[id] || null;

export async function unlock(pin) {
  const v = vault();
  if (!v) throw new Error('No saved keys yet.');
  const salt = unb64(v.salt), k = await pinKey(pin, salt);
  try {
    const keys = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, k, unb64(v.ct))));
    unlocked = { pinKey: k, salt, keys };
  } catch { throw new Error('Wrong PIN.'); }
}

/** Create the vault (first time) or open it, then save. */
export async function save(id, hexKey, pin) {
  if (!unlocked) {
    if (hasVault()) await unlock(pin);
    else {
      if (!pin || pin.length < 6) throw new Error('Pick a PIN of at least 6 characters.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      unlocked = { pinKey: await pinKey(pin, salt), salt, keys: {} };
    }
  }
  unlocked.keys[id] = hexKey;
  await persist();
}

export async function forget(id) {
  if (!unlocked) return;
  delete unlocked.keys[id];
  await persist();
}

async function persist() {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, unlocked.pinKey, enc.encode(JSON.stringify(unlocked.keys))));
  localStorage.setItem(SLOT, JSON.stringify({ v: 1, salt: b64(unlocked.salt), iv: b64(iv), ct: b64(ct) }));
}

export function wipe() { localStorage.removeItem(SLOT); unlocked = null; }
export const lock = () => { unlocked = null; };
