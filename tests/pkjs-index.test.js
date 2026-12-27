// Integration test: runs src/pkjs/index.js against fake Pebble/localStorage/XHR globals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = JSON.stringify(require('./fixtures/departures-synthetic.json'));
const P = require('../src/pkjs/protocol');

function harness() {
  const handlers = {}, sent = [], mem = {}, requests = [];
  let httpMode = 'ok';
  global.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  global.Pebble = {
    addEventListener: (n, f) => { handlers[n] = f; },
    sendAppMessage: (m, ok) => { sent.push(m); setImmediate(ok); }
  };
  global.XMLHttpRequest = class {
    open(m, url) { this.url = url; requests.push(url); }
    send() {
      setImmediate(() => {
        if (httpMode === 'offline') return this.onerror();
        this.status = httpMode === 'badkey' ? 401 : 200;
        this.responseText = this.url.includes('/stops/name/')
          ? JSON.stringify({ stop_groups: [{ id: '740000003', name: 'Malmö C', transport_modes: ['BUS'], area_type: 'META_STOP' }] })
          : fixture;
        this.onload();
      });
    }
  };
  for (const k of Object.keys(require.cache)) if (k.includes('/src/pkjs/')) delete require.cache[k];
  require('../src/pkjs/index.js');
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const config = (msg) => new Promise((resolve) => handlers.configmessage({ data: msg, respond: resolve }));
  return { handlers, sent, mem, requests, tick, config, setHttp: (m) => { httpMode = m; } };
}

test('first run: demo stops and demo board', async () => {
  const h = harness();
  h.handlers.ready();
  await h.tick();
  assert.equal(h.sent[0].TYPE, P.TYPE.STOPS);
  assert.match(h.sent[0].DATA, /Malmö C/);
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const b = P.decodeBoard(h.sent.at(-1).DATA);
  assert.equal(b.stopName, 'Malmö C');
  assert.ok(b.rows.length > 0);
  assert.equal(h.requests.length, 0, 'demo makes no network requests');
});

test('settings page flow: search, save key + stop, live board', async () => {
  const h = harness();
  const s = await h.config({ op: 'search', q: 'Malmö' });
  assert.equal(s.ok, false, 'search without key fails cleanly');
  assert.equal(s.code, P.STATUS.NO_KEY);

  const saved = await h.config({ op: 'save', apiKey: 'k123', settings: { stops: [{ areaId: '740000003', name: 'Malmö C', lines: ['8'] }], limit: 3 } });
  assert.equal(saved.ok, true);
  assert.equal(saved.hasKey, true);
  assert.equal(saved.settings.demo, false, 'demo turns off once a key is set');
  assert.ok(!JSON.stringify(saved).includes('k123'), 'key never echoed back');

  const res = await h.config({ op: 'search', q: 'Malmö' });
  assert.equal(res.results[0].areaId, '740000003');
  const lines = await h.config({ op: 'lines', areaId: '740000003' });
  assert.ok(lines.lines.some((l) => l.key === 'B8|Lindängen'));
  assert.deepEqual(lines.platforms, ['1b', 'A', 'C']);

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const live = P.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.equal(live.status, P.STATUS.OK);
  assert.ok(live.rows.every((r) => r.line === '8'));
});

test('bad key reported to watch as BAD_KEY board status', async () => {
  const h = harness();
  h.setHttp('badkey');
  await h.config({ op: 'save', apiKey: 'nope', settings: { stops: [{ areaId: '1', name: 'X' }] } });
  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  const b = P.decodeBoard(h.sent.filter((m) => m.TYPE === P.TYPE.BOARD).at(-1).DATA);
  assert.equal(b.status, P.STATUS.BAD_KEY);
  assert.equal(b.rows.length, 0);
});

test('key configured but no stops -> NO_STOPS error', async () => {
  const h = harness();
  await h.config({ op: 'save', apiKey: 'k', settings: { stops: [] } });
  await h.tick();
  assert.ok(h.sent.some((m) => m.TYPE === P.TYPE.ERROR && m.DATA === String(P.STATUS.NO_STOPS)));
});

test('settings page sees key status: hint, last result, removal', async () => {
  const h = harness();
  let info = await h.config({ op: 'get' });
  assert.equal(info.hasKey, false);
  assert.equal(info.lastApi, null);

  info = await h.config({ op: 'save', apiKey: 'abcdefgh1234', settings: { stops: [{ areaId: '740000003', name: 'Malmö C' }] } });
  assert.equal(info.keyHint, '…1234');
  assert.equal(info.lastApi, null, 'new key starts untested');
  assert.ok(!JSON.stringify(info).includes('abcdefgh'), 'only the last 4 chars are exposed');

  h.handlers.appmessage({ payload: { TYPE: P.TYPE.REQ_BOARD, DATA: '0' } });
  await h.tick();
  info = await h.config({ op: 'get' });
  assert.equal(info.lastApi.ok, true, 'watch refresh is recorded as a successful use');

  h.setHttp('badkey');
  const t = await h.config({ op: 'testKey' });
  assert.equal(t.ok, false);
  assert.equal(t.code, P.STATUS.BAD_KEY);
  info = await h.config({ op: 'get' });
  assert.deepEqual([info.lastApi.ok, info.lastApi.code], [false, P.STATUS.BAD_KEY]);

  info = await h.config({ op: 'removeKey' });
  assert.equal(info.hasKey, false);
  assert.equal(info.keyHint, '');
  assert.equal(info.lastApi, null);
});
