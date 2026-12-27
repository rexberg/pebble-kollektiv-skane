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
  const r = select(deps, { lines: ['B8'], directions: ['B8|Hyllie'] }, { now: NOW, limit: 10 });
  assert.deepEqual(r.map((d) => d.tripId), ['1006']);
});

test('direction filter leaves lines without picked directions alone', () => {
  const r = select(deps, { lines: ['B8', 'B6'], directions: ['B8|Hyllie'] }, { now: NOW, limit: 10 });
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
  assert.deepEqual(s.map((x) => x.key), ['B1|Gustav Adolfs torg', 'B3|Ringlinjen', 'B6|Hyllie', 'B8|Hyllie', 'B8|Lindängen', 'TPåg|Helsingborg C']);
});

// ---- recorded live responses (Trafiklab Realtime API, 2026-12-27) ----
const malmo = normalize(require('./fixtures/malmo-c-live.json'));
const lund = normalize(require('./fixtures/lund-c-live.json'));
const LIVE_NOW = stockholmToEpoch('2026-12-27T10:13:00');

test('live: trips terminating at the stop are dropped', () => {
  const raw = require('./fixtures/malmo-c-live.json').departures;
  const arriving = raw.filter((d) => d.route.destination && d.stop && d.route.destination.id === d.stop.id);
  assert.ok(arriving.length > 0, 'fixture contains an arriving trip');
  assert.equal(malmo.length, raw.length - arriving.length);
});

test('live: SkåneExpressen does not collide with city line of same number', () => {
  const city = select(malmo, { lines: ['B8'] }, { now: LIVE_NOW, limit: 20 });
  const se = select(malmo, { lines: ['BSE8'] }, { now: LIVE_NOW, limit: 20 });
  assert.ok(city.length >= 2 && city.every((d) => d.line === '8'));
  assert.deepEqual(se.map((d) => [d.line, d.dest]), [['SE8', 'Sjöbo']]);
  assert.ok(!malmo.some((d) => /SkåneExpressen/.test(d.dest)), 'prefix stripped from destination');
});

test('live: trains get readable labels and keep the train number', () => {
  const trains = malmo.filter((d) => d.mode === 'T');
  assert.deepEqual([...new Set(trains.map((d) => d.line))].sort(), ['SJ', 'Vy', 'Påg', 'Øtåg'].sort());
  assert.ok(trains.every((d) => /^\d+$/.test(d.num)));
  assert.equal(select(malmo, { lines: ['Påg'] }, { now: LIVE_NOW, limit: 20 }).length, 2, 'hand-typed label matches');
});

test('live: tram and bus with the same number are separate lines', () => {
  const ids = [...new Set(lund.map((d) => d.lineId))].sort();
  assert.deepEqual(ids, ['B1', 'S1']);
  assert.ok(select(lund, { lines: ['S1'] }, { now: LIVE_NOW - 3600, limit: 20 }).every((d) => d.mode === 'S'));
});

test('live: realtime delay and platforms parsed', () => {
  const late = malmo.find((d) => d.delay >= 60);
  assert.ok(late && late.rt && late.pred - late.sched === late.delay);
  assert.ok(malmo.some((d) => d.platform === '1b'));
  assert.ok(malmo.some((d) => d.mode === 'T' && d.platform === ''), 'trains may lack platform');
});
