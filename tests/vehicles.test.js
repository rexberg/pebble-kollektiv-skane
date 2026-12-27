const test = require('node:test');
const assert = require('node:assert/strict');

// Watch decoders return parallel typed arrays; turn them into objects for assertions.
const pts = (v) => Array.from({ length: v.n }, (_, i) => ({ x: v.xs[i], y: v.ys[i], flags: v.fl[i], k: v.ks[i], name: v.names[i], t: v.ts[i] }));
const stopsOf = (t) => Array.from({ length: t.n }, (_, i) => ({ name: t.names[i], t: t.ts[i], rt: !!(t.fl[i] & 1), cancelled: !!(t.fl[i] & 2), mine: !!(t.fl[i] & 4) }));
const V = require('../src/pkjs/vehicles');
const P = require('../src/pkjs/protocol');
const { STATUS } = P;

// Recorded Trafiklab Trips response: bus 8 Fullriggaren -> Lindängen via Malmö C (23 calls).
const stops = V.tripStops(require('./fixtures/trip-line8-live.json'));
const BOX = { w: 200, h: 158, pad: 14 };
const mid = (a, b, t) => ({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });

test('trip stops parsed in order with coordinates', () => {
  assert.equal(stops.length, 23);
  assert.equal(stops[0].name, 'Malmö Fullriggaren');
  assert.equal(stops[22].name, 'Malmö Lindängen');
  assert.ok(stops.every((s) => s.areaId && isFinite(s.lat)));
});

test('findStop by area id, falls back to nearest coordinates', () => {
  const i = V.findStop(stops, stops[7].areaId);
  assert.equal(i, 7);
  assert.equal(V.findStop(stops, 'nope', { lat: stops[5].lat + 0.0001, lon: stops[5].lon }), 5);
  assert.equal(V.findStop(stops, 'nope'), -1);
});

test('vehicle between stops 2 and 3, my stop 7: 5 stops away, distance positive', () => {
  const veh = { ...mid(stops[2], stops[3], 0.5), bearing: 180, ts: 1 };
  const t = V.track(stops, 7, veh, 0, BOX);
  assert.equal(t.stopsAway, 5);	// stops 3,4,5,6,7
  assert.equal(t.passed, false);
  assert.ok(t.meters > 300 && t.meters < 5000, `meters ${t.meters}`);
  assert.equal(t.nextName, 'Kockum Fritid');
  assert.equal(t.myName, 'Djäknegatan', 'city prefix of my own city dropped');
  // near zoom: stops 1..8
  assert.equal(t.points.length, 8);
  assert.equal(t.points.filter((p) => p.flags & V.FLAG.MINE).length, 1);
  assert.deepEqual(t.points.map((p) => !!(p.flags & V.FLAG.PASSED)), [true, true, false, false, false, false, false, false]);
  for (const q of [...t.points, { x: t.vx, y: t.vy }]) {
    assert.ok(q.x >= 0 && q.x <= BOX.w && q.y >= 0 && q.y <= BOX.h, `in box ${JSON.stringify(q)}`);
  }
});

test('at my stop and passed my stop', () => {
  const at = V.track(stops, 7, { ...stops[7], bearing: 0, ts: 1 }, 0, BOX);
  assert.equal(at.atStop, true);
  assert.equal(at.stopsAway, 0);
  const past = V.track(stops, 7, { ...mid(stops[9], stops[10], 0.5), ts: 1 }, 0, BOX);
  assert.equal(past.passed, true);
  assert.equal(past.stopsAway, -1);
  assert.equal(past.bearing, -1, 'missing bearing encoded as -1');
});

test('whole-route zoom includes every stop and stays in the box', () => {
  const t = V.track(stops, 7, { ...mid(stops[2], stops[3], 0.5), ts: 1 }, 1, BOX);
  assert.equal(t.points.length, 23);
  assert.ok(t.points[0].flags & V.FLAG.END && t.points[22].flags & V.FLAG.END);
  assert.ok(t.points.every((q) => q.x >= 0 && q.x <= BOX.w && q.y >= 0 && q.y <= BOX.h));
});

