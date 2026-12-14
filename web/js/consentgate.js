// "Agree on the website" (a company rule, web_consent): staff read the short notice of what Staffwarden records
// and agree to it here, once, instead of in the desktop app, which then opens straight to the timer. The same
// facts as the app's welcome screen. When what is captured changes later, they see exactly what changed and
// agree again here. The only ways past it are agreeing or signing out.
import { S, actions } from './ui.js';
import { esc, owl } from './util.js';
import { post } from './api.js';
import { shotsWords } from './shots.js';

let gate = null, pending = null;

const needed = () => {
  const me = S.me;
  return !!(me && me.kind !== 'client' && !me.preview && me.role === 'employee' && me.capabilities && me.capabilities.web_consent && !me.consented);
};

function points() {
  const me = S.me, s = S.settings || {}, cap = me.capabilities || {};
  const co = (me.account && me.account.name) || s.org_name || 'your company';
  const n = me.shots_per_10 ?? s.shots_per_10 ?? 2;
  const every = shotsWords(n, me.shots_window ?? s.shots_window);
  return [
    [cap.always_on ? 'Whenever your computer is on' : 'Only while the timer runs', cap.always_on ? 'Your company tracks this account whenever your computer is on and you are signed in to the desktop app: any hour and any day, also outside your shift. The timer starts by itself. Nothing is recorded on a break, or while the computer is asleep or off.' : cap.auto_start ? 'Nothing is recorded outside your shift.' : 'Nothing is recorded before you press Start in the desktop app, on a break, or after you stop.'],
    n > 0
      ? ['Screenshots while you work', `A screenshot is taken ${every}, at random moments. Private and banking windows are blacked out first, on your computer, and it never records what you type.${cap.idle_shots ? ` They carry on for ${cap.idle_shots} minutes after you stop using the keyboard and mouse, and never on a break.` : ''}`]
      : ['Time and activity', 'Your working time and keyboard and mouse activity level are recorded — never what you type.'],
    cap.lock_on_break ? ['Screen covered on breaks', 'When a break starts your screen is covered and the computer locks, so nothing is left on view while you’re away.'] : null,
    ['Only for ' + co, 'Your data goes only to your company’s Staffwarden account. It isn’t sold or shared. The full details are in the desktop app under Settings → How it works.'],
  ].filter(Boolean);
}

function body() {
  const me = S.me, first = esc(String(me.name || '').split(' ')[0]);
  const co = esc((me.account && me.account.name) || (S.settings || {}).org_name || 'Your company');
  const pc = me.policy_changes || {};
  const changed = pc.reaccept ? [...(pc.news || []), ...(pc.settings || [])].map((x) => (typeof x === 'string' ? x : x.text || x.title || '')).filter(Boolean) : [];
  const facts = `<ul class="cg-facts">${points().map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ul>`;
  const head = changed.length
    ? `<h2 id="cg-h">What’s recorded has changed</h2><p>${co} changed how Staffwarden records your work. Here’s what’s different:</p><ul class="cg-changed">${changed.map((c) => `<li>${esc(c)}</li>`).join('')}</ul><p class="cg-sub">And the short version of how it works now:</p>`
    : `<h2 id="cg-h">${first ? `Welcome, ${first}` : 'Welcome to Staffwarden'}</h2><p>${co} uses Staffwarden to record your working time while your timer runs in the desktop app. Here is the short version.</p>`;
  return `${head}${facts}
    <p class="ng-small cg-fine">By agreeing you accept how your work is tracked, as shown above. The desktop app then opens straight to your timer.</p>
    <div class="cg-err" role="alert"></div>
    <div class="ng-a"><button type="button" class="ng-go" data-cg="agree">Agree and continue</button><button type="button" class="ng-skip" data-cg="out">Sign out</button></div>`;
}

function close() {
  gate = null; pending = null;
  for (const g of document.querySelectorAll('.cgate')) { g.classList.add('out'); setTimeout(() => g.remove(), 220); }   // every copy, however many sign-ins painted one
  if (!document.querySelector('.ngate:not(.cgate)')) document.documentElement.classList.remove('ng-on');
}

// Resolves once the person has agreed (or straight away when the rule doesn't apply to them).
export function requireConsent() {
  if (!needed()) return Promise.resolve();
  if (pending && gate && gate.isConnected) return pending;   // already showing: the same notice, not a second one
  pending = new Promise((resolve) => {
    gate = document.createElement('div');
    gate.className = 'ngate cgate';
    gate.setAttribute('role', 'dialog'); gate.setAttribute('aria-modal', 'true'); gate.setAttribute('aria-labelledby', 'cg-h');
    gate.innerHTML = `<div class="ng-card cg-card"><div class="ng-owl" aria-hidden="true">${owl('watch')}</div>${body()}</div>`;
    gate.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-cg]'); if (!b) return;
      if (b.dataset.cg === 'out') { close(); resolve(); actions.logout(); return; }
      b.disabled = true; b.textContent = 'Saving…';
      const err = gate.querySelector('.cg-err'); err.textContent = '';
      try {
        await post('/api/me/consent');
        S.me.consented = true; if (S.me.policy_changes) S.me.policy_changes.reaccept = false;
        close(); resolve();
      } catch (x) { err.textContent = (x && x.message) || 'Could not save. Try again.'; b.disabled = false; b.textContent = 'Agree and continue'; }
    });
    document.body.appendChild(gate);
    document.documentElement.classList.add('ng-on');
    const go = gate.querySelector('.ng-go'); if (go) go.focus();
  });
  return pending;
}
export function resetConsentGate() { close(); }
