// Local test of POST /directory/claim: real worker code; KV and Atiz One mocked.
// Usage: node test-directory-claim.mjs
import assert from 'node:assert/strict';
import worker, { normaliseThaiPhone } from './worker.js';

class KV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k) ?? null; }
  async put(k, v) { this.m.set(k, v); }
}
const sent = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ ok: true, leadNumber: 'L-1' }), { status: 200 });
};
const call = (env, body, ip = '1.2.3.4') => worker.fetch(new Request('https://w/directory/claim', {
  method: 'POST', headers: { Origin: 'https://bookease.co', 'content-type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body),
}), env, {});
const good = { clinicId: 'ace-clinic', clinicName: 'Ace Clinic Thailand', area: 'วัฒนา', phone: '081-234-5678', contactName: 'คุณเอ', role: 'owner', page: '/directory/clinic/watthana/' };

assert.equal(normaliseThaiPhone('081-234-5678'), '+66812345678');
assert.equal(normaliseThaiPhone('12'), null);

// not configured -> 503, nothing sent
let env = { GOOGLE_PLACES_KEY: 'k', REPORTS: new KV() };
assert.equal((await call(env, good)).status, 503);
assert.equal(sent.length, 0);

env = { GOOGLE_PLACES_KEY: 'k', REPORTS: new KV(), ATIZ_ONE_CAPTURE_SECRET: 's3cret' };
// honeypot -> 200, nothing sent
assert.equal((await call(env, { ...good, website: 'spam' })).status, 200);
assert.equal(sent.length, 0);
// bad phone -> 400
assert.equal((await call(env, { ...good, phone: '12' })).status, 400);
// good -> one lead with the secret header and the clinic in the text
const r = await call(env, good);
assert.equal(r.status, 200);
assert.equal(sent.length, 1);
assert.equal(sent[0].url, 'https://one.atiz.com/api/leads/capture');
assert.equal(sent[0].headers['x-capture-secret'], 's3cret');
assert.equal(sent[0].body.phone, '+66812345678');
assert.equal(sent[0].body.product, 'Dr.Ease');
assert.match(sent[0].body.text, /Ace Clinic Thailand \(วัฒนา\)/);
assert.match(sent[0].body.text, /^อ้างสิทธิ์คลินิก/);
// logo removal request -> lead text says so; unknown kinds fall back to claim
assert.equal((await call(env, { ...good, request: 'logo-remove' }, '9.9.9.9')).status, 200);
assert.match(sent[1].body.text, /^ขอเอาโลโก้ออก/);
assert.equal((await call(env, { ...good, request: 'drop table' }, '9.9.9.8')).status, 200);
assert.match(sent[2].body.text, /^อ้างสิทธิ์คลินิก/);
// rate limit: 5 per IP per day
for (let i = 0; i < 4; i++) assert.equal((await call(env, good)).status, 200);
assert.equal((await call(env, good)).status, 429);
assert.equal((await call(env, good, '5.6.7.8')).status, 200);
// other origins refused
const bad = await worker.fetch(new Request('https://w/directory/claim', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' }), env, {});
assert.equal(bad.status, 403);
console.log('directory claim: all checks passed');
