// Phone side: owns settings, talks to Trafiklab, sends compact boards to the watch.
var P = require('./protocol');
var settings = require('./settings');
var deps = require('./departures');
var trafiklab = require('./trafiklab');
var vehicles = require('./vehicles');
var history = require('./history');
var trips = require('./trips');
var epochToStockholm = require('./time').epochToStockholm;

var store = localStorage;
var LAST_API = 'lastApi';
var client = trafiklab.createClient({
  http: trafiklab.xhrTransport,
  getKey: function () { return settings.getApiKey(store); },
  onResult: function (r) { store.setItem(LAST_API, JSON.stringify(r)); }
});

var LAST_RT = 'lastRtApi';
var vehicleSource = vehicles.createVehicleSource({
  http: vehicles.xhrBinary,
  getKey: function () { return settings.getRtKey(store); },
  onResult: function (r) { store.setItem(LAST_RT, JSON.stringify(r)); }
});

function readJson(k) {
  try { return JSON.parse(store.getItem(k) || 'null'); } catch (e) { return null; }
}

// What the settings page shows about the keys: saved?, which one, and does it work.
function keyInfo() {
  return {
    hasKey: !!settings.getApiKey(store), keyHint: settings.keyHint(store), lastApi: readJson(LAST_API),
    rt: { hasKey: !!settings.getRtKey(store), keyHint: settings.keyHint(store, 'rt'), lastApi: readJson(LAST_RT) }
  };
}

function resetKeyState() {
  store.setItem(LAST_API, 'null');
  client.clear();
}

function resetRtKeyState() {
  store.setItem(LAST_RT, 'null');
  vehicleSource.clear();
}

// ---- outgoing AppMessage queue (one in flight at a time) ----
var queue = [];
var sending = false;

function send(type, data) {
  var msg = { TYPE: type, VER: P.VER, DATA: data };
  // Collapse duplicates of the same kind that are still waiting.
  queue = queue.filter(function (m) { return !(m.TYPE === type && m.DATA.split('\x1f')[0] === data.split('\x1f')[0]); });
  queue.push(msg);
  pump();
}

function pump() {
  if (sending || !queue.length) return;
  sending = true;
  var msg = queue.shift();
  var tries = 0;
  (function attempt() {
    Pebble.sendAppMessage(msg, function () {
      sending = false; pump();
    }, function () {
      if (++tries < 3) return setTimeout(attempt, 500 * tries);
      sending = false; pump();
    });
  })();
}

// ---- state pushed to watch ----
function current() { return settings.load(store); }

function isDemo(s) { return s.demo && !settings.getApiKey(store); }

// What the watch lists: trips first, then stops (settings.entries). Demo: one trip + two stops.
function demoEntries() {
  return [{ kind: 'trip', name: 'Malmö C → Triangeln', key: 'demo-trip' }, { kind: 'stop', name: 'Malmö C', key: 'demo-a' },
          { kind: 'stop', name: 'Triangeln', key: 'demo-b' }];
}
function currentEntries(s) { return isDemo(s) ? demoEntries() : settings.entries(s); }

function sendStops() {
  var s = current();
  var list = currentEntries(s);
  var trips = list.some(function (e) { return e.kind === 'trip'; });
  var flags = (s.autoOpenFirst ? P.PREF.AUTO_OPEN : 0) | (s.showPlatform ? P.PREF.SHOW_PLATFORM : 0) |
              (s.showDelay ? P.PREF.SHOW_DELAY : 0) | (isDemo(s) ? P.PREF.DEMO : 0) |
              (isDemo(s) || settings.getRtKey(store) ? P.PREF.TRACKING : 0) | (trips ? P.PREF.TRIPS : 0);
  send(P.TYPE.STOPS, P.encodeStops({ refreshSec: s.refreshSec, flags: flags }, list));
  if (!isDemo(s)) {
    if (!settings.getApiKey(store)) sendError(P.STATUS.NO_KEY);
    else if (!list.length) sendError(P.STATUS.NO_STOPS);
  }
}

