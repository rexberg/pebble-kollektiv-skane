// Vehicle tracking on the phone: GTFS-RT VehiclePositions source (cached, throttled) and the
// geometry that turns a trip's stops + a vehicle position into a few watch-pixel points.
var gtfsrt = require('./gtfsrt');
var STATUS = require('./protocol').STATUS;
var toEpoch = require('./time').stockholmToEpoch;

var FEED_URL = 'https://opendata.samtrafiken.se/gtfs-rt/skane/VehiclePositions.pb';

function err(code, message) { var e = new Error(message || String(code)); e.code = code; return e; }

// opts: {http(url) -> Promise<{status, body: ArrayBuffer|null}>, getKey(), now(), onResult(r), minAgeMs}
function createVehicleSource(opts) {
  var now = opts.now || function () { return Date.now(); };
  var minAgeMs = opts.minAgeMs != null ? opts.minAgeMs : 10000;
  var cache = null, inflight = null, backoff = { until: 0, delay: 0 };

  function report(ok, code) { if (opts.onResult) opts.onResult({ ok: ok, code: code, at: now() }); }
  function bump(code) {
    backoff.delay = backoff.delay ? Math.min(backoff.delay * 2, 300000) : 30000;
    backoff.until = now() + backoff.delay;
    backoff.code = code;
  }

  function fetchFeed() {
    var key = opts.getKey();
    if (!key) return Promise.reject(err(STATUS.NO_RT_KEY, 'no GTFS-RT key'));
    if (now() < backoff.until) return Promise.reject(err(backoff.code, 'backing off'));
    return opts.http(FEED_URL + '?key=' + encodeURIComponent(key)).then(function (res) {
      if (res.status === 401 || res.status === 403) { report(false, STATUS.BAD_KEY); throw err(STATUS.BAD_KEY); }
      if (res.status === 429 || res.status >= 500) {
        var c = res.status === 429 ? STATUS.QUOTA : STATUS.SERVER;
        report(false, c); bump(c); throw err(c);
      }
      if (res.status < 200 || res.status >= 300) { report(false, STATUS.BAD_DATA); throw err(STATUS.BAD_DATA, 'HTTP ' + res.status); }
      if (!res.body || typeof res.body.byteLength !== 'number') { report(false, STATUS.NO_BINARY); throw err(STATUS.NO_BINARY, 'binary download unsupported'); }
      var list;
      try { list = gtfsrt.vehicles(gtfsrt.decodeFeed(res.body)); }
      catch (e) { report(false, STATUS.BAD_DATA); throw err(STATUS.BAD_DATA, 'decode: ' + e.message); }
      backoff = { until: 0, delay: 0 };
      report(true, 0);
      var byTrip = {};
      list.forEach(function (v) { if (v.tripId) byTrip[v.tripId] = v; });
      return { at: now(), byTrip: byTrip, count: list.length, bytes: res.body.byteLength };
    }, function (e) {
      if (e && e.code) throw e;
      report(false, STATUS.NO_NET); bump(STATUS.NO_NET);
      throw err(STATUS.NO_NET, 'network error');
    });
  }

  return {
    get: function (force) {
      if (!force && cache && now() - cache.at < minAgeMs) return Promise.resolve(cache);
      if (inflight) return inflight;
      inflight = fetchFeed().then(function (r) { cache = r; inflight = null; return r; },
                                  function (e) { inflight = null; throw e; });
      return inflight;
    },
    clear: function () { cache = null; backoff = { until: 0, delay: 0 }; }
  };
}

// XMLHttpRequest transport returning an ArrayBuffer (null if the runtime can't do binary).
function xhrBinary(url) {
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    try { xhr.responseType = 'arraybuffer'; } catch (e) { /* unsupported: detected below */ }
    xhr.timeout = 20000;
    xhr.onload = function () {
      var body = xhr.response;
      resolve({ status: xhr.status, body: body && typeof body.byteLength === 'number' ? body : null });
    };
    xhr.onerror = xhr.ontimeout = function () { reject(new Error('network')); };
    xhr.send();
  });
}

// ---- trip stops ----

