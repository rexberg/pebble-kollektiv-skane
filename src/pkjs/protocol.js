// Watch <-> phone message protocol, v1. Mirrored by src/embeddedjs/lib/protocol.js.
// Every AppMessage carries TYPE (int), VER (int), DATA (string).
// DATA is records separated by RS (\x1e), fields separated by FS (\x1f).

var VER = 1;
var FS = '\x1f';
var RS = '\x1e';

var TYPE = {
  STOPS: 1,      // phone -> watch: prefs header + stop list
  BOARD: 2,      // phone -> watch: departures for one stop
  ERROR: 3,      // phone -> watch: global error (status code + text)
  VEHICLE: 4,    // phone -> watch: vehicle position + projected route points
  SUMMARY: 5,    // phone -> watch: per stop: last departure, next two
  TRIP: 6,       // phone -> watch: remaining stops of a trip with expected arrival times
  REQ_STOPS: 10, // watch -> phone
  REQ_BOARD: 11, // watch -> phone, DATA = stop index
  REQ_VEHICLE: 12, // watch -> phone, DATA = stopIdx, tripId, zoom
  REQ_SUMMARY: 13, // watch -> phone
  REQ_TRIP: 14     // watch -> phone, DATA = stopIdx, tripId
};

var STATUS = {
  OK: 0, NO_NET: 1, BAD_KEY: 2, QUOTA: 3, SERVER: 4, BAD_DATA: 5, NO_KEY: 6, NO_STOPS: 7,
  NO_VEHICLE: 8, NO_RT_KEY: 9, NO_BINARY: 10, NO_TRIP: 11
};

var FLAG = { RT: 1, CANCELLED: 2, HAS_TRIP: 4, DEPARTED: 8 };
var PREF = { AUTO_OPEN: 1, SHOW_PLATFORM: 2, SHOW_DELAY: 4, DEMO: 8, TRACKING: 16, TRIPS: 32 };

function clean(v) {
  return String(v == null ? '' : v).replace(/[\x1e\x1f]/g, ' ');
}

function rec(fields) {
  return fields.map(clean).join(FS);
}

// prefs: {refreshSec, flags}; stops: [{name}]
function encodeStops(prefs, stops) {
  var out = [rec([prefs.refreshSec, prefs.flags])];
  stops.forEach(function (s, i) { out.push(rec([i, s.name])); });
  return out.join(RS);
}

// board: {stopIdx, stopName, fetchedAt, status, rows:[normalized departures]}
function encodeBoard(board) {
  var out = [rec([board.stopIdx, board.stopName, board.fetchedAt || 0, board.status || 0])];
  (board.rows || []).forEach(function (d) {
    var flags = (d.rt ? FLAG.RT : 0) | (d.cancelled ? FLAG.CANCELLED : 0) | (d.tripId ? FLAG.HAS_TRIP : 0) |
                (d.departed ? FLAG.DEPARTED : 0);
    out.push(rec([d.line, d.dest, d.sched, d.pred, d.delay, d.platform, flags, d.mode, d.tripId || '', d.num || '', d.arr || '']));
  });
  return out.join(RS);
}

function decodeBoard(data) {
  var recs = String(data).split(RS);
  var h = recs[0].split(FS);
  return {
    stopIdx: +h[0], stopName: h[1], fetchedAt: +h[2], status: +h[3],
    rows: recs.slice(1).filter(Boolean).map(function (r) {
      var f = r.split(FS);
      return {
        line: f[0], dest: f[1], sched: +f[2], pred: +f[3], delay: +f[4], platform: f[5],
        rt: !!(+f[6] & FLAG.RT), cancelled: !!(+f[6] & FLAG.CANCELLED), hasTrip: !!(+f[6] & FLAG.HAS_TRIP),
        mode: f[7], tripId: f[8] || '', num: f[9] || '', arr: +f[10] || 0
      };
    })
  };
}