function sendError(status) {
  send(P.TYPE.ERROR, String(status));
}

function nowSec() { return Math.floor(Date.now() / 1000); }

function demoBoard(idx) {
  var t = nowSec();
  var m = function (min) { return t + Math.round(min * 60); };
  var rows, last;
  if (idx === 0) {	// trip Malmö C -> Triangeln: only departures that get there, with arrival
    rows = [
      { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(4), pred: m(7), delay: 180, platform: 'C', rt: true, mode: 'B', tripId: 'demo-8', arr: m(17) },
      { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(19), pred: m(19), delay: 0, platform: 'C', rt: true, mode: 'B', arr: m(29) },
      { line: 'Påg', dest: 'Helsingborgs central', sched: m(12), pred: m(12), delay: 0, platform: '', rt: false, mode: 'T', num: '1510', arr: m(15) }
    ].sort(function (a, b) { return a.pred - b.pred; });
    last = { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(-4), pred: m(-3), delay: 60, platform: 'C', rt: true, mode: 'B', departed: true, arr: m(7) };
  } else if (idx === 1) {
    rows = [
      { line: '5', dest: 'Västra hamnen', sched: m(2), pred: m(2), delay: 0, platform: 'D', rt: true, mode: 'B' },
      { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(4), pred: m(7), delay: 180, platform: 'C', rt: true, mode: 'B', tripId: 'demo-8' },
      { line: 'SE8', dest: 'Sjöbo', sched: m(9), pred: m(9), delay: 0, platform: 'H', rt: true, cancelled: true, mode: 'B' },
      { line: 'Påg', dest: 'Helsingborgs central', sched: m(12), pred: m(12), delay: 0, platform: '', rt: false, mode: 'T', num: '1510' },
      { line: 'Øtåg', dest: 'Østerport', sched: m(21), pred: m(22.5), delay: 90, platform: '1b', rt: true, mode: 'T', num: '804' },
      { line: '2', dest: 'Kastanjegården via Gustav Adolfs torg', sched: m(75), pred: m(75), delay: 0, platform: 'C', rt: true, mode: 'B' }
    ];
    last = { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(-4), pred: m(-3), delay: 60, platform: 'C', rt: true, mode: 'B', departed: true };
  } else {
    rows = [
      { line: '5', dest: 'Stenkällan', sched: m(1), pred: m(1), delay: 0, platform: 'B', rt: true, mode: 'B' },
      { line: 'Øtåg', dest: 'Karlskrona', sched: m(6), pred: m(11), delay: 300, platform: '2', rt: true, mode: 'T', num: '802' }
    ];
    last = { line: 'Påg', dest: 'Malmö C', sched: m(-11), pred: m(-11), delay: 0, platform: '1', rt: false, mode: 'T', num: '1077', departed: true };
  }
  if (current().showLast) rows.unshift(last);
  var e = demoEntries()[idx];
  return { stopIdx: idx, stopName: e ? e.name : '?', fetchedAt: t, status: 0, rows: rows };
}

// Last normalized departures per watch entry, so detail/vehicle/trip requests can find a departure.
var lastDeps = {};
var hist = history.createHistory(store);

// Feed the last-departure memory with everything fetched for an entry (after its line filters).
function remember(entry, all, s) {
  var now = nowSec();
  hist.update(entry.key, deps.select(all, entry.stop, { now: now, from: now - 7200, limit: 50, showNoRt: s.showNoRt }), now);
}

