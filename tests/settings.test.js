const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/pkjs/settings');

function mem() { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }

test('defaults on empty/corrupt storage', () => {
  const st = mem();
  assert.deepEqual(S.load(st), S.DEFAULTS);
  st.setItem('settings', '{oops');
  assert.equal(S.load(st).limit, 5);
});

test('round trip with clamping and stop sanitizing', () => {
  const st = mem();
  S.save(st, { limit: 99, refreshSec: 1, stops: [{ areaId: 7400, name: 'Malmö C', lines: ['8', 3] }, { name: 'no id' }] });
  const s = S.load(st);
  assert.equal(s.limit, 10);
  assert.equal(s.refreshSec, 15);
  assert.equal(s.stops.length, 1);
  assert.deepEqual(s.stops[0], { areaId: '7400', name: 'Malmö C', platform: '', enabled: true, lines: ['8', '3'], directions: 'all' });
});

test('api key stored separately from settings', () => {
  const st = mem();
  S.setApiKey(st, '  abc  ');
  assert.equal(S.getApiKey(st), 'abc');
  assert.ok(!st.getItem('settings'));
});
