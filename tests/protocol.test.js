const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/pkjs/protocol');

const board = {
  stopIdx: 1, stopName: 'Malmö C', fetchedAt: 1798362000, status: 0,
  rows: [
    { line: '8', dest: 'Lindängen', sched: 100, pred: 280, delay: 180, platform: 'C', rt: true, cancelled: false, mode: 'B', tripId: 'x' },
    { line: '3', dest: 'Ring\x1flinjen', sched: 200, pred: 200, delay: 0, platform: '', rt: false, cancelled: true, mode: 'B', tripId: '' }
  ]
};

test('board round trip (phone codec)', () => {
  const d = P.decodeBoard(P.encodeBoard(board));
  assert.equal(d.stopName, 'Malmö C');
  assert.equal(d.rows.length, 2);
  assert.deepEqual(d.rows[0], { line: '8', dest: 'Lindängen', sched: 100, pred: 280, delay: 180, platform: 'C', rt: true, cancelled: false, hasTrip: true, mode: 'B', tripId: 'x', num: '', arr: 0 });
  assert.equal(d.rows[1].dest, 'Ring linjen', 'separators are scrubbed');
  assert.equal(d.rows[1].cancelled, true);
});

test('watch decoder matches phone encoder', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const d = W.decodeBoard(P.encodeBoard(board));
  assert.equal(d.rows[0].delay, 180);
  assert.equal(d.rows[1].cancelled, true);
  const s = W.decodeStops(P.encodeStops({ refreshSec: 30, flags: P.PREF.AUTO_OPEN | P.PREF.DEMO }, [{ name: 'Malmö C' }, { name: 'Triangeln' }]));
  assert.equal(s.refreshSec, 30);
  assert.equal(s.autoOpen, true);
  assert.equal(s.demo, true);
  assert.equal(s.showPlatform, false);
  assert.deepEqual(s.stops, ['Malmö C', 'Triangeln']);
});

test('10-row board stays well under AppMessage limit', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ line: 'Pågatåg', dest: 'Helsingborg Centralstation', sched: 1798362000 + i, pred: 1798362000 + i, delay: 0, platform: '12b', rt: true, cancelled: false, mode: 'T', tripId: '1' }));
  const bytes = Buffer.byteLength(P.encodeBoard({ ...board, rows }), 'utf8');
  assert.ok(bytes < 1000, `${bytes} bytes`);
});

test('watch decoders walk messages in place: empty records, missing fields, no rows', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const t = W.decodeTrip('x\x1f0\x1f5\x1f100\x1e\x1eA\x1f2\x1f1\x1eB\x1f\x1f4\x1e');
  assert.deepEqual([t.n, t.names, [...t.ts], [...t.fl]], [2, ['A', 'B'], [102, 0], [1, 4]]);
  assert.deepEqual([W.decodeTrip('x\x1f11\x1f5\x1f0').n, W.decodeTrip('x\x1f11\x1f5\x1f0').status], [0, 11]);
  const v = W.decodeVehicle('t\x1f0\x1f1000\x1f1001\x1f1\x1f5\x1f6\x1f90\x1f2\x1f300\x1f0\x1fNext\x1fMine\x1e10\x1f20\x1f2\x1f7\x1fStop\x1f60\x1e11\x1f21\x1f0');
  assert.deepEqual([v.n, [...v.xs], [...v.ks], v.names, [...v.ts]], [2, [10, 11], [7, 1], ['Stop', ''], [1060, 0]]);
  assert.deepEqual([v.nextName, v.myName, v.bearing], ['Next', 'Mine', 90]);
});
