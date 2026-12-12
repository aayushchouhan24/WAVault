import * as store from './store.js';
import * as chatdb from './chatdb.js';
import { folderSources, usbSources, usbSupported } from './sources.js';
import { newJob, runAll, sourceId } from './importer.js';
import * as keys from './keys.js';
import { parseVcf } from './contacts.js';

const TZ = 'Asia/Kolkata';
const PERSON = '<svg viewBox="0 0 24 24"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-3.3 0-9 1.7-9 5v2h18v-2c0-3.3-5.7-5-9-5z"/></svg>';
const GROUP = '<svg viewBox="0 0 24 24"><path d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0h-1.1c1.3.9 2.1 2.1 2.1 3.5V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24"><path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9z"/></svg>';
const TICKS = { one: '<svg viewBox="0 0 16 11"><path fill="currentColor" d="M11.1.6 4.9 8.2 2.3 5.6 1.2 6.7l3.8 3.8 7.3-9z"/></svg>',
                two: '<svg viewBox="0 0 16 11"><path fill="currentColor" d="M11.1.6 4.9 8.2 2.3 5.6 1.2 6.7l3.8 3.8 7.3-9zm3.6 0L8.5 8.2l-.9-.9-1.1 1.1 2.1 2.1 7.3-9z"/></svg>' };
const COLORS = ['#06cf9c', '#ff72a1', '#a5b2ff', '#f08bd6', '#53bdeb', '#fe9d7f', '#ffd279', '#c79ecc', '#7bd6b5', '#8ab6ff'];

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => esc(s)
  .replace(/```([\s\S]+?)```/g, '<code>$1</code>')
  .replace(/(^|\W)\*(\S(?:.*?\S)?)\*(?=\W|$)/g, '$1<b>$2</b>')
  .replace(/(^|\W)_(\S(?:.*?\S)?)_(?=\W|$)/g, '$1<i>$2</i>')
  .replace(/(^|\W)~(\S(?:.*?\S)?)~(?=\W|$)/g, '$1<s>$2</s>')
  .replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
