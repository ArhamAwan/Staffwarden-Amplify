'use strict';
// Alerts to the phone app (iOS and Android). The app asks Apple or Google for an address through Expo's
// push service and registers it here; a message is handed to that service, which passes it on.
//
// Unlike browser notifications (lib/webpush.js), these are NOT encrypted for the device: Expo, and then
// Apple or Google, can read what is sent. So only the headline goes out, never the detail under it, and
// anything about pay or a person's own record goes out as a plain "open the app" notice. The app shows
// the full text from this server once it is opened.
const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;
const isAppSub = (sub) => String((sub && sub.endpoint) || '').startsWith('expo:');
const tokenOf = (sub) => String(sub.endpoint).slice(5);

// kinds whose headline already says something private (pay, a claim, a change to the person's record)
const PRIVATE_TAGS = new Set(['schanged', 'spayslip', 'spay_answer', 'spay_question', 'sexpense_decision', 'sexpense_request',
  'sadvance_decision', 'sadvance_request', 'spayroll_review', 'shr_step', 'stime_request_decision']);
function outward(payload) {
  const hidden = PRIVATE_TAGS.has(String(payload.tag || ''));
  return { title: hidden ? 'Staffwarden' : String(payload.title || 'Staffwarden').slice(0, 120), body: hidden ? 'Something about you was updated. Open the app to read it.' : '' };
}

// sends one message; resolves to a status the caller already understands: 201 delivered to the service,
// 410 the phone no longer has the app (drop the address), 0 the service could not be reached
async function send(sub, payload, { fetchImpl = fetch, accessToken = process.env.EXPO_ACCESS_TOKEN || '' } = {}) {
  const to = tokenOf(sub);
  if (!TOKEN_RE.test(to)) return 410;
  const o = outward(payload);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    const res = await fetchImpl(EXPO_URL, { method: 'POST', redirect: 'manual', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify({ to, title: o.title, ...(o.body ? { body: o.body } : {}), sound: 'default', channelId: 'default', priority: 'high', data: { tag: String(payload.tag || '') } }) });
    clearTimeout(t);
    if (res.status < 200 || res.status >= 300) return res.status;
    let j = null; try { j = await res.json(); } catch { /* an empty answer is a yes */ }
    const d = j && (Array.isArray(j.data) ? j.data[0] : j.data);
    if (d && d.status === 'error') return d.details && d.details.error === 'DeviceNotRegistered' ? 410 : 500;
    return 201;
  } catch { return 0; }
}

module.exports = { send, isAppSub, outward, TOKEN_RE, EXPO_URL };
