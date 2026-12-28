// Integration test: runs src/pkjs/index.js against fake Pebble/localStorage/XHR globals.
const test = require('node:test');
const assert = require('node:assert/strict');

// Watch decoders return parallel typed arrays; turn them into objects for assertions.
const pts = (v) => Array.from({ length: v.n }, (_, i) => ({ x: v.xs[i], y: v.ys[i], flags: v.fl[i], k: v.ks[i], name: v.names[i], t: v.ts[i] }));
const stopsOf = (t) => Array.from({ length: t.n }, (_, i) => ({ name: t.names[i], t: t.ts[i], rt: !!(t.fl[i] & 1), cancelled: !!(t.fl[i] & 2), mine: !!(t.fl[i] & 4) }));
const fixture = JSON.stringify(require('./fixtures/departures-synthetic.json'));
const P = require('../src/pkjs/protocol');
const tripFixture = JSON.stringify(require('./fixtures/trip-line8-live.json'));
// Arrivals at Triangeln for the synthetic departures: line 8 (trip 1002, dep 10:08) arrives 10:17;
// line 6 (trip 1001) arrives before it departs Malmö C (other direction); the rest don't go there.
const arrivalsFixture = JSON.stringify({ arrivals: [
  { trip: { trip_id: '1002' }, scheduled: '2026-12-27T10:17:00', realtime: '2026-12-27T10:18:00', is_realtime: true, canceled: false },
  { trip: { trip_id: '1001' }, scheduled: '2026-12-27T09:50:00', realtime: null, is_realtime: false, canceled: false }
] });
const { stockholmToEpoch } = require('../src/pkjs/time');

// Pin the clock to the fixtures' time so their departures are still in the future.
// (node --test runs each file in its own process, so this doesn't leak into other files.)
const FIXED_NOW = stockholmToEpoch('2026-12-27T10:00:00') * 1000;
Date.now = () => FIXED_NOW;

// GTFS-RT feed with one vehicle on trip '1002' (bus 8 in the synthetic departures),
// placed between Skeppsgatan and Anna Lindhs plats (~650 m before Malmö C) on the recorded line 8 trip.
const vehicleFeed = (() => {
  const varint = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
  const key = (f, w) => varint(f * 8 + w);
  const str = (f, x) => { const b = [...Buffer.from(x)]; return [...key(f, 2), ...varint(b.length), ...b]; };
  const msg = (f, body) => [...key(f, 2), ...varint(body.length), ...body];
  const flt = (f, x) => { const b = Buffer.alloc(4); b.writeFloatLE(x); return [...key(f, 5), ...b]; };
  const pos = msg(2, [...flt(1, 55.6080), ...flt(2, 12.9900), ...flt(3, 120)]);
  const vp = [...msg(1, str(1, '1002')), ...pos, ...key(5, 0), ...varint(1798365895), ...msg(8, str(1, 'veh-1'))];
  return Uint8Array.from([...msg(1, [...key(3, 0), ...varint(1798365896)]), ...msg(2, [...str(1, 'e1'), ...msg(4, vp)])]);
})();

function harness() {
  const handlers = {}, sent = [], mem = {}, requests = [];
  let httpMode = 'ok';
  global.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  global.Pebble = {
    addEventListener: (n, f) => { handlers[n] = f; },
    sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); }
  };
  global.XMLHttpRequest = class {
    open(m, url) { this.url = url; requests.push(url); }
    send() {
      setImmediate(() => {
        if (httpMode === 'offline') return this.onerror();
        this.status = httpMode === 'badkey' ? 401 : 200;
        if (this.url.includes('VehiclePositions.pb')) {
          // Real XHR honours responseType; 'nobinary' simulates a runtime that ignores it.
          this.response = this.responseType === 'arraybuffer' && httpMode !== 'nobinary' ? vehicleFeed.buffer : 'garbage';
          return this.onload();
        }
        this.responseText = this.url.includes('/stops/name/')
          ? JSON.stringify({ stop_groups: [{ id: '740000003', name: 'Malmö C', transport_modes: ['BUS'], area_type: 'META_STOP' }] })
          : this.url.includes('/trips/') ? tripFixture
          : this.url.includes('/arrivals/') ? arrivalsFixture : fixture;
        this.onload();
      });
    }
  };
  for (const k of Object.keys(require.cache)) if (k.includes('/src/pkjs/')) delete require.cache[k];
  require('../src/pkjs/index.js');
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const config = (msg) => new Promise((resolve) => handlers.configmessage({ data: msg, respond: resolve }));
  return { handlers, sent, mem, requests, tick, config, setHttp: (m) => { httpMode = m; } };
}

