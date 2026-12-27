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
