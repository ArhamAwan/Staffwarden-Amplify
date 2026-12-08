// The console's invoices, for companies paying by bank transfer: every invoice (waiting, late, paid, cancelled),
// one invoice opened with what was sent, marking it paid (all or part), cancelling and making it again, a new
// invoice by hand, pausing a late company; the invoice details (your business and bank accounts); and on each
// company's page its price, billing addresses, extra lines and invoices. Plugs into console.js through `api`.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dshort = (d) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}` : '');
const dlong = (d) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
const mlabel = (m) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const madd = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ICO = {
  more: 'M5 12h.01M12 12h.01M19 12h.01', doc: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3', down: 'M12 4v11M7 10l5 5 5-5M5 20h14', send: 'M4 12l16-8-6 16-3-7z',
  ok: 'M5 12.5l4.5 4.5L19 7.5', x: 'M6 6l12 12M18 6L6 18', link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  plus: 'M12 5v14M5 12h14', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', pause: 'M8 5h3v14H8zM13 5h3v14h-3z', warn: 'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
};
const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICO[k]}"/></svg>`;

// where an invoice is, in words (the colour only repeats them)
export function pill(i) {
  if (i.status === 'cancelled') return '<span class="pill idle"><i></i>Cancelled</span>';
  if (i.status === 'paid') return `<span class="pill green"><i></i>Paid ${dshort(i.paid_on)}</span>`;
  const fail = i.send_failed ? '<span class="pill red" title="An email about this invoice couldn’t be sent"><i></i>Couldn’t send</span>' : '';
  if (i.late_days > 0) return `<span class="pill amber"><i></i>${i.part ? `${i.left_text} left, ` : ''}${i.late_days} ${i.late_days === 1 ? 'day' : 'days'} late</span>${fail}`;
  if (i.part) return `<span class="pill amber"><i></i>Part paid, ${i.left_text} left</span>${fail}`;
  const due = i.due_in === 0 ? 'Due today' : i.due_in === 1 ? 'Due tomorrow' : `Due in ${i.due_in} days`;
  return `<span class="pill violet"><i></i>${due}</span>${fail}`;
}
const forText = (i) => (i.kind === 'manual' ? 'By hand' : `${i.period_label ? i.period_label.split(' ')[0] : ''}${i.seats != null ? `, ${i.seats} ${i.seats === 1 ? 'person' : 'people'}` : ''}${i.kind === 'final' ? ', last' : ''}`);