test('first run: demo stops and demo board', async () => {
  const h = harness();
  h.handlers.ready();
  await h.tick();
  assert.equal(h.sent[0].TYPE, P.TYPE.STOPS);
  assert.match(h.sent[0].DATA, /Malmö C/);
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const b = P.decodeBoard(h.sent.at(-1).DATA);
  assert.equal(b.stopName, 'Malmö C → Triangeln', 'demo starts with a trip');
  assert.ok(b.rows.length > 0 && b.rows.every((r) => r.arr > r.pred), 'trip rows carry arrival times');
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '1' } });
  await h.tick();
  assert.equal(P.decodeBoard(h.sent.at(-1).DATA).stopName, 'Malmö C');
  assert.equal(h.requests.length, 0, 'demo makes no network requests');
});

test('settings page flow: search, save key + stop, live board', async () => {
  const h = harness();
  const s = await h.config({ op: 'search', q: 'Malmö' });
  assert.equal(s.ok, false, 'search without key fails cleanly');
  assert.equal(s.code, P.STATUS.NO_KEY);

  const saved = await h.config({ op: 'save', apiKey: 'k123', settings: { stops: [{ areaId: '740000003', name: 'Malmö C', lines: ['8'] }], limit: 3 } });
  assert.equal(saved.ok, true);
  assert.equal(saved.hasKey, true);
  assert.equal(saved.settings.demo, false, 'demo turns off once a key is set');
  assert.ok(!JSON.stringify(saved).includes('k123'), 'key never echoed back');

  const res = await h.config({ op: 'search', q: 'Malmö' });
  assert.equal(res.results[0].areaId, '740000003');
  const lines = await h.config({ op: 'lines', areaId: '740000003' });
  assert.ok(lines.lines.some((l) => l.key === 'B8|Lindängen'));
  assert.deepEqual(lines.platforms, ['1b', 'A', 'C']);

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const live = P.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.equal(live.status, P.STATUS.OK);
  assert.ok(live.rows.length >= 2, 'board has rows');
  assert.ok(live.rows.every((r) => r.line === '8'));
});

test('bad key reported to watch as BAD_KEY board status', async () => {
  const h = harness();
  h.setHttp('badkey');
  await h.config({ op: 'save', apiKey: 'nope', settings: { stops: [{ areaId: '1', name: 'X' }] } });
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const b = P.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.equal(b.status, P.STATUS.BAD_KEY);
  assert.equal(b.rows.length, 0);
});

test('key configured but no stops -> NO_STOPS error', async () => {
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [] } });
  await h.tick();
  assert.ok(h.sent.some((m) => m.TYPE === P.TYPE.ERROR && m.DATA === String(P.STATUS.NO_STOPS)));
});

