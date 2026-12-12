// Read chats from a decrypted msgstore.db in the browser (sql.js / SQLite compiled to WebAssembly).
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import * as store from './store.js';
import { parseVcf, lookup, numberKey } from './contacts.js';

const SYSTEM = 7;
export const PAGE = 400;
export const LABELS = {
  1: '📷 Photo', 2: '🎵 Audio', 3: '🎥 Video', 4: '👤 Contact', 5: '📍 Location', 9: '📄 Document', 13: 'GIF',
  15: '🗑️ This message was deleted', 20: 'Sticker', 42: '📷 Photo (view once)', 43: '🎥 Video (view once)',
  62: '🎥 Video', 66: '📊 Poll', 81: '🎥 Video note', 90: '📞 Call', 116: '📊 Poll',
};

const SQL = initSqlJs({ locateFile: () => wasmUrl });
let open = null;  // { id, db, names }

function all(db, sql, params = []) {
  const st = db.prepare(sql);
  st.bind(params);
  const rows = [];
  while (st.step()) rows.push(st.getAsObject());
  st.free();
  return rows;
}

async function namesFor(sourceDir, waBytes) {
  const names = new Map();
  if (waBytes) {
    const wa = new (await SQL).Database(waBytes);
    try {
      for (const r of all(wa, "select jid, coalesce(display_name, wa_name) n from wa_contacts where jid like '%@s.whatsapp.net' and n is not null")) {
        const k = numberKey(r.jid.split('@')[0]); if (k) names.set(k, r.n);
      }
    } catch { /* older/empty wa.db */ }
    wa.close();
  }
  const vcf = await store.file(`b/${sourceDir}/contacts.vcf`);
  if (vcf) for (const [k, v] of parseVcf(await vcf.text())) names.set(k, v);  // phone address book wins
  return names;
}

/** Load a backup run into memory. shortcut: sql.js holds the whole DB in RAM; fine to a few hundred MB, use wa-sqlite + OPFS VFS beyond that. */
export async function openRun(run) {
  if (open?.id === run.id) return open;
  open?.db.close();
  const f = await store.file(`b/${run.id}/msgstore.db`);
  if (!f) throw new Error('Backup files are missing from this browser.');
  const db = new (await SQL).Database(new Uint8Array(await f.arrayBuffer()));
  const wa = await store.file(`b/${run.id}/wa.db`);
  open = { id: run.id, source: run.source, db, names: await namesFor(run.source, wa && new Uint8Array(await wa.arrayBuffer())) };
  return open;
}

export async function reloadNames(run) {
  if (open?.id !== run.id) return;
  const wa = await store.file(`b/${run.id}/wa.db`);
  open.names = await namesFor(run.source, wa && new Uint8Array(await wa.arrayBuffer()));
}

const person = (names, number) => number ? (lookup(names, number) || '+' + number) : null;

function chatName(r, names) {
  if (r.subject) return r.subject;
  const raw = r.phone || r.raw_string || '';  // phone = real number behind a hidden @lid id
  if (raw === '0@s.whatsapp.net') return 'WhatsApp';
  if (raw === 'status@broadcast') return 'Status';
  const user = raw.split('@')[0];
  return raw.endsWith('@s.whatsapp.net') ? person(names, user) : user;
}

function preview(r) {
  if (r.message_type == null || r.message_type === SYSTEM) return '';
  const t = r.text_data || r.media_caption, label = LABELS[r.message_type] || '';
  return label && t ? `${label} ${t}` : (t || label || 'Message');
}

export function chats({ db, names }) {
  const counts = new Map(all(db, 'select chat_row_id c, count(*) n from message where message_type != 7 group by 1').map(r => [r.c, r.n]));
  return all(db, `
    select c._id, c.subject, c.archived, j.raw_string, pj.raw_string phone, j.server,
           coalesce(m.timestamp, c.sort_timestamp) ts, m.message_type, m.text_data, m.from_me, mm.media_caption
    from chat c join jid j on j._id = c.jid_row_id
    left join jid_map jm on jm.lid_row_id = j._id
    left join jid pj on pj._id = jm.jid_row_id
    left join message m on m._id = (select max(x._id) from message x where x.chat_row_id = c._id and x.message_type != 7)
    left join message_media mm on mm.message_row_id = m._id
    where exists (select 1 from message x where x.chat_row_id = c._id)
    order by ts desc`).map(r => ({
    id: r._id, name: chatName(r, names), group: r.server === 'g.us', archived: !!r.archived, ts: r.ts,
    preview: preview(r), fromMe: !!r.from_me, count: counts.get(r._id) || 0,
  }));
}

export function messages({ db, names }, chatId, before) {
  let where = 'm.chat_row_id = ?'; const args = [chatId];
  if (before) { where += ' and (m.timestamp, m._id) < (?, ?)'; args.push(before.ts, before.id); }
  const rows = all(db, `
    select m._id, m.from_me, m.timestamp, m.message_type, m.text_data, m.status, m.starred,
           coalesce(pj.user, j.user) sender,
           mm.file_path, mm.mime_type, mm.media_caption, mm.media_name,
           q.text_data quoted, q.from_me quoted_me, coalesce(qp.user, qj.user) quoted_sender
    from message m
    left join jid j on j._id = m.sender_jid_row_id
    left join jid_map jm on jm.lid_row_id = j._id
    left join jid pj on pj._id = jm.jid_row_id
    left join message_media mm on mm.message_row_id = m._id
    left join message_quoted q on q.message_row_id = m._id
    left join jid qj on qj._id = q.sender_jid_row_id
    left join jid_map qm on qm.lid_row_id = qj._id
    left join jid qp on qp._id = qm.jid_row_id
    where ${where} order by m.timestamp desc, m._id desc limit ${PAGE + 1}`, args);
  const more = rows.length > PAGE;
  return {
    more,
    messages: rows.slice(0, PAGE).reverse().map(r => ({
      id: r._id, fromMe: !!r.from_me, ts: r.timestamp, type: r.message_type, system: r.message_type === SYSTEM,
      text: r.text_data || r.media_caption, label: LABELS[r.message_type], sender: person(names, r.sender),
      media: r.file_path, mime: r.mime_type, fileName: r.media_name,
      quoted: r.quoted, quotedFrom: r.quoted ? (r.quoted_me ? 'You' : person(names, r.quoted_sender) || '') : null,
      status: r.status, starred: !!r.starred,
    })),
  };
}