// ---------------- dialogs ----------------
function dialog(api, html, { wide = false, label = 'dlg-h' } = {}) {
  const s = document.createElement('div'); s.className = 'cn-scrim';
  s.innerHTML = `<div class="cn-dlg iv-dlg${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${label}">${html}</div>`;
  document.body.appendChild(s);
  const box = s.firstElementChild;
  const close = () => { s.remove(); document.removeEventListener('keydown', key); window.removeEventListener('hashchange', close); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', key); window.addEventListener('hashchange', close);
  s.addEventListener('mousedown', (e) => { if (e.target === s) close(); });
  box.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  const f = box.querySelector('input, select, textarea, button.pri'); if (f) setTimeout(() => f.focus(), 30);
  return { box, close };
}
const errLine = (box, msg) => { let e = box.querySelector('.iv-err'); if (!e) { e = document.createElement('p'); e.className = 'iv-err'; e.setAttribute('role', 'alert'); box.querySelector('.row').before(e); } e.textContent = msg; };

function payDialog(api, i, done) {
  const amt = i.left_text.replace(/^[^0-9]+/, '');
  const { box, close } = dialog(api, `<h2 id="dlg-h">Mark ${api.esc(i.number)} paid</h2><p>${api.esc(i.company)}: ${api.esc(i.left_text)} ${i.paid ? 'left to pay' : 'to pay'}. They get a “Thanks, received” email with the updated invoice.</p>
    <form class="rq-act iv-f" style="border:0;padding:0"><div class="rq-2"><label>Paid on<input name="on" type="date" value="${todayIso()}" max="${todayIso()}" required></label><label>Amount received<input name="amount" inputmode="decimal" autocomplete="off" value="${api.esc(amt)}" required></label></div>
      <label>Bank reference (optional)<input name="ref" maxlength="80" autocomplete="off" placeholder="e.g. 88213"></label>
      <p class="cn-note" style="margin:0">Less than ${api.esc(i.left_text)} leaves the rest to pay; reminders then ask for what’s left.</p>
      <div class="row"><button type="button" class="cn-btn" data-close>Cancel</button><button type="submit" class="cn-btn pri">${ic('ok')}Mark paid</button></div></form>`);
  const f = box.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
    try { const r = await api.call('POST', `/api/console/invoices/${i.id}/pay`, { paid_on: f.on.value, amount: f.amount.value, reference: f.ref.value }); close(); api.toast(r.status === 'paid' ? `${i.number} is paid` : `${r.left_text} left on ${i.number}`); done(); }
    catch (err) { b.disabled = false; errLine(box, err.message); }
  });
}
function cancelDialog(api, i, done) {
  const { box, close } = dialog(api, `<h2 id="dlg-h">Cancel ${api.esc(i.number)}?</h2><p>${api.esc(i.company)} is emailed that it’s cancelled and not to pay it. The number is never used again.</p>
    <form class="rq-act iv-f" style="border:0;padding:0"><label>Why (they see this)<input name="reason" maxlength="200" required autocomplete="off" placeholder="e.g. Wrong number of people"></label>
      ${i.period ? `<label class="iv-check"><input type="checkbox" name="remake" checked><span>Make ${api.esc(i.period_label)} again with today’s price and lines, as a new invoice</span></label>` : ''}
      <div class="row"><button type="button" class="cn-btn" data-close>Keep it</button><button type="submit" class="cn-btn danger">${ic('x')}Cancel the invoice</button></div></form>`);
  const f = box.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
    try { const r = await api.call('POST', `/api/console/invoices/${i.id}/cancel`, { reason: f.reason.value, remake: !!(f.remake && f.remake.checked) }); close(); api.toast(r.made ? `${i.number} cancelled; ${r.made.number} sent instead` : `${i.number} is cancelled`); done(); }
    catch (err) { b.disabled = false; errLine(box, err.message); }
  });
}
async function pdf(api, i) { try { await api.download(`/api/console/invoices/${i.id}/pdf`, `${i.number}.pdf`); } catch (e) { api.toast(e.message, true); } }
async function sendAgain(api, i, done) {
  const again = i.emailed !== false;
  if (!await api.confirmDlg({ title: again ? `Send ${api.esc(i.number)} again?` : `Email ${api.esc(i.number)}?`, text: `To ${api.esc(i.emails.join(', '))}, with the PDF attached.`, action: again ? 'Send it again' : 'Email it', safe: true })) return;
  try { await api.call('POST', `/api/console/invoices/${i.id}/send`); api.toast(again ? `${i.number} sent again` : `${i.number} emailed`); done(); } catch (e) { api.toast(e.message, true); }
}
async function copyLink(api, i) {
  try { const d = await api.call('GET', `/api/console/invoices/${i.id}`); await navigator.clipboard.writeText(d.link); api.toast('Link copied. It opens the invoice without signing in.'); } catch (e) { api.toast(e.message || 'Couldn’t copy', true); }
}
async function pauseCo(api, slug, name, number, done) {
  if (!await api.confirmDlg({ title: `Pause ${api.esc(name)}?`, text: `Staffwarden becomes read-only for them: no tracking, nothing new added. Their data stays. Marking ${api.esc(number)} paid turns it back on by itself.`, action: 'Pause their account' })) return;
  try { await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/pause`, { reason: `${number} not paid` }); api.toast(`${name} is paused`); done(); } catch (e) { api.toast(e.message, true); }
}

// one invoice: its lines, payments, and every email sent about it
export async function openInvoice(api, id, done) {
  let d;
  try { d = await api.call('GET', `/api/console/invoices/${id}`); } catch (e) { api.toast(e.message, true); return; }
  const E = api.esc;
  const sent = d.sent.length ? `<ul class="iv-sent">${d.sent.map((m) => `<li class="${m.ok ? '' : 'bad'}"><b>${E(({ invoice_new: 'Invoice', invoice_soon: 'Due in 2 days', invoice_due: 'Due today', invoice_late: 'Late reminder', invoice_paid: 'Receipt', invoice_cancelled: 'Cancelled', invoice_late_admin: 'Told you it’s late' })[m.kind] || m.kind)}</b><span>${E(m.to_addr)}${m.ok ? '' : `, couldn’t send: ${E(m.error || '')}`}</span><time>${E(api.ago(m.at))}</time></li>`).join('')}</ul>` : '<p class="cn-note">Nothing sent yet.</p>';
  const { box, close } = dialog(api, `<div class="iv-dh"><div><h2 id="dlg-h">${E(d.number)}</h2><p>${E(d.company)}${d.period_label ? ` · ${E(d.period_label)}` : ''}${d.kind === 'final' ? ' · last invoice' : d.kind === 'manual' ? ' · made by hand' : ''}</p></div><div class="iv-pills">${pill(d)}</div></div>
    <dl class="iv-meta"><div><dt>Issued</dt><dd>${dlong(d.issued_on)}</dd></div><div><dt>Due</dt><dd>${dlong(d.due_on)}</dd></div><div class="all"><dt>Sent to</dt><dd>${E(d.emails.join(', '))}</dd></div></dl>
    ${d.replaces ? `<p class="cn-note">Replaces ${E(d.replaces)}.</p>` : ''}${d.replaced_by ? `<p class="cn-note">Replaced by ${E(d.replaced_by)}.</p>` : ''}${d.cancel_reason ? `<p class="cn-note">Cancelled: ${E(d.cancel_reason)}</p>` : ''}
    <ul class="iv-lines">${d.lines.map((l) => `<li><span><b>${E(l.label)}</b>${l.detail ? `<small>${E(l.detail)}</small>` : ''}${l.qty != null ? `<small>${l.qty} × ${E(l.unit_text)}</small>` : ''}</span><span class="num">${E(l.amount_text)}</span></li>`).join('')}
      ${d.tax_pct ? `<li><span>Tax ${d.tax_pct}%</span><span class="num">${E(d.tax_text)}</span></li>` : ''}
      ${d.payments.map((p) => `<li class="ok"><span>Paid ${dlong(p.paid_on)}${p.reference ? `, ref ${E(p.reference)}` : ''}<small>Recorded by ${E((p.recorded_by || '').split('@')[0])}</small></span><span class="num">−${E(p.amount_text)}</span></li>`).join('')}</ul>
    <div class="iv-tot"><span>${d.status === 'cancelled' ? 'Cancelled' : d.payments.length ? 'Left to pay' : 'To pay'}</span><b class="num">${d.status === 'cancelled' ? E(d.total_text) : E(d.left_text)}</b></div>
    <h3>Emails</h3>${sent}
    <div class="row iv-acts">${d.status === 'open' ? `<button type="button" class="cn-btn danger" data-x="cancel">${ic('x')}Cancel…</button><span class="sp"></span><button type="button" class="cn-btn" data-x="link">${ic('link')}Copy link</button><button type="button" class="cn-btn" data-x="send">${ic('send')}${d.emailed ? 'Send again' : 'Email it'}</button>` : '<span class="sp"></span>'}<button type="button" class="cn-btn" data-x="del" title="Delete for good">${ic('trash')}<span class="sr">Delete for good</span></button><button type="button" class="cn-btn" data-x="pdf">${ic('down')}PDF</button>${d.status === 'open' ? `<button type="button" class="cn-btn pri" data-x="pay">${ic('ok')}Mark paid</button>` : '<button type="button" class="cn-btn pri" data-close>Done</button>'}</div>`, { wide: true });
  box.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', () => {
    const x = b.dataset.x;
    if (x === 'pdf') return pdf(api, d);
    if (x === 'link') return copyLink(api, d);
    close();
    if (x === 'pay') payDialog(api, d, done);
    if (x === 'cancel') cancelDialog(api, d, done);
    if (x === 'send') sendAgain(api, d, done);
    if (x === 'del') deleteInvoice(api, d, done);
  }));
}

// for a test or a mistake: gone from the list, the company and its totals. A real bill is cancelled instead,
// so its number and history stay.
async function deleteInvoice(api, i, done) {
  const E = api.esc;
  if (!await api.confirmDlg({ title: `Delete ${E(i.number)} for good?`, text: `For a test or a mistake. It’s removed with its payments and emails, and can’t be brought back. If it was a real bill, cancel it instead so its record stays.`, word: i.number, action: 'Delete the invoice' })) return;
  try { await api.call('DELETE', `/api/console/invoices/${i.id}`); api.toast(`${i.number} deleted`); if (done) done(); }
  catch (err) { api.toast(err.message, true); }
}
// the ··· menu on a row
function rowMenu(api, btn, i, done) {
  document.querySelectorAll('.iv-menu').forEach((m) => m.remove());
  const m = document.createElement('div'); m.className = 'iv-menu'; m.setAttribute('role', 'menu');
  const items = [['open', 'Open', 'doc'], ['pdf', 'Download PDF', 'down'], ...(i.status === 'open' ? [['link', 'Copy link', 'link'], ['send', i.emailed === false ? 'Email it' : 'Send again', 'send'], ['pay', 'Mark paid', 'ok'], ['cancel', 'Cancel…', 'x']] : []), ['del', 'Delete for good…', 'trash']];
  m.innerHTML = items.map(([k, t, c]) => `<button type="button" role="menuitem" data-m="${k}"${k === 'cancel' || k === 'del' ? ' class="bad"' : ''}>${ic(c)}${t}</button>`).join('');
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  m.style.top = `${Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6) + window.scrollY}px`;
  m.style.left = `${Math.max(8, r.right - m.offsetWidth) + window.scrollX}px`;
  const off = (e) => { if (!m.contains(e.target) && e.target !== btn) shut(); };
  const key = (e) => { if (e.key === 'Escape') { shut(); btn.focus(); } };
  const shut = () => { m.remove(); document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); btn.setAttribute('aria-expanded', 'false'); };
  setTimeout(() => { document.addEventListener('mousedown', off); document.addEventListener('keydown', key); }, 0);
  btn.setAttribute('aria-expanded', 'true');
  m.querySelector('button').focus();
  m.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
    shut();
    const k = b.dataset.m;
    if (k === 'open') openInvoice(api, i.id, done);
    if (k === 'pdf') pdf(api, i);
    if (k === 'link') copyLink(api, i);
    if (k === 'send') sendAgain(api, i, done);
    if (k === 'pay') payDialog(api, i, done);
    if (k === 'cancel') cancelDialog(api, i, done);
    if (k === 'del') deleteInvoice(api, i, done);
  }));
}

// A new invoice. Subscription (the default): the company's monthly invoice for last month or this one, worked
// out for you (price × people, days from the end of the trial, extra lines, tax), shown before it's made;
// nothing to type. Something else: free lines for a one-off charge (a training day, a set-up fee).
async function newDialog(api, presetSlug, done) {
  let list = api.transferList;
  let free = [];
  try { const o = await api.call('GET', '/api/console/overview'); list = o.transfer_companies || []; free = o.transfer_free || []; api.transferList = list; } catch { list = list || []; }
  if (!list.length) { api.toast(free.length ? `${free.join(', ')} ${free.length === 1 ? 'is' : 'are'} free, so never invoiced. Press “Stop it being free” on its page first.` : 'No company pays by bank transfer yet. Turn it on from a company’s page.', true); return; }
  const E = api.esc;
  const line = (n) => `<div class="iv-ln"><label>What for<input name="l${n}" maxlength="120" autocomplete="off" placeholder="${n === 0 ? 'e.g. Set-up and training' : ''}"></label><label>Amount<input name="a${n}" inputmode="decimal" autocomplete="off"></label></div>`;
  const { box, close } = dialog(api, `<h2 id="dlg-h">New invoice</h2>
    <form class="rq-act iv-f" style="border:0;padding:0">
      <label>Company<select name="slug" required>${list.map((c) => `<option value="${E(c.slug)}"${c.slug === presetSlug ? ' selected' : ''}>${E(c.name)}</option>`).join('')}</select></label>
      <div class="seg iv-kind" role="group" aria-label="What it’s for"><button type="button" data-kind="sub" aria-pressed="true">Subscription</button><button type="button" data-kind="other" aria-pressed="false">Something else</button></div>
      <div data-pane="sub" class="iv-sub"><label>Month<select name="month"></select></label><div class="iv-pv" aria-live="polite"><p class="cn-note">Working it out…</p></div></div>
      <div data-pane="other" hidden><p class="cn-note" style="margin:0">A one-off charge, outside the monthly invoice. In the company’s own currency.</p>
        <div class="iv-lns">${line(0)}${line(1)}</div><button type="button" class="cn-btn ghost cx-sm" data-add style="align-self:flex-start">${ic('plus')}Another line</button>
        <label>Note, printed on it (optional)<input name="note" maxlength="300" autocomplete="off"></label></div>
      <label class="iv-check"><input type="checkbox" name="send" checked><span id="iv-send-t">Email it now, with the PDF. Untick to download the PDF and send it yourself.</span></label>
      <div class="row"><button type="button" class="cn-btn" data-close>Cancel</button><button type="submit" class="cn-btn pri">${ic('send')}Make the invoice</button></div></form>`);
  const f = box.querySelector('form'); let n = 2, kind = 'sub', pv = null;
  const go = f.querySelector('[type=submit]');
  const setKind = (k) => {
    kind = k;
    box.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === k)));
    box.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== k; });
    f.l0.required = f.a0.required = k === 'other';
    go.disabled = k === 'sub' && !(pv && !pv.nothing && !pv.invoiced && !pv.blockers.length);
  };
  // the subscription invoice for the chosen company and month, shown as it will be
  const load = async (month = '') => {
    const host = box.querySelector('.iv-pv');
    go.disabled = true;
    try { pv = await api.call('GET', `/api/console/companies/${encodeURIComponent(f.slug.value)}/invoicing/month?month=${encodeURIComponent(month)}`); }
    catch (err) { host.innerHTML = `<p class="iv-warn sm">${ic('warn')}<span>${E(err.message)}</span></p>`; pv = null; setKind(kind); return; }
    f.month.innerHTML = pv.months.map((m) => `<option value="${m.month}"${m.month === pv.month ? ' selected' : ''}>${E(m.label)}${m.this_month ? ' (this month)' : ''}${m.invoiced ? `, already invoiced` : ''}</option>`).join('');
    f.send.checked = pv.send_default && pv.mail;
    host.innerHTML = pv.invoiced ? `<p class="iv-warn sm" role="status">${ic('warn')}<span>${E(pv.label)} is already invoiced: <b>${E(pv.invoiced)}</b>. Cancel that one first to make it again.</span></p>`
      : pv.nothing ? `<p class="cn-note">There’s nothing to bill for ${E(pv.label)}: ${E(pv.why || 'no billable days, or no price')}.</p>`
        : `<div class="iv-pvt">${pv.lines.map((l) => `<div class="iv-pvl"><span><b>${E(l.label)}</b>${l.detail ? `<small>${E(l.detail)}</small>` : ''}</span><b class="num">${E(l.amount_text)}</b></div>`).join('')}
          ${pv.tax_text ? `<div class="iv-pvl"><span>Tax</span><span class="num">${E(pv.tax_text)}</span></div>` : ''}
          <div class="iv-pvl tot"><span>Total</span><b class="num">${E(pv.total_text)}</b></div></div>
          ${pv.blockers.length ? `<p class="iv-warn sm" role="status">${ic('warn')}<span>${pv.blockers.map(E).join('. ')}. <a href="#/invoices/details">Invoice details</a></span></p>` : ''}`;
    setKind(kind);
  };
  box.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => setKind(b.dataset.kind)));
  f.slug.addEventListener('change', () => load(''));
  f.month.addEventListener('change', () => load(f.month.value));
  box.querySelector('[data-add]').addEventListener('click', (e) => { if (n >= 8) { e.currentTarget.disabled = true; return; } box.querySelector('.iv-lns').insertAdjacentHTML('beforeend', line(n++)); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); go.disabled = true;
    try {
      let r;
      if (kind === 'sub') r = await api.call('POST', `/api/console/companies/${encodeURIComponent(f.slug.value)}/invoices/month`, { month: f.month.value, send: f.send.checked });
      else {
        const lines = []; for (let k = 0; k < n; k++) { const l = f[`l${k}`].value.trim(), a = f[`a${k}`].value.trim(); if (l || a) lines.push({ label: l, amount: a }); }
        r = await api.call('POST', `/api/console/companies/${encodeURIComponent(f.slug.value)}/invoices`, { lines, note: f.note.value, send: f.send.checked });
      }
      close(); api.toast(`${r.number} made${f.send.checked ? ' and emailed' : '. Its PDF is downloading'}`); if (!f.send.checked) pdf(api, r); done();
    } catch (err) { go.disabled = false; errLine(box, err.message); }
  });
  setKind('sub');
  load('');
}

// ---------------- the Invoices page ----------------
const st = { show: 'all', q: '', limit: 25 };
export async function invoicesPage(api, again = false) {
  const { call, top, esc: E, wireOut, enter, skeleton } = api;
  if (!again) skeleton(false);
  let d;
  const qs = new URLSearchParams({ show: st.show, q: st.q, limit: String(st.limit) });
  try { d = await call('GET', `/api/console/invoices?${qs}`); } catch (e) { api.root.innerHTML = `${top()}<main class="cn-wrap"><div class="empty"><b>${E(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = 'Invoices · Owner console';
  api.rail.lateInvoices = d.counts.late; api.refreshRail();
  const reload = () => invoicesPage(api, true);
  const sum = (a) => (a.length ? a.map((x) => E(x.text)).join(' · ') : '0');
  const tabs = [['all', 'All', d.counts.all], ['waiting', 'Waiting', d.counts.waiting], ['late', 'Late', d.counts.late], ['paid', 'Paid', d.counts.paid], ['cancelled', 'Cancelled', d.counts.cancelled]];
  const row = (i) => `<li class="iv-row${i.late_days > 0 ? ' late' : ''}${i.status === 'cancelled' ? ' off' : ''}">
    <button type="button" class="iv-open" data-open="${i.id}" aria-label="Open ${E(i.number)}, ${E(i.company)}"><span class="iv-no">${E(i.number)}</span><span class="iv-co"><b>${E(i.company)}</b><small>${i.status === 'cancelled' && i.replaced_by ? `Replaced by ${E(i.replaced_by)}` : E(i.emails[0] || '')}</small></span><span class="iv-for">${E(forText(i))}</span><span class="iv-amt num${i.status === 'cancelled' ? ' strike' : ''}">${E(i.total_text)}</span><span class="iv-due${i.late_days > 0 ? ' warn' : ''}">${dshort(i.due_on)}</span><span class="iv-st">${pill(i)}</span></button>
    <button type="button" class="iv-more" data-menu="${i.id}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${E(i.number)}">${ic('more')}</button></li>`;
  api.root.innerHTML = `${top()}<main class="cn-wrap iv-page">
    <header class="iv-h rise" style="--i:0"><div><h1>Invoices</h1><p>For the ${d.companies} ${d.companies === 1 ? 'company' : 'companies'} paying by bank transfer. Made and emailed on the 1st of each month, for the month before.</p></div>
      <div class="iv-hb"><a class="cn-btn" href="#/invoices/details">${ic('gear')}Invoice details</a><button type="button" class="cn-btn pri" id="iv-new">${ic('plus')}New invoice</button></div></header>
    ${d.blockers.length && d.companies ? `<section class="iv-warn rise" style="--i:1" role="status">${ic('warn')}<div><b>Invoices can’t go out yet</b><ul>${d.blockers.map((b) => `<li>${E(b)}</li>`).join('')}</ul></div><a class="cn-btn" href="#/invoices/details">Fill in the details</a></section>` : ''}
    ${d.late_rows.map((i) => `<section class="iv-late rise" style="--i:1"><div><b>${E(i.company)} is ${i.late_days} ${i.late_days === 1 ? 'day' : 'days'} late</b><span>${E(i.number)}${i.period_label ? ` for ${E(i.period_label)}` : ''}, ${E(i.left_text)} to pay. ${i.late_days > 14 ? 'Reminders went 1, 7 and 14 days after it was due, and have stopped.' : 'They get reminders 1, 7 and 14 days after it was due.'} Nothing is paused unless you pause it.</span></div>
      <div class="iv-lb"><button type="button" class="cn-btn" data-pause="${E(i.slug)}" data-name="${E(i.company)}" data-num="${E(i.number)}">${ic('pause')}Pause their account</button><button type="button" class="cn-btn" data-pay="${i.id}">${ic('ok')}Mark paid</button></div></section>`).join('')}
    <section class="kp iv-kp rise" style="--i:2">
      <div><div class="kp-h">Waiting to be paid</div><b class="w num">${sum(d.waiting)}</b><span class="kp-s">${d.counts.waiting} ${d.counts.waiting === 1 ? 'invoice' : 'invoices'}</span></div>
      <div><div class="kp-h">Late</div><b class="w num${d.counts.late ? ' warn' : ''}">${sum(d.late)}</b><span class="kp-s">${d.counts.late ? `${d.counts.late} ${d.counts.late === 1 ? 'invoice' : 'invoices'}` : 'Nothing late'}</span></div>
      <div><div class="kp-h">Paid, last 30 days</div><b class="w num">${sum(d.paid_30)}</b><span class="kp-s">${d.paid_30_count} ${d.paid_30_count === 1 ? 'invoice' : 'invoices'}</span></div>
      <div><div class="kp-h">Next, on ${dshort(d.next.on) || 'the 1st'}</div><b class="w num">${d.next.invoices} ${d.next.invoices === 1 ? 'invoice' : 'invoices'}</b><span class="kp-s">${d.next.about.length ? `This month so far, about ${sum(d.next.about)}` : 'Nobody to invoice yet'}</span></div>
    </section>
    <section class="panel rise" style="--i:3">
      <div class="iv-bar"><div class="iv-tabs"><div class="seg" role="group" aria-label="Show">${tabs.map(([k, t, n]) => `<button type="button" data-show="${k}" aria-pressed="${st.show === k}">${t} <i>${n}</i></button>`).join('')}</div></div>
        <form class="cn-search iv-search" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4"/></svg><label class="vh" for="iv-q">Find an invoice</label><input id="iv-q" type="search" value="${E(st.q)}" placeholder="Find a company or invoice number"></form></div>
      ${d.rows.length ? `<div class="iv-head" aria-hidden="true"><span>Invoice</span><span>Company</span><span>For</span><span class="r">Amount</span><span>Due</span><span>Where it is</span><span></span></div><ul class="iv-list">${d.rows.map(row).join('')}</ul>`
        : `<div class="empty"><b>${st.q ? 'Nothing matches' : d.counts.all ? 'None here' : 'No invoices yet'}</b>${st.q ? 'Try a company name or an invoice number.' : d.counts.all ? '' : d.companies ? `The first ones go out on ${dlong(d.next.on)}.` : d.free && d.free.length ? `${E(d.free.join(', '))} pays by bank transfer but is free, so it’s never invoiced. Press “Stop it being free” on its page to invoice it.` : 'Turn on “Paid by bank transfer” on a company’s page, and set its price there.'}</div>`}
      ${d.more ? `<div class="iv-more-row"><span class="cn-note">Showing ${d.rows.length} of ${d.count}</span><button type="button" class="cn-btn" id="iv-moreb">Show ${Math.min(50, d.more)} more</button></div>` : ''}
    </section></main>`;
  wireOut();
  if (!again) enter(api.root.querySelector('.cn-wrap'));
  const R = api.root;
  const byId = (id) => d.rows.find((x) => String(x.id) === String(id)) || d.late_rows.find((x) => String(x.id) === String(id));
  R.querySelector('#iv-new').addEventListener('click', () => newDialog(api, null, reload));
  R.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => { st.show = b.dataset.show; st.limit = 25; reload(); }));
  const q = R.querySelector('#iv-q'); let qt = 0;
  q.addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(async () => { st.q = q.value.trim(); await reload(); const n = api.root.querySelector('#iv-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 300); });
  R.querySelector('.iv-search').addEventListener('submit', (e) => e.preventDefault());
  R.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openInvoice(api, b.dataset.open, reload)));
  R.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', () => rowMenu(api, b, byId(b.dataset.menu), reload)));
  R.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => payDialog(api, byId(b.dataset.pay), reload)));
  R.querySelectorAll('[data-pause]').forEach((b) => b.addEventListener('click', () => pauseCo(api, b.dataset.pause, b.dataset.name, b.dataset.num, reload)));
  const mb = R.querySelector('#iv-moreb'); if (mb) mb.addEventListener('click', () => { st.limit += 50; reload(); });
  const open = /[?&]i=(\d+)/.exec(location.hash); if (open && !again) openInvoice(api, open[1], reload);
}