test('settings page sees key status: hint, last result, removal', async () => {
  const h = harness();
  let info = await h.config({ op: 'get' });
  assert.equal(info.hasKey, false);
  assert.equal(info.lastApi, null);

  info = await h.config({ op: 'save', apiKey: 'abcdefgh1234', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  assert.equal(info.keyHint, '…1234');
  assert.equal(info.lastApi, null, 'new key starts untested');
  assert.ok(!JSON.stringify(info).includes('abcdefgh'), 'only the last 4 chars are exposed');

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  info = await h.config({ op: 'get' });
  assert.equal(info.lastApi.ok, true, 'watch refresh is recorded as a successful use');

  h.setHttp('badkey');
  const t = await h.config({ op: 'testKey' });
  assert.equal(t.ok, false);
  assert.equal(t.code, P.STATUS.BAD_KEY);
  info = await h.config({ op: 'get' });
  assert.deepEqual([info.lastApi.ok, info.lastApi.code], [false, P.STATUS.BAD_KEY]);

  info = await h.config({ op: 'removeKey' });
  assert.equal(info.hasKey, false);
  assert.equal(info.keyHint, '');
  assert.equal(info.lastApi, null);
});

test('vehicle tracking: board -> REQ_VEHICLE -> VEHICLE with route and position', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  const lastVehicle = () => W.decodeVehicle(h.sent.filter((m) => m.TYPE === P.TYPE.VEHICLE).at(-1).DATA);

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_VEHICLE, DATA: '0\x1f1002\x1f0' } });
  await h.tick();
  assert.equal(lastVehicle().status, P.STATUS.NO_RT_KEY, 'no tracking key yet');

  const info = await h.config({ op: 'save', rtKey: 'rt-secret-9999', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  assert.deepEqual([info.rt.hasKey, info.rt.keyHint], [true, '…9999']);
  await h.tick();
  const stopsMsg = h.sent.filter((m) => m.TYPE === P.TYPE.STOPS).at(-1);
  assert.equal(W.decodeStops(stopsMsg.DATA).tracking, true, 'watch told tracking is available');

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const board = W.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.ok(board.rows.some((r) => r.tripId === '1002'), 'board rows carry trip ids');

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_VEHICLE, DATA: '0\x1f1002\x1f0' } });
  await h.tick();
  const v = lastVehicle();
  assert.equal(v.status, P.STATUS.OK);
  assert.equal(v.myName, 'Centralstation');
  assert.equal(v.stopsAway, 2);	// Anna Lindhs plats, then Malmö C
  assert.ok(v.meters > 400 && v.meters < 1000, `meters ${v.meters}`);
  assert.equal(v.bearing, 120);
  assert.ok(pts(v).length >= 3 && pts(v).some((q) => q.flags & W.POINT.MINE));
  assert.ok(h.requests.some((u) => u.includes('/trips/1002/2026-12-27') || u.includes('/trips/1002/')), 'trip details fetched');
  assert.equal((await h.config({ op: 'get' })).rt.lastApi.ok, true);

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_VEHICLE, DATA: '0\x1f1003\x1f0' } });
  await h.tick();
  assert.equal(lastVehicle().status, P.STATUS.NO_VEHICLE, 'trip without a vehicle');
});

test('vehicle tracking: runtime without binary XHR reports NO_BINARY', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', rtKey: 'rt', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  h.setHttp('nobinary');
  const t = await h.config({ op: 'testRtKey' });
  assert.equal(t.code, P.STATUS.NO_BINARY);
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_VEHICLE, DATA: '0\x1f1002\x1f0' } });
  await h.tick();
  assert.equal(W.decodeVehicle(h.sent.filter((m) => m.TYPE === P.TYPE.VEHICLE).at(-1).DATA).status, P.STATUS.NO_BINARY);
});

test('stops summary: next two, then last departure after one leaves; one backfill request', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  const lastSummary = () => W.decodeSummary(h.sent.filter((m) => m.TYPE === P.TYPE.SUMMARY).at(-1).DATA)[0];
  try {
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_SUMMARY, DATA: '' } });
    await h.tick();
    const backfills = () => h.requests.filter((u) => u.includes('/departures/740000003/'));
    assert.equal(backfills().length, 1);
    assert.ok(backfills()[0].includes('2026-12-27T09%3A30'), backfills()[0]);
    let s = lastSummary();
    assert.equal(s.last, null);
    assert.deepEqual(s.next.map((d) => d.line), ['6', '8'], 'cancelled line 3 skipped');

    Date.now = () => FIXED_NOW + 9 * 60000;	// line 8 (10:08) has left
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_SUMMARY, DATA: '' } });
    await h.tick();
    s = lastSummary();
    assert.equal(s.last.line, '8');
    assert.deepEqual(s.next.map((d) => d.line), ['1', 'Påg']);
    assert.equal(s.next[1].mode, 'T');
    assert.equal(backfills().length, 1, 'no second backfill');
  } finally {
    Date.now = () => FIXED_NOW;
  }
});

