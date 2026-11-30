'use strict';
// What Staffwarden costs. One plan, everything included: $4 a person a month, billed monthly, after a 7-day
// trial. A company can have its own price (set in the console, companies.custom_cents). Starter, Business and
// Pro are older plans: companies already on one keep it, and its price, until they or the console move them.

const PLANS = {
  standard: { name: 'Staffwarden', month: 4, year: null, blurb: 'Everything included.' },
  starter: { name: 'Starter', year: 48, month: 4.8, blurb: 'Hours, attendance and time off for a small team.' },
  business: { name: 'Business', year: 84, month: 8.4, blurb: 'Everything to run people: pay, HR and projects.' },
  pro: { name: 'Pro', year: 120, month: 12, blurb: 'For teams that work for clients.' },
};
const ORDER = ['standard'];                                 // what a company can choose
const LEGACY = ['starter', 'business', 'pro'];
const RANK = ['starter', 'business', 'pro', 'standard'];   // for what each plan includes
const TRIAL_DAYS = 7;
const GRACE_DAYS = 7;        // a declined card: tracking keeps going this long
const KEEP_DAYS = 60;        // a paused or closed company's data is kept this long, then deleted

// features beyond Starter, and the plan that first has them
const FEATURES = {
  payroll: 'business', hr: 'business', projects: 'business', reports: 'business',
  portal: 'pro', screenshots: 'pro', shift_reports: 'pro',
};
// which part of the API each feature is
const API_FEATURE = [
  [/^\/api\/(payroll|advances)(\/|$)/, 'payroll'],
  [/^\/api\/(hr|expenses|assets)(\/|$)/, 'hr'],
  [/^\/api\/(projects|tasks)(\/|$)/, 'projects'],
  [/^\/api\/reports(\/|$)/, 'reports'],
  [/^\/api\/(portal|clients|client-health|client-inbox|client-people)(\/|$)/, 'portal'],
  [/^\/api\/screenshots(\/|$)/, 'screenshots'],
  [/^\/api\/shift-reports(\/|$)/, 'shift_reports'],
];
const featureOf = (pathname) => { for (const [re, f] of API_FEATURE) if (re.test(pathname)) return f; return null; };
const planHas = (plan, feature) => !FEATURES[feature] || RANK.indexOf(plan) >= RANK.indexOf(FEATURES[feature]);
const featuresOf = (plan) => Object.keys(FEATURES).filter((f) => planHas(plan, f));

// the price of one person for a whole period, in cents
const seatCents = (plan, interval) => Math.round(((PLANS[plan] && PLANS[plan][interval === 'month' ? 'month' : 'year']) || 0) * 100);
// whether a plan can be paid for that often (the one plan is monthly only)
const offers = (plan, interval) => !!(PLANS[plan] && PLANS[plan][interval === 'month' ? 'month' : 'year']);
const validPlan = (p) => Object.prototype.hasOwnProperty.call(PLANS, p);
const validInterval = (i) => i === 'month' || i === 'year';
const DEFAULT_PLAN = 'standard', DEFAULT_INTERVAL = 'month';

module.exports = { PLANS, ORDER, LEGACY, RANK, DEFAULT_PLAN, DEFAULT_INTERVAL, offers, TRIAL_DAYS, GRACE_DAYS, KEEP_DAYS, FEATURES, featureOf, planHas, featuresOf, seatCents, validPlan, validInterval };