// An entry's departures: a stop's, or for a trip those at the origin that reach the destination
// (with their arrival there). The trip's second arrivals window (45 min ahead, cached 5 min) catches
// departures in the second half of the hour; the key moves in 5-min steps so the cache works.
function entryDeps(entry, fromSec) {
  var areaId = entry.stop.areaId;
  var depReq = fromSec ? client.departuresFrom(areaId, epochToStockholm(fromSec)) : client.departures(areaId);
  if (entry.kind !== 'trip') return depReq.then(deps.normalize);
  var toId = entry.to.areaId;
  var later = epochToStockholm(Math.floor((nowSec() + 2700) / 300) * 300);
  return Promise.all([
    depReq,
    fromSec ? client.arrivalsFrom(toId, epochToStockholm(fromSec)) : client.arrivals(toId),
    client.arrivalsFrom(toId, later).catch(function () { return null; }),
    fromSec ? client.arrivals(toId).catch(function () { return null; }) : null
  ]).then(function (r) { return trips.match(deps.normalize(r[0]), [r[1], r[2], r[3]]); });
}

function boardFrom(idx, entry, all, fetchedAt, status, s) {
  lastDeps[idx] = { entry: entry, stop: entry.stop, all: all, at: fetchedAt };
  remember(entry, all, s);
  var now = nowSec();
  var rows = deps.select(all, entry.stop, { now: now, limit: s.limit, showNoRt: s.showNoRt });
  var last = s.showLast ? hist.last(entry.key, now) : null;
  if (last) {
    var lk = history.keyOf(last);
    rows = rows.filter(function (d) { return history.keyOf(d) !== lk; });	// just left: show it once, as departed
    rows.unshift(Object.assign({}, last, { departed: true }));
  }
  return { stopIdx: idx, stopName: entry.name, fetchedAt: fetchedAt, status: status, rows: rows };
}

function sendBoard(idx) {
  var s = current();
  if (isDemo(s)) {
    if (demoEntries()[idx]) send(P.TYPE.BOARD, P.encodeBoard(demoBoard(idx)));
    return;
  }
  var entry = currentEntries(s)[idx];
  if (!entry) return sendStops();
  backfillOnce(entry, s).then(function () { return entryDeps(entry); }).then(function (all) {
    var c = client.cached(entry.stop.areaId);
    send(P.TYPE.BOARD, P.encodeBoard(boardFrom(idx, entry, all, Math.floor((c ? c.at : Date.now()) / 1000), P.STATUS.OK, s)));
  }, function (err) {
    var code = err.code || P.STATUS.SERVER;
    console.log('departures failed: ' + code + ' ' + err.message);
    var prev = lastDeps[idx];
    var board = prev && prev.entry.key === entry.key
      ? boardFrom(idx, entry, prev.all, prev.at, code, s)
      : { stopIdx: idx, stopName: entry.name, fetchedAt: 0, status: code, rows: [] };
    send(P.TYPE.BOARD, P.encodeBoard(board));
  });
}

// ---- root list summary: last departure + next two per entry ----
// The watch asks with the first row it shows; previews go to a window of SUMMARY_MAX_STOPS entries
// from there (pulled back so it never runs past the end). Bounds API calls: one refresh per
// entry in the window per minute while the list is open.
var SUMMARY_MAX_STOPS = 8;

function summaryWindow(first, n) {
  var start = Math.max(0, Math.min(first || 0, n - SUMMARY_MAX_STOPS));
  return { start: start, end: Math.min(n, start + SUMMARY_MAX_STOPS) };
}

function demoSummary() {
  var t = nowSec(), m = function (min) { return t + Math.round(min * 60); };
  return [
    { idx: 0, last: { line: '8', mode: 'B', pred: m(-3), rt: true }, next: [{ line: '8', mode: 'B', pred: m(7), rt: true }, { line: 'Påg', mode: 'T', pred: m(12), rt: false }] },
    { idx: 1, last: { line: '8', mode: 'B', pred: m(-3), rt: true }, next: [{ line: '5', mode: 'B', pred: m(2), rt: true }, { line: '8', mode: 'B', pred: m(7), rt: true }] },
    { idx: 2, last: { line: 'Påg', mode: 'T', pred: m(-11), rt: false }, next: [{ line: '5', mode: 'B', pred: m(1), rt: true }, { line: 'Øtåg', mode: 'T', pred: m(11), rt: true }] }
  ];
}

