const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient, STATUS } = require('../src/pkjs/trafiklab');

function setup(responses) {
  let t = 0;
  const calls = [];
  const client = createClient({
    getKey: () => 'secret',
    now: () => t,
    http: (url) => {
      calls.push(url);
      const r = responses.shift();
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }
  });
  return { client, calls, tick: (ms) => { t += ms; } };
}

const ok = { status: 200, body: '{"departures":[]}' };

test('caches within min age and dedupes in-flight', async () => {
  const { client, calls, tick } = setup([ok, ok]);
  await Promise.all([client.departures('1'), client.departures('1')]);
  assert.equal(calls.length, 1);
  tick(10000); await client.departures('1');
  assert.equal(calls.length, 1);
  tick(6000); await client.departures('1');
  assert.equal(calls.length, 2);
});

test('429 triggers exponential backoff', async () => {
  const { client, calls, tick } = setup([{ status: 429, body: '' }, { status: 429, body: '' }, ok]);
  await assert.rejects(client.departures('1'), (e) => e.code === STATUS.QUOTA);
  await assert.rejects(client.departures('1'), (e) => e.code === STATUS.QUOTA);
  assert.equal(calls.length, 1, 'no request during backoff');
  tick(30000);
  await assert.rejects(client.departures('1'));
  assert.equal(client._backoff().delay, 60000);
  tick(60000);
  await client.departures('1');
  assert.equal(client._backoff().delay, 0);
});

test('classifies errors', async () => {
  const { client } = setup([{ status: 401, body: '' }, new Error('offline'), { status: 200, body: 'not json' }]);
  await assert.rejects(client.departures('a'), (e) => e.code === STATUS.BAD_KEY);
  await assert.rejects(client.departures('b'), (e) => e.code === STATUS.NO_NET);
});

test('bad JSON is BAD_DATA', async () => {
  const { client } = setup([{ status: 200, body: 'not json' }]);
  await assert.rejects(client.departures('c'), (e) => e.code === STATUS.BAD_DATA);
});

test('no key -> NO_KEY without request', async () => {
  const calls = [];
  const client = createClient({ getKey: () => '', http: (u) => { calls.push(u); } });
  await assert.rejects(client.departures('1'), (e) => e.code === STATUS.NO_KEY);
  assert.equal(calls.length, 0);
});

test('key is URL-encoded and stop names with å/ä/ö are encoded', async () => {
  const { client, calls } = setup([ok]);
  await client.searchStops('Malmö Hyllie');
  assert.ok(calls[0].includes('/stops/name/Malm%C3%B6%20Hyllie?key=secret'));
});
