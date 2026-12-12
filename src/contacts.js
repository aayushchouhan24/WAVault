// Phone number -> name, from a vCard (.vcf) export of the Android Contacts app, adb, or wa.db.

const digits = s => String(s).replace(/\D/g, '');

// shortcut: match on the last 10 digits, so "09876500001", "+91 98765 00001" and "919876500001" agree.
// Can merge two contacts whose numbers differ only in country code; use libphonenumber if that bites.
export const numberKey = n => { const d = digits(n); return d.length >= 7 ? d.slice(-10) : null; };

function decodeQP(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(s[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Returns Map(key -> name). Handles folded lines and QUOTED-PRINTABLE names (old Android exports). */
export function parseVcf(text) {
  text = text.replace(/\r?\n[ \t]/g, '').replace(/=\r?\n/g, '');
  const out = new Map();
  for (const [, card] of text.matchAll(/BEGIN:VCARD([\s\S]*?)END:VCARD/gi)) {
    let name = null; const tels = [];
    for (const line of card.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const head = line.slice(0, i); let value = line.slice(i + 1);
      const prop = head.split(';')[0].toUpperCase();
      if (/QUOTED-PRINTABLE/i.test(head)) value = decodeQP(value);
      if (prop === 'FN' && value.trim()) name = value.trim();
      else if (prop === 'N' && !name) name = value.split(';').filter(p => p.trim()).slice(0, 2).reverse().join(' ') || null;
      else if (prop === 'TEL') tels.push(value);
    }
    for (const t of tels) { const k = numberKey(t); if (k && name && !out.has(k)) out.set(k, name); }
  }
  return out;
}

/** Turn `content query` output (Row: 0 display_name=Ravi, data1=+91 98765 00001) into vCard text. */
export function adbRowsToVcf(text) {
  const cards = [];
  for (const line of text.split('\n')) {
    const m = line.match(/display_name=(.*?), data1=(.*)$/);
    if (m && m[1] !== 'NULL') cards.push(`BEGIN:VCARD\nVERSION:3.0\nFN:${m[1].trim()}\nTEL:${m[2].trim()}\nEND:VCARD`);
  }
  return cards.join('\n');
}

export const lookup = (names, number) => { const k = numberKey(number || ''); return k ? names.get(k) || null : null; };
