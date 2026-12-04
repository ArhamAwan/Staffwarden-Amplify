// HR: people and pay (everyone's record at a glance), one person's record (details, pay, documents,
// joining and leaving), and what is waiting on HR (shown on HR's home page).
import { html, raw, esc, icon, money, curSign, currencyOptions, homeCurrency, L, dayShort, dayMD, dateY, relTime, plural, initials, avColor, periodLabel } from '../util.js';
import { get, post, put, patch, del, qs, fileBase64, fileUrl } from '../api.js';
import { S, actions, tag, empty, openModal, confirmBox, toast, errMsg, qAttr, longList } from '../ui.js';
import { companyToday } from '../parts.js';
import { ptabs } from './payroll.js';
import { STATUS } from './pay.js';

export const CONTRACT = { full_time: 'Full-time', part_time: 'Part-time', probation: 'Probation', contractor: 'Contractor', intern: 'Intern' };
const DOC_KIND = { contract: 'Employment contract', offer: 'Offer letter', get cnic() { return L.idCopy; }, degree: 'Degree', policy: 'Policy', letter: 'Letter', other: 'Other' };
const ADV_ST = { pending: ['break', 'Waiting'], approved: ['working', 'Being paid back'], repaid: ['offline', 'Paid back'], declined: ['absent', 'Declined'] };
const DOC_STATUS = { kept: ['idle', 'Kept'], signed: ['working', 'Signed'], waiting: ['break', 'Waiting'] };
const av = (p, size = '') => html`<span class="avatar ${size}" style="background:${avColor(p.id ?? p.user_id)}" aria-hidden="true">${initials(p.name)}</span>`;
export const isHRme = () => !!S.me && (S.me.role === 'owner' || !!S.me.hr);

export default {
  title: 'People and pay',
  async load(q) {
    if (q.get('id')) return { person: await get(`/api/hr/people/${q.get('id')}`), tab: q.get('tab') || 'overview' };
    const [people, ov] = await Promise.all([get(`/api/hr/people${qs({ all: q.get('all') })}`), get('/api/hr/overview').catch(() => null)]);
    return { people, ov };
  },
  render(d, q) { return d.person ? personView(d.person, d.tab) : listView(d.people, q, d.ov); },
};

// ---------- everyone ----------
function listView(people, q, ov) {
  const find = (q.get('find') || '').toLowerCase();
  const all = people.filter((p) => p.role !== 'owner' && (!find || p.name.toLowerCase().includes(find)));
  // developer and test accounts are not employees: listed on their own, off payroll
  const list = all.filter((p) => p.employed !== false), others = all.filter((p) => p.employed === false);
  const owner = people.find((p) => p.role === 'owner');
  const noPay = list.filter((p) => p.flags.no_pay).length, noBank = list.filter((p) => p.flags.no_bank).length;
  const pg = longList(list, q);
  const rows = pg.items.map((p) => {
    const r = p.record, pay = p.pay;
    return html`<tr class="link" data-k="p${p.id}" data-act="go" data-href="#/hr?id=${p.id}" tabindex="0">
      <td class="nm"><span class="person">${av(p)}<span><b>${p.name}</b><span>${p.title || ''}${p.hr ? ' · HR' : ''}</span></span></span></td>
      <td>${tag(r.contract === 'probation' ? 'break' : r.contract === 'contractor' ? 'idle' : 'offline', CONTRACT[r.contract])}${r.leaving_on ? html` ${tag('absent', `Leaves ${dayMD(r.leaving_on)}`)}` : ''}</td>
      <td class="num nowrap">${r.joined_on ? dateY(r.joined_on) : '–'}</td>
      <td>${pay ? html`<b class="num">${money(pay.base, pay.currency)}</b>${pay.kind === 'hourly' ? html` <span class="small muted">an hour</span>` : ''}${pay.allowances.length ? html`<div class="small muted">+ ${pay.allowances.map((a) => `${money(a.amount, pay.currency)} ${a.label.toLowerCase()}`).join(', ')}</div>` : ''}` : tag('absent', 'No pay set')}</td>
      <td>${pay ? (pay.company_tax === false ? 'Off' : pay.tax_mode === 'pk' && pay.currency === 'PKR' ? 'Pakistan' : 'None') : '–'}</td>
      <td class="num">${r.iban_masked ? html`${r.bank_name || 'Bank'} ${r.iban_masked}` : pay ? tag('absent', 'Missing') : '–'}</td>
      <td>${p.advance_left ? html`<span class="small">Advance ${money(p.advance_left, pay ? pay.currency : undefined)}</span>` : html`<span class="muted">None</span>`}</td>
      <td class="row-a"><button class="btn sm ghost" data-act="hr-employed" data-id="${p.id}" data-name="${p.name}" data-v="0" title="Move ${p.name} to Not employees">Not an employee</button></td></tr>`;
  });
  const otherRows = others.map((p) => html`<li data-k="o${p.id}"><a class="person" href="#/hr?id=${p.id}">${av(p)}<span><b>${p.name}</b><span>${[p.title, p.is_dev ? 'Developer access' : null, p.tracks_time === false ? 'Time not tracked' : null].filter(Boolean).join(' · ')}</span></span></a>
    <button class="btn sm" data-act="hr-employed" data-id="${p.id}" data-name="${p.name}" data-v="1">Move to employees</button></li>`);
  return html`
    <div class="page-h"><div><h1>People and pay</h1><p class="sub">HR records, pay and bank details. Only HR and the owner can open this.</p></div>
      <div class="tools"><a class="btn" href="#/hr-import">${icon('file')} Import from contracts</a><label class="psearch"><span class="sr">Find a person</span>${icon('search')}<input type="search" placeholder="Find by name" value="${q.get('find') || ''}" data-q="find" autocomplete="off"></label></div>
      ${ptabs('people')}</div>
    ${ov && !find ? hrBento(list, ov, { noPay, noBank }) : noPay || noBank ? html`<div class="banner"><span>${noPay ? `${plural(noPay, 'person has', 'people have')} no pay set, so they are left off payroll. ` : ''}${noBank ? `${plural(noBank, 'person has', 'people have')} no bank details.` : ''}</span></div>` : ''}
    <section class="panel flush"><div class="body">${list.length ? html`<div class="tbl-wrap"><table class="t stack"><thead><tr><th>Person</th><th>Contract</th><th>Joined</th><th>Pay</th><th>Tax</th><th>Bank</th><th>Advances</th><th class="row-a"><span class="sr">Move</span></th></tr></thead><tbody>${rows}</tbody></table></div>${pg.more}` : empty('Nobody here', 'Add people on the People page first.')}</div></section>
    ${others.length ? html`<section class="panel hr-others" data-k="others"><header><div><h2>Not employees <span class="muted num hr-ocount">${others.length}</span></h2><p class="small muted">Developer and test accounts. They are kept off payroll and out of HR’s reminders, so they need no pay, bank or contract.</p></div></header><div class="body"><ul class="hr-olist">${otherRows}</ul></div></section>` : ''}
    <p class="small muted">${icon('lock')} Pay, bank details and documents are only for HR, the owner${owner ? ` (${owner.name})` : ''} and the person. Opening someone’s record is kept in the audit log.</p>`;
}