// All dates and times in IST
const time = ts => new Date(ts).toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const dayKey = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ });
function dayLabel(ts) {
  const diff = Math.round((new Date(dayKey(Date.now())) - new Date(dayKey(ts))) / 864e5);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Date(ts).toLocaleDateString('en-IN', { timeZone: TZ, weekday: 'long' });
  return new Date(ts).toLocaleDateString('en-IN', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
}
const listTime = ts => !ts ? '' : (dayLabel(ts) === 'Today' ? time(ts) : dayLabel(ts));
const fullTime = ms => new Date(ms).toLocaleString('en-IN', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
const color = s => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const size = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB';
function avatar(c, cls = '') {
  if (c.group) return `<div class="avatar ${cls}">${GROUP}</div>`;
  const ch = [...c.name.replace(/^[+\d\s]+$/, '')][0];
  return ch ? `<div class="avatar ${cls}" style="background:${color(c.name)}33;color:${color(c.name)}">${esc(ch.toUpperCase())}</div>`
            : `<div class="avatar ${cls}">${PERSON}</div>`;
}

let runs = [], run = null, chats = [], current = null, filter = 'all', oldest = null, loading = false, shown = [], msgs = [];
let sources = [], job = null, poll = null;
const mediaUrls = new Map();  // path -> object URL, so re-renders don't re-read files
$('#me').innerHTML = PERSON;

/* ---------- backups ---------- */
async function loadRuns(select) {
  runs = await store.runs();
  $('#runPickWrap').hidden = runs.length < 2;
  $('#runPick').innerHTML = runs.map(r => `<option value="${esc(r.id)}">${esc(r.app)} · ${esc(r.phone)} · ${esc(fullTime(r.created))}</option>`).join('');
  if (!runs.length) { run = null; chats = []; $('#runTitle').textContent = ''; $('#total').textContent = ''; renderList(); welcome(); return; }
  run = runs.find(r => r.id === select) || runs.find(r => r.id === run?.id) || runs[0];
  $('#runPick').value = run.id;
  await loadChats();
}
async function loadChats() {
  current = null; releaseMedia();
  $('#runTitle').textContent = `${run.app} ·`;
  $('#total').textContent = 'Opening backup…';
  const db = await chatdb.openRun(run);
  chats = chatdb.chats(db).filter(c => c.count);  // hide chats with only system events
  $('#total').textContent = `${chats.length} chats · ${chats.reduce((a, c) => a + c.count, 0).toLocaleString('en-IN')} messages · ${fullTime(run.created)}`;
  renderList(); welcome();
}
$('#runPick').addEventListener('change', e => { run = runs.find(r => r.id === e.target.value) || runs[0]; loadChats(); });

// Where backups are kept: a folder on this computer (survives clearing the browser) or browser storage.
async function storageBox() {
  const w = store.where(), name = esc(store.folderName());
  if (w === 'pc') return `<div class="store ok"><b>💾 Saved in the folder “${name}” on this computer</b>
    <small>Clearing the browser does not touch it. On a new browser or computer, pick this folder again to restore.</small>
    <span><button class="linkish" data-act="pickFolder">Use another folder</button> · <button class="linkish" data-act="unlinkFolder">Stop using this folder</button></span></div>`;
  if (w === 'reconnect') return `<div class="store warn"><b>Your backup folder “${name}” needs permission again</b>
    <small>The browser asks once per visit unless you choose “Allow on every visit”.</small>
    <span><button class="btn" data-act="reconnectFolder">Open folder</button></span></div>`;
  const u = await store.usage().catch(() => null);
  if (!store.folderSupported()) return `<div class="store"><b>🔒 Kept in this browser${u ? ` · ${size(u.used)} used` : ''}</b>
    <small>Clearing site data deletes it. To save backups to a folder on this computer, use Chrome or Edge.</small></div>`;
  return `<div class="store warn"><b>Kept only in this browser${u ? ` · ${size(u.used)} used` : ''}</b>
    <small>Browsers limit space and clearing site data deletes it. Save to a folder on this computer to keep it safe,
    or pick a folder you saved to before to restore it.</small>
    <span><button class="btn" data-act="pickFolder">Save to a folder on this computer</button></span></div>`;
}
async function pickFolder() {
  let name;
  try { name = await store.linkFolder(); } catch (e) { if (e.name !== 'AbortError') alert(e.message); return; }
  if (await store.browserHasBackups()) {
    const say = t => { $('#main').innerHTML = `<div class="welcome"><div><h1>Copying to “${esc(name)}”</h1><p>${esc(t)}</p></div></div>`; };
    say('Copying backups from the browser…');
    try {
      const { copied, skipped } = await store.copyBrowserToFolder(n => say(`Copied ${n} file(s)…`));
      if (confirm(`Copied ${copied} file(s) to “${name}” (${skipped} were already there). Free the space in the browser now? The folder keeps everything.`)) await store.clearBrowserCopy();
    } catch (e) { alert(`Copy stopped: ${e.message}. Nothing was removed from the browser.`); }
  }
  run = null; await loadRuns();
}
async function reconnectFolder() { if (await store.reconnect()) { run = null; await loadRuns(); } }
async function unlinkFolder() {
  if (!confirm(`Stop using “${store.folderName()}”? The files stay on this computer; pick the folder again any time to reopen them.`)) return;
  await store.unlinkFolder(); run = null; await loadRuns();
}

async function welcome() {
  $('#app').classList.remove('open');
  $('#main').innerHTML = `<div class="welcome"><div>
    <h1>${run ? 'WAVault' : 'Welcome to WAVault'}</h1>
    ${run ? `<p>Pick a chat on the left to read it.</p><p class="muted">Backup taken ${esc(fullTime(run.created))}${run.media === 'complete' ? '' : ' · media not fully copied'}</p>
             <div class="row-btns"><button class="btn" data-act="quickBackup">Back up now</button></div><br>
             <p class="muted"><button class="linkish" data-act="deleteRun">Delete this backup</button>${keys.hasVault() ? ` · <button class="linkish" data-act="forgetKeys">Forget saved keys</button>` : ''}</p>`
          : `<p>Everything is decrypted on this computer. Nothing is uploaded.</p>
             <p>You need your 64-digit backup key.</p><br>
             <button class="btn" data-act="openWizard">Start a backup</button>`}
    ${await storageBox()}</div></div>`;
}
async function deleteRun() {
  if (!confirm(`Delete the backup from ${fullTime(run.created)}? Its decrypted chats are removed. Media shared with other backups is kept. This cannot be undone.`)) return;
  await store.remove(`b/${run.id}`);
  run = null; await loadRuns();
}
function forgetKeys() {
  if (!confirm('Remove all saved backup keys from this browser? Your backups stay. You will need to type the keys again next time.')) return;
  keys.wipe(); welcome();
}
// one click: reuse the phone this site is already allowed to use, skip the "where" step
async function quickBackup() {
  openWizard();
  if (!usbSupported()) return;
  try { sources = await usbSources({ ask: false }); showSources(); }
  catch { /* not plugged in or never allowed: stay on the first step */ }
}

/* ---------- chat list ---------- */
function renderList() {
  const q = $('#q').value.trim().toLowerCase();
  shown = chats.filter(c =>
    (filter === 'archived' ? c.archived : !c.archived || filter === 'all') &&
    (filter !== 'msgs' || c.count) && (filter !== 'groups' || c.group) &&
    (!q || c.name.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q)));
  $('#list').innerHTML = shown.length ? shown.map(c => `
    <button class="item" role="listitem" data-id="${c.id}" aria-current="${c.id === current}">
      ${avatar(c, 'big')}
      <div class="body">
        <div class="row"><span class="name">${esc(c.name)}</span><span class="time">${listTime(c.ts)}</span></div>
        <div class="row"><span class="prev">${c.fromMe && c.preview ? `<span style="color:var(--tick);vertical-align:-1px;display:inline-block;width:16px">${TICKS.two}</span> ` : ''}${esc(c.preview) || '<i>No messages</i>'}</span>
        ${c.count ? `<span class="count">${c.count.toLocaleString('en-IN')}</span>` : ''}</div>
      </div>
    </button>`).join('') : `<div class="empty-list">${run ? 'No chats found' : 'Make a backup to see chats here'}</div>`;
}
$('#list').addEventListener('click', e => { const b = e.target.closest('.item'); if (b) openChat(+b.dataset.id); });
$('#q').addEventListener('input', renderList);
document.querySelectorAll('.filters button').forEach(b => b.addEventListener('click', () => {
  filter = b.dataset.f;
  document.querySelectorAll('.filters button').forEach(x => x.setAttribute('aria-pressed', x === b));
  renderList();
}));

/* ---------- messages ---------- */
function bubble(m, prev, group) {
  const first = !prev || prev.system || prev.fromMe !== m.fromMe || prev.sender !== m.sender || dayKey(prev.ts) !== dayKey(m.ts);
  const parts = [];
  if (group && !m.fromMe && first) parts.push(`<div class="sender" style="color:${color(m.sender)}">${esc(m.sender || 'Unknown')}</div>`);
  if (m.quoted) parts.push(`<div class="quote"><b>${esc(m.quotedFrom)}</b>${esc(m.quoted)}</div>`);
  if (m.media) {
    // filled in by hydrateMedia(): files are read from browser storage, not a server
    parts.push(`<span class="media" data-media="${esc(m.media)}" data-mime="${esc(m.mime || '')}" data-type="${m.type}" data-name="${esc(m.fileName || m.media.split('/').pop())}" data-alt="${esc(m.text || m.label || '')}"><span class="label">${esc(m.label || 'Media')}…</span></span>`);
  } else if (m.label && m.type !== 0) {
    const missing = ![15, 66, 116, 90].includes(m.type);
    parts.push(`<span class="label">${esc(m.label)}${missing ? ' (file not in backup)' : ''}</span>${m.text ? '\n' : ''}`);
  } else if (!m.text && m.type !== 0) {
    parts.push(`<span class="label">Unsupported message (type ${m.type})</span>`);
  }
  if (m.text) parts.push(fmt(m.text));
  const tick = m.fromMe ? `<span style="color:${m.status === 13 ? 'var(--tick)' : 'var(--muted)'}">${m.status >= 5 ? TICKS.two : TICKS.one}</span>` : '';
  parts.push(`<span class="meta">${m.starred ? '★ ' : ''}${time(m.ts)}${tick}</span>`);
  return `<div class="msg ${m.fromMe ? 'out' : 'in'}${first ? ' first' : ''}">${parts.join('')}</div>`;
}
function renderMsgs(msgs, group) {
  let html = '', prev = null;
  for (const m of msgs) {
    if (!prev || dayKey(prev.ts) !== dayKey(m.ts)) html += `<div class="day">${dayLabel(m.ts)}</div>`;
    if (m.system) { if (m.text) html += `<div class="notice">${esc(m.text)}</div>`; }
    else html += bubble(m, prev, group);
    prev = m;
  }
  return html;
}
function releaseMedia() { mediaUrls.forEach(URL.revokeObjectURL); mediaUrls.clear(); }
let mediaObserver = null;
function hydrateMedia(box) {
  mediaObserver ??= new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) { mediaObserver.unobserve(e.target); showMedia(e.target); }
  }), { rootMargin: '800px 0px' });
  box.querySelectorAll('[data-media]:not([data-done])').forEach(el => { el.dataset.done = '1'; mediaObserver.observe(el); });
}
async function showMedia(el) {
  const path = `b/${run.source}/${el.dataset.media}`;
  let url = mediaUrls.get(path);
  if (!url) {
    const f = await store.file(path);
    if (!f) { el.innerHTML = `<span class="label">${esc(el.querySelector('.label').textContent.replace('…', ''))} (file not in backup)</span>\n`; return; }
    url = URL.createObjectURL(f); mediaUrls.set(path, url);
  }
  const mime = el.dataset.mime;
  el.innerHTML = el.dataset.type === '20' ? `<img class="sticker" src="${url}" alt="Sticker">`
    : mime.startsWith('image/') ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${esc(el.dataset.alt || 'Photo')}" loading="lazy"></a>`
    : mime.startsWith('video/') ? `<video src="${url}" controls preload="metadata"></video>`
    : mime.startsWith('audio/') ? `<audio src="${url}" controls preload="none"></audio>`
    : `<a href="${url}" download="${esc(el.dataset.name)}">📄 ${esc(el.dataset.name)}</a>\n`;
}