// v: {tripId, status, posTs, fetchedAt, zoom, t: track() result or null}
function encodeVehicle(v) {
  var t = v.t || { points: [], vx: 0, vy: 0, bearing: -1, stopsAway: 0, meters: 0, passed: false, atStop: false, nextName: '', myName: '' };
  var out = [rec([v.tripId, v.status || 0, v.posTs || 0, v.fetchedAt || 0, v.zoom || 0,
    t.vx, t.vy, t.bearing, t.stopsAway, t.meters, t.passed ? 1 : t.atStop ? 2 : t.waiting ? 3 : 0, t.nextName, t.myName])];
  // Stop times go relative to the position timestamp (short numbers): t = posTs + dt.
  var posTs = v.posTs || 0;
  var pointFields = function (q, i, name) {
    return [q.x, q.y, q.flags, q.k == null ? i : q.k, name, q.t && posTs ? q.t - posTs : ''];
  };
  var names = t.points.map(function (q) { return q.name || ''; });
  // The watch inbox is 2 KB. If needed, drop names furthest (along the route) from my stop first;
  // the watch then shows those stops without a name.
  var order = t.points.map(function (q, i) { return i; }).filter(function (i) { return names[i]; })
    .sort(function (a, b) { return Math.abs(t.points[b].k - t.myK) - Math.abs(t.points[a].k - t.myK); });
  var size = function () {
    return utf8Len(out[0]) + t.points.reduce(function (n, q, i) { return n + utf8Len(rec(pointFields(q, i, names[i]))) + 1; }, 0);
  };
  for (var j = 0, total = size(); total > VEHICLE_BUDGET && j < order.length; j++) {
    total -= utf8Len(names[order[j]]);
    names[order[j]] = '';
  }
  t.points.forEach(function (q, i) { out.push(rec(pointFields(q, i, names[i]))); });
  return out.join(RS);
}

// Bytes of DATA. The watch inbox is 2 KB, but the decoded copy has to fit the watch's 18 KB XS chunk
// heap next to everything else: a stress walkthrough (2026-12-27) crashed with 1.8 KB trips.
var VEHICLE_BUDGET = 1300;
var TRIP_BUDGET = 1100;

function utf8Len(str) {
  var n = 0;
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3;
  }
  return n;
}

var TRIP_FLAG = { RT: 1, CANCELLED: 2, MINE: 4, FAV: 8 };

// trip: {tripId, status, fetchedAt, stops: [{name, t, rt, cancelled, mine}]} from my stop to the end.
// Times relative to the first stop's time. Kept under TRIP_BUDGET: names are shortened to 16
// characters, then stops furthest from mine are dropped (the end of the line is always kept).
function encodeTrip(trip) {
  var stops = trip.stops || [];
  var base = stops.length && stops[0].t ? stops[0].t : 0;
  var build = function (list, cap) {
    return [rec([trip.tripId, trip.status || 0, trip.fetchedAt || 0, base])].concat(list.map(function (s) {
      var name = s.name.length > cap ? s.name.slice(0, cap - 1) + '.' : s.name;
      var flags = (s.rt ? TRIP_FLAG.RT : 0) | (s.cancelled ? TRIP_FLAG.CANCELLED : 0) | (s.mine ? TRIP_FLAG.MINE : 0) |
                  (s.fav ? TRIP_FLAG.FAV : 0);
      return rec([name, s.t && base ? s.t - base : '', flags]);
    })).join(RS);
  };
  var out = build(stops, 22);
  if (utf8Len(out) <= TRIP_BUDGET) return out;
  var list = stops.slice();
  out = build(list, 16);
  while (list.length > 2 && utf8Len(out) > TRIP_BUDGET) {
    list.splice(list.length - 2, 1);	// drop the second-to-last (far from me, the end stays)
    out = build(list, 16);
  }
  return out;
}

// list: [{idx, last, next: [d, d]}]; each departure as line, mode, predEpoch, flags (empty if none).
function encodeSummary(list) {
  var dep = function (d) {
    return d ? [d.line, d.mode || '', d.pred, (d.rt ? FLAG.RT : 0) | (d.cancelled ? FLAG.CANCELLED : 0)] : ['', '', '', ''];
  };
  return list.map(function (x) {
    return rec([x.idx].concat(dep(x.last), dep(x.next[0]), dep(x.next[1])));
  }).join(RS);
}

module.exports = {
  VER: VER, TYPE: TYPE, STATUS: STATUS, FLAG: FLAG, PREF: PREF,
  encodeStops: encodeStops, encodeBoard: encodeBoard, decodeBoard: decodeBoard, encodeVehicle: encodeVehicle, encodeSummary: encodeSummary, encodeTrip: encodeTrip, utf8Len: utf8Len, VEHICLE_BUDGET: VEHICLE_BUDGET, TRIP_BUDGET: TRIP_BUDGET
};