// ---------------- Invoice details: your business and bank accounts ----------------
export async function detailsPage(api, again = false) {
  const { call, top, esc: E, wireOut, enter, skeleton, toast } = api;
  if (!again) skeleton(false);
  let s;
  try { s = await call('GET', '/api/console/invoice-settings'); } catch (e) { api.root.innerHTML = `${top()}<main class="cn-wrap"><div class="empty"><b>${E(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = 'Invoice details · Owner console';
  const f = (name, label, v, o = {}) => `<label${o.span ? ' class="span"' : ''}>${label}${o.area ? `<textarea name="${name}" rows="2" maxlength="${o.max || 300}" placeholder="${E(o.ph || '')}">${E(v || '')}</textarea>` : `<input name="${name}" value="${E(v || '')}" maxlength="${o.max || 80}" autocomplete="off" placeholder="${E(o.ph || '')}"${o.num ? ' inputmode="numeric"' : ''}>`}${o.hint ? `<small>${o.hint}</small>` : ''}</label>`;
  const year = new Date().getFullYear();
  api.root.innerHTML = `${top()}<main class="cn-wrap iv-page">
    <a class="cn-back rise" style="--i:0" href="#/invoices"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Invoices</a>
    <header class="iv-h rise" style="--i:0"><div><h1>Invoice details</h1><p>What every invoice says about you, and where the money goes. Invoices don’t go out until this is filled in.</p></div>
      <div class="iv-hb"><button type="button" class="cn-btn" id="iv-sample"${s.mail ? '' : ' disabled'}>${ic('send')}Email me a sample</button><button type="submit" form="iv-df" class="cn-btn pri">${ic('ok')}Save</button></div></header>
    ${s.mail ? '' : `<section class="iv-warn rise" style="--i:1" role="status">${ic('warn')}<div><b>Sending email isn’t set up on the server yet</b><span>Invoices wait until it is. Add hello@staffwarden.com’s mail server and password in /etc/workhelm.env (SMTP_HOST, SMTP_USER, SMTP_PASS), then restart.</span></div></section>`}
    <form id="iv-df" class="iv-cols">
      <section class="panel rise rq-act iv-f" style="--i:2"><h2>On the invoice</h2>
        ${f('business', 'Business name', s.business, { ph: 'Amplify Media Technologies', max: 120 })}
        ${f('address', 'Address', s.address, { area: true, ph: 'Street, city, country' })}
        <div class="rq-2">${f('tax_no', 'Tax number (optional)', s.tax_no, { ph: 'NTN', max: 60 })}${f('days', 'Days to pay, for new companies', s.days, { num: true, max: 2 })}</div>
        ${f('usd_pkr', 'Dollar rate, in rupees', s.usd_pkr || '', { num: true, max: 8, ph: `${s.fx.rate} (${s.fx.source === 'live' ? 'today’s rate' : 'starting rate'})`, hint: 'Used to turn a dollar price into rupees when you switch a company to PKR. Leave it empty to use the day’s rate.' })}
        <p class="cn-note">Invoice numbers are made for you, in order: <span class="nw">${E(s.prefix)}-${year}-0001</span>, <span class="nw">${E(s.prefix)}-${year}-0002</span>…, starting again each year. A number is never reused, even when an invoice is cancelled.</p>
        <p class="cn-note">Tax is set per company, on its page: some pay it and some don’t.</p>
      </section>
      <div class="iv-stack">
        ${['pkr', 'usd'].map((c, k) => `<section class="panel rise rq-act iv-f" style="--i:${3 + k}"><div class="iv-ph"><h2>Bank account for ${c.toUpperCase()}</h2><span class="cn-note">On ${c.toUpperCase()} invoices${s.banks[c].bank && s.banks[c].title && (s.banks[c].iban || s.banks[c].number) ? '' : `, optional: ${c === 'usd' ? 'USD' : 'PKR'} invoices show your ${c === 'usd' ? 'PKR' : 'USD'} account instead`}</span></div>
          <div class="rq-2">${f(`${c}_bank`, 'Bank', s.banks[c].bank, { ph: c === 'pkr' ? 'e.g. Meezan Bank' : '' })}${f(`${c}_title`, 'Account title', s.banks[c].title)}${f(`${c}_number`, 'Account number', s.banks[c].number)}${f(`${c}_iban`, 'IBAN', s.banks[c].iban)}${c === 'usd' ? f('usd_swift', 'SWIFT code', s.banks.usd.swift, { max: 20 }) : ''}</div></section>`).join('')}
        <p class="cn-note rise" style="--i:5">Only console admins see this page. Each currency’s bank details show on its invoices and in that company owner’s Billing. One account is enough: invoices in the other currency show it too.</p>
      </div>
    </form></main>`;
  wireOut();
  if (!again) enter(api.root.querySelector('.cn-wrap'));
  const form = api.root.querySelector('#iv-df');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (n) => form.elements[n] ? form.elements[n].value : undefined;
    const body = { business: v('business'), address: v('address'), tax_no: v('tax_no'), days: v('days'), usd_pkr: v('usd_pkr'), banks: { pkr: { bank: v('pkr_bank'), title: v('pkr_title'), number: v('pkr_number'), iban: v('pkr_iban') }, usd: { bank: v('usd_bank'), title: v('usd_title'), number: v('usd_number'), iban: v('usd_iban'), swift: v('usd_swift') } } };
    try { await call('POST', '/api/console/invoice-settings', body); toast('Invoice details saved'); detailsPage(api, true); } catch (err) { toast(err.message, true); }
  });
  const sb = api.root.querySelector('#iv-sample');
  sb.addEventListener('click', async () => { sb.disabled = true; try { const r = await call('POST', '/api/console/invoice-settings/sample'); toast(`A sample went to ${r.sent_to}`); } catch (err) { toast(err.message, true); } sb.disabled = false; });
}

// ---------------- a company's billing by invoice (on its page) ----------------
export async function mountCompany(api, slug, c, reloadCompany) {
  const box = api.root.querySelector('#inv-panel');
  if (!box) return;
  let b;
  try { b = await api.call('GET', `/api/console/companies/${encodeURIComponent(slug)}/invoicing`); } catch (e) { box.innerHTML = `<h2>Billing by invoice</h2><p class="cn-note">${api.esc(e.message)}</p>`; return; }
  draw(api, box, slug, c, b, reloadCompany);
}
// "List price $4 ≈ Rs 1,120 at Rs 280 a dollar (today's rate)" under the price
function listHint(b, cur) {
  const usd = b.list_cents / 100;
  if (cur !== 'pkr') return `List price $${usd.toLocaleString('en-US')}. `;
  const r = b.fx.rate, pk = Math.round((usd * r) / 10) * 10;
  const src = b.fx.source === 'set' ? 'your rate in Invoice details' : b.fx.source === 'live' ? 'today’s rate' : 'a starting rate until the server looks it up';
  return `List price $${usd.toLocaleString('en-US')} ≈ Rs ${pk.toLocaleString('en-US')}, at Rs ${r.toLocaleString('en-US')} a dollar (${src}). `;
}
function draw(api, box, slug, c, b, reloadCompany) {
  const E = api.esc;
  const amount = (b.price_text || '').replace(/^[^0-9]+/, '');
  const months = [madd(b.month, -1), b.month, madd(b.month, 1)].filter((m, k) => k > 0 || !b.invoices.some((i) => i.period === m && i.status !== 'cancelled'));
  const redraw = async () => { const nb = await api.call('GET', `/api/console/companies/${encodeURIComponent(slug)}/invoicing`); draw(api, box, slug, c, nb, reloadCompany); };
  box.removeAttribute('aria-busy');
  box.innerHTML = `<div class="iv-ph"><h2>Billing by invoice</h2></div>
    <div class="iv-sws"><div class="iv-auto"><button type="button" class="cx-sw" role="switch" id="ivc-auto" aria-checked="${b.auto}" aria-labelledby="ivc-auto-l"><i></i></button><span id="ivc-auto-l">Make invoices by themselves</span></div>
    <div class="iv-auto"><button type="button" class="cx-sw" role="switch" id="ivc-send" aria-checked="${b.send}" aria-labelledby="ivc-send-l"><i></i></button><span id="ivc-send-l">Email each invoice to them</span></div></div>
    <p class="cn-note">${b.auto ? `On the 1st for last month, at ${b.people ? `${b.people} people (set below)` : 'the most people on it at one time'}` : 'Off: nothing is made by itself. Use New invoice when you want to bill them'}${b.send ? ', emailed from hello@staffwarden.com with reminders.' : '. Not emailed: download the PDF from their invoices and send it yourself. No reminders go out.'}${b.billing_starts ? '' : ` Billing starts when the trial ends.`}</p>
    ${b.blockers.length ? `<p class="iv-warn sm" role="status">${ic('warn')}<span>${b.blockers.map(E).join('. ')}. <a href="#/invoices/details">Invoice details</a></span></p>` : ''}
    <form id="ivc-f" class="rq-act iv-f" style="border:0;padding-top:4px">
      <div class="rq-2"><label>Their price for each person, a month<span class="iv-money"><select name="currency" aria-label="Currency"><option value="pkr"${b.currency === 'pkr' ? ' selected' : ''}>PKR</option><option value="usd"${b.currency === 'usd' ? ' selected' : ''}>USD</option></select><input name="price" inputmode="decimal" autocomplete="off" value="${E(amount)}" required></span><small id="ivc-list">${listHint(b, b.currency)}${b.prices.length > 1 ? ` Was ${E(b.prices[1].amount_text)} before ${E(b.prices[0].month_label)}.` : ''}</small></label>
        <label>Price counts from<select name="from">${months.map((m) => `<option value="${m}"${m === b.month ? ' selected' : ''}>${mlabel(m).split(' ')[0]}${m === b.month ? ' (this month)' : m < b.month ? ' (last month)' : ''}</option>`).join('')}</select><small>The month an invoice covers uses the price for that month.</small></label></div>
      <label>People to bill, each month<span class="iv-money"><input name="people" inputmode="numeric" autocomplete="off" value="${b.people || ''}" placeholder="Everyone on it">${b.people_limit && b.people !== b.people_limit ? `<button type="button" class="iv-unit iv-uselim" id="ivc-uselim">Their limit, ${b.people_limit}</button>` : ''}</span><small>${b.people ? 'Billed as set, whoever is on it. Empty it to bill everyone on it.' : 'Empty: the most people on it each month. Or set a number to bill that many.'}</small></label>
      <div class="rq-2"><label>Days to pay<input name="days" inputmode="numeric" autocomplete="off" value="${b.days_custom ? b.days : ''}" placeholder="${b.days} (the default)"></label><label>Tax<span class="iv-money"><input name="tax" inputmode="decimal" autocomplete="off" value="${b.tax_pct || ''}" placeholder="None"><span class="iv-unit">%</span></span></label></div>
      <label>Send invoices to<input name="emails" autocomplete="off" value="${E(b.emails.join(', '))}" placeholder="accounts@their-company.com"><small>The owner, ${E(b.owner_email)}, is always copied. Up to 3 addresses.</small></label>
      <label>Billed to, on the invoice<textarea name="billed" rows="2" maxlength="300" placeholder="${E(c.name)}, their address and tax number">${E(b.billed_to)}</textarea></label>
      <div class="iv-save"><span class="cn-note" id="ivc-dirty" aria-live="polite"></span><button type="submit" class="cn-btn pri" disabled>${ic('ok')}Save</button></div>
    </form>
    <div class="iv-xl"><div class="iv-ph"><h3>Extra lines</h3><button type="button" class="cn-btn cx-sm" id="ivc-add">${ic('plus')}Add a line</button></div>
      ${b.extras.length ? `<ul>${b.extras.map((x) => `<li><span><b>${E(x.label)}</b><small>${E(x.when)}${x.kind === 'percent' ? `, of ${x.applies === 'all' ? 'everything' : 'Staffwarden only'}` : ''}${x.used ? ' (on an invoice already)' : ''}</small></span><b class="num${x.value < 0 ? ' ok' : ''}">${E(x.text)}</b><button type="button" class="cn-btn ghost cx-sm" data-rmx="${x.id}" aria-label="Remove ${E(x.label)}">Remove</button></li>`).join('')}</ul>` : '<p class="cn-note">None. Add a one-time charge (setup, training), a discount or a credit.</p>'}</div>
    <p class="iv-next">${b.next_about ? `Next invoice, ${dshort(b.next_on)}: ${E(b.month_label.split(' ')[0])}, ${b.next_people} ${b.next_people === 1 ? 'person' : 'people'}${b.next_by_fixed ? '' : ' so far'} → about <b>${E(b.next_about)}</b>` : `Next invoice, ${dshort(b.next_on)}: nothing to bill yet.`}</p>
    <div class="iv-xl"><div class="iv-ph"><h3>Their invoices</h3><span class="iv-hb"><button type="button" class="cn-btn cx-sm" id="ivc-pdf" title="Their invoice as it would be made today, as a PDF marked Preview. Nothing is saved or sent.">${ic('down')}Preview PDF</button><button type="button" class="cn-btn cx-sm" id="ivc-test" title="Their invoice as it would be made today, with the real PDF, emailed to you only">${ic('send')}Email me a test</button><button type="button" class="cn-btn cx-sm" id="ivc-new">${ic('plus')}New invoice</button></span></div>
      ${b.invoices.length ? `<ul class="iv-mini">${b.invoices.slice(0, 6).map((i) => `<li><button type="button" class="iv-open" data-open="${i.id}" aria-label="Open ${E(i.number)}"><span><b>${E(i.number)}</b><small>${i.period_label ? `${E(i.period_label.split(' ')[0])} · ` : ''}${i.seats != null ? `${i.seats} people · ` : ''}${i.status === 'paid' ? `paid ${dshort(i.paid_on)}` : i.status === 'cancelled' ? 'cancelled' : `due ${dshort(i.due_on)}`}</small></span><span class="iv-r"><b class="num">${E(i.total_text)}</b>${pill(i)}</span></button>${i.status === 'open' ? `<button type="button" class="cn-btn cx-sm" data-payi="${i.id}">Mark paid</button>` : ''}</li>`).join('')}</ul>${b.invoices.length > 6 ? `<a href="#/invoices" class="cn-note">All ${b.invoices.length} on the Invoices page</a>` : ''}` : '<p class="cn-note">None yet.</p>'}</div>`;
  const f = box.querySelector('#ivc-f'), save = f.querySelector('[type=submit]'), dirty = box.querySelector('#ivc-dirty');
  const start = new FormData(f); const snap = JSON.stringify([...start.entries()]);
  const sync = () => { const ch = JSON.stringify([...new FormData(f).entries()]) !== snap; save.disabled = !ch; dirty.textContent = ch ? 'Unsaved changes' : ''; };
  f.addEventListener('input', sync); f.addEventListener('change', sync);
  // switching the currency turns the price into the other one at the dollar rate, so you start from the same money
  let shownCur = b.currency;
  f.currency.addEventListener('change', () => {
    const to = f.currency.value, v = Number(String(f.price.value).replace(/[,\s]/g, ''));
    if (to !== shownCur && v > 0) {
      const r = b.fx.rate;
      f.price.value = to === 'pkr' ? (Math.round((v * r) / 10) * 10).toLocaleString('en-US') : String(Math.round((v / r) * 100) / 100);
    } else if (to !== shownCur && !(v > 0)) f.price.value = to === 'pkr' ? (Math.round(((b.list_cents / 100) * b.fx.rate) / 10) * 10).toLocaleString('en-US') : String(b.list_cents / 100);
    shownCur = to;
    const hint = box.querySelector('#ivc-list'); if (hint) hint.textContent = listHint(b, to);
    sync();
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); save.disabled = true;
    const body = { people: f.people.value.trim() === '' ? null : f.people.value.trim(), emails: f.emails.value, billed_to: f.billed.value, days: f.days.value === '' ? null : f.days.value, tax_pct: f.tax.value || 0 };
    if (f.price.value !== amount || f.currency.value !== b.currency || f.from.value !== b.month) Object.assign(body, { currency: f.currency.value, price: f.price.value, from_month: f.from.value });
    try { const nb = await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/invoicing`, body); api.toast('Billing saved'); draw(api, box, slug, c, nb, reloadCompany); }
    catch (err) { save.disabled = false; api.toast(err.message, true); }
  });
  const sw = box.querySelector('#ivc-auto');
  sw.addEventListener('click', async () => {
    const on = sw.getAttribute('aria-checked') !== 'true';
    try { const nb = await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/invoicing`, { auto: on }); api.toast(on ? 'Invoices are made and sent by themselves' : 'Invoices are made by hand only'); draw(api, box, slug, c, nb, reloadCompany); } catch (err) { api.toast(err.message, true); }
  });
  box.querySelectorAll('[data-rmx]').forEach((x) => x.addEventListener('click', async () => {
    try { const nb = await api.call('DELETE', `/api/console/companies/${encodeURIComponent(slug)}/invoicing/extras/${x.dataset.rmx}`); api.toast('Line removed'); draw(api, box, slug, c, nb, reloadCompany); } catch (err) { api.toast(err.message, true); }
  }));
  box.querySelector('#ivc-add').addEventListener('click', () => extraDialog(api, slug, b, (nb) => draw(api, box, slug, c, nb, reloadCompany)));
  box.querySelector('#ivc-new').addEventListener('click', () => newDialog(api, slug, redraw));
  box.querySelector('#ivc-pdf').addEventListener('click', async (e) => {
    const bt = e.currentTarget; bt.disabled = true;
    try { await api.download(`/api/console/companies/${encodeURIComponent(slug)}/invoicing/preview.pdf`, `${slug}-preview.pdf`); } catch (err) { api.toast(err.message, true); }
    bt.disabled = false;
  });
  const ss = box.querySelector('#ivc-send');
  ss.addEventListener('click', async () => {
    const on = ss.getAttribute('aria-checked') !== 'true';
    ss.disabled = true;
    try { const nb = await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/invoicing`, { send: on }); api.toast(on ? 'Invoices are emailed to them, with reminders' : 'Invoices aren’t emailed: download them and send them yourself'); draw(api, box, slug, c, nb, reloadCompany); } catch (err) { ss.disabled = false; api.toast(err.message, true); }
  });
  const ul = box.querySelector('#ivc-uselim');
  if (ul) ul.addEventListener('click', () => { f.people.value = String(b.people_limit); sync(); f.people.focus(); });
  const tb = box.querySelector('#ivc-test');
  tb.addEventListener('click', async () => {
    tb.disabled = true;
    try { const r = await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/invoicing/test`, {}); api.toast(`Test invoice for ${r.month} (${r.amount}) emailed to ${r.to}${r.notes && r.notes.length ? `. ${r.notes.join(' ')}` : ''}`); }
    catch (err) { api.toast(err.message, true); }
    tb.disabled = false;
  });
  box.querySelectorAll('[data-open]').forEach((x) => x.addEventListener('click', () => openInvoice(api, x.dataset.open, redraw)));
  box.querySelectorAll('[data-payi]').forEach((x) => x.addEventListener('click', () => payDialog(api, b.invoices.find((i) => String(i.id) === x.dataset.payi), redraw)));
}
function extraDialog(api, slug, b, done) {
  const cur = b.currency.toUpperCase();
  const { box, close } = dialog(api, `<h2 id="dlg-h">Add a line</h2><p>Printed on their invoices as its own line.</p>
    <form class="rq-act iv-f" style="border:0;padding:0"><label>What it says<input name="label" maxlength="120" required autocomplete="off" placeholder="e.g. Setup and training"></label>
      <div class="seg" role="group" aria-label="Kind"><button type="button" data-k="amount" aria-pressed="true">An amount</button><button type="button" data-k="percent" aria-pressed="false">A percentage</button></div>
      <div class="rq-2"><label><span id="xv-l">Amount in ${cur} (negative for a credit)</span><input name="value" inputmode="decimal" required autocomplete="off" placeholder="10,000"></label>
        <label class="xp" hidden>Of<select name="applies"><option value="staffwarden">Staffwarden only</option><option value="all">Everything on the invoice</option></select></label></div>
      <div class="seg" role="group" aria-label="When"><button type="button" data-w="once" aria-pressed="true">Next invoice only</button><button type="button" data-w="every" aria-pressed="false">Every invoice</button></div>
      <label class="xu" hidden>Until (optional)<select name="until"><option value="">No end</option>${Array.from({ length: 24 }, (_, k) => madd(b.month, k)).map((m) => `<option value="${m}">${mlabel(m)}</option>`).join('')}</select></label>
      <p class="cn-note" style="margin:0">It’s on the invoice for ${mlabel(madd(b.month, -1))} if that isn’t made yet, else the next one.</p>
      <div class="row"><button type="button" class="cn-btn" data-close>Cancel</button><button type="submit" class="cn-btn pri">${ic('plus')}Add the line</button></div></form>`);
  const f = box.querySelector('form'); let kind = 'amount', when = 'once';
  box.querySelectorAll('[data-k]').forEach((x) => x.addEventListener('click', () => { kind = x.dataset.k; box.querySelectorAll('[data-k]').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); box.querySelector('.xp').hidden = kind !== 'percent'; box.querySelector('#xv-l').textContent = kind === 'percent' ? 'Percentage (−10 for 10% off)' : `Amount in ${cur} (negative for a credit)`; f.value.placeholder = kind === 'percent' ? '−10' : '10,000'; }));
  box.querySelectorAll('[data-w]').forEach((x) => x.addEventListener('click', () => { when = x.dataset.w; box.querySelectorAll('[data-w]').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); box.querySelector('.xu').hidden = when !== 'every'; }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const s = f.querySelector('[type=submit]'); s.disabled = true;
    try { const r = await api.call('POST', `/api/console/companies/${encodeURIComponent(slug)}/invoicing/extras`, { label: f.label.value, kind, value: f.value.value, applies: f.applies.value, once: when === 'once', until_month: when === 'every' ? f.until.value || null : null }); close(); api.toast('Line added'); done(r.billing); }
    catch (err) { s.disabled = false; errLine(box, err.message); }
  });
}
