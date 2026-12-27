const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/departures-synthetic.json');
const { normalize, select, servedLines } = require('../src/pkjs/departures');
const { stockholmToEpoch } = require('../src/pkjs/time');

const NOW = stockholmToEpoch('2026-12-27T10:00:00');
const deps = normalize(fixture);
const byTrip = (id) => deps.find((d) => d.tripId === id);

test('skips malformed entries', () => {
  assert.equal(deps.length, 6);
});

test('applies realtime prediction and delay', () => {
  const d = byTrip('1002');
  assert.equal(d.pred - d.sched, 180);
  assert.equal(d.delay, 180);
  assert.equal(d.rt, true);
  assert.equal(d.platform, 'C', 'realtime platform wins');
});

test('cancelled flag', () => {
  assert.equal(byTrip('1003').cancelled, true);
  assert.equal(byTrip('1002').cancelled, false);
});

test('missing realtime is not cancellation or delay', () => {
  const d = deps.find((x) => x.line === '1');
  assert.equal(d.rt, false);
  assert.equal(d.cancelled, false);
  assert.equal(d.delay, 0);
  assert.equal(d.pred, d.sched);
  assert.equal(d.tripId, '');
});

test('falls back to scheduled platform, tolerates nulls', () => {
  assert.equal(deps.find((x) => x.mode === 'T').platform, '1b');
  assert.equal(byTrip('1003').platform, '');
});

test('line filter', () => {
  const r = select(deps, { lines: ['8'] }, { now: NOW, limit: 10 });
  assert.deepEqual(r.map((d) => d.dest), ['Lindängen', 'Hyllie']);
});

test('direction filter distinguishes same line', () => {
  const r = select(deps, { lines: ['8'], directions: ['8|Hyllie'] }, { now: NOW, limit: 10 });
  assert.deepEqual(r.map((d) => d.tripId), ['1006']);
});

test('direction filter leaves lines without picked directions alone', () => {
  const r = select(deps, { lines: ['8', '6'], directions: ['8|Hyllie'] }, { now: NOW, limit: 10 });
  assert.deepEqual(r.map((d) => d.tripId), ['1001', '1006']);
});

test('sorted by predicted time, limited', () => {
  const r = select(deps, { lines: 'all' }, { now: NOW, limit: 3 });
  assert.deepEqual(r.map((d) => d.line), ['6', '3', '8']);
});

test('showNoRt=false hides scheduled-only but keeps cancellations', () => {
  const r = select(deps, { lines: 'all' }, { now: NOW, limit: 10, showNoRt: false });
  assert.ok(!r.some((d) => d.line === '1'));
  assert.ok(r.some((d) => d.cancelled));
});

test('drops departed', () => {
  const r = select(deps, { lines: 'all' }, { now: NOW + 15 * 60, limit: 10 });
  assert.deepEqual(r.map((d) => d.tripId), ['1006']);
});

test('servedLines unique and sorted', () => {
  const s = servedLines(deps);
  assert.deepEqual(s.map((x) => x.key), ['1|Gustav Adolfs torg', '3|Ringlinjen', '6|Hyllie', '8|Hyllie', '8|Lindängen', 'Pågatåg|Helsingborg C']);
});