function summaryFor(idx, entry, all, s) {
  var now = nowSec();
  var last = s.showLast ? hist.last(entry.key, now) : null;
  var lastKey = last && history.keyOf(last);
  var next = deps.select(all, entry.stop, { now: now, limit: 6, showNoRt: s.showNoRt }).filter(function (d) {
    return !d.cancelled && history.keyOf(d) !== lastKey;
  });
  return { idx: idx, last: last, next: next.slice(0, 2) };
}

// First time this session with nothing remembered: one fetch starting 30 min back.
function backfillOnce(entry, s) {
  if (!s.showLast || !hist.needsBackfill(entry.key, nowSec())) return Promise.resolve();
  return entryDeps(entry, nowSec() - 1800).then(function (all) { remember(entry, all, s); },
    function (e) { console.log('backfill failed: ' + (e && e.code)); });
}

function entrySummary(idx, entry, s) {
  return backfillOnce(entry, s).then(function () { return entryDeps(entry); }).then(function (all) {
    lastDeps[idx] = { entry: entry, stop: entry.stop, all: all, at: nowSec() };
    remember(entry, all, s);
    return summaryFor(idx, entry, all, s);
  }, function () {
    var prev = lastDeps[idx];	// keep showing what we have (countdowns run on the watch)
    return summaryFor(idx, entry, prev && prev.entry.key === entry.key ? prev.all : [], s);
  });
}

function sendSummary(first) {
  var s = current();
  if (isDemo(s)) return send(P.TYPE.SUMMARY, P.encodeSummary(demoSummary()));
  if (!settings.getApiKey(store)) return;
  var all = currentEntries(s), w = summaryWindow(first, all.length);
  var list = all.slice(w.start, w.end);
  Promise.all(list.map(function (entry, k) { return entrySummary(w.start + k, entry, s); })).then(function (out) {
    if (out.length) send(P.TYPE.SUMMARY, P.encodeSummary(out));
  });
}

// A departure on board idx by trip id: current data, else the departed row from history.
function findDep(idx, tripId) {
  var cached = lastDeps[idx];
  if (!cached || !tripId) return null;
  var dep = cached.all.filter(function (d) { return d.tripId === tripId; })[0];
  if (!dep) {
    var l = hist.last(cached.entry.key, nowSec());
    if (l && l.tripId === tripId) dep = l;
  }
  return dep || null;
}

// ---- trip: remaining stops with expected arrival times ----
function demoTrip(tripId) {
  if (tripId !== 'demo-8') return null;
  var t = nowSec(), m = function (min) { return t + Math.round(min * 60); };
  var names = ['Centralstation', 'Djäknegatan', 'Gustav Adolfs torg', 'Davidshall', 'Triangeln', 'Södervärn',
               'Möllevångstorget', 'Nobeltorget', 'Lindängen'];
  return names.map(function (n, i) { return { name: n, t: m(7 + i * 2.5), rt: true, mine: i === 0, fav: n === 'Triangeln' }; });
}

function sendTrip(idx, tripId) {
  var reply = function (status, stops) {
    send(P.TYPE.TRIP, P.encodeTrip({ tripId: tripId, status: status, fetchedAt: nowSec(), stops: stops || [] }));
  };
  if (isDemo(current())) { var d = demoTrip(tripId); return d ? reply(P.STATUS.OK, d) : reply(P.STATUS.NO_TRIP); }
  var dep = findDep(idx, tripId);
  if (!dep || !dep.startDate) return reply(P.STATUS.NO_TRIP);
  client.trip(tripId, dep.startDate, 60000).then(function (json) {
    var stops = vehicles.tripStops(json);
    var my = vehicles.findStop(stops, lastDeps[idx].stop.areaId, { lat: dep.stopLat, lon: dep.stopLon });
    if (my < 0) return reply(P.STATUS.NO_TRIP);
    var city = String(stops[my].name || '').split(' ')[0];
    // Other stops from the settings (e.g. the other end of a commute) become the default destination.
    // For a trip entry only its destination; for a stop, all the other stops in the settings.
    var favs = {}, entry = lastDeps[idx].entry;
    if (entry.kind === 'trip') favs[String(entry.to.areaId)] = 1;
    else current().stops.forEach(function (f) { if (f.areaId) favs[String(f.areaId)] = 1; });
    reply(P.STATUS.OK, stops.slice(my).map(function (s, i) {
      return { name: vehicles.shortName(s.name, city), t: i === 0 ? s.dep : s.arr, rt: s.rt, cancelled: s.cancelled,
               mine: i === 0, fav: i > 0 && !!favs[s.areaId] };
    }));
  }).catch(function (e) {
    console.log('trip failed: ' + (e && e.code) + ' ' + (e && e.message));
    reply(e && e.code && e.code !== P.STATUS.BAD_DATA ? e.code : P.STATUS.NO_TRIP);
  });
}