async function openChat(id) {
  current = id; renderList();
  mediaObserver?.disconnect(); mediaObserver = null; releaseMedia();
  const c = chats.find(x => x.id === id);
  $('#app').classList.add('open');
  $('#main').innerHTML = `
    <div class="bar">
      <button class="icon-btn back" aria-label="Back to chats" data-act="back">
        <svg viewBox="0 0 24 24"><path d="M12 4l1.4 1.4L7.8 11H20v2H7.8l5.6 5.6L12 20l-8-8z"/></svg></button>
      ${avatar(c)}
      <div class="title"><b>${esc(c.name)}</b><small>${c.count.toLocaleString('en-IN')} message(s)</small></div>
    </div>
    <div class="msgs" id="msgs" aria-live="polite"></div>
    <div class="composer">${LOCK}Read-only backup · ${esc(fullTime(run.created))}</div>`;
  const d = chatdb.messages(await chatdb.openRun(run), id);
  const box = $('#msgs');
  msgs = d.messages; oldest = d.more ? d.messages[0] : null;
  const visible = d.messages.some(m => !m.system || m.text);
  box.innerHTML = (d.more ? '<button class="older" data-act="loadOlder">Load older messages</button>' : '')
    + (visible ? renderMsgs(d.messages, c.group) : '<div class="notice">Only system events in this chat (joins, encryption notices)</div>');
  box.scrollTop = box.scrollHeight;
  box.onscroll = () => { if (box.scrollTop < 80 && oldest) loadOlder(); };
  hydrateMedia(box);
}
async function loadOlder() {
  if (loading || !oldest) return;
  loading = true;
  const id = current, c = chats.find(x => x.id === id), box = $('#msgs');
  try {
    const d = chatdb.messages(await chatdb.openRun(run), id, oldest);
    if (current !== id) return;
    msgs = d.messages.concat(msgs);
    oldest = d.more ? d.messages[0] : null;
    const fromBottom = box.scrollHeight - box.scrollTop;
    box.innerHTML = (oldest ? '<button class="older" data-act="loadOlder">Load older messages</button>' : '') + renderMsgs(msgs, c.group);
    box.scrollTop = box.scrollHeight - fromBottom;  // keep the reader's place
    hydrateMedia(box);
  } finally { loading = false; }
}

