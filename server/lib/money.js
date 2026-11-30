'use strict';
// The currencies people can be paid in, and how an amount is written. Shared by the server and (as a copy
// in web/js/util.js) the website. "$ 2,500", "$ 2,500.50", "£ 1,800", "Rs 120,000": currencies people are
// paid to the cent in keep cents; the others (rupees, taka, rupiah, naira...) are whole units.
const CURRENCIES = [
  ['USD', '$', 'US dollars'], ['EUR', '€', 'euros'], ['GBP', '£', 'British pounds'], ['CAD', 'CA$', 'Canadian dollars'], ['AUD', 'A$', 'Australian dollars'],
  ['AED', 'AED', 'UAE dirhams'], ['SAR', 'SAR', 'Saudi riyals'], ['QAR', 'QAR', 'Qatari riyals'], ['INR', '₹', 'Indian rupees'], ['PKR', 'Rs', 'Pakistani rupees'],
  ['BDT', 'Tk', 'Bangladeshi taka'], ['PHP', '₱', 'Philippine pesos'], ['MYR', 'RM', 'Malaysian ringgit'], ['SGD', 'S$', 'Singapore dollars'], ['IDR', 'Rp', 'Indonesian rupiah'],
  ['TRY', '₺', 'Turkish lira'], ['EGP', 'E£', 'Egyptian pounds'], ['NGN', '₦', 'Nigerian naira'], ['KES', 'KSh', 'Kenyan shillings'], ['ZAR', 'R', 'South African rand'],
].map(([code, sign, name]) => ({ code, sign, name }));
const BY = Object.fromEntries(CURRENCIES.map((c) => [c.code, c]));
const validCurrency = (c) => Object.prototype.hasOwnProperty.call(BY, String(c || ''));
const signOf = (c) => (BY[c] ? BY[c].sign : String(c || '$'));
const CENTS = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'MYR', 'AED', 'SAR', 'QAR', 'ZAR', 'TRY']);
const hasCents = (cur) => CENTS.has(String(cur || ''));
// an amount rounded the way that currency is paid: to the cent, or to the whole unit
const roundFor = (n, cur) => (hasCents(cur) ? Math.round((Number(n) || 0) * 100) / 100 : Math.round(Number(n) || 0));
// "2,500" for a whole amount, "2,500.50" when there are cents
// fmt: the company's number style (lib/formats.js); without it, "1,234.50"
const numText = (n, cur, fmt) => { const v = Math.abs(roundFor(n, cur)); if (fmt) return fmt.number(v, Number.isInteger(v) ? 0 : 2); return v.toLocaleString('en-US', Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
// "€ 1.234,50" reads oddly; with the dot style the euro sign goes after, as it is written there
const fmtMoney = (n, cur, fmt) => (cur === 'EUR' && fmt && (fmt.num === 'dot' || fmt.num === 'space') ? `${numText(n, cur, fmt)} €` : `${signOf(cur)} ${numText(n, cur, fmt)}`);
// reads an amount from a request: cents allowed in a currency that has them, whole units otherwise
function amountIn(v, name, min, max, cur) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  const ok = typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max && (hasCents(cur) ? Math.abs(Math.round(n * 100) - n * 100) < 1e-6 : Number.isInteger(n));
  const { need } = require('./http');
  need(ok, 400, hasCents(cur) ? `${name} must be an amount from ${min} to ${max}, with at most 2 decimals` : `${name} must be a whole number from ${min} to ${max}`);
  return roundFor(n, cur);
}
module.exports = { CURRENCIES, validCurrency, signOf, fmtMoney, hasCents, roundFor, numText, amountIn };