// ---- vehicle tracking ----
var MAP_BOX = { w: 200, h: 154, pad: 14 };	// watch map area below the header, above the status bar

// Demo: a bus on the real line 8 stretch Fullriggaren -> Malmö C, moving one stop every ~40 s.
var DEMO_ROUTE = [['Malmö Fullriggaren', 55.61818, 12.98182], ['Malmö Scaniabadet', 55.61605, 12.97579],
  ['Malmö Turning Torso', 55.61215, 12.97748], ['Malmö Kockum Fritid', 55.60847, 12.97839],
  ['Malmö Skeppsgatan', 55.60717, 12.98304], ['Malmö Anna Lindhs plats', 55.60867, 12.99543],
  ['Malmö Centralstation', 55.60878, 13.00022], ['Malmö Djäknegatan', 55.60676, 13.00446],
  ['Malmö Gustav Adolfs torg', 55.60248, 12.99975]].map(function (r) { return { name: r[0], lat: r[1], lon: r[2] }; });

function demoVehicle(zoom) {
  var p = (Date.now() / 40000) % 6.3;	// loops from Fullriggaren to just past Malmö C
  var i = Math.floor(p), f = p - i, a = DEMO_ROUTE[i], b = DEMO_ROUTE[i + 1];
  var veh = { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
  veh.bearing = (Math.atan2((b.lon - a.lon) * 0.566, b.lat - a.lat) * 180 / Math.PI + 360) % 360;
  var now = nowSec();	// pretend 2 min between stops so the stop pop-ups show times
  var route = DEMO_ROUTE.map(function (s, k) { var t = Math.round(now + (k - p) * 120); return Object.assign({ arr: t, dep: t }, s); });
  return vehicles.track(route, 6, veh, zoom, MAP_BOX);
}

function sendVehicle(idx, tripId, zoom) {
  var reply = function (status, extra) {
    send(P.TYPE.VEHICLE, P.encodeVehicle(Object.assign({ tripId: tripId, status: status, zoom: zoom, fetchedAt: nowSec() }, extra || {})));
  };
  if (isDemo(current())) {
    return tripId === 'demo-8' ? reply(P.STATUS.OK, { posTs: nowSec() - 3, t: demoVehicle(zoom) }) : reply(P.STATUS.NO_VEHICLE);
  }
  if (!settings.getRtKey(store)) return reply(P.STATUS.NO_RT_KEY);
  var cached = lastDeps[idx];
  var dep = findDep(idx, tripId);
  if (!dep || !dep.startDate) return reply(P.STATUS.NO_VEHICLE);
  Promise.all([vehicleSource.get(), client.trip(tripId, dep.startDate)]).then(function (r) {
    var feed = r[0], veh = feed.byTrip[tripId];
    if (!veh) return reply(P.STATUS.NO_VEHICLE, { fetchedAt: Math.floor(feed.at / 1000) });
    var stops = vehicles.tripStops(r[1]);
    if (stops.length < 2) return reply(P.STATUS.NO_VEHICLE);
    var my = vehicles.findStop(stops, cached.stop.areaId, { lat: dep.stopLat, lon: dep.stopLon });
    var t = vehicles.track(stops, my, veh, zoom, MAP_BOX, { departsIn: dep.pred - nowSec() });
    reply(P.STATUS.OK, { posTs: veh.ts, fetchedAt: Math.floor(feed.at / 1000), t: t });
  }).catch(function (e) {
    console.log('vehicle failed: ' + (e && e.code) + ' ' + (e && e.message));
    reply((e && e.code) || P.STATUS.SERVER);
  });
}

// ---- watch messages ----
Pebble.addEventListener('ready', function () {
  console.log('pkjs ready');
  sendStops();
});

Pebble.addEventListener('appmessage', function (e) {
  var p = e.payload || {};
  var type = p.TYPE;
  if (type === P.TYPE.REQ_STOPS) sendStops();
  else if (type === P.TYPE.REQ_BOARD) sendBoard(parseInt(p.DATA, 10) || 0);
  else if (type === P.TYPE.REQ_SUMMARY) sendSummary(parseInt(p.DATA, 10) || 0);
  else if (type === P.TYPE.REQ_TRIP) {
    var tf = String(p.DATA || '').split('\x1f');
    sendTrip(parseInt(tf[0], 10) || 0, tf[1] || '');
  }
  else if (type === P.TYPE.REQ_VEHICLE) {
    var f = String(p.DATA || '').split('\x1f');
    sendVehicle(parseInt(f[0], 10) || 0, f[1] || '', f[2] === '1' ? 1 : 0);
  }
});

// ---- settings page (bundled configPage) ----
function handleConfig(msg) {
  msg = msg || {};
  var s = current();
  switch (msg.op) {
    case 'get':
      return Promise.resolve(Object.assign({ settings: s }, keyInfo()));
    case 'save':
      if (typeof msg.apiKey === 'string') {
        settings.setApiKey(store, msg.apiKey);
        resetKeyState();
      }
      if (typeof msg.rtKey === 'string') {
        settings.setRtKey(store, msg.rtKey);
        resetRtKeyState();
      }
      var saved = settings.save(store, msg.settings || s);
      if (settings.getApiKey(store) && saved.demo) saved = settings.save(store, Object.assign({}, saved, { demo: false }));
      sendStops();
      return Promise.resolve(Object.assign({ settings: saved }, keyInfo()));
    case 'removeRtKey':
      settings.setRtKey(store, '');
      resetRtKeyState();
      sendStops();
      return Promise.resolve(Object.assign({ settings: current() }, keyInfo()));
    case 'testRtKey':
      return vehicleSource.get(true).then(function () { return keyInfo(); });
    case 'removeKey':
      settings.setApiKey(store, '');
      resetKeyState();
      sendStops();
      return Promise.resolve(Object.assign({ settings: current() }, keyInfo()));
    case 'search':
      return client.searchStops(String(msg.q || '')).then(function (res) {
        return {
          results: (res.stop_groups || []).slice(0, 15).map(function (g) {
            return { areaId: g.id, name: g.name, modes: g.transport_modes || [], type: g.area_type };
          })
        };
      });
    case 'lines':
      return client.departures(String(msg.areaId)).then(function (json) {
        var all = deps.normalize(json);
        var platforms = all.map(function (d) { return d.platform; })
          .filter(function (p, i, a) { return p && a.indexOf(p) === i; }).sort();
        return { lines: deps.servedLines(all), platforms: platforms };
      });
    case 'testKey':
      client.clear();	// force a real request
      return client.searchStops('Malmö').then(function () { return keyInfo(); });
    default:
      return Promise.reject({ code: -1, message: 'unknown op' });
  }
}

Pebble.addEventListener('configmessage', function (e) {
  var msg = e.data || e.message || e.payload;
  if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (x) { msg = {}; } }
  handleConfig(msg).then(function (res) {
    e.respond(Object.assign({ ok: true }, res));
  }, function (err) {
    e.respond({ ok: false, code: err && err.code, error: (err && err.message) || String(err) });
  });
});
