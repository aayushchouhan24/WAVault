import assert from 'node:assert';
import { parseVcf, lookup, adbRowsToVcf } from '../src/contacts.js';
const sample = 'BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=52=61=76=69;;;\r\n' +
  'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=52=61=76=69\r\nTEL;CELL:+91 98765 00001\r\nEND:VCARD\r\n' +
  'BEGIN:VCARD\nVERSION:3.0\nFN:Long\n  Name\nTEL;TYPE=CELL:07000000001\nTEL:12\nEND:VCARD\n';
const n = parseVcf(sample);
assert.equal(lookup(n, '919876500001'), 'Ravi');
assert.equal(lookup(n, '+917000000001'), 'Long Name');
assert.equal(lookup(n, '12'), null);
const a = parseVcf(adbRowsToVcf('Row: 0 display_name=Asha Didi, data1=+91 98765 43210\nRow: 1 display_name=NULL, data1=1\n'));
assert.equal(lookup(a, '919876543210'), 'Asha Didi');
console.log('contacts ok');