/* ---------- contacts upload ---------- */
$('#addContacts').addEventListener('click', () => run ? $('#vcfFile').click() : alert('Make a backup first.'));
$('#vcfFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const text = await f.text();
  if (!/BEGIN:VCARD/i.test(text.slice(0, 4096))) return alert('That is not a .vcf contacts file.');
  await store.write(`b/${run.source}/contacts.vcf`, f);
  await chatdb.reloadNames(run);
  alert(`Loaded ${parseVcf(text).size} phone numbers from ${f.name}.`);
  loadChats();
});

/* ---------- backup wizard ---------- */
const wiz = $('#wiz'), body = () => $('#wizBody');
$('#newBackup').addEventListener('click', () => openWizard());
const closeWizard = () => wiz.close();
// Enter in the key field should start the backup, not close the dialog
$('#wizForm').addEventListener('submit', e => { e.preventDefault(); $('#start') && !$('#start').disabled && startBackup(); });

function openWizard() {
  if (!wiz.open) wiz.showModal();
  if (job && !job.finished) return showProgress();
  body().innerHTML = `
    <div><h3>Where is the backup?</h3>
      <label class="src"><input type="radio" name="how" value="usb" ${usbSupported() ? 'checked' : 'disabled'}>
        <span><b>Phone plugged in by USB</b><small>${usbSupported() ? 'Chrome or Edge. Finds every WhatsApp, its media and your contacts by itself.' : 'Needs Chrome or Edge.'}</small>
        <small>One-time: turn on Developer options → <b>USB debugging</b> on the phone, and allow this computer when asked.</small></span></label>
      <label class="src"><input type="radio" name="how" value="folder" ${usbSupported() ? '' : 'checked'}>
        <span><b>A folder copied from the phone</b><small>Works in every browser, no phone settings needed.</small>
        <small>Open the phone's files (Windows: File Explorer · Mac: the free OpenMTP app) → Internal storage → Android → media → com.whatsapp (or com.whatsapp.w4b), copy the <b>WhatsApp</b> / <b>WhatsApp Business</b> folder to this computer, then pick it here.</small></span></label>
    </div>
    <p class="err" id="wizErr" role="alert"></p>
    <div class="actions"><button class="btn ghost" type="button" data-act="closeWizard">Cancel</button><button class="btn" type="button" id="next">Next</button></div>
    <input type="file" id="folderPick" webkitdirectory multiple hidden>`;
  $('#folderPick').onchange = e => { sources = folderSources(e.target.files); showSources(); };
  $('#next').onclick = async () => {
    if (document.querySelector('input[name=how]:checked').value === 'folder') return $('#folderPick').click();
    $('#next').disabled = true; $('#wizErr').textContent = 'Waiting for the phone… pick it in the browser window if asked, then tap Allow on the phone.';
    try { sources = await usbSources(); showSources(); }
    catch (err) { $('#wizErr').textContent = err.message; $('#next').disabled = false; }
  };
}

