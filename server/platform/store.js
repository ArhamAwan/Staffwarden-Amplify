'use strict';
// The platform's own database: the companies on the service, their accounts and payments, sign-ups in
// progress, your console's sign-ins, and a log of every email sent. Each company's working data (people,
// hours, pay) is in its own database, never here.
const { DatabaseSync } = require('node:sqlite');

const VERSION = 12;
function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const v = db.prepare('PRAGMA user_version').get().user_version;
  if (v < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS companies (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        country TEXT,
        size TEXT,
        owner_email TEXT NOT NULL,
        owner_name TEXT,
        data_dir TEXT,                       -- set for a company kept outside the companies folder (the first one)
        status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','paused','closed','deleted')),
        plan TEXT NOT NULL DEFAULT 'business',
        interval TEXT NOT NULL DEFAULT 'year',
        pending_plan TEXT, pending_interval TEXT, -- a move down a plan, made at renewal
        trial_ends_at TEXT,
        grace_ends_at TEXT,
        paused_at TEXT,
        closing_at TEXT,                     -- asked to close: the date it closes (end of what was paid)
        closed_at TEXT,
        delete_after TEXT,
        paid_through TEXT,
        seats INTEGER NOT NULL DEFAULT 0,
        billed_seats INTEGER,
        stripe_customer TEXT, stripe_subscription TEXT, stripe_item TEXT, stripe_status TEXT,
        card_brand TEXT, card_last4 TEXT, card_exp TEXT,
        manual_billing INTEGER NOT NULL DEFAULT 0, -- paid by bank transfer: never paused for an unpaid trial
        comped INTEGER NOT NULL DEFAULT 0,          -- free (your own company): never billed or paused
        reminders TEXT NOT NULL DEFAULT '{}',       -- which lifecycle emails went out
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, at TEXT NOT NULL, amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'usd', status TEXT NOT NULL, description TEXT, seats INTEGER,
        period_start TEXT, period_end TEXT, stripe_invoice TEXT UNIQUE, receipt_url TEXT, pdf_url TEXT, next_try_at TEXT, failure TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_payments_slug ON payments(slug, at);
      CREATE TABLE IF NOT EXISTS company_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_events_slug ON company_events(slug, at);
      CREATE TABLE IF NOT EXISTS signups (
        id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL,
        pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL, code_hash TEXT, code_sent_at TEXT, code_expires_at TEXT,
        tries INTEGER NOT NULL DEFAULT 0, verified_at TEXT, slug TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS console_codes (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS console_sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
      CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mail_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, slug TEXT, kind TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT, ok INTEGER NOT NULL, error TEXT
      );
    `);
  }
  // 2: wrong sign-up codes counted over the sign-up's whole life, not just per code sent
  if (v < 2) {
    const cols = db.prepare('PRAGMA table_info(signups)').all().map((c) => c.name);
    if (!cols.includes('wrong_total')) db.exec('ALTER TABLE signups ADD COLUMN wrong_total INTEGER NOT NULL DEFAULT 0');
  }
  // 3: companies ask for access; you approve them in the console before anything is created
  if (v < 3) {
    db.exec(`CREATE TABLE IF NOT EXISTS access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL,
      company TEXT NOT NULL, size TEXT, country TEXT, note TEXT,
      code_hash TEXT, code_sent_at TEXT, code_expires_at TEXT, tries INTEGER NOT NULL DEFAULT 0, wrong_total INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('unconfirmed','waiting','approved','declined','withdrawn','done')),
      verified_at TEXT, decided_at TEXT, decided_by TEXT, trial_days INTEGER, plan TEXT, message TEXT,
      setup_hash TEXT, setup_expires_at TEXT, slug TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_requests_email ON access_requests(email, created_at);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON access_requests(status, created_at);`);
  }
  // 4: demo companies, made from the console for someone being shown Staffwarden
  if (v < 4) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('demo')) db.exec('ALTER TABLE companies ADD COLUMN demo INTEGER NOT NULL DEFAULT 0');
  }
  // 5: when someone agreed to the Terms and the Privacy Policy, asking for access or signing up
  if (v < 5) {
    for (const t of ['access_requests', 'signups']) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      if (!cols.includes('terms_at')) db.exec(`ALTER TABLE ${t} ADD COLUMN terms_at TEXT`);
    }
  }
  // 6: the plan a company was on when it was paused: choosing a bigger one without paying unlocks nothing
  if (v < 6) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('paused_plan')) db.exec('ALTER TABLE companies ADD COLUMN paused_plan TEXT');
  }
  // 7: the most people a company had each month, for companies paying by bank transfer
  if (v < 7) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('seats_peak')) db.exec('ALTER TABLE companies ADD COLUMN seats_peak INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('seats_peak_month')) db.exec('ALTER TABLE companies ADD COLUMN seats_peak_month TEXT');
    if (!cols.includes('seats_peak_last')) db.exec('ALTER TABLE companies ADD COLUMN seats_peak_last INTEGER NOT NULL DEFAULT 0');
  }
  // 8: a company's own price per person a month (console), and why
  if (v < 8) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('custom_cents')) db.exec('ALTER TABLE companies ADD COLUMN custom_cents INTEGER');
    if (!cols.includes('custom_note')) db.exec('ALTER TABLE companies ADD COLUMN custom_note TEXT');
  }
  // 9: platform settings (key-value), what each company is allowed (capabilities, channel), and releases
  if (v < 9) {
    db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('capabilities')) db.exec("ALTER TABLE companies ADD COLUMN capabilities TEXT NOT NULL DEFAULT '{}'");
    if (!cols.includes('channel')) db.exec("ALTER TABLE companies ADD COLUMN channel TEXT NOT NULL DEFAULT 'stable'");
    db.exec(`CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, title TEXT NOT NULL, note TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('web','desktop')), version TEXT,
      audience TEXT NOT NULL DEFAULT 'nobody' CHECK (audience IN ('nobody','chosen','everyone')),
      companies TEXT NOT NULL DEFAULT '[]', spread_days INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, released_at TEXT
    );
    CREATE TABLE IF NOT EXISTS release_log (id INTEGER PRIMARY KEY AUTOINCREMENT, release_key TEXT NOT NULL, at TEXT NOT NULL, who TEXT, what TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_release_log ON release_log(release_key, id);`);
  }
  // 10: the most people a company can have (what it bought), set in the console; empty = no limit
  if (v < 10) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('people_limit')) db.exec('ALTER TABLE companies ADD COLUMN people_limit INTEGER');
  }
  // 11: invoices for companies paying by bank transfer: the most people each month (in the company's own
  // time zone), each company's price history and extra lines, the invoices with their lines, payments and
  // every email sent about them
  if (v < 11) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    const add = (c, t) => { if (!cols.includes(c)) db.exec(`ALTER TABLE companies ADD COLUMN ${c} ${t}`); };
    add('billing_starts', 'TEXT');          // the day invoicing starts counting (end of the trial, or when switched to transfer)
    add('billing_ends', 'TEXT');            // switched back to a card, or closed: the last day invoiced
    add('inv_days', 'INTEGER');             // days to pay; empty = the default in the invoice details
    add('inv_emails', "TEXT NOT NULL DEFAULT '[]'");
    add('inv_billed_to', 'TEXT');
    add('inv_tax_pct', 'REAL NOT NULL DEFAULT 0');
    add('inv_auto', 'INTEGER NOT NULL DEFAULT 1');
    db.exec(`
      CREATE TABLE IF NOT EXISTS seat_months (slug TEXT NOT NULL, month TEXT NOT NULL, peak INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (slug, month));
      CREATE TABLE IF NOT EXISTS inv_prices (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, from_month TEXT NOT NULL, currency TEXT NOT NULL CHECK (currency IN ('usd','pkr')),
        amount INTEGER NOT NULL, note TEXT, set_by TEXT, set_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inv_prices ON inv_prices(slug, from_month, id);
      CREATE TABLE IF NOT EXISTS inv_extras (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, label TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('amount','percent')), value INTEGER NOT NULL,   -- amount: in cents (signed); percent: basis points (signed)
        applies TEXT NOT NULL DEFAULT 'staffwarden' CHECK (applies IN ('staffwarden','all')),
        once INTEGER NOT NULL DEFAULT 0, from_month TEXT NOT NULL, until_month TEXT, used_by INTEGER,
        active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inv_extras ON inv_extras(slug, active);
      CREATE TABLE IF NOT EXISTS invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, year INTEGER NOT NULL, seq INTEGER NOT NULL,
        slug TEXT NOT NULL, company_name TEXT NOT NULL, period TEXT, kind TEXT NOT NULL CHECK (kind IN ('monthly','final','manual')),
        currency TEXT NOT NULL, issued_on TEXT NOT NULL, due_on TEXT NOT NULL, created_at TEXT NOT NULL,
        subtotal INTEGER NOT NULL, tax_pct REAL NOT NULL DEFAULT 0, tax INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')), paid_on TEXT,
        cancelled_at TEXT, cancel_reason TEXT, replaces INTEGER, replaced_by INTEGER,
        billed_to TEXT, emails TEXT NOT NULL DEFAULT '[]', token TEXT NOT NULL UNIQUE,
        reminders TEXT NOT NULL DEFAULT '{}', seats INTEGER, note TEXT, created_by TEXT, UNIQUE (year, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_invoices_slug ON invoices(slug, id);
      CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status, due_on);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_period ON invoices(slug, period) WHERE period IS NOT NULL AND status != 'cancelled';
      CREATE TABLE IF NOT EXISTS invoice_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), pos INTEGER NOT NULL,
        label TEXT NOT NULL, detail TEXT, qty INTEGER, unit INTEGER, amount INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invoice_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), paid_on TEXT NOT NULL,
        amount INTEGER NOT NULL, reference TEXT, recorded_by TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invoice_emails (
        id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), kind TEXT NOT NULL,
        at TEXT NOT NULL, to_addr TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_invoice_emails ON invoice_emails(invoice_id, id);
    `);
  }
  // 12: a transfer company's invoices can be made without being emailed to them (you download the PDF and send
  // it yourself; then no reminders either), and the number of people to bill can be set by hand
  if (v < 12) {
    const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
    if (!cols.includes('inv_send')) db.exec('ALTER TABLE companies ADD COLUMN inv_send INTEGER NOT NULL DEFAULT 1');
    // how many people to bill each month, set by hand; empty = the most people on it in the month
    if (!cols.includes('inv_people')) db.exec('ALTER TABLE companies ADD COLUMN inv_people INTEGER');
  }
  if (v < VERSION) db.exec(`PRAGMA user_version = ${VERSION}`);
  return db;
}
module.exports = { openStore };