// ---------- one person ----------
function personView(p, tab) {
  const r = p.record, pay = p.pay, me = S.me.id === p.id;
  const count = (n) => (n ? raw(` <span class="tab-n num">${n}</span>`) : '');
  const tabs = [['overview', 'Overview'], ['documents', html`Documents${count(p.docs.length)}`], ['joining', html`Joining${count(p.join_steps.filter((x) => !x.done).length)}`], ...(p.leave_steps ? [['leaving', 'Leaving']] : [])];
  const head = html`<div class="page-h"><a class="crumb" href="#/hr">${icon('left')}People and pay</a><div class="hr-who">${av(p, 'lg')}<div><h1>${p.name}</h1><p class="sub">${[p.title, p.team, CONTRACT[r.contract], p.active ? null : 'Deactivated'].filter(Boolean).join(' · ')}</p></div></div>
    <div class="tools hr-tools">${p.active && p.id !== S.me.id && !p.update_request ? html`<button class="btn" data-act="hr-askupd" data-id="${p.id}" data-name="${p.name}">Ask to update details</button>` : ''}<button class="btn primary" data-act="hr-edit" data-id="${p.id}">Edit record</button>
      <details class="hr-more" data-k="hr-more-${p.id}"><summary class="btn icon" aria-label="More actions" title="More actions"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></summary>
        <div class="hr-menu" role="menu"><a role="menuitem" href="#/hr-import?for=${p.id}${(() => { const c = p.docs.find((d) => d.kind === 'contract' && d.type === 'application/pdf'); return c ? `&doc=${c.id}` : ''; })()}">${icon('file')}<span><b>Update from contract</b><small>Read their contract again and fill in the record</small></span></a>
          ${!r.leaving_on && p.active ? html`<button type="button" role="menuitem" data-act="hr-leave" data-id="${p.id}" data-name="${p.name}">${icon('out')}<span><b>Leaving</b><small>Record their last day and start the leaving steps</small></span></button>` : ''}
          ${p.employed === false ? html`<button type="button" role="menuitem" data-act="hr-employed" data-id="${p.id}" data-name="${p.name}" data-v="1">${icon('user')}<span><b>Make an employee</b><small>Put them back on payroll and HR reminders</small></span></button>` : html`<button type="button" role="menuitem" data-act="hr-employed" data-id="${p.id}" data-name="${p.name}" data-v="0">${icon('user')}<span><b>Not an employee</b><small>A developer or test account: off payroll and reminders</small></span></button>`}</div></details></div>
    <nav class="tabs" aria-label="Their record">${tabs.map(([v, n]) => html`<button type="button" class="tab" data-act="q" ${raw(qAttr('tab', v === 'overview' ? '' : v))} aria-current="${tab === v ? 'page' : 'false'}">${n}</button>`)}<span class="tab locked" title="HR never sees screenshots or activity">${icon('lock')} Screenshots and activity</span></nav></div>`;
  let body;
  if (tab === 'documents') body = docsView(p);
  else if (tab === 'joining') body = stepsView(p, 'join');
  else if (tab === 'leaving' && p.leave_steps) body = stepsView(p, 'leave');
  else body = overview(p);
  return html`${head}${p.update_request ? html`<div class="banner info upd-ban"><span><b>Waiting for ${p.name.split(' ')[0]} to update ${updList(p.update_request.fields)}.</b> Asked by ${p.update_request.by || 'HR'} ${relTime(p.update_request.at)}${p.update_request.note ? html` · “${p.update_request.note}”` : ''}</span><button class="btn sm" data-act="hr-askupd-x" data-id="${p.id}">Cancel the request</button></div>` : ''}${p.employed === false ? html`<div class="banner"><span><b>Not an employee.</b> ${p.name.split(' ')[0]} is a developer or test account, so they are kept off payroll and out of HR’s reminders.</span></div>` : ''}${r.leaving_on ? html`<div class="banner"><span><b>${p.name.split(' ')[0]} leaves on ${dayShort(r.leaving_on)}.</b> ${r.leaving_reason ? r.leaving_reason + '. ' : ''}Their last month on payroll is cut at that day.</span><a class="btn sm" href="#/hr?id=${p.id}&tab=leaving">Leaving steps</a></div>` : ''}${body}
    <p class="small muted">${icon('eye')} ${p.name.split(' ')[0]} can see this record too, except HR’s notes. Every time HR opens it is kept in the audit log.</p>`;
}
function overview(p) {
  const r = p.record, pay = p.pay;
  const kv = (rows) => html`<dl class="kv">${rows.filter(Boolean).map(([a, b]) => html`<dt>${a}</dt><dd>${b ?? html`<span class="muted">Not set</span>`}</dd>`)}</dl>`;
  const details = html`<section class="panel"><header><h2>Details</h2><button class="btn sm" data-act="hr-edit" data-id="${p.id}">Edit</button></header><div class="body">${kv([
    ['Contract', CONTRACT[r.contract]], ['Joined', r.joined_on ? dateY(r.joined_on) : null], ['Probation ends', r.probation_end ? dateY(r.probation_end) : null], ['Notice period', r.notice_days != null ? plural(r.notice_days, 'day') : null],
    ['Work email', html`${p.email.split('@')[0]}@<wbr>${p.email.split('@').slice(1).join('@')}`], ['Date of birth', r.dob ? dateY(r.dob) : null], ['Phone', r.phone || null], [L.id, r.cnic || null], ['Address', r.address || null], ['Emergency contact', r.emergency_name ? `${r.emergency_name}${r.emergency_phone ? ' · ' + r.emergency_phone : ''}` : null],
    r.notes ? ['HR notes', r.notes] : null])}</div></section>`;
  const payCard = html`<section class="panel"><header><h2>Pay</h2>${p.can_edit_pay ? html`<button class="btn sm ${pay ? '' : 'primary'}" data-act="hr-pay" data-id="${p.id}">${pay ? 'Change pay' : 'Set pay'}</button>` : html`<span class="muted small">The owner changes this</span>`}</header><div class="body">
    ${pay ? kv([pay.kind === 'hourly' ? ['Rate', `${money(pay.base, pay.currency)} an hour`] : ['Base salary', `${money(pay.base, pay.currency)} a month`],
      ...(pay.kind === 'hourly' ? [['Hours', 'Flexible, timer on a task'], ['Idle time', pay.hourly && pay.hourly.pay_idle ? 'Paid' : 'Not paid'], ['Own tasks', pay.hourly && pay.hourly.own_tasks ? 'Can add their own' : 'Only tasks a manager gives'], ['Paid leave and holidays', pay.hourly && pay.hourly.paid_leave ? 'Paid at their usual day' : 'None, hours worked only'], ['Hours approved', html`Weekly, by their manager (or the owner or HR) · <a href="#/hours?view=approve">Approve hours</a>`]] : []),
      [pay.kind === 'hourly' ? 'Tax and EOBI' : 'Income tax', pay.company_tax === false ? 'Off for the company' : pay.tax_mode === 'pk' && pay.currency === 'PKR' ? 'Pakistan brackets' : 'Not taken'], ...pay.allowances.map((a) => [a.label, `+ ${money(a.amount, pay.currency)} every month`]), ...pay.deductions.map((x) => [x.label, `− ${money(x.amount, pay.currency)} every month`]),
      ['Bank', r.iban ? `${r.bank_name || ''} ${r.iban}`.trim() : html`<span class="bad-t">Missing: needed for the bank sheet</span>`], r.account_title ? ['Account title', r.account_title] : null])
      : empty('No pay set', `${p.name.split(' ')[0]} is left off payroll until it is.`)}</div></section>`;
  const hist = html`<section class="panel hr-hist"><header><h2>${pay && pay.kind === 'hourly' ? 'Pay history' : 'Salary history'}</h2></header><div class="body">${p.history.length ? html`<ul class="tline">${p.history.map((h) => html`<li data-k="sh${h.id}"><i></i><div><b class="num">${money(h.base, h.currency)}${h.per === 'hour' ? ' an hour' : ''}</b><span>${h.note || ''}${h.by_name ? ` · ${h.by_name}` : ''}</span><span class="sh-from">${h.per === 'hour' ? `Hours from ${dateY(h.effective_from)} on` : `Counts from ${monthOf(h.effective_from)}’s pay, paid in ${paidIn(h.effective_from)}`}</span></div><span class="sh-r"><span class="muted small">${dateY(h.effective_from)}</span>${p.can_edit_pay ? html`<button type="button" class="linkbtn sh-fix" data-act="hr-shfix" data-id="${p.id}" data-h="${h.id}" data-base="${h.base}" data-cur="${h.currency}" data-from="${h.effective_from}" data-only="${p.history.length === 1 ? '1' : ''}" data-name="${p.name.split(' ')[0]}">Fix</button>` : ''}</span></li>`)}</ul>` : empty('Nothing yet', `Each change to ${p.name.split(' ')[0]}’s base salary is kept here, starting when you set their pay.`)}</div></section>`;
  const leave = html`<section class="panel"><header><h2>Time off</h2><span class="muted small">This year</span></header><div class="body"><div class="mini-stats"><div><span>Annual left</span><b class="num">${Math.max(0, p.leave.allowance - p.leave.taken)}</b><small>of ${p.leave.allowance} days</small></div><div><span>Taken</span><b class="num">${p.leave.taken}</b><small>days</small></div><div><span>Unpaid</span><b class="num">${p.leave.unpaid}</b><small>${p.leave.unpaid === 1 ? 'request' : 'requests'}</small></div></div></div></section>`;
  const slips = html`<section class="panel flush"><header><h2>Payslips</h2></header><div class="body">${p.slips.length ? html`<ul class="blist">${p.slips.map((s) => html`<li class="clickable" data-act="go" data-href="#/payroll?id=${s.id}" tabindex="0"><span class="what">${s.name}</span><span class="len num">${money(s.net, s.currency)}</span><span class="when">${STATUS[s.status][1]}</span></li>`)}</ul>` : empty('None yet', `${p.name.split(' ')[0]}’s payslips show here after their first payroll.`)}</div></section>`;
  const adv = p.advances.length ? html`<section class="panel"><header><h2>Advances</h2></header><div class="body"><ul class="adv-list">${p.advances.map((a) => { const [c, w] = ADV_ST[a.status] || ['idle', a.status]; return html`<li><div><p><b class="num">${money(a.amount, pay ? pay.currency : undefined)}</b> over ${plural(a.months, 'month')}</p>${a.reason ? html`<span>${a.reason}</span>` : ''}</div>${tag(c, w)}</li>`; })}</ul></div></section>` : '';
  const docTiles = html`<section class="panel hr-dtiles"><header><h2>Documents</h2><a class="btn sm" href="#/hr?id=${p.id}&tab=documents">${p.docs.length ? 'All documents' : 'Upload'}</a></header><div class="body">${p.docs.length
    ? html`<div class="dtiles">${p.docs.slice(0, 3).map((d) => html`<button type="button" class="dtile" data-act="hr-doc-open" data-id="${d.id}">${icon('file')}<b>${DOC_KIND[d.kind] || d.kind}</b><span>${(DOC_STATUS[d.status] || DOC_STATUS.kept)[1]}, ${relTime(d.created_at)}</span></button>`)}</div>`
    : html`<p class="muted">No documents yet. Upload the signed contract and the ${L.idCopy}.</p>`}</div></section>`;
  return html`<div class="hr-cols"><div class="hr-col">${details}${docTiles}${hist}</div><div class="hr-col">${payCard}${leave}${slips}${adv}</div></div>`;
}
function docsView(p) {
  return html`<section class="panel flush"><header><h2>Documents</h2><button class="btn sm primary" data-act="hr-doc-add" data-id="${p.id}">${icon('plus')} Upload</button></header><div class="body">
    ${p.docs.length ? html`<ul class="docs">${p.docs.map((d) => { const [c, w] = DOC_STATUS[d.status] || DOC_STATUS.kept; return html`<li data-k="d${d.id}"><span class="doc-ic">${icon('file')}</span><div><b>${d.name}</b><span>${DOC_KIND[d.kind] || d.kind} · ${Math.max(1, Math.round(d.size / 1024))} KB · added ${relTime(d.created_at)}${d.uploaded_by_name ? ` by ${d.uploaded_by_name}` : ''}${d.expires_on ? ` · expires ${dateY(d.expires_on)}` : ''}</span></div>
      ${tag(c, w)}<span class="doc-a"><button class="btn sm" data-act="hr-doc-open" data-id="${d.id}">Open</button>${d.kind === 'contract' && d.type === 'application/pdf' ? html`<a class="btn sm" href="#/hr-import?for=${p.id}&doc=${d.id}">Fill in from it</a>` : ''}${d.status === 'waiting' ? html`<button class="btn sm" data-act="hr-doc-status" data-id="${d.id}" data-status="signed">Mark signed</button>` : ''}<button class="btn sm danger" data-act="hr-doc-del" data-id="${d.id}" data-name="${d.name}">Remove</button></span></li>`; })}</ul>`
      : empty('No documents yet', `Keep ${p.name.split(' ')[0]}’s contract, offer letter, ${L.idCopy} and other papers here. Only HR, the owner and ${p.name.split(' ')[0]} can open them.`)}</div></section>`;
}
function stepsView(p, flow) {
  const list = flow === 'join' ? p.join_steps : p.leave_steps;
  const done = list.filter((s) => s.done).length;
  return html`<section class="panel"><header><h2>${flow === 'join' ? 'Joining' : 'Leaving'}</h2><span class="muted small">${done} of ${list.length} done${flow === 'join' ? ' · some tick themselves from what Staffwarden already knows' : ''}</span></header><div class="body">
    <ul class="checklist big">${list.map((s) => html`<li class="${s.done ? 'done' : ''}" data-k="s${s.key}"><span class="ck">${s.done ? icon('check') : ''}</span><div><b>${s.title}</b><span>${s.auto_done ? autoWhy(s.key) : s.done && s.done_at ? `Done ${relTime(s.done_at)}${s.done_by ? ` by ${s.done_by}` : ''}` : s.auto ? `${s.sub}. Ticks itself, or mark it done` : s.sub}</span></div>
      ${s.auto_done ? html`<span class="muted small">Automatic</span>` : html`<button class="btn sm" data-act="hr-step" data-id="${p.id}" data-flow="${flow}" data-step="${s.key}" data-done="${s.done ? '' : '1'}">${s.done ? 'Undo' : 'Mark done'}</button>`}</li>`)}</ul></div></section>`;
}