const GUIDE = s => `
  <details class="guide"><summary>How to turn on the 64-digit key${/Dual/.test(s.label) ? ' (in the Dual Messenger copy)' : ''}</summary>
    <ol><li>Open ${esc(s.app)} → Settings → Chats → Chat backup.</li>
      <li>End-to-end encrypted backup → <b>Turn on</b>.</li>
      <li>Choose <b>Use 64-digit encryption key instead</b> → Generate. Keep the key somewhere safe, like a password manager.</li>
      <li>Tap <b>Back up</b>, then press <b>Check again</b> here.</li></ol>
    <small>You only do this once. Without the key nobody, including this app, can open the backup.</small></details>`;

async function checkAgain() {
  if (!sources[0] || sources[0].kind !== 'usb') return openWizard();
  try { sources = await usbSources({ ask: false }); showSources(); }
  catch (e) { $('#wizErr').textContent = e.message; }
}

function showSources() {
  sources = sources.filter(s => s.backupName || s.onlyCrypt14 || s.blocked);
  if (!sources.length) {
    body().innerHTML = `<p>No WhatsApp backup found in that folder.</p>
      <p class="muted">Pick the <b>WhatsApp</b> or <b>WhatsApp Business</b> folder (the one that has <b>Databases</b> inside), or a folder above it.</p>
      <div class="actions"><button class="btn ghost" type="button" data-act="closeWizard">Close</button><button class="btn" type="button" data-act="openWizard">Try again</button></div>`;
    return;
  }
  const locked = keys.hasVault() && !keys.isUnlocked();
  const ready = sources.filter(s => s.backupName && !s.blocked);
  const needsSetup = sources.some(s => !s.backupName && !s.blocked);
  body().innerHTML = `
    ${locked ? `<div class="field unlock"><h3><label for="pin">Your saved keys are locked</label></h3>
      <div class="row-inline"><input id="pin" type="password" autocomplete="off" placeholder="PIN"><button class="btn" type="button" id="unlockBtn">Unlock</button></div></div>` : ''}
    <div><h3>Which WhatsApp to back up?</h3>
      ${sources.map((s, i) => {
        const id = sourceId(s), saved = keys.get(id);
        if (s.blocked) return `<div class="src off"><span><b>${esc(s.app)}</b><small>${esc(s.label)}</small>
          <small class="warn">Android does not let USB read Dual Messenger files. Use the folder option for this one.</small></span></div>`;
        if (!s.backupName) return `<div class="src off"><span><b>${esc(s.app)}</b><small>${esc(s.label)}</small>
          <small class="warn">Backup is not end-to-end encrypted yet.</small>${GUIDE(s)}</span></div>`;
        return `<label class="src"><input type="checkbox" name="src" value="${i}" checked>
          <span><b>${esc(s.app)}</b><small>${esc(s.label)}</small>
          <small>Backup on phone: ${esc(fullTime(s.backupTime))} · ${size(s.backupSize)}</small>
          ${saved ? '<small class="ok">🔑 Key saved in this browser</small>'
                  : `<input class="keyin" data-i="${i}" type="password" autocomplete="off" spellcheck="false" placeholder="64-digit key for ${esc(s.app)}${locked ? ' (or unlock above)' : ''}">`}
          </span></label>`;
      }).join('')}
      ${needsSetup ? `<div class="actions" style="justify-content:flex-start"><button class="btn ghost" type="button" data-act="checkAgain">Check again</button></div>` : ''}</div>
    <div><h3>Options</h3>
      <label class="check"><input type="checkbox" id="showKey"> Show keys while typing</label>
      <label class="check"><input type="checkbox" id="optMedia" checked><span>Copy photos, videos, voice notes and documents<br><small class="muted">Can be several GB. Later backups only copy new files.</small></span></label>
      <label class="check"><input type="checkbox" id="optContacts" checked><span>Get contact names<br><small class="muted">${sources[0].kind === 'usb' ? 'Read from the phone\'s address book.' : 'Folders have no contacts. Add a .vcf later with the contacts button.'}</small></span></label>
      <label class="check"><input type="checkbox" id="optRemember" checked><span>Remember new keys in this browser, locked with a PIN<br><small class="muted">Next time it is one click. Anyone who knows the PIN and uses this browser can open your backups.</small></span></label>
      ${!keys.hasVault() ? `<div class="field" id="newPinWrap"><input id="newPin" type="password" autocomplete="new-password" placeholder="Choose a PIN (6+ characters)"></div>` : ''}
    </div>
    <p class="err" id="wizErr" role="alert"></p>
    <div class="actions"><button class="btn ghost" type="button" data-act="closeWizard">Cancel</button>
      <button class="btn" type="button" id="start">${ready.length > 1 ? 'Back up selected' : 'Start backup'}</button></div>`;
  $('#showKey').onchange = e => document.querySelectorAll('.keyin').forEach(k => { k.type = e.target.checked ? 'text' : 'password'; });
  $('#optRemember').onchange = e => { const w = $('#newPinWrap'); if (w) w.hidden = !e.target.checked; };
  $('#start').onclick = startBackup;
  if (!ready.length) $('#start').disabled = true;
  if (locked) {
    const doUnlock = async () => {
      try { await keys.unlock($('#pin').value); showSources(); }
      catch (e) { $('#wizErr').textContent = e.message; }
    };
    $('#unlockBtn').onclick = doUnlock;
    $('#pin').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); doUnlock(); } };
  }
}