// Trafiklab Trips response -> [{name, areaId, id, lat, lon}] in travel order.
function tripStops(json) {
  if (!json || !Array.isArray(json.calls)) throw err(STATUS.BAD_DATA, 'no calls');
  return json.calls.map(function (c) {
    var s = (c && c.stop) || {};
    // Live times where present (actual times once passed), else scheduled. Epoch seconds or null.
    var arr = toEpoch(c.realtimeArrival) || toEpoch(c.scheduledArrival);
    var dep = toEpoch(c.realtimeDeparture) || toEpoch(c.scheduledDeparture);
    return { name: String(s.name || ''), areaId: String(s.area_id || ''), id: String(s.id || ''), lat: +s.lat, lon: +s.lon,
             arr: arr || dep, dep: dep || arr, rt: !!c.is_realtime,
             cancelled: !!(c.arrivalCanceled || c.departureCanceled) };
  }).filter(function (s) { return isFinite(s.lat) && isFinite(s.lon) && (s.lat || s.lon); });
}

// ---- geometry ----

var M_PER_DEG_LAT = 110540;

function projector(lat0) {
  var kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  return function (lat, lon) { return { x: lon * kx, y: -lat * M_PER_DEG_LAT }; };	// metres; y grows south
}

function dist(a, b) { var dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }

