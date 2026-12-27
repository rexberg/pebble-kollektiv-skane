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
  REQ_STOPS: 10, // watch -> phone
  REQ_BOARD: 11  // watch -> phone, DATA = stop index
};

var STATUS = {
  OK: 0, NO_NET: 1, BAD_KEY: 2, QUOTA: 3, SERVER: 4, BAD_DATA: 5, NO_KEY: 6, NO_STOPS: 7
};

var FLAG = { RT: 1, CANCELLED: 2, HAS_TRIP: 4 };
var PREF = { AUTO_OPEN: 1, SHOW_PLATFORM: 2, SHOW_DELAY: 4, DEMO: 8 };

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
    var flags = (d.rt ? FLAG.RT : 0) | (d.cancelled ? FLAG.CANCELLED : 0) | (d.tripId ? FLAG.HAS_TRIP : 0);
    out.push(rec([d.line, d.dest, d.sched, d.pred, d.delay, d.platform, flags, d.mode, '', d.num || '']));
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
        mode: f[7], num: f[9] || ''
      };
    })
  };
}

module.exports = {
  VER: VER, TYPE: TYPE, STATUS: STATUS, FLAG: FLAG, PREF: PREF,
  encodeStops: encodeStops, encodeBoard: encodeBoard, decodeBoard: decodeBoard
};
