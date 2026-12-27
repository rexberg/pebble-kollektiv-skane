// Normalizes Trafiklab Realtime API departure responses and applies user filters.
// Field semantics verified against live Skånetrafiken responses (see tests/fixtures/*-live.json):
// - route.designation is the line number for buses/trams but the *train number* for trains;
//   trains are identified by route.name ("Pågatåg", "Ø ...") or operator instead.
// - SkåneExpressen regional buses reuse city line numbers (8 vs SkåneExpressen 8) and are
//   recognisable by a "SkåneExpressen " prefix on route.direction.
// - Trips terminating at the queried stop are listed too (destination.id === stop.id).
var stockholmToEpoch = require('./time').stockholmToEpoch;

var SE_PREFIX = /^SkåneExpressen\s+/i;

function str(v) { return v == null ? '' : String(v); }

function destName(route) {
  var d = route.direction;
  if (!d && route.destination && typeof route.destination === 'object') d = route.destination.name;
  else if (!d) d = route.destination;
  return str(d).replace(SE_PREFIX, '');
}

function modeChar(mode) {
  var m = str(mode).toUpperCase();
  return { BUS: 'B', TRAIN: 'T', TRAM: 'S', METRO: 'M', FERRY: 'F', TAXI: 'X' }[m] || (m ? m[0] : '');
}

function trainLabel(route, agency) {
  var name = str(route.name);
  if (/^pågatåg/i.test(name)) return 'Påg';
  if (/^Ø\s/.test(name) || /öresund/i.test(name)) return 'Øtåg';
  var names = [str(agency && agency.name), str(agency && agency.operator)];
  for (var i = 0; i < names.length; i++) {
    if (/^SJ\b/.test(names[i])) return 'SJ';
    if (/^Vy/.test(names[i])) return 'Vy';
  }
  for (var j = 0; j < names.length; j++) {
    if (names[j] && !/^\d+$/.test(names[j])) return names[j].split(/\s+/)[0].slice(0, 6);
  }
  return 'Tåg';
}

function lineLabel(route, agency, mode) {
  if (mode === 'T') return trainLabel(route, agency);
  var des = str(route.designation || route.name);
  return SE_PREFIX.test(str(route.direction)) ? 'SE' + des : des;
}

// Returns Departure[]:
// {line, lineId, dest, sched, pred, delay, rt, cancelled, platform, mode, num, tripId, stopId}
// Robust against any missing optional field; never infers cancellation or delay from missing data.
function normalize(json) {
  if (!json || !Array.isArray(json.departures)) throw new Error('BAD_DATA');
  var out = [];
  json.departures.forEach(function (d) {
    if (!d) return;
    var route = d.route || {};
    var stopId = str(d.stop && d.stop.id);
    var destId = str(route.destination && route.destination.id);
    if (stopId && destId === stopId) return; // terminates here: an arrival, not a departure
    var sched = stockholmToEpoch(d.scheduled);
    if (sched == null) return;
    var rt = d.is_realtime === true;
    var pred = rt ? stockholmToEpoch(d.realtime) : null;
    if (pred == null) pred = sched;
    var delay = rt ? (typeof d.delay === 'number' ? d.delay : pred - sched) : 0;
    var plat = (d.realtime_platform && d.realtime_platform.designation) ||
               (d.scheduled_platform && d.scheduled_platform.designation) || '';
    var mode = modeChar(route.transport_mode);
    var line = lineLabel(route, d.agency, mode);
    out.push({
      line: line,
      lineId: mode + line,
      dest: destName(route),
      sched: sched,
      pred: pred,
      delay: delay,
      rt: rt,
      cancelled: d.canceled === true,
      platform: str(plat),
      mode: mode,
      num: mode === 'T' ? str(route.designation) : '',
      tripId: str(d.trip && d.trip.trip_id),
      startDate: str(d.trip && d.trip.start_date),
      stopId: stopId,
      stopLat: d.stop ? +d.stop.lat : NaN,
      stopLon: d.stop ? +d.stop.lon : NaN
    });
  });
  return out;
}

function dirKey(d) { return d.lineId + '|' + d.dest; }

// stop.lines entries match a lineId (from the picker) or a plain label typed by hand ("8", "Påg").
function lineMatches(d, lines) {
  return lines.indexOf(d.lineId) >= 0 || lines.indexOf(d.line) >= 0;
}

// stop: {lines: 'all'|[lineId|label], directions: 'all'|['lineId|dest'], platform?}
// opts: {now, limit, showNoRt}
function select(deps, stop, opts) {
  var lines = Array.isArray(stop.lines) && stop.lines.length ? stop.lines : null;
  var dirs = Array.isArray(stop.directions) && stop.directions.length ? stop.directions : null;
  var now = opts.now;
  var res = deps.filter(function (d) {
    if (d.pred < (opts.from != null ? opts.from : now - 30)) return false;
    if (lines && !lineMatches(d, lines)) return false;
    // Direction filter only constrains lines that have at least one direction picked.
    if (dirs && dirs.indexOf(dirKey(d)) < 0 && dirs.some(function (k) { return k.indexOf(d.lineId + '|') === 0; })) return false;
    if (stop.platform && d.platform && d.platform !== stop.platform) return false;
    if (opts.showNoRt === false && !d.rt && !d.cancelled) return false;
    return true;
  });
  res.sort(function (a, b) { return a.pred - b.pred || a.sched - b.sched; });
  return res.slice(0, opts.limit || 5);
}

function cmp(a, b) {
  try { return a.localeCompare(b, 'sv', { numeric: true }); } catch (e) { return a < b ? -1 : a > b ? 1 : 0; }
}

// Distinct line/direction combos currently served, for the settings page picker.
function servedLines(deps) {
  var seen = {}, out = [];
  deps.forEach(function (d) {
    var k = dirKey(d);
    if (seen[k]) return;
    seen[k] = 1;
    out.push({ id: d.lineId, line: d.line, dest: d.dest, mode: d.mode, key: k });
  });
  var order = { B: 0, S: 1, T: 2 };
  var rank = function (m) { return m in order ? order[m] : 3; };
  out.sort(function (a, b) {
    return (rank(a.mode) - rank(b.mode)) || cmp(a.line, b.line) || cmp(a.dest, b.dest);
  });
  return out;
}

module.exports = { normalize: normalize, select: select, servedLines: servedLines, dirKey: dirKey };
