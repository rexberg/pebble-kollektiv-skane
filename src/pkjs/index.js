// Phone side: owns settings, talks to Trafiklab, sends compact boards to the watch.
var P = require('./protocol');
var settings = require('./settings');
var deps = require('./departures');
var trafiklab = require('./trafiklab');

var store = localStorage;
var LAST_API = 'lastApi';
var client = trafiklab.createClient({
  http: trafiklab.xhrTransport,
  getKey: function () { return settings.getApiKey(store); },
  onResult: function (r) { store.setItem(LAST_API, JSON.stringify(r)); }
});

// What the settings page shows about the key: saved?, which one, and does it work.
function keyInfo() {
  var last = null;
  try { last = JSON.parse(store.getItem(LAST_API) || 'null'); } catch (e) { last = null; }
  return { hasKey: !!settings.getApiKey(store), keyHint: settings.keyHint(store), lastApi: last };
}

function resetKeyState() {
  store.setItem(LAST_API, 'null');
  client.clear();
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

function demoStops() { return [{ name: 'Malmö C' }, { name: 'Triangeln' }]; }

function sendStops() {
  var s = current();
  var stops = isDemo(s) ? demoStops() : settings.enabledStops(s);
  var flags = (s.autoOpenFirst ? P.PREF.AUTO_OPEN : 0) | (s.showPlatform ? P.PREF.SHOW_PLATFORM : 0) |
              (s.showDelay ? P.PREF.SHOW_DELAY : 0) | (isDemo(s) ? P.PREF.DEMO : 0);
  send(P.TYPE.STOPS, P.encodeStops({ refreshSec: s.refreshSec, flags: flags }, stops));
  if (!isDemo(s)) {
    if (!settings.getApiKey(store)) sendError(P.STATUS.NO_KEY);
    else if (!stops.length) sendError(P.STATUS.NO_STOPS);
  }
}

function sendError(status) {
  send(P.TYPE.ERROR, String(status));
}

function nowSec() { return Math.floor(Date.now() / 1000); }

function demoBoard(idx) {
  var t = nowSec();
  var m = function (min) { return t + Math.round(min * 60); };
  var rows = idx === 0 ? [
    { line: '5', dest: 'Västra hamnen', sched: m(2), pred: m(2), delay: 0, platform: 'D', rt: true, mode: 'B' },
    { line: '8', dest: 'Lindängen via Gustav Adolfs torg', sched: m(4), pred: m(7), delay: 180, platform: 'C', rt: true, mode: 'B' },
    { line: 'SE8', dest: 'Sjöbo', sched: m(9), pred: m(9), delay: 0, platform: 'H', rt: true, cancelled: true, mode: 'B' },
    { line: 'Påg', dest: 'Helsingborgs central', sched: m(12), pred: m(12), delay: 0, platform: '', rt: false, mode: 'T', num: '1510' },
    { line: 'Øtåg', dest: 'Østerport', sched: m(21), pred: m(22.5), delay: 90, platform: '1b', rt: true, mode: 'T', num: '804' },
    { line: '2', dest: 'Kastanjegården via Gustav Adolfs torg', sched: m(75), pred: m(75), delay: 0, platform: 'C', rt: true, mode: 'B' }
  ] : [
    { line: '5', dest: 'Stenkällan', sched: m(1), pred: m(1), delay: 0, platform: 'B', rt: true, mode: 'B' },
    { line: 'Øtåg', dest: 'Karlskrona', sched: m(6), pred: m(11), delay: 300, platform: '2', rt: true, mode: 'T', num: '802' }
  ];
  return { stopIdx: idx, stopName: demoStops()[idx] ? demoStops()[idx].name : '?', fetchedAt: t, status: 0, rows: rows };
}

function boardFrom(idx, stop, json, fetchedAt, status, s) {
  var rows = deps.select(deps.normalize(json), stop, { now: nowSec(), limit: s.limit, showNoRt: s.showNoRt });
  return { stopIdx: idx, stopName: stop.name, fetchedAt: fetchedAt, status: status, rows: rows };
}

function sendBoard(idx) {
  var s = current();
  if (isDemo(s)) {
    if (demoStops()[idx]) send(P.TYPE.BOARD, P.encodeBoard(demoBoard(idx)));
    return;
  }
  var stop = settings.enabledStops(s)[idx];
  if (!stop) return sendStops();
  client.departures(stop.areaId).then(function (json) {
    var c = client.cached(stop.areaId);
    send(P.TYPE.BOARD, P.encodeBoard(boardFrom(idx, stop, json, Math.floor(c.at / 1000), P.STATUS.OK, s)));
  }, function (err) {
    var code = err.code || P.STATUS.SERVER;
    console.log('departures failed: ' + code + ' ' + err.message);
    var c = client.cached(stop.areaId);
    var board;
    try {
      board = c ? boardFrom(idx, stop, c.data, Math.floor(c.at / 1000), code, s)
                : { stopIdx: idx, stopName: stop.name, fetchedAt: 0, status: code, rows: [] };
    } catch (e) {
      board = { stopIdx: idx, stopName: stop.name, fetchedAt: 0, status: P.STATUS.BAD_DATA, rows: [] };
    }
    send(P.TYPE.BOARD, P.encodeBoard(board));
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
      var saved = settings.save(store, msg.settings || s);
      if (settings.getApiKey(store) && saved.demo) saved = settings.save(store, Object.assign({}, saved, { demo: false }));
      sendStops();
      return Promise.resolve(Object.assign({ settings: saved }, keyInfo()));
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
