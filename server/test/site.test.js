'use strict';
// The public site's housekeeping: a real Not found page, robots.txt and a sitemap for search engines,
// a link preview image, HTTPS-only in browsers, and the legal pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');

const apex = 'sw.test';
let P, port, dir;
const get = (host, url) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { Host: host } }, (res) => {
    const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(c).toString() }));
  });
  r.on('error', reject); r.end();
});

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-site-'));
  const mailer = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });
  P = createPlatform({ dataDir: dir, baseDomain: apex, scheme: 'https', mailer, webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {}, info() {} } });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
});
test.after(() => { P.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a mistyped address gets the site’s own Not found page', async () => {
  const r = await get(apex, '/pricing-old');
  assert.equal(r.status, 404);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.text, /Nothing here, even after a good look/);
  assert.equal((await get(apex, '/css/nope.css')).status, 404, 'a missing file stays a plain 404');
});

test('search engines see the site, never a company or the console', async () => {
  const site = await get(apex, '/robots.txt');
  assert.match(site.text, /Allow: \//);
  assert.match(site.text, /Sitemap: https:\/\/sw\.test\/sitemap\.xml/);
  assert.match((await get(`acme.${apex}`, '/robots.txt')).text, /Disallow: \//);
  assert.match((await get(`admin.${apex}`, '/robots.txt')).text, /Disallow: \//);
  const map = await get(apex, '/sitemap.xml');
  assert.match(map.headers['content-type'], /xml/);
  for (const p of ['https://sw.test/', 'https://sw.test/terms', 'https://sw.test/privacy']) assert.ok(map.text.includes(`<loc>${p}</loc>`), p);
});

test('https only, a preview image for shared links, and the legal pages', async () => {
  const home = await get(apex, '/');
  assert.match(home.headers['strict-transport-security'] || '', /max-age=31536000/);
  assert.match(home.text, /property="og:image" content="https:\/\/staffwarden\.com\/img\/og\.jpg"/);
  const img = await get(apex, '/img/og.jpg');
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  for (const [p, h] of [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy']]) {
    const r = await get(apex, p);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(`<h1>${h}</h1>`), p);
  }
});