test('stops summary: a window of 8 entries from the first row the watch shows', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  const area = (i) => String(740000100 + i);
  const stops = Array.from({ length: 12 }, (_, i) => ({ areaId: area(i), name: 'Stop ' + i }));
  await h.config({ op: 'save', apiKey: 'k', settings: { stops } });
  const ask = async (data) => {
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_SUMMARY, DATA: data } });
    await h.tick();
    return Object.keys(W.decodeSummary(h.sent.filter((m) => m.TYPE === P.TYPE.SUMMARY).at(-1).DATA)).map(Number);
  };
  const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
  assert.deepEqual(await ask('9'), range(4, 12), 'pulled back so the window ends at the last entry');
  assert.ok(h.requests.some((u) => u.includes(area(11))), 'entries in the window are fetched');
  assert.ok(!h.requests.some((u) => [0, 1, 2, 3].some((i) => u.includes(area(i)))), 'entries outside the window are not fetched');
  assert.deepEqual(await ask('2'), range(2, 10));
  assert.deepEqual(await ask(''), range(0, 8), 'older watch builds send no position');
});

test('stops summary in demo mode', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_SUMMARY, DATA: '' } });
  await h.tick();
  const s = W.decodeSummary(h.sent.filter((m) => m.TYPE === P.TYPE.SUMMARY).at(-1).DATA);
  assert.equal(Object.keys(s).length, 3, 'demo trip + two stops');
  assert.ok(s[0].last && s[0].next.length === 2);
  assert.equal(h.requests.length, 0, 'no network in demo');
});

test('board: last departure as a departed first row (configurable), trackable via history', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  const stops = [{ areaId: '740000003', name: 'Malmö C' }];
  await h.config({ op: 'save', apiKey: 'k', rtKey: 'rt', settings: { stops, limit: 2 } });
  const lastBoard = () => W.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  try {
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
    await h.tick();
    assert.ok(h.requests.some((u) => u.includes('/departures/740000003/')), 'board backfills once too');
    assert.deepEqual(lastBoard().rows.map((r) => r.line), ['6', '3'], 'nothing departed yet (board keeps cancelled line 3)');

    Date.now = () => FIXED_NOW + 9 * 60000;	// line 8 (trip 1002, 10:08) has left
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
    await h.tick();
    const b = lastBoard();
    assert.deepEqual(b.rows.map((r) => [r.line, r.departed]), [['8', true], ['1', false], ['Påg', false]], 'last + limit upcoming');
    assert.equal(b.rows[0].tripId, '1002');

    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_VEHICLE, DATA: '0\x1f1002\x1f0' } });
    await h.tick();
    const v = W.decodeVehicle(h.sent.filter((m) => m.TYPE === P.TYPE.VEHICLE).at(-1).DATA);
    assert.equal(v.status, P.STATUS.OK, 'departed trip found via history');

    await h.config({ op: 'save', settings: { stops, limit: 2, showLast: false } });
    h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
    await h.tick();
    assert.ok(lastBoard().rows.every((r) => !r.departed), 'setting off: no departed row');
  } finally {
    Date.now = () => FIXED_NOW;
  }
});

test('trip arrivals: remaining stops from my stop with expected times (normal API key only)', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const V = require('../src/pkjs/vehicles');
  const tripStops = V.tripStops(JSON.parse(tripFixture));
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_TRIP, DATA: '0\x1f1002' } });
  await h.tick();
  const lastTrip = () => W.decodeTrip(h.sent.filter((m) => m.TYPE === P.TYPE.TRIP).at(-1).DATA);
  const t = lastTrip();
  assert.equal(t.status, P.STATUS.OK);
  assert.equal(stopsOf(t).length, 17, 'Malmö C (call 6) to Lindängen (call 22)');
  assert.deepEqual([stopsOf(t)[0].name, stopsOf(t)[0].mine], ['Centralstation', true]);
  assert.equal(stopsOf(t)[0].t, tripStops[6].dep, 'my stop: departure time');
  assert.equal(stopsOf(t)[4].name, 'Triangeln');
  assert.equal(stopsOf(t)[4].t, tripStops[10].arr, 'others: expected arrival');
  assert.equal(stopsOf(t).at(-1).name, 'Lindängen');
  assert.ok(stopsOf(t).every((s) => s.rt));

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_TRIP, DATA: '0\x1fnope' } });
  await h.tick();
  assert.equal(lastTrip().status, P.STATUS.NO_TRIP);
});

