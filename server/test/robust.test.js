'use strict';
// A request that is too big is answered (413) and the server keeps running.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { makeEnv } = require('./helpers');

function rawPost(port, { declared, send, chunked = false }) {
  return new Promise((resolve) => {
    let got = '';
    const s = net.connect(port, '127.0.0.1', () => {
      s.write(`POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n${chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${declared}`}\r\n\r\n`);
      const buf = Buffer.alloc(send, 120);
      if (chunked) { s.write(`${buf.length.toString(16)}\r\n`); s.write(buf); s.write('\r\n'); } else s.write(buf);
    });
    s.on('data', (d) => { got += d.toString('latin1'); });
    s.on('error', () => {});
    s.on('close', () => resolve(got.split('\r\n')[0]));
    setTimeout(() => s.destroy(), 1500);
  });
}

test('an oversized request gets 413 and never stops the server', async () => {
  const env = await makeEnv();
  const port = env.app.server.address().port;
  try {
    assert.match(await rawPost(port, { declared: 9 * 1024 * 1024, send: 9 * 1024 * 1024 }), / 413 /);
    assert.match(await rawPost(port, { chunked: true, send: 9 * 1024 * 1024 }), / 413 /);
    await rawPost(port, { declared: 50 * 1024 * 1024, send: 1024 * 1024 });   // says 50 MB, hangs up early
    const r = await env.api('GET', '/api/settings');
    assert.notEqual(r.status, 500);
    const ok = await env.api('POST', '/api/auth/login', { body: { email: 'owner@test.com', password: 'ownerpass1' } });
    assert.equal(ok.status, 200);
  } finally { await env.close(); }
});
