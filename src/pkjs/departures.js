// Normalizes Trafiklab Realtime API departure responses and applies user filters.
var stockholmToEpoch = require('./time').stockholmToEpoch;

function str(v) { return v == null ? '' : String(v); }

function destName(route) {
  if (route.direction) return str(route.direction);
  var d = route.destination;
  if (d && typeof d === 'object') return str(d.name);
  return str(d);
}

function modeChar(mode) {
  var m = str(mode).toUpperCase();
  return { BUS: 'B', TRAIN: 'T', TRAM: 'S', METRO: 'M', FERRY: 'F', TAXI: 'X' }[m] || (m ? m[0] : '');
}

// Returns Departure[]: {line, dest, sched, pred, delay, rt, cancelled, platform, mode, tripId, stopId}
// Robust against any missing optional field; never infers cancellation or delay from missing data.
function normalize(json) {
  if (!json || !Array.isArray(json.departures)) throw new Error('BAD_DATA');
  var out = [];
  json.departures.forEach(function (d) {
    if (!d) return;
    var route = d.route || {};
    var sched = stockholmToEpoch(d.scheduled);
    if (sched == null) return;
    var rt = d.is_realtime === true;
    var pred = rt ? stockholmToEpoch(d.realtime) : null;
    if (pred == null) pred = sched;
    var delay = rt ? (typeof d.delay === 'number' ? d.delay : pred - sched) : 0;
    var plat = (d.realtime_platform && d.realtime_platform.designation) ||
               (d.scheduled_platform && d.scheduled_platform.designation) || '';
    out.push({
      line: str(route.designation || route.name),
      dest: destName(route),
      sched: sched,
      pred: pred,
      delay: delay,
      rt: rt,
      cancelled: d.canceled === true,
      platform: str(plat),
      mode: modeChar(route.transport_mode),
      tripId: str(d.trip && d.trip.trip_id),
      stopId: str(d.stop && d.stop.id)
    });
  });
  return out;
}

function dirKey(d) { return d.line + '|' + d.dest; }

// stop: {lines: 'all'|[designation], directions: 'all'|['line|dest'], platform?}
// opts: {now, limit, showNoRt}
function select(deps, stop, opts) {
  var lines = Array.isArray(stop.lines) && stop.lines.length ? stop.lines : null;
  var dirs = Array.isArray(stop.directions) && stop.directions.length ? stop.directions : null;
  var now = opts.now;
  var res = deps.filter(function (d) {
    if (d.pred < now - 30) return false;
    if (lines && lines.indexOf(d.line) < 0) return false;
    // Direction filter only constrains lines that have at least one direction picked.
    if (dirs && dirs.indexOf(dirKey(d)) < 0 && dirs.some(function (k) { return k.indexOf(d.line + '|') === 0; })) return false;
    if (stop.platform && d.platform && d.platform !== stop.platform) return false;
    if (opts.showNoRt === false && !d.rt && !d.cancelled) return false;
    return true;
  });
  res.sort(function (a, b) { return a.pred - b.pred || a.sched - b.sched; });
  return res.slice(0, opts.limit || 5);
}

// Distinct line/direction combos currently served, for the settings page picker.
function servedLines(deps) {
  var seen = {}, out = [];
  deps.forEach(function (d) {
    var k = dirKey(d);
    if (seen[k]) return;
    seen[k] = 1;
    out.push({ line: d.line, dest: d.dest, mode: d.mode, key: k });
  });
  out.sort(function (a, b) {
    return a.line.localeCompare(b.line, 'sv', { numeric: true }) || a.dest.localeCompare(b.dest, 'sv');
  });
  return out;
}

module.exports = { normalize: normalize, select: select, servedLines: servedLines, dirKey: dirKey };