test('trip encoding stays within budget on very long routes and keeps the end of the line', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const stops = Array.from({ length: 90 }, (_, i) => ({ name: `Hållplatsen Östra Ängsvägen ${i}`, t: 1798362000 + i * 120, rt: true, mine: i === 0 }));
  stops[89].name = 'Ändhållplats';
  const data = P.encodeTrip({ tripId: 'x', status: 0, fetchedAt: 1, stops });
  assert.ok(P.utf8Len(data) <= P.TRIP_BUDGET, `${P.utf8Len(data)} bytes`);
  const d = W.decodeTrip(data);
  assert.ok(stopsOf(d).length > 25 && stopsOf(d).length < 90, `${stopsOf(d).length} stops`);
  assert.ok(stopsOf(d).every((s) => s.name.length <= 16));
  assert.equal(stopsOf(d)[1].name, 'Hållplatsen Öst.', 'stops next to mine are kept');
  assert.equal(stopsOf(d)[0].mine, true);
  assert.deepEqual([stopsOf(d).at(-1).name, stopsOf(d).at(-1).t], ['Ändhållplats', 1798362000 + 89 * 120]);
});

test('trip arrivals: other favourite stops on the route are flagged (default destination)', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  // Commute pair: Malmö C and Triangeln (on line 8's route, 4 stops later).
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }, { areaId: '740001587', name: 'Triangeln' }] } });
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_TRIP, DATA: '0\x1f1002' } });
  await h.tick();
  const t = W.decodeTrip(h.sent.filter((m) => m.TYPE === P.TYPE.TRIP).at(-1).DATA);
  const favs = [];
  for (let i = 0; i < t.n; i++) if (t.fl[i] & W.TRIP_STOP.FAV) favs.push(t.names[i]);
  assert.deepEqual(favs, ['Triangeln'], 'only Triangeln; my own stop is never flagged');
});

test('trip entry: board shows only departures reaching the destination, with arrival; listed first', async () => {
  const W = await import('../src/embeddedjs/lib/protocol.js');
  const h = harness();
  const C = { areaId: '740000003', name: 'Malmö C' }, T = { areaId: '740001587', name: 'Malmö Triangeln' };
  await h.config({ op: 'save', apiKey: 'k', rtKey: 'rt', settings: { stops: [C, T], trips: [{ from: C, to: T }], showLast: false } });
  await h.tick();
  const st = W.decodeStops(h.sent.filter((m) => m.TYPE === P.TYPE.STOPS).at(-1).DATA);
  assert.deepEqual(st.stops, ['Malmö C → Triangeln', 'Malmö C', 'Malmö Triangeln']);
  assert.equal(st.trips, true, 'watch titles the list "Trips"');

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const b = W.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.equal(b.stopName, 'Malmö C → Triangeln');
  assert.deepEqual(b.rows.map((r) => [r.line, r.tripId]), [['8', '1002']], 'only line 8 gets there');
  assert.equal(b.rows[0].arr, stockholmToEpoch('2026-12-27T10:18:00'));
  assert.ok(h.requests.some((u) => u.includes('/arrivals/740001587?')), 'arrivals at the destination');
  assert.ok(h.requests.some((u) => u.includes('/arrivals/740001587/')), 'plus the later window');

  // Arrivals list for this trip: only the trip destination is the default (favourite) destination.
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_TRIP, DATA: '0\x1f1002' } });
  await h.tick();
  const t = W.decodeTrip(h.sent.filter((m) => m.TYPE === P.TYPE.TRIP).at(-1).DATA);
  const favs = [];
  for (let i = 0; i < t.n; i++) if (t.fl[i] & W.TRIP_STOP.FAV) favs.push(t.names[i]);
  assert.deepEqual(favs, ['Triangeln']);

  // Stop entry (index 1) still shows every departure.
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '1' } });
  await h.tick();
  assert.ok(W.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA).rows.length > 1);
});