const AUTO_WHY = { account: 'They can sign in', app: 'Agreed in the desktop app', contract: 'A contract is in their documents', bank: 'Their bank details are saved', get cnic() { return `A ${L.idCopy} is in their documents`; }, deactivate: 'Their account is deactivated' };
const autoWhy = (k) => AUTO_WHY[k] || 'Done';

// ---------- what is waiting on HR (HR's home) ----------
// the top of People and pay: what is waiting, what is coming, the month's pay and the people
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function hrBento(list, o, { noPay, noBank }) {
  const first = (n) => String(n || '').split(' ')[0];
  const byCur = new Map();
  for (const p of list) if (p.pay) byCur.set(p.pay.currency, (byCur.get(p.pay.currency) || 0) + p.pay.base + (p.pay.allowances || []).reduce((n, a) => n + a.amount, 0));
  const cur = [...byCur].sort((a, b) => b[1] - a[1]);
  const paid = list.filter((p) => p.pay).length;
  const nameIs = (names) => list.filter((p) => names.includes(p.name));
  const face = (p) => html`<span class="avatar sm" style="background:${avColor(p.id)}" title="${p.name}">${initials(p.name)}</span>`;
  const bankless = list.filter((p) => p.flags.no_bank);
  return html`<section class="kpis bento hr-bento" aria-label="People and pay at a glance">
    <div class="kpi bt-wt"><div class="l">${icon('bell')}Waiting on you${o.items.length ? html`<span class="bt-chip">${o.items.length}</span>` : ''}</div>
      ${o.items.length ? html`<ul class="hr-wl">${o.items.slice(0, 4).map((i) => { const [ic, tone] = KIND_IC[i.kind] || ['file', 'idle']; return html`<li><a href="${i.link}"><span class="w-ic ${tone}">${icon(ic)}</span><span><b>${i.title}</b><small>${i.sub}</small></span>${icon('right')}</a></li>`; })}</ul>${o.items.length > 4 ? html`<details class="hr-wmore"><summary>Show ${o.items.length - 4} more</summary><ul class="hr-wl w-scroll">${o.items.slice(4).map((i) => { const [ic, tone] = KIND_IC[i.kind] || ['file', 'idle']; return html`<li><a href="${i.link}"><span class="w-ic ${tone}">${icon(ic)}</span><span><b>${i.title}</b><small>${i.sub}</small></span>${icon('right')}</a></li>`; })}</ul></details>` : ''}`
        : html`<div class="bt-noshot">${icon('check')}<span>Nothing is waiting. Expense claims, advances, joining and leaving, and payroll show here when they need you.</span></div>`}</div>
    <div class="kpi bt-cu"><div class="l">${icon('cal')}Coming up</div>
      ${o.soon.length ? html`<ul class="hr-soon">${o.soon.slice(0, 5).map((x) => { const an = /^(.*), (\d+ years?)$/.exec(x.title); return html`<li><span class="hr-d"><b>${Number(x.day.slice(8))}</b><small>${MON[Number(x.day.slice(5, 7)) - 1]}</small></span><span><b>${an ? an[1] : x.title}</b><small>${an ? `${an[2]}, ${x.sub.toLowerCase()}` : x.sub}</small></span></li>`; })}</ul>` : html`<div class="f">Nothing in the next 90 days</div>`}</div>
    <div class="kpi bt-pr"><div class="l">${icon('wallet')}Monthly pay</div>
      <div class="v">${cur.length ? money(cur[0][1], cur[0][0]) : '–'}</div>
      <div class="f">${cur.length > 1 ? `plus ${cur.slice(1).map(([c, v]) => money(v, c)).join(', ')}, ` : ''}base and allowances for ${plural(paid, 'person', 'people')}, before tax</div></div>
    <div class="kpi bt-pe"><div class="l">${icon('users')}People</div><div class="bt-row"><div class="v">${o.stats.people}</div><span class="bt-say">${o.stats.joined_year} joined this year</span></div>
      <span class="stack bt-faces">${list.slice(0, 6).map(face)}${list.length > 6 ? html`<span class="avatar sm more">+${list.length - 6}</span>` : ''}</span></div>
    <div class="kpi bt-pb ${o.stats.probation.length ? 'warn' : ''}"><div class="l">${icon('clock')}On probation</div><div class="bt-row"><div class="v">${o.stats.probation.length}</div><span class="stack bt-faces">${nameIs(o.stats.probation).slice(0, 4).map(face)}</span></div><div class="f">${o.stats.probation.slice(0, 2).map(first).join(', ') || 'Nobody'}</div></div>
    <div class="kpi bt-lv"><div class="l">${icon('left')}Leaving</div><div class="bt-row"><div class="v">${o.stats.leaving.length}</div><span class="stack bt-faces">${nameIs(o.stats.leaving).slice(0, 4).map(face)}</span></div><div class="f">${o.stats.leaving.slice(0, 2).map(first).join(', ') || 'Nobody'}</div></div>
    <div class="kpi bt-bk ${noBank || noPay ? 'bad' : 'good'}"><div class="l">${icon('bank')}Bank details missing</div><div class="v">${noBank}</div>
      <div class="f">${bankless.length ? bankless.slice(0, 3).map((p) => first(p.name)).join(', ') : 'Everyone with pay has a bank account'}${noPay ? `. ${plural(noPay, 'person has', 'people have')} no pay set` : ''}</div></div>
  </section>`;
}