// Index of the user's stop in the trip: by area id, else nearest to the departure stop coords.
function findStop(stops, areaId, near) {
  for (var i = 0; i < stops.length; i++) if (areaId && stops[i].areaId === String(areaId)) return i;
  if (near && isFinite(near.lat)) {
    var best = -1, bd = Infinity;
    stops.forEach(function (s, k) {
      var d = Math.abs(s.lat - near.lat) + Math.abs(s.lon - near.lon) * 0.56;
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  }
  return -1;
}

// Where along the stop polyline the vehicle is: continuous progress p (segment index + fraction).
function locate(pts, v) {
  if (pts.length < 2) return { p: 0, off: pts.length ? dist(pts[0], v) : 0 };
  var best = { p: 0, off: Infinity };
  for (var i = 0; i < pts.length - 1; i++) {
    var a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    var t = L2 ? ((v.x - a.x) * dx + (v.y - a.y) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    var d = dist(v, { x: a.x + t * dx, y: a.y + t * dy });
    if (d < best.off - 1) best = { p: i + t, off: d };
  }
  return best;
}

var FLAG = { PASSED: 1, MINE: 2, END: 4 };
// The watch's map screen is its biggest memory user; 200 px can't show more stops apart anyway.
var MAX_POINTS = 40;

// The trip (with its time predictions) is cached for 5 min, but positions arrive every 15 s.
// Compare when the trip predicted the vehicle to be where it is now with the position's timestamp,
// and shift upcoming predictions by the difference: fresh ETAs without refetching the trip.
function timeDrift(stops, p, veh, offRoute, waiting) {
  var seg = Math.floor(p), a = stops[seg], b = stops[seg + 1];
  if (waiting || offRoute > 300 || !veh.ts || !a || !b || a.dep == null || b.arr == null) return 0;
  var expected = a.dep + (b.arr - a.dep) * Math.max(0, Math.min(1, p - seg));
  return Math.round(Math.max(-600, Math.min(1800, veh.ts - expected)));
}

// Drop the city prefix when it's the user's own city ("Malmö Triangeln" -> "Triangeln"), but not
// when little is left ("Lund C" stays). Capped so a 60-stop route still fits one AppMessage.
function shortName(name, city) {
  name = String(name || '');
  if (city && name.indexOf(city + ' ') === 0 && name.length - city.length - 1 >= 4) name = name.slice(city.length + 1);
  return name.length > 22 ? name.slice(0, 21) + '.' : name;
}

// stops: tripStops(); myIdx: index of user's stop; veh: {lat, lon, bearing, ts}
// zoom: 0 = near (vehicle + my stop + 1 stop margin), 1 = whole route
// box: {w, h, pad} in watch pixels. opts.departsIn: seconds until the predicted departure from
// my stop (negative once due). Big stations put stands 100-250 m from the stop coordinate, so time
// decides "at stop" vs "passed" near the stop. Returns everything the watch needs to draw.
function track(stops, myIdx, veh, zoom, box, opts) {
  var departsIn = opts && isFinite(opts.departsIn) ? opts.departsIn : null;
  var n = stops.length;
  var proj = projector(veh.lat);
  var pts = stops.map(function (s) { return proj(s.lat, s.lon); });
  var vp = proj(veh.lat, veh.lon);
  var loc = locate(pts, vp);
  var p = loc.p;
  if (myIdx < 0 || myIdx >= n) myIdx = n - 1;

  var dMine = dist(vp, pts[myIdx]);
  var atStop = dMine < 100 || (departsIn !== null && departsIn > -20 && dMine < 300);
  // Seemingly past my stop long before departure: still finishing its previous trip / layover.
  var waiting = !atStop && p > myIdx && departsIn !== null && departsIn > 120;
  var passed = !atStop && !waiting && p > myIdx;
  // Stops still ahead up to and including mine; 0 = at my stop, -1 = already passed.
  var stopsAway = passed ? -1 : 0;
  if (!atStop && !passed && !waiting) for (var k = 0; k <= myIdx; k++) if (k > p + 1e-6) stopsAway++;
  var meters = 0;
  if (!passed && !atStop && !waiting) {
    var seg = Math.floor(p), frac = p - seg;
    if (seg < n - 1) meters += (1 - frac) * dist(pts[seg], pts[seg + 1]);
    for (var j = seg + 1; j < myIdx; j++) meters += dist(pts[j], pts[j + 1]);
  }

  var from = 0, to = n - 1;
  if (!zoom) {
    from = Math.max(0, Math.min(Math.floor(p), myIdx) - 1);
    to = Math.min(n - 1, Math.max(Math.ceil(p), myIdx) + 1);
  }
  // Fit the window (stops + vehicle) into the box, preserving aspect; at least ~400 m across.
  var minX = vp.x, maxX = vp.x, minY = vp.y, maxY = vp.y;
  for (var i = from; i <= to; i++) {
    minX = Math.min(minX, pts[i].x); maxX = Math.max(maxX, pts[i].x);
    minY = Math.min(minY, pts[i].y); maxY = Math.max(maxY, pts[i].y);
  }
  var span = Math.max(maxX - minX, (maxY - minY) * box.w / box.h, 400);
  var scale = (box.w - 2 * box.pad) / span;
  scale = Math.min(scale, (box.h - 2 * box.pad) / Math.max(maxY - minY, 1));
  var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  function px(q) { return { x: Math.round(box.w / 2 + (q.x - cx) * scale), y: Math.round(box.h / 2 + (q.y - cy) * scale) }; }

  var idx = [];
  for (var s = from; s <= to; s++) idx.push(s);
  if (idx.length > MAX_POINTS) {	// watch memory: thin out, but keep ends and my stop
    var step = Math.ceil(idx.length / MAX_POINTS);
    idx = idx.filter(function (k, ii) { return ii % step === 0 || k === myIdx || k === from || k === to; });
  }
  var city = String(stops[myIdx].name || '').split(' ')[0];
  var drift = timeDrift(stops, p, veh, loc.off, waiting);
  var points = idx.map(function (k) {
    var q = px(pts[k]), s = stops[k], passedK = k < p - 1e-6;
    // Passed: when it left (the trip's live/actual time). Ahead: predicted arrival + drift, except
    // my stop, which uses departure like the board does (they differ at timed stops / layovers).
    var ahead = k === myIdx ? s.dep : s.arr;
    var t = passedK ? s.dep : (ahead != null ? ahead + drift : null);
    return { x: q.x, y: q.y, k: k, name: shortName(s.name, city), t: t || null,
             flags: (k < p - 1e-6 ? FLAG.PASSED : 0) | (k === myIdx ? FLAG.MINE : 0) | (k === 0 || k === n - 1 ? FLAG.END : 0) };
  });
  var v = px(vp);
  var next = Math.min(n - 1, Math.floor(p + 1e-6) + 1);	// first stop ahead of the vehicle
  return {
    points: points, vx: v.x, vy: v.y,
    bearing: isFinite(veh.bearing) ? Math.round(veh.bearing) : -1,
    stopsAway: stopsAway, meters: Math.round(meters), passed: passed, atStop: atStop, waiting: waiting,
    nextName: shortName(stops[next] && stops[next].name, city), myName: shortName(stops[myIdx].name, city), myK: myIdx,
    offRoute: Math.round(loc.off), drift: drift
  };
}

module.exports = {
  createVehicleSource: createVehicleSource, xhrBinary: xhrBinary,
  tripStops: tripStops, findStop: findStop, track: track, shortName: shortName, FLAG: FLAG, MAX_POINTS: MAX_POINTS
};
