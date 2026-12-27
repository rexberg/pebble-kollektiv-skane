// Persistent settings on the phone (authoritative copy). `store` is a
// localStorage-compatible object (getItem/setItem).
var SCHEMA = 1;
var KEY = 'settings';
var API_KEY = 'apiKey';
var RT_KEY = 'rtKey';

var DEFAULTS = {
  schemaVersion: SCHEMA,
  stops: [],           // [{areaId, name, platform, enabled, lines:'all'|[], directions:'all'|[]}]
  trips: [],           // [{from: {areaId, name}, to: {areaId, name}, enabled}] - shown first on the watch
  limit: 5,
  refreshSec: 30,
  showNoRt: true,
  showLast: true,      // last departure: greyed first row on the board + in the stops list
  showPlatform: true,
  showDelay: true,
  autoOpenFirst: true,
  demo: true           // demo data until an API key is configured
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function sanitizeStop(s) {
  return {
    areaId: String(s.areaId || ''),
    name: String(s.name || s.areaId || ''),
    platform: s.platform ? String(s.platform) : '',
    enabled: s.enabled !== false,
    lines: Array.isArray(s.lines) ? s.lines.map(String) : 'all',
    directions: Array.isArray(s.directions) ? s.directions.map(String) : 'all'
  };
}

function sanitizeTrip(t) {
  var end = function (e) { return { areaId: String((e && e.areaId) || ''), name: String((e && (e.name || e.areaId)) || '') }; };
  return { from: end(t.from), to: end(t.to), enabled: t.enabled !== false };
}

function sanitize(raw) {
  var s = clone(DEFAULTS);
  if (raw && typeof raw === 'object') {
    Object.keys(DEFAULTS).forEach(function (k) {
      if (raw[k] !== undefined && typeof raw[k] === typeof DEFAULTS[k]) s[k] = raw[k];
    });
    if (Array.isArray(raw.stops)) s.stops = raw.stops.filter(function (x) { return x && x.areaId; }).map(sanitizeStop);
    if (Array.isArray(raw.trips)) s.trips = raw.trips.map(sanitizeTrip).filter(function (t) {
      return t.from.areaId && t.to.areaId && t.from.areaId !== t.to.areaId;
    });
  }
  s.limit = Math.max(1, Math.min(10, Math.round(s.limit)));
  s.refreshSec = Math.max(15, Math.min(600, Math.round(s.refreshSec)));
  s.schemaVersion = SCHEMA;
  return s;
}

function load(store) {
  var raw = null;
  try { raw = JSON.parse(store.getItem(KEY) || 'null'); } catch (e) { raw = null; }
  return sanitize(raw);
}

function save(store, s) {
  var clean = sanitize(s);
  store.setItem(KEY, JSON.stringify(clean));
  return clean;
}

function getApiKey(store) { return store.getItem(API_KEY) || ''; }
function setApiKey(store, k) { store.setItem(API_KEY, String(k || '').trim()); }
// Optional second key: Trafiklab GTFS Regional Realtime, used for vehicle tracking.
function getRtKey(store) { return store.getItem(RT_KEY) || ''; }
function setRtKey(store, k) { store.setItem(RT_KEY, String(k || '').trim()); }

// Last 4 characters only, so the user can recognise which key is saved.
function keyHint(store, which) {
  var k = which === 'rt' ? getRtKey(store) : getApiKey(store);
  return k.length >= 8 ? '…' + k.slice(-4) : (k ? '…' : '');
}

function enabledStops(s) { return s.stops.filter(function (x) { return x.enabled; }); }

// "Malmö Höja" -> "Höja" (the city is implied on a small screen), but "Lund C" stays.
function shortStop(name) {
  var i = String(name).indexOf(' ');
  return i > 0 && name.length - i - 1 >= 4 ? name.slice(i + 1) : String(name);
}

// What the watch lists, in order: enabled trips, then enabled stops. Board/summary/vehicle requests
// use the index into this list. `stop` is where departures are read (a trip's origin, no filters).
function entries(s) {
  var out = [];
  s.trips.forEach(function (t) {
    if (!t.enabled) return;
    // Without the city both ends can read the same ("Centralstation → Centralstation"): then keep it.
    var from = shortStop(t.from.name), to = shortStop(t.to.name);
    if (from === to) { from = t.from.name; to = t.to.name; }
    out.push({ kind: 'trip', name: from + ' → ' + to,
               key: 'trip:' + t.from.areaId + '>' + t.to.areaId,
               stop: { areaId: t.from.areaId, name: t.from.name }, to: t.to });
  });
  enabledStops(s).forEach(function (st) { out.push({ kind: 'stop', name: st.name, key: st.areaId, stop: st }); });
  return out;
}

module.exports = {
  DEFAULTS: DEFAULTS, load: load, save: save, sanitize: sanitize,
  getApiKey: getApiKey, setApiKey: setApiKey, getRtKey: getRtKey, setRtKey: setRtKey, keyHint: keyHint, enabledStops: enabledStops, entries: entries, shortStop: shortStop
};
