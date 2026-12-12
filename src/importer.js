// Import job: decrypt first (fails fast on a wrong key), save to browser storage, then copy media incrementally.
import { deriveKey, decryptCrypt15, parseHexKey } from './crypt15.js';
import * as store from './store.js';

const slug = s => s.replace(/[^\w\- ]+/g, '').trim();
const IST = { timeZone: 'Asia/Kolkata' };
const runName = () => {  // 2026-12-12_16-27-24, in IST
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { ...IST, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}`;
};

export function newJob() {
  const s = { stage: 'Starting', done: 0, total: 0, bytes: 0, current: '', log: [], error: null, finished: false, run: null, cancelled: false };
  s.say = msg => s.log.push(new Date().toLocaleTimeString('en-IN', { ...IST, hour12: false }) + ' ' + msg);
  s.step = (name, total = 0) => { Object.assign(s, { stage: name, done: 0, total, current: '' }); s.say(name); };
  return s;
}

export const sourceId = src => slug(src.app + (src.kind === 'usb' ? ' - ' + src.label.replace(' · USB', '') : ''));

/** Back up one WhatsApp. Throws on failure (wrong key, phone unplugged...). */
export async function runImport(src, keyHex, { media = true, contacts = true }, job) {
  {
    if (!src.backupName) throw new Error('This WhatsApp has no end-to-end encrypted (.crypt15) backup.');
    const aes = await deriveKey(parseHexKey(keyHex));
    const sourceDir = `b/${sourceId(src)}`;
    await navigator.storage.persist?.();  // ask the browser not to clear the backup when space runs low

    job.step('Reading chat backup');
    const enc = await src.read('Databases/' + src.backupName);
    job.step('Decrypting');
    const msgstore = await decryptCrypt15(enc, aes);
    let wa = null;
    if (await src.exists('Backups/wa.db.crypt15')) wa = await decryptCrypt15(await src.read('Backups/wa.db.crypt15'), aes);
    job.say('Decrypted OK');

    const runDir = `${sourceDir}/runs/${runName()}`;
    job.step('Saving to this browser');
    await store.write(`${runDir}/msgstore.db`, msgstore);
    if (wa) await store.write(`${runDir}/wa.db`, wa);

    if (contacts) {
      job.step('Reading contacts');
      try {
        const vcf = await src.contacts();
        if (vcf) { await store.write(`${sourceDir}/contacts.vcf`, new Blob([vcf])); job.say('Contacts saved'); }
        else job.say(src.kind === 'folder' ? 'Folder has no contacts. Add a .vcf later with the contacts button.' : 'No contacts found on phone.');
      } catch (e) { job.say('Contacts skipped: ' + e.message); }
    }

    const meta = { app: src.app, phone: src.label, backupFile: src.backupName, backupTime: src.backupTime, created: Date.now(), media: 'skipped' };
    await store.write(`${runDir}/meta.json`, new Blob([JSON.stringify(meta)]));
    job.run = runDir.slice(2);  // viewable from here on, even if media fails

    if (media) {
      job.step('Finding media');
      const files = await src.listMedia();
      job.step('Copying media', files.length);
      let copied = 0, skipped = 0;
      for (const { rel, size } of files) {
        if (job.cancelled) throw new Error('Stopped. Chats are saved; media is partly copied and will resume next time.');
        job.current = rel;
        const have = await store.file(`${sourceDir}/${rel}`);
        if (have && have.size === size) skipped++;
        else { await store.write(`${sourceDir}/${rel}`, src.stream(rel)); job.bytes += size; copied++; }
        job.done++;
      }
      job.say(`Media: ${copied} new, ${skipped} already backed up`);
      meta.media = 'complete';
      await store.write(`${runDir}/meta.json`, new Blob([JSON.stringify(meta)]));
    }
  }
}

/** Back up several WhatsApps one after another. tasks = [{src, key}]. One failure doesn't stop the rest. */
export async function runAll(tasks, opts, job, onEach) {
  const failed = [];
  for (const { src, key } of tasks) {
    job.say(`── ${src.app} (${src.label})`);
    try { await runImport(src, key, opts, job); job.say(`✓ ${src.app} done`); await onEach?.(src, key, null); }
    catch (e) { failed.push(`${src.app}: ${e.message || e}`); job.say(`✗ ${src.app}: ${e.message || e}`); await onEach?.(src, key, e); }
  }
  if (failed.length) job.error = failed.join('\n');
  job.step(failed.length === tasks.length ? 'Backup failed' : 'Done');
  job.finished = true;
}
