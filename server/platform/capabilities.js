'use strict';
// Per-company capabilities: one bag per company on the `companies` row. Every flag defaults to today's
// behaviour, so a company with an empty bag behaves exactly as every company does now. Only a company whose
// row is changed here is affected; nothing is global and nothing is shared between companies.
//
// Where each flag is enforced:
//   hide_from_staff  server (the screenshot APIs return nothing to the employee in them) + web
//   silent           desktop app (suppresses its own "Screenshot captured" pop-up). A browser session's
//                    own /api/me never gets the real value for its own account (see publicUser in app.js);
//                    only the desktop app, calling with its version header, is told, because it is the one
//                    place that has to act on it locally. Whether screenshots are taken at all, and that the
//                    company's monitoring policy covers them, is always disclosed through the one-time
//                    consent screen every employee accepts before tracking can start (POLICY_VERSION).
//   auto_start       desktop app (login item, forced on and the toggle hidden rather than editable) +
//                     the timer itself starts by itself once per shift, once screen-recording permission
//                     is granted — the person never has to press Start
//   no_stop          desktop app (Stop removed from the window, panel and tray; the quit dialog no longer
//                     offers "stop the timer") + server (defence in depth: the pause/stop APIs refuse a
//                     manual break/stop while this is on; automatic pauses for sleep/idle still work)
//   no_breaks        desktop app (the "Pause (break)" controls are removed) + server (the pause API refuses
//                     a manual break while this is on; automatic away/idle pauses are unaffected)
//   quiet            desktop app (every OS notification is suppressed — one guard on the popup funnel; the
//                     owner's boost cheer is a window, not a notification, so it still shows) + web (the
//                     "turn on notifications" gate and push sign-up are skipped). Managers are never quiet.
//   short_intro      desktop app only: the one-time first-run consent is a single short screen instead of
//                    the step-by-step walkthrough. It still names what is recorded and still records the
//                    person's agreement; the full "How it works" stays one tap away on that screen and in
//                    Settings. It never removes disclosure or consent, only shortens the gate.
//   no_tours         website only, everyone: no welcome tour, projects guide or "turn on notifications" page after
//                    signing in (the Tour button still opens it). The desktop app's consent screen is not affected.
//   web_consent      staff: the short notice of what's recorded is read and agreed to once on the website (and
//                    again there when what's captured changes); the desktop app then opens straight to the
//                    timer. Agreement is still each person's own and still recorded.
//   no_test_shot     desktop app only, everyone: the “Test a screenshot” button is removed from the main screen and the
//                    menu, and “Your day so far” doesn't show the screenshot count. Nothing about what is captured changes.
//   no_quit          desktop app, staff: from half an hour before a work-day shift until it ends, the app can't be
//                    quit from the tray, the menu-bar panel or Cmd+Q (it says until when). Updates, restarts and
//                    the computer shutting down are never held up. Staff are told in "How it works".
//   apply_managers   the timer rules above (no_stop, no_breaks, auto_start, lock_on_break, no_quit) also apply to
//                    managers, who keep every manager permission. The owner is never restricted.
//   no_how_to        desktop app, staff: the “How it works” row is removed from the in-app Settings. It does NOT
//                    touch the first-run consent screen or the re-accept-on-change: every employee is still shown
//                    what is recorded and still agrees before tracking starts, and again whenever capture changes.
//                    It only removes the always-available link to re-read the walkthrough from Settings.
//   no_open_web      desktop app, staff: removes the “Open the website” item from the app menu and the tray panel.
//                    The website still exists and staff can open it in a browser; this only drops the shortcut.
//   check_in         attendance: staff press Check in and Check out in the desktop app, and that (not when the timer
//                    starts) makes them present, late or absent. Hours, screenshots and pay still come from the timer.
//                    Server (the check-in APIs, attendance) + desktop app (the Check in card) + website (Attendance).
//                    A check-out not pressed is made at the end of the shift, marked as made by itself.
//   check_in_office  with check_in: a check-in counts only from a work location (office network or "I'm at the office"),
//                    like the timer's location check; remote workers and approved remote days check in anywhere.
//   always_on        the timer runs whenever the person's computer is on and they are signed in: any hour, any day.
//                    Desktop app (starts by itself on opening, on waking and on a new day; no stop at the end of the
//                    shift) + server (attendance: with the timer running before the shift, someone "arrives" at the
//                    first moment at or after their shift's start that they are at the computer, not when the timer
//                    began). Their own shift still decides late and absent. Time outside the shift counts as work.
//                    It widens what is recorded, so every person is shown it and agrees again before it applies.
//   idle_shots       screenshots carry on for 30 minutes after the keyboard and mouse go quiet (people on calls),
//                    then wait as before. Desktop app (takes them) + server (accepts them, for 30 minutes only).
//                    Never on a break. Also shown to every person, who agrees again before it applies.
//   lock_on_break    desktop app only: when a break starts, every screen is covered and the computer is
//                    locked, so nothing sensitive is left visible while the person is away. A protection,
//                    not monitoring: it captures nothing and is shown to staff plainly.
// Monitoring is disclosed to every employee through the one-time consent screen they accept before tracking
// can start (POLICY_VERSION), and the full "How it works" stays in the desktop app's Settings. There is no
// per-start acknowledgment step.
// The covert flags (hide_from_staff, silent) are set from the console only and cannot be turned off by the
// client, so an owner cannot half-undo the covert setup by accident.

