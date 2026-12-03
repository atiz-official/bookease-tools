const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const clinic = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const directory = fs.readFileSync(path.join(__dirname, '../directory/index.html'), 'utf8');
const guestExpression = clinic.match(/const guest = (.*);/)[1];
const openGuestSource = clinic.slice(clinic.indexOf('async function openGuest('), clinic.indexOf('/** The menu page'));
const viewGuard = directory.split('\n').find(line => line.startsWith('if (B && new URLSearchParams'));

function countedViews(url) {
  const hits = [];
  vm.runInNewContext(viewGuard, {
    B: 'fixture-building', VIA: 'test', URLSearchParams,
    location: { search: new URL(url, 'https://radar.bookease.co/clinic/').search },
    hit: (...args) => hits.push(args)
  });
  return hits.length;
}

(async () => {
  for (const code of ['', 'fixture-public-code']) {
    const url = vm.runInNewContext(guestExpression, {
      near: { id: 'fixture building/branch', code }, encodeURIComponent
    });
    assert.equal(new URL(url, 'https://radar.bookease.co/clinic/').searchParams.get('b'), 'fixture building/branch');
    assert.equal(countedViews(url), 0, 'Clinic preview must not count as a guest visit');
    for (const failure of [false, true]) {
      const frame = { dataset: {} };
      const context = {
        fetch: async request => {
          assert.equal(countedViews(request), 0);
          if (failure) throw new Error('Fixture network failure');
        },
        console: { error() {} }, setTimeout: callback => callback()
      };
      vm.createContext(context);
      vm.runInContext(openGuestSource, context);
      await context.openGuest(frame, url, url);
      assert.equal(frame.src, url);
      assert.equal(frame.dataset.ok, '1');
      assert.equal(countedViews(frame.src), 0, 'Fallback must also remain uncounted');
    }
  }
  assert.equal(vm.runInNewContext(guestExpression, { near: null }), '');
  assert.equal(countedViews('../directory/?b=fixture-building'), 1, 'Real guest visit still counts');
  assert.equal(countedViews('../directory/?b=fixture-building&embed=0'), 1);
  assert.match(clinic, /openGuest\(\$\('guest'\), guest, guest\)/);
  console.log('PASS: clinic previews with/without public code, successful load, retry fallback, no nearby building, and real guest views');
})().catch(error => { console.error(error); process.exitCode = 1; });
