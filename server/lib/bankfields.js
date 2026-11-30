'use strict';
// A person's ID and bank details follow the country their bank is in (People and pay). Each country names its
// fields and checks their shape, so a mistake shows when it is typed, not on payday. Staffwarden never asks
// for US Social Security numbers or Indian Aadhaar numbers. The website shows the same fields (web/js/bankfields.js).
const EU = ['DE', 'NL', 'IE', 'FR', 'ES', 'IT', 'BE', 'AT', 'PT', 'FI', 'GR', 'LU', 'SK', 'SI', 'EE', 'LV', 'LT', 'MT', 'CY', 'HR'];
const IBAN_LEN = { PK: 24, AE: 23, SA: 24, QA: 29, TR: 26, EG: 29, GB: 22, DE: 22, NL: 18, IE: 22, FR: 27, ES: 24, IT: 27, BE: 16, AT: 20, PT: 25, FI: 18 };

// the IBAN check (ISO 13616): the right length for its country and the mod-97 check digits
function ibanOk(v) {
  const s = String(v || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  if (IBAN_LEN[s.slice(0, 2)] && s.length !== IBAN_LEN[s.slice(0, 2)]) return false;
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let m = 0; for (const d of r) m = (m * 10 + Number(d)) % 97;
  return m === 1;
}
// the ABA routing number check: 9 digits, weighted 3-7-1
function routingOk(v) {
  const s = String(v || '').replace(/\D/g, '');
  if (s.length !== 9) return false;
  const d = [...s].map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}
const group4 = (s) => s.replace(/(.{4})/g, '$1 ').trim();

// kind: which fields; each field: label, hint, and a check that returns [ok, cleanValue, why]
const KINDS = {
  PK: {
    id: { label: 'CNIC', ph: '61101-1234567-1', check: (v) => { const d = v.replace(/\D/g, ''); return [d.length === 13, `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`, 'A CNIC has 13 digits, like 61101-1234567-1']; } },
    account: { label: 'IBAN', ph: 'PK36 MEZN 0000 0011 2233 4455', hint: 'Pakistan IBAN: 24 characters', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [s.startsWith('PK') && ibanOk(s), group4(s), 'That IBAN doesn’t check out. A Pakistan IBAN has 24 characters and starts with PK']; } },
    title: 'Account title',
  },
  US: {
    id: null,
    code: { label: 'Routing number', ph: '021000021', hint: '9 digits, at the bottom left of a check', check: (v) => { const s = v.replace(/\D/g, ''); return [routingOk(s), s, s.length !== 9 ? `A routing number is 9 digits. This has ${s.length}.` : 'That routing number doesn’t check out. Copy it again from a check or the bank’s app']; } },
    account: { label: 'Account number', ph: '', hint: '4 to 17 digits', check: (v) => { const s = v.replace(/[\s-]/g, ''); return [/^\d{4,17}$/.test(s), s, 'A US account number is 4 to 17 digits']; } },
    type: true, swift: true,
    title: 'Account holder',
  },
  GB: {
    id: { label: 'National Insurance number', optional: true, ph: 'QQ 12 34 56 C', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(s), `${s.slice(0, 2)} ${s.slice(2, 4)} ${s.slice(4, 6)} ${s.slice(6, 8)} ${s.slice(8)}`, 'A National Insurance number looks like QQ 12 34 56 C']; } },
    code: { label: 'Sort code', ph: '12-34-56', hint: '6 digits', check: (v) => { const s = v.replace(/\D/g, ''); return [s.length === 6, `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`, 'A sort code is 6 digits, like 12-34-56']; } },
    account: { label: 'Account number', ph: '12345678', hint: '8 digits', check: (v) => { const s = v.replace(/\D/g, ''); return [s.length === 8, s, 'A UK account number is 8 digits']; } },
    title: 'Account name',
  },
  AE: {
    id: { label: 'Emirates ID', ph: '784-1990-1234567-1', check: (v) => { const d = v.replace(/\D/g, ''); return [d.length === 15 && d.startsWith('784'), `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7, 14)}-${d.slice(14)}`, 'An Emirates ID has 15 digits and starts with 784']; } },
    account: { label: 'IBAN', ph: 'AE07 0331 2345 6789 0123 456', hint: 'UAE IBAN: 23 characters', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [s.startsWith('AE') && ibanOk(s), group4(s), 'That IBAN doesn’t check out. A UAE IBAN has 23 characters and starts with AE']; } },
    title: 'Account name',
  },
  IN: {
    id: { label: 'PAN', ph: 'ABCDE1234F', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [/^[A-Z]{5}\d{4}[A-Z]$/.test(s), s, 'A PAN is 10 characters, like ABCDE1234F']; } },
    code: { label: 'IFSC', ph: 'HDFC0001234', hint: '11 characters, on the cheque book', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [/^[A-Z]{4}0[A-Z0-9]{6}$/.test(s), s, 'An IFSC is 11 characters: 4 letters, a zero, then 6 letters or digits']; } },
    account: { label: 'Account number', ph: '', hint: '9 to 18 digits', check: (v) => { const s = v.replace(/\D/g, ''); return [/^\d{9,18}$/.test(s), s, 'An Indian account number is 9 to 18 digits']; } },
    title: 'Account holder',
  },
  EU: {
    id: { label: 'Tax ID', optional: true, ph: '', check: (v) => [v.trim().length >= 4 && v.trim().length <= 30, v.trim(), 'The tax ID looks too short or too long'] },
    account: { label: 'IBAN', ph: 'DE89 3704 0044 0532 0130 00', hint: 'Checked for the country and the check digits', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [ibanOk(s), group4(s), 'That IBAN doesn’t check out. Copy it again from the bank’s app']; } },
    code: { label: 'BIC', optional: true, ph: 'DEUTDEFFXXX', hint: '8 or 11 characters', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s), s, 'A BIC is 8 or 11 letters and digits']; } },
    title: 'Account holder',
  },
  OTHER: {
    id: { label: 'ID number', optional: true, ph: '', check: (v) => [v.trim().length >= 4 && v.trim().length <= 30, v.trim(), 'The ID number looks too short or too long'] },
    account: { label: 'Account number or IBAN', ph: '', hint: 'As the bank writes it', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); const ib = /^[A-Z]{2}\d{2}/.test(s); return [ib ? ibanOk(s) : /^[A-Z0-9-]{4,34}$/.test(s), ib ? group4(s) : s, ib ? 'That IBAN doesn’t check out. Copy it again from the bank’s app' : 'Type the account number: letters, digits and dashes']; } },
    code: { label: 'SWIFT / BIC', optional: true, ph: '', hint: '8 or 11 characters', check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s), s, 'A SWIFT code is 8 or 11 letters and digits']; } },
    title: 'Account holder',
  },
};
// the field set for a country code (a European country uses EU, an unknown one OTHER)
const kindOf = (c) => { c = String(c || '').toUpperCase(); return KINDS[c] ? c : EU.includes(c) ? 'EU' : 'OTHER'; };
// SA, QA, TR, EG pay to IBANs like the UAE, with the ID called by its own name
for (const [c, idLabel] of [['SA', 'National ID or Iqama'], ['QA', 'QID'], ['TR', 'T.C. Kimlik No'], ['EG', 'National ID']]) {
  KINDS[c] = { id: { label: idLabel, optional: true, ph: '', check: (v) => [v.trim().length >= 4 && v.trim().length <= 30, v.trim(), 'The ID number looks too short or too long'] },
    account: { label: 'IBAN', ph: '', hint: `${c} IBAN: ${IBAN_LEN[c]} characters`, check: (v) => { const s = v.replace(/\s+/g, '').toUpperCase(); return [s.startsWith(c) && ibanOk(s), group4(s), `That IBAN doesn’t check out. It has ${IBAN_LEN[c]} characters and starts with ${c}`]; } }, title: 'Account name' };
}
module.exports = { KINDS, kindOf, ibanOk, routingOk, EU };
