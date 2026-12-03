'use strict';
// The Windows window-list helper: started once, answers each scan; a hang, a crash or an error is reported
// in words and the next scan starts a fresh helper. A stand-in for PowerShell speaks the same protocol.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { WinScanner } = require('../src/privacy');

const FAKE = (mode) => `
let n = 0;
process.stdout.write('<<SW-READY>>\\n');
process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line === 'quit') process.exit(0);
    n++;
    if (${JSON.stringify(mode)} === 'hang' && n === 2) continue;
    if (${JSON.stringify(mode)} === 'crash' && n === 2) { process.stderr.write('boom'); process.exit(3); }
    if (${JSON.stringify(mode)} === 'error') { process.stdout.write(JSON.stringify({ error: 'Add-Type is not allowed' }) + '\\n<<SW-END>>\\n'); continue; }
    process.stdout.write(JSON.stringify([{ app: 'chrome', title: 'scan ' + n + ' pid ' + process.pid, x: 0, y: 0, w: 10, h: 10 }]) + '\\n<<SW-END>>\\n');
  }
});`;
const make = (mode, o = {}) => {
  let starts = 0;
  const s = new WinScanner({ cmd: 'fake-ps', script: () => '', startMs: 3000, scanMs: 600, ...o,
    spawnImpl: (cmd, args, opts) => { starts++; return spawn(process.execPath, ['-e', FAKE(mode)], opts); } });
  return { s, starts: () => starts };
};

test('one helper answers scan after scan', async () => {
  const { s, starts } = make('ok');
  const a = JSON.parse(await s.scan()), b = JSON.parse(await s.scan());
  assert.equal(a[0].title.split(' pid ')[0], 'scan 1'); assert.equal(b[0].title.split(' pid ')[0], 'scan 2');
  assert.equal(a[0].title.split(' pid ')[1], b[0].title.split(' pid ')[1], 'the same helper');
  assert.equal(starts(), 1);
  s.stop();
});

test('scans asked at the same time are answered one after the other', async () => {
  const { s, starts } = make('ok');
  const r = await Promise.all([s.scan(), s.scan(), s.scan()]);
  assert.deepEqual(r.map((x) => JSON.parse(x)[0].title.split(' pid ')[0]), ['scan 1', 'scan 2', 'scan 3']);
  assert.equal(starts(), 1);
  s.stop();
});

test('a helper that hangs is reported as slow, stopped, and replaced on the next scan', async () => {
  const { s, starts } = make('hang');
  await s.scan();
  await assert.rejects(s.scan(), /took longer than 1 seconds listing windows/);
  const r = JSON.parse(await s.scan());
  assert.equal(r[0].title.split(' pid ')[0], 'scan 1', 'a fresh helper');
  assert.equal(starts(), 2);
  s.stop();
});

test('a helper that crashes says why, and the next scan starts a new one', async () => {
  const { s, starts } = make('crash');
  await s.scan();
  await assert.rejects(s.scan(), /fake-ps stopped with code 3: boom/);
  assert.ok(JSON.parse(await s.scan()).length);
  assert.equal(starts(), 2);
  s.stop();
});

test('an error inside PowerShell comes back in words', async () => {
  const { s } = make('error');
  await assert.rejects(s.scan(), /could not list the windows: Add-Type is not allowed/);
  s.stop();
});

test('a missing PowerShell is said plainly', async () => {
  const s = new WinScanner({ cmd: 'definitely-not-a-command-xyz', startMs: 3000 });
  await assert.rejects(s.scan(), /definitely-not-a-command-xyz is not installed/);
});
