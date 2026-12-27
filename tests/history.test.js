const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistory } = require('../src/pkjs/history');
const { epochToStockholm, stockholmToEpoch } = require('../src/pkjs/time');

function memStore() {
  const m = {};
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, m };
}
const T = 1798362000;	// 2026-12-27 10:00 Stockholm
const row = (line, min, extra = {}) => ({ line, mode: 'B', dest: 'X', sched: T + min * 60, pred: T + min * 60, rt: true, tripId: line + '@' + min, ...extra });

test('epochToStockholm is the inverse of stockholmToEpoch, winter and summer', () => {
  assert.equal(epochToStockholm(T), '2026-12-27T10:00');
  assert.equal(epochToStockholm(stockholmToEpoch('2026-07-01T08:05:00')), '2026-07-01T08:05');
  assert.equal(epochToStockholm(T - 1800), '2026-12-27T09:30');
});

test('a departure that drops out of the response becomes the last departure', () => {
  const h = createHistory(memStore());
  h.update('a', [row('5', 2), row('8', 6)], T);
  assert.equal(h.last('a', T), null);
  // 3 min later the API no longer returns line 5 (window starts at the current minute).
  h.update('a', [row('8', 6)], T + 180);
  assert.equal(h.last('a', T + 180).line, '5');
  // later departures replace it; cancelled ones never count
  h.update('a', [row('8', 6), row('9', 7, { cancelled: true })], T + 450);
  assert.equal(h.last('a', T + 450).line, '8');
});

test('fresh data wins over remembered: a delayed bus has not departed yet', () => {
  const h = createHistory(memStore());
  h.update('a', [row('5', 2)], T);
  h.update('a', [row('5', 2, { pred: T + 300 })], T + 180);	// now predicted 3 min late
  assert.equal(h.last('a', T + 180), null);
});

test('persisted across restarts, expires after 90 min, backfill once per session', () => {
  const store = memStore();
  createHistory(store).update('a', [row('5', -5)], T);
  const h = createHistory(store);
  assert.equal(h.last('a', T).line, '5');
  assert.equal(h.last('a', T + 96 * 60), null);
  assert.equal(h.needsBackfill('a', T), false, 'remembered: no extra request');
  assert.equal(h.needsBackfill('b', T), true);
  assert.equal(h.needsBackfill('b', T), false, 'only once');
});