async function startBackup() {
  const err = m => { $('#wizErr').textContent = m; };
  const picked = [...document.querySelectorAll('input[name=src]:checked')].map(c => sources[+c.value]);
  if (!picked.length) return err('Tick at least one WhatsApp.');
  const tasks = [];
  for (const src of picked) {
    const i = sources.indexOf(src), id = sourceId(src);
    const key = keys.get(id) || (document.querySelector(`.keyin[data-i="${i}"]`)?.value || '').replace(/\s/g, '');
    if (!/^[0-9a-fA-F]{64}$/.test(key)) return err(`${src.app}: the key must be 64 characters (0-9, a-f). You typed ${key.length}.`);
    tasks.push({ src, key, isNew: !keys.get(id) });
  }
  const remember = $('#optRemember').checked && tasks.some(t => t.isNew);
  const pin = $('#newPin')?.value || $('#pin')?.value || '';
  if (remember && !keys.isUnlocked()) {
    if (keys.hasVault()) { try { await keys.unlock(pin); } catch (e) { return err('Unlock your saved keys first (PIN at the top), or untick "Remember".'); } }
    else if (pin.length < 6) return err('Choose a PIN of at least 6 characters, or untick "Remember".');
  }
  job = newJob();
  // save a key only once it has opened its backup, so a typo is never remembered
  runAll(tasks, { media: $('#optMedia').checked, contacts: $('#optContacts').checked }, job, async (src, key, failure) => {
    const t = tasks.find(x => x.src === src);
    if (!failure && remember && t.isNew) { await keys.save(sourceId(src), key, pin); job.say(`🔑 Key for ${src.app} saved`); }
  });
  document.querySelectorAll('.keyin').forEach(k => { k.value = ''; });
  showProgress();
}

