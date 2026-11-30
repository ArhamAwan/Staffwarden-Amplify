'use strict';
// A person's ID and bank fields follow their bank's country, and each is checked for its shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const { ibanOk, routingOk } = require('../lib/bankfields');

test('IBAN and routing number checks', () => {
  assert.equal(ibanOk('DE89 3704 0044 0532 0130 00'), true);
  assert.equal(ibanOk('DE89 3704 0044 0532 0130 01'), false);
  assert.equal(ibanOk('GB82WEST12345698765432'), true);
  assert.equal(routingOk('021000021'), true);
  assert.equal(routingOk('021000022'), false);
});

test('bank in the US, the UK, India or Europe: each country’s fields, checked; no SSN', async () => {
  const e = await makeEnv(); const o = e.tokens.owner;
  const u = await e.person('eli', 'Eli Park');
  const put = (b) => e.api('PUT', `/api/hr/people/${u.id}/record`, { token: o, body: b });
  let r = await put({ bank_country: 'US', bank_code: '02100002', iban: '123456789' });
  assert.equal(r.status, 400); assert.match(r.data.error, /9 digits\. This has 8/);
  r = await put({ bank_country: 'US', bank_code: '021000021', iban: '123456789', account_type: 'savings', cnic: '123-45-6789' });
  assert.equal(r.status, 200);
  let rec = (await e.ok('GET', `/api/hr/people/${u.id}`, { token: o })).record;
  assert.equal(rec.bank_code, '021000021'); assert.equal(rec.account_type, 'savings'); assert.equal(rec.cnic, null, 'no ID number kept for a US bank');
  assert.equal((await put({ bank_country: 'GB', bank_code: '200000', iban: '1234567' })).status, 400);
  assert.equal((await put({ bank_country: 'GB', bank_code: '200000', iban: '12345678', cnic: '' })).status, 200);
  rec = (await e.ok('GET', `/api/hr/people/${u.id}`, { token: o })).record; assert.equal(rec.bank_code, '20-00-00');
  assert.equal((await put({ bank_country: 'IN', bank_code: 'HDFC1001234', iban: '123456789012' })).status, 400);
  assert.equal((await put({ bank_country: 'IN', bank_code: 'HDFC0001234', iban: '123456789012', cnic: 'ABCDE1234F' })).status, 200);
  assert.equal((await put({ bank_country: 'DE', iban: 'DE89 3704 0044 0532 0130 01', bank_code: null, cnic: null })).status, 400);
  assert.equal((await put({ bank_country: 'DE', iban: 'DE89370400440532013000', bank_code: 'DEUTDEFFXXX', cnic: null })).status, 200);
  rec = (await e.ok('GET', `/api/hr/people/${u.id}`, { token: o })).record; assert.equal(rec.iban, 'DE89 3704 0044 0532 0130 00');
  const bf = await e.ok('GET', '/api/hr/bank-fields', { token: o });
  assert.equal(bf.kinds.US.id, null); assert.equal(bf.kinds.GB.code.label, 'Sort code');
  await e.close();
});