const KIND_IC = { payroll: ['wallet', 'good'], expenses: ['receipt', 'blue'], advance: ['bank', 'leave'], no_pay: ['wallet', 'bad'], no_bank: ['bank', 'bad'], joining: ['users', 'warn'], leaving: ['users', 'warn'], timeoff: ['sun', 'idle'] };
export function hrPanel(o) {
  if (!o) return '';
  const today = o.today;
  const item = (i) => { const [ic, tone] = KIND_IC[i.kind] || ['flag', 'idle']; const days = i.due ? Math.round((Date.parse(i.due) - Date.parse(today)) / 86400000) : null;
    return html`<li data-k="w${i.kind}${i.user_id || ''}${i.title.length}"><span class="w-ic ${tone}">${icon(ic)}</span><div><b>${i.title}</b>${days != null ? html` ${tag(i.urgent || days <= 3 ? 'absent' : 'break', days <= 0 ? 'Today' : `In ${plural(days, 'day')}`)}` : i.since ? html` ${tag('idle', `Since ${dayMD(i.since.slice(0, 10))}`)}` : ''}<span>${i.sub}</span></div>
      ${i.start ? html`<button class="btn sm primary" data-act="pr-start" data-period="${i.start}">Start</button>` : html`<a class="btn sm ${i.kind === 'payroll' ? 'primary' : ''}" href="${i.link}">Open</a>`}</li>`; };
  const soon = (s) => { const [, m, d] = s.day.split('-'); return html`<li><span class="cal-d"><small>${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(m) - 1]}</small><b>${Number(d)}</b></span><div><b>${s.title}</b><span>${s.sub}</span></div></li>`; };
  // the same kind of thing for several people is one row ("6 people have no bank details"), opened to see who
  const GROUP = { no_bank: ['have no bank details', 'Needed for the bank sheet', '#/hr'], no_pay: ['have no pay set', 'They are left off payroll until it is', '#/hr'], joining: ['are still joining', 'Steps left on their joining list', '#/hr'] };
  const rows = [], groups = new Map();
  for (const i of o.items) {
    const g = GROUP[i.kind];
    if (!g || o.items.filter((x) => x.kind === i.kind).length < 2) { rows.push(i); continue; }
    if (!groups.has(i.kind)) { const grp = { kind: i.kind, group: true, items: [] }; groups.set(i.kind, grp); rows.push(grp); }
    groups.get(i.kind).items.push(i);
  }
  const first = (n) => String(n || '').split(' ')[0];
  const nameOfItem = (i) => i.title.replace(/ (has no|is still|leaves on).*$/, '');
  const group = (g) => { const [ic, tone] = KIND_IC[g.kind]; const [what, sub] = GROUP[g.kind]; const names = g.items.map(nameOfItem);
    return html`<li class="wgroup" data-k="wg${g.kind}"><details><summary><span class="w-ic ${tone}">${icon(ic)}</span><div><b>${g.items.length} people ${what}</b><span>${names.slice(0, 3).map(first).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} · ${sub.toLowerCase()}</span></div><span class="btn sm wg-btn"><span class="wg-show">See who</span><span class="wg-hide">Hide</span></span></summary>
      <ul class="wg-list">${g.items.map((i) => html`<li><span>${nameOfItem(i)}</span><span class="muted small">${i.kind === 'joining' ? i.sub : ''}</span><a class="btn sm" href="${i.link}">Open</a></li>`)}</ul></details></li>`; };
  const SHOWN = 5;
  const line = (r) => (r.group ? group(r) : item(r));
  return html`<div class="hr-home" data-k="hrhome">
    <div class="hr-col-l"><section class="panel hr-wait"><header><h2>Waiting on you</h2><span class="muted small">${o.items.length ? `${plural(o.items.length, 'thing')}, most urgent first` : 'All caught up'}</span></header><div class="body">
      ${rows.length ? html`<ul class="waiting">${rows.slice(0, SHOWN).map(line)}</ul>${rows.length > SHOWN ? html`<details class="w-more"><summary>Show ${rows.length - SHOWN} more</summary><ul class="waiting w-scroll">${rows.slice(SHOWN).map(line)}</ul></details>` : ''}` : empty('Nothing waiting', 'Expense claims, advances, people joining or leaving and payroll show here when they need you.')}</div></section>
      <section class="panel"><header><h2>People</h2><a href="#/hr">Everyone</a></header><div class="body"><div class="mini-stats">
        <div><span>People</span><b class="num">${o.stats.people}</b><small>${o.stats.monthly} with pay</small></div><div><span>On probation</span><b class="num">${o.stats.probation.length}</b><small>${o.stats.probation.slice(0, 2).map((n) => n.split(' ')[0]).join(', ') || 'Nobody'}</small></div>
        <div><span>Joined this year</span><b class="num">${o.stats.joined_year}</b><small>${o.stats.joined_month} this month</small></div><div><span>Leaving</span><b class="num">${o.stats.leaving.length}</b><small>${o.stats.leaving.slice(0, 2).map((n) => n.split(' ')[0]).join(', ') || 'Nobody'}</small></div></div></div></section>
    </div>
    <div class="hr-col-r"><section class="panel"><header><h2>Coming up</h2></header><div class="body">${o.soon.length ? html`<ul class="soon">${o.soon.map(soon)}</ul>` : empty('Nothing in the next 90 days', '')}</div></section></div>
  </div>`;
}