function showProgress() {
  body().innerHTML = `
    <p id="pStage">Starting…</p>
    <div class="progress" role="progressbar" aria-labelledby="pStage"><div id="pBar"></div></div>
    <p class="muted" id="pDetail"></p>
    <pre class="log" id="pLog"></pre>
    <p class="err" id="pErr" role="alert"></p>
    <p class="hint" id="pKeep">Keep this tab open until it finishes.</p>
    <div class="actions"><button class="btn ghost" type="button" id="pCancel">Stop</button><button class="btn" type="button" data-act="closeWizard" id="pClose" hidden>Close</button></div>`;
  $('#pCancel').onclick = () => { job.cancelled = true; };
  clearInterval(poll);
  poll = setInterval(async () => {
    if (!wiz.open) return;
    const j = job;
    $('#pStage').textContent = j.error ? 'Backup failed' : j.stage;
    $('#pBar').style.width = (j.finished && !j.error ? 100 : j.total ? 100 * j.done / j.total : 5) + '%';
    $('#pDetail').textContent = j.total ? `${j.done.toLocaleString('en-IN')} / ${j.total.toLocaleString('en-IN')} files · ${size(j.bytes)} copied · ${j.current}` : '';
    $('#pLog').textContent = j.log.join('\n'); $('#pLog').scrollTop = 1e9;
    $('#pErr').textContent = j.error || '';
    if (j.finished) {
      clearInterval(poll);
      $('#pCancel').hidden = true; $('#pClose').hidden = false; $('#pKeep').hidden = true;
      if (j.run) await loadRuns(j.run);
    }
  }, 500);
}
window.addEventListener('beforeunload', e => { if (job && !job.finished) e.preventDefault(); });

store.init().then(() => loadRuns()).catch(e => { $('#main').innerHTML = `<div class="welcome"><div><h1>Can't open storage</h1><p>${esc(e.message)}</p><p class="muted">Use a recent Chrome, Edge or Firefox, not a private window.</p></div></div>`; });

// Buttons use data-act instead of inline onclick, so the strict Content-Security-Policy can forbid inline script.
const actions = {
  welcome, openWizard, closeWizard, quickBackup, deleteRun, forgetKeys, loadOlder, checkAgain,
  pickFolder, reconnectFolder, unlinkFolder,
  back: () => $('#app').classList.remove('open'),
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](); }
});
