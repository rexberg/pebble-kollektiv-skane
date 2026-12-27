// Remembers each stop's most recent departure. The departures API window starts at the current
// minute, so a bus that just left is gone from the next response: keep what we saw before and
// promote rows whose time has passed. Persisted so it survives the phone app restarting.
var KEEP_SEC = 90 * 60;	// forget a "last departure" after 90 min
var SEEN = 8;		// upcoming rows remembered per stop

function keyOf(d) { return d.tripId || (d.line + '|' + d.sched); }

// Everything the board row, details screen and vehicle tracking need for a departed row.
function slim(d) {
  return { line: d.line, lineId: d.lineId || '', mode: d.mode, dest: d.dest, sched: d.sched, pred: d.pred,
           delay: d.delay || 0, platform: d.platform || '', num: d.num || '', rt: !!d.rt, cancelled: !!d.cancelled,
           tripId: d.tripId || '', startDate: d.startDate || '', stopLat: d.stopLat, stopLon: d.stopLon, arr: d.arr || 0 };
}

function createHistory(store) {
  var mem = {};
  var backfilled = {};

  function load(id) {
    if (!mem[id]) {
      try { mem[id] = JSON.parse(store.getItem('hist:' + id) || 'null'); } catch (e) { mem[id] = null; }
      mem[id] = mem[id] || { last: null, seen: [] };
    }
    return mem[id];
  }

  return {
    // rows: this stop's departures after the user's line/direction filters, including past ones.
    update: function (id, rows, now) {
      var h = load(id);
      var byKey = {};
      h.seen.forEach(function (d) { byKey[keyOf(d)] = d; });
      rows.forEach(function (d) { byKey[keyOf(d)] = slim(d); });	// fresh data wins
      var last = h.last;
      Object.keys(byKey).forEach(function (k) {
        var d = byKey[k];
        if (d.pred <= now && !d.cancelled && (!last || d.pred > last.pred)) last = d;
      });
      h.last = last;
      h.seen = rows.filter(function (d) { return d.pred > now; }).slice(0, SEEN).map(slim);
      store.setItem('hist:' + id, JSON.stringify(h));
    },
    last: function (id, now) {
      var l = load(id).last;
      return l && now - l.pred < KEEP_SEC ? l : null;
    },
    // True once per stop per session when nothing recent is remembered: worth one extra request.
    needsBackfill: function (id, now) {
      if (backfilled[id] || this.last(id, now)) return false;
      backfilled[id] = true;
      return true;
    }
  };
}

module.exports = { createHistory: createHistory, keyOf: keyOf, KEEP_SEC: KEEP_SEC };