test('vehicle message round trip with watch decoder, under 2 KB', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const t = V.track(stops, 7, { ...mid(stops[2], stops[3], 0.5), bearing: 181.4, ts: 1 }, 1, BOX);
  const data = P.encodeVehicle({ tripId: '121120100402243152', status: 0, posTs: 1798365895, fetchedAt: 1798365897, zoom: 1, t });
  assert.ok(Buffer.byteLength(data) <= P.VEHICLE_BUDGET, `${Buffer.byteLength(data)} bytes`);
  const d = W.decodeVehicle(data);
  assert.equal(d.tripId, '121120100402243152');
  assert.equal(d.bearing, 181);
  assert.equal(d.stopsAway, 5);
  assert.equal(d.myName, 'Djäknegatan');
  assert.equal(pts(d).length, 23);
  assert.deepEqual(pts(d).slice(0, 2).map((q) => [q.k, q.name]), [[0, 'Fullriggaren'], [1, 'Scaniabadet']]);
  assert.ok(pts(d).every((q) => q.name), 'all 23 names fit');
  const e = W.decodeVehicle(P.encodeVehicle({ tripId: 'x', status: STATUS.NO_VEHICLE }));
  assert.equal(e.status, STATUS.NO_VEHICLE);
  assert.equal(pts(e).length, 0);
});

test('vehicle source: caching, binary check, errors, backoff', async () => {
  let t = 0; const calls = []; let mode = 'ok';
  const src = V.createVehicleSource({
    getKey: () => 'rt', now: () => t,
    http: (url) => {
      calls.push(url);
      if (mode === 'offline') return Promise.reject(new Error('x'));
      if (mode === 'text') return Promise.resolve({ status: 200, body: null });
      if (mode === '401') return Promise.resolve({ status: 401, body: null });
      if (mode === '429') return Promise.resolve({ status: 429, body: null });
      return Promise.resolve({ status: 200, body: new Uint8Array([0x0a, 0x02, 0x18, 0x01]).buffer });	// header{timestamp:1}
    }
  });
  const a = await src.get();
  assert.equal(a.count, 0);
  t += 5000; await src.get(); assert.equal(calls.length, 1, 'cached for 10 s');
  t += 6000; await src.get(); assert.equal(calls.length, 2);
  mode = 'text'; t += 11000;
  await assert.rejects(src.get(), (e) => e.code === STATUS.NO_BINARY);
  mode = '401';
  await assert.rejects(src.get(), (e) => e.code === STATUS.BAD_KEY);
  mode = '429';
  await assert.rejects(src.get(), (e) => e.code === STATUS.QUOTA);
  const n = calls.length;
  await assert.rejects(src.get(), (e) => e.code === STATUS.QUOTA);
  assert.equal(calls.length, n, 'no request while backing off');
  const nokey = V.createVehicleSource({ getKey: () => '', http: () => { throw new Error('should not fetch'); } });
  await assert.rejects(nokey.get(), (e) => e.code === STATUS.NO_RT_KEY);
});

test('departure time disambiguates big stations: at stand vs passed vs previous trip', () => {
  // ~180 m past Malmö C along the route: geometry alone says "passed".
  const veh = { ...mid(stops[6], stops[7], 0.4), ts: 1 };
  assert.equal(V.track(stops, 6, veh, 0, BOX).passed, true);
  assert.equal(V.track(stops, 6, veh, 0, BOX, { departsIn: 80 }).atStop, true, 'still at its stand before departure');
  assert.equal(V.track(stops, 6, veh, 0, BOX, { departsIn: -60 }).passed, true, 'left a minute ago');
  const far = { ...mid(stops[9], stops[10], 0.5), ts: 1 };
  const w = V.track(stops, 6, far, 0, BOX, { departsIn: 600 });
  assert.equal(w.waiting, true, 'far past the stop 10 min before departure: previous trip');
  assert.equal(w.passed, false);
});

