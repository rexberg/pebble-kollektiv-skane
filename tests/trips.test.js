const test = require('node:test');
const assert = require('node:assert/strict');
const trips = require('../src/pkjs/trips');
const settings = require('../src/pkjs/settings');
const { stockholmToEpoch: E } = require('../src/pkjs/time');

const dep = (tripId, hhmm, line = '170') => ({ tripId, line, pred: E('2026-12-27T' + hhmm + ':00'), sched: E('2026-12-27T' + hhmm + ':00') });
const arrivals = (list) => ({ arrivals: list.map(([id, hhmm, extra]) => ({ trip: { trip_id: id }, scheduled: '2026-12-27T' + hhmm + ':00', realtime: null, is_realtime: false, canceled: false, ...extra })) });

test('match keeps departures that later arrive at the destination, with arrival time', () => {
  // Live shape (Höja -> Scheeleparken, 2026-12-27): line 13 never arrives there; one 170 does;
  // a 170 in the other direction arrives *before* it departs (reverse) and must be dropped.
  const deps = [dep('a', '13:14', '13'), dep('b', '13:34'), dep('c', '13:42'), dep('d', '14:04')];
  const out = trips.match(deps, [arrivals([['b', '14:03'], ['c', '13:12']]), null, arrivals([['d', '14:33', { realtime: '2026-12-27T14:35:30', is_realtime: true }]])]);
  assert.deepEqual(out.map((d) => d.tripId), ['b', 'd']);
  assert.equal(out[0].arr, E('2026-12-27T14:03:00'));
  assert.equal(out[1].arr, E('2026-12-27T14:35:30'), 'realtime arrival preferred');
  assert.equal(deps[1].arr, undefined, 'inputs not mutated');
});

test('entries: enabled trips first (short names), then enabled stops', () => {
  const s = settings.sanitize({
    stops: [{ areaId: '740016461', name: 'Malmö Höja' }, { areaId: '740016946', name: 'Lund Scheeleparken', enabled: false }],
    trips: [
      { from: { areaId: '740016461', name: 'Malmö Höja' }, to: { areaId: '740016946', name: 'Lund Scheeleparken' } },
      { from: { areaId: '740016946', name: 'Lund Scheeleparken' }, to: { areaId: '740016461', name: 'Malmö Höja' } },
      { from: { areaId: '1', name: 'X' }, to: { areaId: '1', name: 'X' } },	// same stop: dropped
      { from: { areaId: '2', name: 'Lund C' }, to: { areaId: '3', name: 'Malmö C' }, enabled: false }
    ]
  });
  assert.equal(s.trips.length, 3);
  const e = settings.entries(s);
  assert.deepEqual(e.map((x) => [x.kind, x.name]), [['trip', 'Höja → Scheeleparken'], ['trip', 'Scheeleparken → Höja'], ['stop', 'Malmö Höja']]);
  assert.equal(e[0].key, 'trip:740016461>740016946');
  assert.equal(e[0].stop.areaId, '740016461');
  assert.equal(e[0].to.areaId, '740016946');
  assert.equal(settings.shortStop('Lund C'), 'Lund C');
  const same = settings.entries(settings.sanitize({ trips: [{ from: { areaId: '740000003', name: 'Malmö Centralstation' },
    to: { areaId: '740000120', name: 'Lund Centralstation' } }] }));
  assert.equal(same[0].name, 'Malmö Centralstation → Lund Centralstation', 'ambiguous short names keep the city');
});
