const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeFeed, vehicles } = require('../src/pkjs/gtfsrt');

// Tiny protobuf encoder, just enough to build GTFS-RT test feeds.
const varint = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
const key = (f, w) => varint(f * 8 + w);
const str = (f, s) => { const b = [...Buffer.from(s, 'utf8')]; return [...key(f, 2), ...varint(b.length), ...b]; };
const msg = (f, body) => [...key(f, 2), ...varint(body.length), ...body];
const vint = (f, n) => [...key(f, 0), ...varint(n)];
const flt = (f, x) => { const b = Buffer.alloc(4); b.writeFloatLE(x); return [...key(f, 5), ...b]; };
const dbl = (f, x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return [...key(f, 1), ...b]; };

function entity(id, { tripId, lat, lon, bearing, ts, vehicleId, deleted }) {
  const trip = tripId ? msg(1, [...str(1, tripId), ...str(3, '20261227'), ...vint(6, 1)]) : [];
  const pos = msg(2, [...flt(1, lat), ...flt(2, lon), ...(bearing != null ? flt(3, bearing) : []), ...dbl(4, 1234.5), ...flt(5, 8.5)]);
  const veh = msg(8, [...str(1, vehicleId), ...str(2, 'Buss 7')]);
  const vp = [...trip, ...pos, ...vint(5, ts), ...veh, ...vint(99, 7), ...str(98, 'unknown field')];
  return msg(2, [...str(1, id), ...(deleted ? vint(2, 1) : []), ...msg(4, vp)]);
}

const header = msg(1, [...str(1, '2.0'), ...vint(2, 0), ...vint(3, 1798365896)]);
const feed = Uint8Array.from([
  ...header,
  ...entity('a', { tripId: '121120100402243152', lat: 55.6091, lon: 13.0039, bearing: 112, ts: 1798365895, vehicleId: '9031012002203008' }),
  ...entity('b', { lat: 56.07, lon: 12.75, ts: 1798365890, vehicleId: '9031012005302015' }),
  ...entity('c', { tripId: 'x', lat: 1, lon: 2, ts: 1, vehicleId: 'gone', deleted: true })
]);

test('decodes header, entities and nested vehicle fields; skips unknown fields', () => {
  const f = decodeFeed(feed.buffer);
  assert.equal(f.header.version, '2.0');
  assert.equal(f.header.timestamp, 1798365896, 'uint64 timestamp beyond 2^31');
  assert.equal(f.entity.length, 3);
  const v = f.entity[0].vehicle;
  assert.equal(v.trip.tripId, '121120100402243152');
  assert.equal(v.trip.directionId, 1);
  assert.ok(Math.abs(v.position.lat - 55.6091) < 1e-4);
  assert.equal(v.position.odometer, 1234.5);
  assert.equal(v.vehicle.label, 'Buss 7');
});

test('vehicles() flattens, keeps trip-less vehicles, drops deleted', () => {
  const vs = vehicles(decodeFeed(feed));
  assert.equal(vs.length, 2);
  assert.equal(vs[0].tripId, '121120100402243152');
  assert.equal(vs[0].bearing, 112);
  assert.ok(Math.abs(vs[0].speed - 8.5) < 1e-6);
  assert.equal(vs[1].tripId, '');
  assert.equal(vs[1].bearing, undefined);
});

test('truncated input throws instead of returning garbage', () => {
  assert.throws(() => decodeFeed(feed.slice(0, feed.length - 3)));
});