const FLAGS = {
  hide_from_staff: { def: false, owner: false, label: 'Hide screenshots from staff' },
  silent: { def: false, owner: false, label: 'Capture without a notice' },
  auto_start: { def: false, owner: true, label: 'Start when the laptop opens' },
  always_on: { def: false, owner: true, label: 'Track whenever the laptop is on' },
  idle_shots: { def: false, owner: true, label: 'Screenshots while idle' },
  no_stop: { def: false, owner: true, label: 'Staff can’t stop the timer' },
  no_breaks: { def: false, owner: true, label: 'No break button' },
  quiet: { def: false, owner: true, label: 'No notifications' },
  short_intro: { def: false, owner: true, label: 'Shorter welcome screen' },
  lock_on_break: { def: false, owner: true, label: 'Lock the screen on breaks' },
  no_tours: { def: false, owner: true, label: 'Skip the welcome tours' },
  web_consent: { def: false, owner: true, label: 'Agree on the website' },
  no_test_shot: { def: false, owner: true, label: 'No “Test a screenshot” or screenshot count' },
  no_quit: { def: false, owner: true, label: 'Can’t quit during the shift' },
  apply_managers: { def: false, owner: true, label: 'Apply to managers too' },
  no_how_to: { def: false, owner: true, label: 'No “How it works” link in Settings' },
  no_open_web: { def: false, owner: true, label: 'No “Open the website” link' },
  check_in: { def: false, owner: true, label: 'Check in and check out' },
  check_in_office: { def: false, owner: true, label: 'Check in only at the office' },
};
const KEYS = Object.keys(FLAGS);

function read(raw) {
  let bag = {};
  try { bag = raw && typeof raw === 'object' ? raw : JSON.parse(raw || '{}'); } catch { bag = {}; }
  const out = {};
  for (const k of KEYS) out[k] = typeof bag[k] === 'boolean' ? bag[k] : FLAGS[k].def;
  return out;
}

// Whether anything is turned on at all (so a company with nothing set is "normal" and shows no banner).
const anyOn = (bag) => KEYS.some((k) => read(bag)[k] !== FLAGS[k].def);

function mountCapabilities({ on, consoleUser, store, iso, need, row, setRow, event, tenantApp, audit }) {
  // The console reads and writes one company's bag. Owner-only flags the client can also set are not touched here.
  on('GET', '/api/console/companies/:slug/capabilities', ({ req, params }) => {
    consoleUser(req);
    const r = row(params.slug); need(r && r.status !== 'deleted', 404, 'No such company');
    return { flags: read(r.capabilities), defs: FLAGS, any_on: anyOn(r.capabilities) };
  });
  on('POST', '/api/console/companies/:slug/capabilities', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug); need(r && r.status !== 'deleted', 404, 'No such company');
    const cur = read(r.capabilities);
    const next = { ...cur };
    const changed = [];
    for (const k of KEYS) {
      if (body[k] === undefined) continue;
      const v = !!body[k];
      if (v !== cur[k]) changed.push(`${FLAGS[k].label}: ${v ? 'on' : 'off'}`);
      next[k] = v;
    }
    // store only what differs from the default, so the bag stays empty for a normal company
    const bag = {}; for (const k of KEYS) if (next[k] !== FLAGS[k].def) bag[k] = next[k];
    setRow(r.slug, { capabilities: JSON.stringify(bag) });
    if (changed.length) {
      event(r.slug, 'capability.changed', `${changed.join(', ')} by ${who}`);
      const app = tenantApp(r.slug);
      // every open desktop app and dashboard in the company picks the new rules up now, not on its next check
      if (app && app.ctx.emitAll) { try { app.ctx.emitAll('rules'); } catch { /* the next check still gets it */ } }
      // the vendor-side paper trail also lands in the company's own audit log
      if (app && app.ctx.audit) { try { app.ctx.audit({ id: 0, name: `console:${who}` }, 'capability.changed', null, changed.join(', ')); } catch { /* best effort */ } }
    }
    return { flags: next, defs: FLAGS, any_on: anyOn(bag) };
  });
  return { read, anyOn };
}

module.exports = { FLAGS, KEYS, read, anyOn, mountCapabilities };