// ---------- actions ----------
// asking someone to update their own details
export const UPD = [['name', 'Name'], ['dob', 'Date of birth'], ['phone', 'Phone'], ['address', 'Address'], ['cnic', 'ID number'], ['emergency', 'Emergency contact'], ['bank', 'Bank details']];
export const updList = (fields) => { const l = fields.map((f) => (UPD.find((x) => x[0] === f) || [0, f])[1].toLowerCase().replace('id number', L.id === 'CNIC' ? 'CNIC' : 'ID number')); return l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0]; };
actions['hr-askupd'] = (el) => {
  const first = el.dataset.name.split(' ')[0];
  openModal({
    title: `Ask ${first} to update their details`, submit: 'Send the request', sub: `${first} is told straight away and can change only what you tick, once. You’re told when it’s done.`,
    body: html`<fieldset class="upd-pick"><legend class="f">What should they update?</legend>${UPD.map(([k, n]) => (k === 'cnic' ? [k, L.id] : [k, n])).map(([k, n]) => html`<label class="upd-c"><input type="checkbox" name="f" value="${k}" ${k === 'bank' ? raw('checked') : ''}><span>${n}</span></label>`)}</fieldset>
      <div class="field"><label class="f" for="updn">Note for ${first} (optional)</label><input id="updn" name="note" maxlength="300" placeholder="Your bank changed, so we need the new account details"></div>`,
    onSubmit: async (fd) => {
      const fields = fd.getAll('f');
      if (!fields.length) throw new Error('Tick at least one thing to update');
      await post(`/api/hr/people/${el.dataset.id}/update-request`, { fields, note: fd.get('note') || null });
      toast(`Sent. ${first} can now update their ${updList(fields)}`); S.refresh();
    },
  });
};
actions['hr-askupd-x'] = async (el) => { try { await del(`/api/hr/people/${el.dataset.id}/update-request`); toast('Request cancelled'); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
// A person's ID and bank fields follow the country their bank is in (server/lib/bankfields.js checks them).
let BF = null, bfWho = '';
const bankFields = async () => (BF = BF || await get('/api/hr/bank-fields'));
const kindOfBank = (bf, c) => { const k = (bf.countries.find((x) => x.code === c) || {}).kind; return bf.kinds[k || (bf.eu.includes(c) ? 'EU' : 'OTHER')]; };
const bfField = (id, name, f, value, extra = '') => html`<label class="f" for="${id}">${f.label}${f.optional ? html` <span class="muted">(optional)</span>` : ''}</label><input id="${id}" name="${name}" value="${value || ''}" maxlength="40" placeholder="${f.ph}" autocomplete="off" ${raw(extra)}>${f.hint ? html`<p class="hint">${f.hint}</p>` : ''}`;
const bfId = (bf, k, r) => (k.id ? bfField('hcn', 'cnic', k.id, r.cnic) : html`<label class="f">ID number</label><p class="hint bf-none">Not asked for a bank in this country. Staffwarden never asks for Social Security numbers.</p>`);
function bfBank(bf, k, r, p) {
  return html`<div class="grid2"><div class="field"><label class="f" for="hb">Bank</label><input id="hb" name="bank_name" value="${r.bank_name || ''}" maxlength="80"></div>
      <div class="field"><label class="f" for="ht">${k.title}</label><input id="ht" name="account_title" value="${r.account_title || ''}" maxlength="100" placeholder="${p.name}"></div>
      ${k.code ? html`<div class="field">${bfField('hbk', 'bank_code', k.code, r.bank_code)}</div>` : ''}
      <div class="field">${bfField('hi', 'iban', k.account, r.iban)}<p class="hint">Only HR and the owner see it in full. ${p.name.split(' ')[0]} sees the last 4 digits.</p></div>
      ${k.type ? html`<div class="field"><label class="f" for="hat">Account type</label><select id="hat" name="account_type"><option value="checking" ${r.account_type !== 'savings' ? raw('selected') : ''}>Checking</option><option value="savings" ${r.account_type === 'savings' ? raw('selected') : ''}>Savings</option></select></div>` : ''}</div>`;
}
// another bank country: its own fields, keeping what was typed in the fields both have
document.addEventListener('change', (e) => {
  const sel = e.target.closest && e.target.closest('[data-bf-country]');
  if (!sel || !BF) return;
  const form = sel.closest('form') || document;
  const keep = (n) => { const x = form.querySelector(`[name="${n}"]`); return x ? x.value : ''; };
  const r = { bank_name: keep('bank_name'), account_title: keep('account_title'), cnic: '', iban: '', bank_code: '' };
  const k = kindOfBank(BF, sel.value);
  const who = { name: bfWho };
  const idBox = form.querySelector('[data-bf-id]'), bankBox = form.querySelector('[data-bf-bank]');
  if (idBox) idBox.innerHTML = String(bfId(BF, k, r));
  if (bankBox) bankBox.innerHTML = String(bfBank(BF, k, r, who));
});
actions['hr-edit'] = async (el) => {
  let p; try { p = await get(`/api/hr/people/${el.dataset.id}`); } catch (e) { toast(errMsg(e), true); return; }
  const r = p.record;
  let bf; try { bf = await bankFields(); } catch (e) { toast(errMsg(e), true); return; }
  const bankC = r.bank_country || bf.home || 'OTHER'; bfWho = p.name;
  const kindNow = kindOfBank(bf, bankC);
  openModal({
    title: `Edit ${p.name}’s record`, submit: 'Save', wide: true,
    body: html`<h3 class="mh">Employment</h3>
      <div class="grid3"><div class="field"><label class="f" for="hc">Contract</label><select id="hc" name="contract">${Object.entries(CONTRACT).map(([v, n]) => html`<option value="${v}" ${r.contract === v ? raw('selected') : ''}>${n}</option>`)}</select></div>
        <div class="field"><label class="f" for="hj">Joined</label><input id="hj" type="date" name="joined_on" value="${r.joined_on || ''}"></div>
        <div class="field"><label class="f" for="hp">Probation ends</label><input id="hp" type="date" name="probation_end" value="${r.probation_end || ''}"></div></div>
      <div class="field" style="max-width:220px"><label class="f" for="hn">Notice period (days)</label><input id="hn" type="number" min="0" max="365" name="notice_days" value="${r.notice_days ?? ''}"></div>
      <h3 class="mh">Personal</h3>
      <div class="field" style="max-width:220px"><label class="f" for="hdob">Date of birth</label><input id="hdob" type="date" name="dob" value="${r.dob || ''}"></div>
      <div class="grid2"><div class="field"><label class="f" for="hph">Phone</label><input id="hph" name="phone" value="${r.phone || ''}" maxlength="40" placeholder="${L.phonePh}"></div>
        <div class="field" data-bf-id>${bfId(bf, kindNow, r)}</div></div>
      <div class="field"><label class="f" for="had">Address</label><input id="had" name="address" value="${r.address || ''}" maxlength="300"></div>
      <div class="bf-h"><h3 class="mh">Bank, for the transfer sheet</h3>
        <div class="field bf-c"><label class="f" for="hbc">Bank in</label><select id="hbc" name="bank_country" data-bf-country>${bf.countries.map((c) => html`<option value="${c.code}" ${c.code === bankC ? raw('selected') : ''}>${c.name}</option>`)}</select></div></div>
      <div data-bf-bank>${bfBank(bf, kindNow, r, p)}</div>
      <h3 class="mh">Emergency contact</h3>
      <div class="grid2"><div class="field"><label class="f" for="he">Name</label><input id="he" name="emergency_name" value="${r.emergency_name || ''}" maxlength="100"></div>
        <div class="field"><label class="f" for="hf">Phone</label><input id="hf" name="emergency_phone" value="${r.emergency_phone || ''}" maxlength="40"></div></div>
      <div class="field"><label class="f" for="hnotes">HR notes (${p.name.split(' ')[0]} does not see these)</label><textarea id="hnotes" name="notes" maxlength="2000">${r.notes || ''}</textarea></div>`,
    onSubmit: async (fd) => {
      const b = {}; for (const k of ['contract', 'joined_on', 'probation_end', 'notice_days', 'dob', 'phone', 'cnic', 'address', 'bank_name', 'account_title', 'iban', 'bank_code', 'account_type', 'bank_country', 'emergency_name', 'emergency_phone', 'notes']) if (fd.has(k)) b[k] = fd.get(k) === '' ? null : fd.get(k);
      if (!fd.has('cnic')) b.cnic = null; if (!fd.has('bank_code')) b.bank_code = null; if (!fd.has('account_type')) b.account_type = null;
      if (b.notice_days != null) b.notice_days = Number(b.notice_days);
      await put(`/api/hr/people/${p.id}/record`, b); toast('Saved'); S.refresh();
    },
  });
};
actions['hr-pay'] = async (el) => {
  let p; try { p = await get(`/api/hr/people/${el.dataset.id}`); } catch (e) { toast(errMsg(e), true); return; }
  const pay = p.pay || { base: '', currency: homeCurrency(), tax_mode: homeCurrency() === 'PKR' ? 'pk' : 'none', allowances: [], deductions: [] };
  const row = (kind, x = {}) => html`<div class="pay-row" data-row="${kind}"><input name="${kind}_label" value="${x.label || ''}" placeholder="${kind === 'alw' ? 'Team lead allowance' : 'Loan repayment'}" maxlength="60" aria-label="What"><input class="num" name="${kind}_amount" type="number" min="0" step="0.01" inputmode="decimal" value="${x.amount ?? ''}" placeholder="Amount" aria-label="Amount"><button type="button" class="btn icon sm" data-act="pay-row-del" aria-label="Remove">${icon('x')}</button></div>`;
  const first = p.name.split(' ')[0];
  const hourly = (pay.kind || 'salary') === 'hourly', ho = pay.hourly || {};
  const sw = (name, on, title, sub) => html`<label class="hr-opt" for="ho-${name}"><span class="tt"><b>${title}</b><span>${sub}</span></span><span class="switch"><input type="checkbox" id="ho-${name}" name="${name}" ${on ? raw('checked') : ''}><span></span></span></label>`;
  openModal({
    title: `${p.pay ? 'Change' : 'Set'} ${p.name}’s pay`, submit: 'Save', wide: true, sub: `${first} is told when their pay changes. The change is kept in their pay history.`,
    body: html`<div class="field"><span class="f lbl" id="pk-l">Paid</span><div class="seg pk-seg" role="group" aria-labelledby="pk-l"><button type="button" data-kind="salary" aria-pressed="${String(!hourly)}">A monthly salary</button><button type="button" data-kind="hourly" aria-pressed="${String(hourly)}">By the hour</button></div><input type="hidden" name="kind" id="pk" value="${hourly ? 'hourly' : 'salary'}"></div>
      <div class="grid3"><div class="field"><label class="f" for="pb" id="pb-l">${hourly ? 'Rate, an hour' : 'Base salary, a month'}</label><input id="pb" class="num" name="base" type="number" min="0" step="0.01" value="${pay.base}" required inputmode="decimal"></div>
        <div class="field"><label class="f" for="pc">Currency</label><select id="pc" name="currency">${raw(currencyOptions(pay.currency))}</select></div>
        <div class="field" id="pt-f"${pay.currency === 'PKR' ? '' : raw(' hidden')}><span class="f lbl" id="pt-l">${hourly ? 'Tax and EOBI' : 'Pakistan income tax'}</span><label class="tax-sw" for="pt"><span class="switch"><input type="checkbox" id="pt" name="tax_on" ${pay.tax_mode === 'pk' && !(hourly && !p.pay.hourly) ? raw('checked') : ''} aria-labelledby="pt-l"><span></span></span><span><b>Take it off their pay</b><span id="pt-h">${p.pay && p.pay.company_tax === false ? 'Off for the whole company in payroll rules, so nothing is taken' : hourly ? 'Usually off for part-time work. When on, tax uses their pay so far this year, so a busy month isn’t over-taxed' : 'Pakistan brackets, rupees only. Off for contractors, or if taxed elsewhere'}</span></span></label></div></div>
      <div class="hr-hours" id="ph"${hourly ? '' : raw(' hidden')}><b class="hr-hours-h">How ${first}’s hours work</b>
        <div class="hr-opt fixed"><span class="tt"><b>Flexible hours, timer on a task</b><span>No shift: never marked absent or late, and the company’s timer rules (can’t stop, no breaks, start by itself, can’t quit) don’t apply. The timer only starts once a task is picked.</span></span></div>
        ${sw('pay_idle', ho.pay_idle, 'Pay idle time', 'Off: time with no keyboard or mouse for the idle limit, or with the computer asleep, shows on their timeline but isn’t paid.')}
        ${sw('own_tasks', ho.own_tasks, 'Can add their own tasks', 'Off: they work on tasks a manager gives them. On: they can add one; it shows as added by them when their week is approved.')}
        ${sw('paid_leave', ho.paid_leave, 'Paid leave and public holidays', 'Off: only hours worked are paid. On: those days are paid at their usual day of the 4 weeks before.')}
        <p class="hint">Their manager approves each week’s hours; the owner and HR can too. Approved hours × the rate on each day go into the monthly payroll.</p></div>
      <div class="grid2"><div class="field"><label class="f" for="pe">From</label><input id="pe" type="date" name="effective_from" value="${companyToday()}"><p class="hint" id="pe-h">${hourly ? 'Hours from this day on are paid at this rate.' : 'It counts for the payroll of the month this date is in, paid the month after. A raise today is in the pay they get next month.'}</p></div><div class="field"><label class="f" for="pn">Reason (${first} sees this)</label><input id="pn" name="note" maxlength="200" placeholder="${hourly ? 'Starting rate' : 'Yearly review'}"></div></div>
      <div class="pay-list"><div class="pay-h"><b>Every month: allowances</b><button type="button" class="linkbtn" data-act="pay-row-add" data-kind="alw">+ Add</button></div><div data-rows="alw">${pay.allowances.map((a) => row('alw', a))}</div></div>
      <div class="pay-list"><div class="pay-h"><b>Every month: deductions</b><button type="button" class="linkbtn" data-act="pay-row-add" data-kind="ded">+ Add</button></div><div data-rows="ded">${pay.deductions.map((x) => row('ded', x))}</div></div>`,
    onSubmit: async (fd) => {
      const pairs = (k) => fd.getAll(`${k}_label`).map((l, i) => ({ label: l.trim(), amount: Number(fd.getAll(`${k}_amount`)[i]) })).filter((x) => x.label && x.amount > 0);
      const kind = fd.get('kind') === 'hourly' ? 'hourly' : 'salary';
      await put(`/api/hr/people/${p.id}/pay`, { kind, base: Number(fd.get('base')), currency: fd.get('currency'), tax_mode: fd.get('tax_on') ? 'pk' : 'none', allowances: pairs('alw'), deductions: pairs('ded'), effective_from: fd.get('effective_from') || null, note: fd.get('note') || null,
        ...(kind === 'hourly' ? { hourly: { pay_idle: !!fd.get('pay_idle'), own_tasks: !!fd.get('own_tasks'), paid_leave: !!fd.get('paid_leave') } } : {}) });
      toast('Pay saved'); S.refresh();
    },
  });
  // monthly salary or by the hour: the labels and the hourly options follow
  for (const b of document.querySelectorAll('.pk-seg button')) b.addEventListener('click', () => {
    const h = b.dataset.kind === 'hourly';
    for (const x of document.querySelectorAll('.pk-seg button')) x.setAttribute('aria-pressed', String(x === b));
    document.getElementById('pk').value = h ? 'hourly' : 'salary';
    document.getElementById('pb-l').textContent = h ? 'Rate, an hour' : 'Base salary, a month';
    document.getElementById('ph').hidden = !h;
    document.getElementById('pt-l').textContent = h ? 'Tax and EOBI' : 'Pakistan income tax';
    document.getElementById('pe-h').textContent = h ? 'Hours from this day on are paid at this rate.' : 'It counts for the payroll of the month this date is in, paid the month after. A raise today is in the pay they get next month.';
    if (h && !hourly) document.getElementById('pt').checked = false;   // moving to hourly: no tax or EOBI unless turned on
  });
  const pc = document.getElementById('pc'), ptf = document.getElementById('pt-f');
  if (pc && ptf) pc.addEventListener('change', () => { ptf.hidden = pc.value !== 'PKR'; if (pc.value !== 'PKR') document.getElementById('pt').checked = false; });
  actions['pay-row-add'] = (b) => { const box = b.closest('form').querySelector(`[data-rows="${b.dataset.kind}"]`); box.insertAdjacentHTML('beforeend', row(b.dataset.kind).toString()); box.lastElementChild.querySelector('input').focus(); };
};
actions['pay-row-del'] = (b) => b.closest('.pay-row').remove();
actions['hr-leave'] = (el) => openModal({
  title: `${el.dataset.name} is leaving`, submit: 'Save', sub: 'Their last month on payroll is cut at their last day. Leaving steps start for HR.',
  body: html`<div class="grid2"><div class="field"><label class="f" for="lo">Last working day</label><input id="lo" type="date" name="leaving_on" required value="${companyToday()}"></div>
    <div class="field"><label class="f" for="lr">Reason</label><select id="lr" name="leaving_reason"><option>Resigned</option><option>Contract ended</option><option>Let go</option><option>Other</option></select></div></div>`,
  onSubmit: async (fd) => { await put(`/api/hr/people/${el.dataset.id}/record`, { leaving_on: fd.get('leaving_on'), leaving_reason: fd.get('leaving_reason') }); toast('Saved'); S.navigate(`#/hr?id=${el.dataset.id}&tab=leaving`); },
});
actions['hr-employed'] = async (el) => {
  const on = el.dataset.v === '1';
  try { await put(`/api/hr/people/${el.dataset.id}/record`, { employed: on }); toast(on ? `${el.dataset.name} is back with the employees` : `${el.dataset.name} moved to Not employees`); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};
actions['hr-step'] = async (el) => { try { await put(`/api/hr/people/${el.dataset.id}/steps`, { flow: el.dataset.flow, step: el.dataset.step, done: !!el.dataset.done }); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['hr-doc-add'] = (el) => openModal({
  title: 'Upload a document', submit: 'Upload',
  body: html`<div class="field"><label class="f" for="df">File (PDF or image, up to 5 MB)</label><input id="df" type="file" name="file" accept="application/pdf,image/png,image/jpeg,image/webp" required></div>
    <div class="grid2"><div class="field"><label class="f" for="dk">What it is</label><select id="dk" name="kind">${Object.entries(DOC_KIND).map(([v, n]) => html`<option value="${v}">${n}</option>`)}</select></div>
      <div class="field"><label class="f" for="dn">Name</label><input id="dn" name="name" maxlength="120" required placeholder="Employment contract"></div></div>
    <div class="grid2"><div class="field"><label class="f" for="ds">Status</label><select id="ds" name="status"><option value="kept">Kept</option><option value="signed">Signed</option><option value="waiting">Waiting for a signature</option></select></div>
      <div class="field"><label class="f" for="dx">Expires (optional)</label><input id="dx" type="date" name="expires_on"></div></div>`,
  onSubmit: async (fd) => {
    const f = fd.get('file');
    if (!f || !f.size) throw new Error('Choose a file');
    if (f.size > 5 * 1024 * 1024) throw new Error('The file is over 5 MB');
    await post(`/api/hr/people/${el.dataset.id}/docs`, { name: fd.get('name'), kind: fd.get('kind'), status: fd.get('status'), expires_on: fd.get('expires_on') || null, type: f.type, data_base64: await fileBase64(f) });
    toast('Uploaded'); S.refresh();
  },
});
actions['hr-doc-open'] = async (el) => { try { window.open(await fileUrl(`/api/hr/docs/${el.dataset.id}`), '_blank', 'noopener'); } catch (e) { toast(errMsg(e), true); } };
actions['hr-doc-status'] = async (el) => { try { await patch(`/api/hr/docs/${el.dataset.id}`, { status: el.dataset.status }); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['hr-doc-del'] = async (el) => {
  if (!(await confirmBox({ title: `Remove “${el.dataset.name}”?`, message: 'The file is deleted for good. The audit log keeps a record that it was removed.', confirm: 'Remove', danger: true }))) return;
  try { await del(`/api/hr/docs/${el.dataset.id}`); toast('Removed'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};

// the "more actions" menu on a person's record closes when something in it is chosen or you click elsewhere
document.addEventListener('click', (e) => {
  for (const d of document.querySelectorAll('details.hr-more[open]')) {
    if (!d.contains(e.target) || e.target.closest('.hr-menu [role="menuitem"]')) d.open = false;
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const d of document.querySelectorAll('details.hr-more[open]')) d.open = false; });

// the month a salary entry counts in: "October 2026"
const paidIn = (d) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(m === 12 ? y + 1 : y, m % 12, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }); };
const monthOf = (d) => new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// fixing a salary entry: a typo in the amount, the wrong date, or an entry that shouldn't be there.
// Payrolls not yet approved are worked out again straight away; approved ones never change.
actions['hr-shfix'] = (el) => {
  const d = el.dataset, cur = curSign(d.cur);
  const md = openModal({
    title: 'Fix this salary entry', submit: 'Save the fix',
    sub: `For a mistake, like a wrong amount or date. ${d.name} is told it was corrected. For a raise, use Change pay instead, so the history shows both.`,
    body: html`<div class="grid2"><div class="field"><label class="f" for="shb">Monthly base (${cur})</label><input id="shb" name="base" type="number" min="0" step="0.01" inputmode="decimal" value="${d.base}" required></div>
      <div class="field"><label class="f" for="shf">From</label><input id="shf" name="effective_from" type="date" value="${d.from}" required><p class="hint">Counts for the payroll of this month, paid the month after.</p></div></div>
      <p class="hint">Payrolls not approved yet are worked out again with this. Approved ones stay as they were.</p>
      ${d.only ? '' : html`<div class="sh-rm"><button type="button" class="linkbtn danger" data-shrm>Remove this entry instead</button><span class="muted small">If it should never have been there</span></div>`}`,
    onSubmit: async (fd) => {
      await put(`/api/hr/people/${d.id}/salary-history/${d.h}`, { base: Number(fd.get('base')), effective_from: fd.get('effective_from') });
      toast('Fixed. Open payrolls are updated.'); S.refresh();
    },
  });
  const rm = md.form.querySelector('[data-shrm]');
  if (rm) rm.addEventListener('click', async () => {
    md.close();
    if (!(await confirmBox({ title: `Remove ${cur} ${Number(d.base).toLocaleString('en-US')} from ${dateY(d.from)}?`, message: `${d.name}’s pay for each month then comes from the other entries. ${d.name} is told.`, confirm: 'Remove', danger: true }))) return;
    try { await del(`/api/hr/people/${d.id}/salary-history/${d.h}`); toast('Removed. Open payrolls are updated.'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
  });
};
