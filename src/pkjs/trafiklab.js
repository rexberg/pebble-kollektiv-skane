// Trafiklab Realtime API client: caching, in-flight dedupe, throttling, backoff,
// and error classification. Transport-agnostic: `http(url)` returns a Promise of
// {status, body}, rejecting only on network failure.
var STATUS = require('./protocol').STATUS;

var BASE = 'https://realtime-api.trafiklab.se/v1';

function ApiError(code, message) {
  var e = new Error(message || code);
  e.code = code;
  return e;
}

function classify(status) {
  if (status === 401 || status === 403) return STATUS.BAD_KEY;
  if (status === 429) return STATUS.QUOTA;
  if (status >= 500) return STATUS.SERVER;
  return STATUS.BAD_DATA;
}

function createClient(opts) {
  var http = opts.http;
  var now = opts.now || function () { return Date.now(); };
  var minAgeMs = opts.minAgeMs != null ? opts.minAgeMs : 15000;
  var perMinute = opts.perMinute || 20; // Bronze allows 25/min; stay below.
  var cache = {};      // url -> {at, data}
  var inflight = {};   // url -> Promise
  var backoff = { until: 0, delay: 0 };
  var recent = [];     // request timestamps for the per-minute guard

  function getKey() { return opts.getKey(); }

  function request(url) {
    var t = now();
    if (t < backoff.until) return Promise.reject(ApiError(backoff.code, 'backing off'));
    recent = recent.filter(function (x) { return t - x < 60000; });
    if (recent.length >= perMinute) return Promise.reject(ApiError(STATUS.QUOTA, 'local rate guard'));
    recent.push(t);
    var report = function (ok, code) { if (opts.onResult) opts.onResult({ ok: ok, code: code, at: now() }); };
    return http(url).then(function (res) {
      if (res.status >= 200 && res.status < 300) {
        backoff = { until: 0, delay: 0 };
        report(true, 0);
        try { return JSON.parse(res.body); } catch (e) { throw ApiError(STATUS.BAD_DATA, 'invalid JSON'); }
      }
      var code = classify(res.status);
      report(false, code);
      if (code === STATUS.QUOTA || code === STATUS.SERVER) bump(code);
      throw ApiError(code, 'HTTP ' + res.status);
    }, function () {
      bump(STATUS.NO_NET);
      report(false, STATUS.NO_NET);
      throw ApiError(STATUS.NO_NET, 'network error');
    });
  }

  function bump(code) {
    backoff.delay = backoff.delay ? Math.min(backoff.delay * 2, 300000) : 30000;
    backoff.until = now() + backoff.delay;
    backoff.code = code;
  }

  // Cached GET: returns cached data if younger than maxAge, dedupes concurrent calls.
  function get(path, maxAgeMs) {
    var key = getKey();
    if (!key) return Promise.reject(ApiError(STATUS.NO_KEY, 'no API key'));
    var url = BASE + path + (path.indexOf('?') < 0 ? '?' : '&') + 'key=' + encodeURIComponent(key);
    var c = cache[path];
    if (c && now() - c.at < maxAgeMs) return Promise.resolve(c.data);
    if (inflight[path]) return inflight[path];
    var p = request(url).then(function (data) {
      cache[path] = { at: now(), data: data };
      delete inflight[path];
      return data;
    }, function (e) {
      delete inflight[path];
      throw e;
    });
    inflight[path] = p;
    return p;
  }

  return {
    departures: function (areaId) {
      return get('/departures/' + encodeURIComponent(areaId), minAgeMs);
    },
    // Arrivals at a stop (for trips: which departures at the origin reach this destination).
    arrivals: function (areaId) {
      return get('/arrivals/' + encodeURIComponent(areaId), minAgeMs);
    },
    arrivalsFrom: function (areaId, localTime) {
      return get('/arrivals/' + encodeURIComponent(areaId) + '/' + encodeURIComponent(localTime), 300000);
    },
    // Departures from a given local start time ("YYYY-MM-DDTHH:mm"), used once per stop to find
    // the last departure; the normal window starts at the current minute.
    departuresFrom: function (areaId, localTime) {
      return get('/departures/' + encodeURIComponent(areaId) + '/' + encodeURIComponent(localTime), 600000);
    },
    // Trip details (Trafiklab Trips, beta): ordered calls with stop coordinates.
    trip: function (tripId, startDate, maxAgeMs) {
      return get('/trips/' + encodeURIComponent(tripId) + '/' + encodeURIComponent(startDate), maxAgeMs || 300000);
    },
    searchStops: function (q) {
      return get('/stops/name/' + encodeURIComponent(q), 3600e3);
    },
    // Last successful payload for a stop, regardless of age (offline fallback).
    cached: function (areaId) {
      var c = cache['/departures/' + encodeURIComponent(areaId)];
      return c ? { at: c.at, data: c.data } : null;
    },
    clear: function () { cache = {}; backoff = { until: 0, delay: 0 }; },
    _backoff: function () { return backoff; }
  };
}

// XMLHttpRequest transport for the PKJS runtime.
function xhrTransport(url) {
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = 15000;
    xhr.onload = function () { resolve({ status: xhr.status, body: xhr.responseText }); };
    xhr.onerror = xhr.ontimeout = function () { reject(new Error('network')); };
    xhr.send();
  });
}

module.exports = { createClient: createClient, xhrTransport: xhrTransport, STATUS: STATUS };