test('shortName drops own city only when enough is left', () => {
  assert.equal(V.shortName('Malmö Triangeln', 'Malmö'), 'Triangeln');
  assert.equal(V.shortName('Lund C', 'Lund'), 'Lund C');
  assert.equal(V.shortName('Lund Råby trafikplats', 'Malmö'), 'Lund Råby trafikplats');
  assert.equal(V.shortName('Malmö Universitetssjukhuset Entré', 'Lund').length, 22);
});

test('long routes: thinned to MAX_POINTS, names dropped furthest from my stop first, within budget', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  // 60-stop synthetic route with long multi-byte names, my stop in the middle.
  const long = Array.from({ length: 60 }, (_, i) => ({ name: `Ängelholm Hållplats Östra ${i}`, lat: 55.6 + i * 0.003, lon: 13 + (i % 2) * 0.002 }));
  const t = V.track(long, 30, { lat: 55.6 + 25.5 * 0.003, lon: 13.001, ts: 1 }, 1, BOX);
  const data = P.encodeVehicle({ tripId: 'long', status: 0, zoom: 1, t });
  assert.ok(Buffer.byteLength(data) <= P.VEHICLE_BUDGET, `${Buffer.byteLength(data)} bytes`);
  const d = W.decodeVehicle(data);
  const all = pts(d), ks = all.map((q) => q.k);
  assert.ok(all.length <= V.MAX_POINTS + 3, `thinned to ${all.length} points`);
  assert.ok(ks.includes(0) && ks.includes(30) && ks.includes(59), 'ends and my stop always kept');
  const named = all.filter((q) => q.name).map((q) => Math.abs(q.k - 30));
  const unnamed = all.filter((q) => !q.name).map((q) => Math.abs(q.k - 30));
  assert.ok(named.includes(0), 'my stop keeps its name');
  if (unnamed.length) assert.ok(Math.min(...unnamed) >= Math.max(...named), 'names dropped furthest from my stop first');
});

test('stop times: passed = actual departure, ahead = prediction shifted by live drift', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const { stockholmToEpoch: E } = require('../src/pkjs/time');
  // Recorded live times: Turning Torso dep 10:55:55, Kockum Fritid arr 10:57:11, Djäknegatan arr 11:05:43.
  assert.equal(stops[2].dep, E('2026-12-27T10:55:55'));
  assert.equal(stops[3].arr, E('2026-12-27T10:57:11'));
  const at = (ts) => ({ ...mid(stops[2], stops[3], 0.5), ts });
  const expected = Math.round((stops[2].dep + stops[3].arr) / 2);	// when the trip expected it halfway

  const onTime = V.track(stops, 7, at(expected), 1, BOX);
  assert.equal(onTime.drift, 0);
  const late = V.track(stops, 7, at(expected + 120), 1, BOX);	// lost 2 min since the trip was fetched
  assert.equal(late.drift, 120);
  const pt = (t, k) => t.points.find((q) => q.k === k);
  assert.equal(pt(late, 1).t, stops[1].dep, 'passed stop keeps its actual time');
  assert.equal(pt(late, 3).t, stops[3].arr + 120);
  assert.equal(pt(late, 7).t, stops[7].dep + 120, 'my stop: departure (as on the board), shifted too');
  assert.equal(V.track(stops, 7, at(expected + 99999), 1, BOX).drift, 1800, 'drift clamped');

  const data = P.encodeVehicle({ tripId: 'x', status: 0, posTs: expected + 120, zoom: 1, t: late });
  const d = W.decodeVehicle(data);
  assert.equal(pts(d).find((q) => q.k === 3).t, stops[3].arr + 120, 'absolute time restored on watch');
  assert.equal(pts(d).find((q) => q.k === 1).t, stops[1].dep);
  assert.ok(Buffer.byteLength(data) <= P.VEHICLE_BUDGET);
});
